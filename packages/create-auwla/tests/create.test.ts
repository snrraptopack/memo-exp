import { afterAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createProject, layersOf, packageManifest, packageName } from '../src/create';

const templates = resolve(import.meta.dirname, '../templates');
const out = resolve(import.meta.dirname, 'out');
const versions = {
  '@auwla/data': '0.0.5',
  '@auwla/events': '0.0.2',
  '@auwla/jsx-plus': '0.0.1',
  '@auwla/runtime': '0.0.9',
  '@auwla/server': '0.0.3',
  '@auwla/universal': '0.0.2',
  '@auwla/vite': '0.0.9',
};
const folders: string[] = [];

async function folder(name: string): Promise<string> {
  await mkdir(out, { recursive: true });
  const directory = await mkdtemp(join(out, 'unit-'));
  folders.push(directory);
  return join(directory, name);
}

afterAll(async () => {
  for (const directory of folders) await rm(directory, { recursive: true, force: true });
});

describe('layers', () => {
  it('builds a browser app from shared and browser, a full-stack one from shared, fullstack and its runtime', () => {
    expect(layersOf('browser', 'cloudflare')).toEqual(['shared', 'browser']);
    expect(layersOf('fullstack', 'node')).toEqual(['shared', 'fullstack', 'runtime/node']);
    expect(layersOf('fullstack', 'cloudflare')).toEqual(['shared', 'fullstack', 'runtime/cloudflare']);
    expect(layersOf('fullstack', 'vercel-bun')).toEqual(['shared', 'fullstack', 'runtime/vercel-bun']);
    expect(layersOf('fullstack', 'vercel-node')).toEqual(['shared', 'fullstack', 'runtime/vercel-node']);
  });

  it('lays the universal files over the browser or full-stack app, whose server runs on Bun or Node', () => {
    expect(layersOf('universal', 'cloudflare')).toEqual(['shared', 'browser', 'universal/browser']);
    expect(layersOf('universal-fullstack', 'node'))
      .toEqual(['shared', 'fullstack', 'runtime/node', 'universal/fullstack', 'universal/runtime/node']);
    expect(layersOf('universal-fullstack', 'bun'))
      .toEqual(['shared', 'fullstack', 'runtime/bun', 'universal/fullstack', 'universal/runtime/bun']);
    expect(() => layersOf('universal-fullstack', 'cloudflare')).toThrow('runs on bun or node, not cloudflare');
  });

  it('names the package after its folder, as npm allows', () => {
    expect(packageName('apps/My App!')).toBe('my-app');
    expect(packageName('notes')).toBe('notes');
    expect(packageName('___')).toBe('auwla-app');
  });

  it('merges package.json layers field by field and pins each @auwla package', () => {
    const manifest = packageManifest([
      { name: 'auwla-app', private: true, scripts: { dev: 'auwla dev', check: 'tsc' }, dependencies: { '@auwla/runtime': '*' } },
      { scripts: { check: 'auwla types && tsc' }, dependencies: { '@auwla/server': '*' }, devDependencies: { wrangler: '^4.149.0' } },
    ], 'notes', versions);
    expect(manifest).toEqual({
      name: 'notes', private: true,
      scripts: { dev: 'auwla dev', check: 'auwla types && tsc' },
      dependencies: { '@auwla/runtime': '^0.0.9', '@auwla/server': '^0.0.3' },
      devDependencies: { wrangler: '^4.149.0' },
    });
    expect(() => packageManifest([{ dependencies: { '@auwla/unknown': '*' } }], 'notes', versions))
      .toThrow('auwla: no version for @auwla/unknown');
  });
});

describe('createProject', () => {
  it('writes a browser app', async () => {
    const directory = await folder('My Notes');
    const files = await createProject(templates, { directory, template: 'browser', runtime: 'node', packageManager: 'bun', versions });
    expect(files).toEqual(['.gitignore', '.vscode/extensions.json', 'AGENTS.md', 'README.md', 'index.html', 'package.json',
      'src/App.auwla', 'src/main.ts', 'tsconfig.json', 'vite.config.ts']);
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.name).toBe('my-notes');
    expect(manifest.scripts).toEqual({ dev: 'auwla dev', build: 'auwla build', check: 'tsc --runExternalCode', preview: 'vite preview' });
    // `@click.debounce(300)` in a page imports `@auwla/events`, so the project itself depends on it.
    expect(manifest.dependencies).toEqual({ '@auwla/events': '^0.0.2', '@auwla/runtime': '^0.0.9' });
    // The README and AGENTS.md show the package manager that ran the starter; the page names the project.
    const readme = await readFile(join(directory, 'README.md'), 'utf8');
    expect(readme).toContain('# my-notes');
    expect(readme).toContain('`bun run dev`');
    expect(readme).not.toContain('npm run');
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('# my-notes');
    expect(agents).toContain('`bun run check`');
    expect(agents).not.toContain('npm run');
    expect(agents).toContain('node_modules/@auwla/vite/docs/llms.txt');
    expect(agents).toContain('best-practices.md');
    expect(agents).toContain('state-and-derived.md');
    expect(agents).toContain('`const`');
    expect(agents).not.toContain('#server-functions');
    expect(await readFile(join(directory, 'index.html'), 'utf8')).toContain('<title>my-notes</title>');
  });

  it('writes a full-stack app whose runtime files replace the shared ones', async () => {
    const directory = await folder('worker');
    const files = await createProject(templates, { directory, template: 'fullstack', runtime: 'cloudflare', packageManager: 'npm', versions });
    expect(files).toEqual(['.dev.vars.example', '.gitignore', '.vscode/extensions.json', 'AGENTS.md', 'README.md', 'cloudflare.config.ts', 'index.html',
      'package.json', 'server.ts', 'server/define.ts', 'server/functions/notes.ts', 'server/services/notes.ts',
      'src/App.auwla', 'src/main.ts', 'tsconfig.json', 'vite.config.ts']);
    expect(await readFile(join(directory, 'server/services/notes.ts'), 'utf8')).toContain("from 'cloudflare:workers'");
    expect(await readFile(join(directory, '.gitignore'), 'utf8')).toContain('.dev.vars');
    expect(await readFile(join(directory, 'cloudflare.config.ts'), 'utf8')).toContain("name: 'worker'");
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('# worker');
    expect(agents).toContain('`npm run cf-typegen`');
    expect(agents).toContain('AuwlaLiveHost');
    expect(agents).toContain('targets/cloudflare.md');
    expect(agents).toContain('node_modules/@auwla/vite/docs/llms.txt');
    expect(agents).toContain('best-practices.md');
    expect(agents).toContain('state-and-derived.md');
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.scripts.start).toBe('auwla start');
    expect(manifest.scripts.preview).toBe('auwla start');
    expect(manifest.scripts.deploy).toBe('auwla build && cf deploy --prebuilt');
    expect(manifest.dependencies).toEqual({ '@auwla/data': '^0.0.5', '@auwla/events': '^0.0.2', '@auwla/runtime': '^0.0.9', '@auwla/server': '^0.0.3' });
    expect(Object.keys(manifest.devDependencies)).toEqual(['@auwla/jsx-plus', '@auwla/vite', '@cloudflare/vite-plugin', 'cf', 'typescript', 'vite']);
  });

  it.each(['bun', 'node'] as const)('keeps the %s production start independent of the build tools', async (runtime) => {
    const directory = await folder(`production-${runtime}`);
    const packageManager = runtime === 'bun' ? 'bun' : 'npm';
    await createProject(templates, { directory, template: 'fullstack', runtime, packageManager, versions });
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.scripts.start).toBe(`${runtime} dist/server.js`);
    expect(manifest.scripts.preview).toBe('auwla start');
    expect(manifest.devDependencies['@auwla/vite']).toBeDefined();
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain(`# production-${runtime}`);
    expect(agents).toContain(`\`${packageManager} run check\``);
    expect(agents).toContain(`\`${packageManager} run start\``);
    expect(agents).toContain(`targets/${runtime}.md`);
    expect(agents).toContain('node_modules/@auwla/vite/docs/llms.txt');
    expect(agents).toContain('best-practices.md');
    expect(agents).toContain('state-and-derived.md');
    if (packageManager !== 'npm') expect(agents).not.toContain('npm run');
  });

  it.each(['vercel-bun', 'vercel-node'] as const)('writes a full-stack Vercel app for %s', async (runtime) => {
    const directory = await folder(`vercel-app-${runtime}`);
    const packageManager = runtime === 'vercel-bun' ? 'bun' : 'pnpm';
    await createProject(templates, { directory, template: 'fullstack', runtime, packageManager, versions });
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.scripts.start).toBe('auwla start');
    expect(manifest.scripts.preview).toBe('auwla start');
    expect(manifest.scripts.deploy).toBe('auwla build && vercel deploy --prebuilt');
    expect(await readFile(join(directory, 'vite.config.ts'), 'utf8')).toContain(`runtime: '${runtime}'`);
    expect(await readFile(join(directory, '.gitignore'), 'utf8')).toContain('.vercel');
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain(`# vercel-app-${runtime}`);
    expect(agents).toContain(`\`${packageManager} run deploy\``);
    expect(agents).not.toContain('`npm run ');
    expect(agents).toContain('targets/vercel.md');
    expect(agents).toContain('postgresBus');
    expect(agents).toContain('node_modules/@auwla/vite/docs/llms.txt');
    expect(agents).toContain('best-practices.md');
    expect(agents).toContain('state-and-derived.md');
  });

  it('writes a universal app: the browser app\'s files with the universal ones over them', async () => {
    const directory = await folder('Everywhere');
    const files = await createProject(templates, { directory, template: 'universal', runtime: 'node', packageManager: 'bun', versions });
    expect(files).toEqual(['.gitignore', '.vscode/extensions.json', 'AGENTS.md', 'README.md', 'index.html', 'native.config.ts', 'package.json',
      'src/App.auwla', 'src/main.ts', 'tsconfig.json', 'vite.config.ts']);
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.scripts).toEqual({
      dev: 'auwla dev', build: 'auwla build', check: 'tsc --runExternalCode', preview: 'vite preview',
      desktop: 'auwla desktop', phone: 'auwla phone', android: 'auwla android',
    });
    expect(manifest.dependencies).toEqual({ '@auwla/events': '^0.0.2', '@auwla/runtime': '^0.0.9', '@auwla/universal': '^0.0.2' });
    expect(manifest.devDependencies['@lynx-js/lynxtron']).toBe('0.0.34');
    expect(await readFile(join(directory, 'vite.config.ts'), 'utf8')).toContain('universal: true');
    expect(await readFile(join(directory, 'tsconfig.json'), 'utf8')).toContain('{ "package": "@auwla/jsx-plus", "extensions": [".auwla"] }');
    expect(await readFile(join(directory, 'native.config.ts'), 'utf8')).toContain("name: 'everywhere'");
    // The app is the browser starter's own.
    const browser = await folder('everywhere');
    await createProject(templates, { directory: browser, template: 'browser', runtime: 'node', packageManager: 'bun', versions });
    expect(await readFile(join(directory, 'src/App.auwla'), 'utf8')).toBe(await readFile(join(browser, 'src/App.auwla'), 'utf8'));
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('# everywhere');
    expect(agents).toContain('`bun run desktop`');
    expect(agents).not.toContain('npm run');
    expect(agents).toContain('node_modules/@auwla/vite/docs/llms.txt');
    expect(await readFile(join(directory, 'README.md'), 'utf8')).toContain('`bun run phone`');
  });

  it.each(['bun', 'node'] as const)('writes a universal full-stack app whose server runs on %s', async (runtime) => {
    const directory = await folder(`everywhere-${runtime}`);
    const files = await createProject(templates, { directory, template: 'universal-fullstack', runtime, packageManager: 'npm', versions });
    expect(files).toEqual(['.gitignore', '.vscode/extensions.json', 'AGENTS.md', 'README.md', 'index.html', 'native.config.ts', 'package.json',
      'server.ts', 'server/define.ts', 'server/functions/notes.ts', 'server/services/notes.ts',
      'src/App.auwla', 'src/main.ts', 'tsconfig.json', 'vite.config.ts']);
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    expect(manifest.scripts.start).toBe(`${runtime} dist/server.js`);
    expect(manifest.scripts.desktop).toBe('auwla desktop');
    expect(manifest.scripts.phone).toBe('auwla phone');
    expect(manifest.scripts.android).toBe('auwla android');
    expect(manifest.dependencies).toEqual({
      '@auwla/data': '^0.0.5', '@auwla/events': '^0.0.2', '@auwla/runtime': '^0.0.9',
      '@auwla/server': '^0.0.3', '@auwla/universal': '^0.0.2',
    });
    const config = await readFile(join(directory, 'vite.config.ts'), 'utf8');
    expect(config).toContain(`runtime: '${runtime}'`);
    expect(config).toContain('universal: true');
    expect(await readFile(join(directory, 'src/App.auwla'), 'utf8')).toContain("from '#server-functions/notes'");
    const agents = await readFile(join(directory, 'AGENTS.md'), 'utf8');
    expect(agents).toContain(`# everywhere-${runtime}`);
    expect(agents).toContain(`targets/${runtime}.md`);
    expect(agents).toContain('`npm run desktop`');
  });

  it('refuses a folder that has files, and writes into an empty one', async () => {
    const directory = await folder('taken');
    await mkdir(directory, { recursive: true });
    await createProject(templates, { directory, template: 'browser', runtime: 'node', packageManager: 'npm', versions });
    await writeFile(join(directory, 'mine.txt'), 'keep');
    await expect(createProject(templates, { directory, template: 'browser', runtime: 'node', packageManager: 'npm', versions }))
      .rejects.toThrow('already exists and is not empty');
    expect(await readFile(join(directory, 'mine.txt'), 'utf8')).toBe('keep');
  });
});

describe('the command', () => {
  // The built command, as `npx auwla-create` runs it (`bun run build` first).
  const command = resolve(import.meta.dirname, '../dist/index.js');

  function create(cwd: string, ...args: string[]) {
    return spawnSync('node', [command, ...args], { cwd, encoding: 'utf8', input: '', env: { ...process.env, npm_config_user_agent: 'pnpm/10.0.0' } });
  }

  it('creates a project from its options without asking, and says what to run next', async () => {
    const directory = await folder('from-options');
    const result = create(resolve(directory, '..'), 'from-options', '--template', 'fullstack', '--runtime', 'node', '--no-install', '--no-git');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Created from-options: a full-stack app on node.');
    expect(result.stdout).toContain('  cd from-options\n  pnpm install\n  pnpm run dev');
    expect(existsSync(join(directory, 'server/services/notes.ts'))).toBe(true);
    expect(await readFile(join(directory, 'AGENTS.md'), 'utf8')).toContain('`pnpm run check`');
    expect(existsSync(join(directory, '.git'))).toBe(false);
    expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).dependencies['@auwla/server']).toMatch(/^\^\d/);
  });

  it('takes the defaults without a terminal: full-stack, on Node unless Bun ran it', async () => {
    const directory = await folder('defaults');
    const result = create(resolve(directory, '..'), 'defaults', '--no-install', '--no-git');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('a full-stack app on node');
  });

  it('maps --runtime vercel to vercel-node (or vercel-bun under Bun)', async () => {
    const directory = await folder('vercel-alias');
    const result = create(resolve(directory, '..'), 'vercel-alias', '--template', 'fullstack', '--runtime', 'vercel', '--no-install', '--no-git');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Created vercel-alias: a full-stack app on vercel-node.');
    expect(await readFile(join(directory, 'vite.config.ts'), 'utf8')).toContain("runtime: 'vercel-node'");
  });

  it('creates a universal app, and says how to open it on the desktop and a phone', async () => {
    const directory = await folder('universal-command');
    const result = create(resolve(directory, '..'), 'universal-command', '--template', 'universal-fullstack', '--runtime', 'bun', '--no-install', '--no-git');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Created universal-command: a universal full-stack app, with its server on bun.');
    expect(result.stdout).toContain('Open it in a desktop window with `pnpm run desktop`, or on a phone with `pnpm run phone`.');
    expect(await readFile(join(directory, 'vite.config.ts'), 'utf8')).toContain('universal: true');
  });

  it('keeps a universal full-stack app\'s server on Bun or Node', async () => {
    const cwd = resolve(await folder('universal-runtime'), '..');
    const result = create(cwd, 'app', '--template', 'universal-fullstack', '--runtime', 'cloudflare', '--no-install', '--no-git');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('auwla: --runtime must be bun, node; got "cloudflare".');
  });

  it('answers a mistake in the command with one line and the usage', async () => {
    const cwd = resolve(await folder('mistakes'), '..');
    for (const args of [['--bogus'], ['app', '--runtime', 'deno'], ['one', 'two']]) {
      const result = create(cwd, ...args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Usage: auwla-create');
      expect(result.stderr).not.toContain('    at ');
    }
  });
});
