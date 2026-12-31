import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { closeBrowser } from '../../../test-support/browser';
import { afterEach, describe, expect, it } from 'bun:test';
import { waitFor } from '../../../test-support/helpers';

const repository = resolve(import.meta.dirname, '../../..');
const cli = join(repository, 'packages/vite/dist/cli.js');
const plugin = pathToFileURL(join(repository, 'packages/vite/dist/index.js')).href;
const workerPlugin = pathToFileURL(join(repository, 'packages/vite/dist/cloudflare.js')).href;
const chrome = [process.env.AUWLA_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path));
let fixture: string | undefined;
let child: ChildProcess | undefined;

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise<void>(done => child!.once('exit', () => done()));
    if (process.platform === 'win32') {
      // Only this test's process tree; the CLI can own a native-runtime child.
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
      await new Promise<void>(done => killer.once('exit', () => done()));
    } else child.kill('SIGTERM');
    await stopped;
  }
  child = undefined;
  if (fixture) await rm(fixture, { recursive: true, force: true });
  fixture = undefined;
});

async function project(runtime: 'bun' | 'node' | 'cloudflare' | 'vercel-bun' | 'vercel-node' | 'browser'): Promise<string> {
  const parent = join(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'cli-'));
  await mkdir(join(fixture, 'src'));
  await writeFile(join(fixture, 'src/main.ts'), `import { mount } from '@auwla/runtime';
    import { App } from './App'; mount('root', App);`);
  await writeFile(join(fixture, 'src/App.tsx'), 'export function App() { return <h1>CLI fixture</h1>; }');
  await writeFile(join(fixture, 'index.html'), '<!doctype html><title>CLI fixture</title><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script>');
  await writeFile(join(fixture, 'server.ts'), `import { createDefine, serve } from '@auwla/server';
    import { App } from './src/App';
    const app = serve({ define: createDefine() });
    app.get('/api/native', ({ platform }) => ({
        runtime: typeof WebSocketPair !== 'undefined' ? 'cloudflare' : typeof Bun !== 'undefined' ? 'bun' : 'node',
        nativePort: platform?.port ?? null,
        nativeMethod: platform?.incoming?.method ?? null,
    }));
    app.ssr(App);
    export default app;`);
  await writeFile(join(fixture, 'vite.config.mts'), `
    import auwla from ${JSON.stringify(plugin)};
    ${runtime === 'cloudflare' ? `import { cloudflare } from ${JSON.stringify(workerPlugin)};` : ''}
    export default {
      root: import.meta.dirname, logLevel: 'error',
      plugins: [auwla({ clientEntry: 'src/main.ts',
        ${runtime === 'browser' ? '' : `serverEntry: 'server.ts', server: 'server', runtime: '${runtime}',`}
      }), ${runtime === 'cloudflare' ? `cloudflare({ config: { name: 'cli-fixture', compatibility_date: '2026-09-01' },
        inspectorPort: false, persistState: false, remoteBindings: false })` : ''}],
      server: { host: '127.0.0.1', port: 0 },
    };
  `);
  return fixture;
}

function launch(caller: 'bun' | 'node', root: string, args: string[] = [], managed = false): { output: () => string; errors: () => string } {
  child = spawn(caller, [cli, ...args], {
    cwd: root, stdio: managed ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  let output = '', errors = '';
  child.stdout!.on('data', chunk => { output += chunk.toString(); });
  child.stderr!.on('data', chunk => { errors += chunk.toString(); });
  child.on('error', error => { errors += String(error); });
  return { output: () => output, errors: () => errors };
}

async function origin(log: ReturnType<typeof launch>, runtime: string): Promise<string> {
  let address = '';
  await waitFor(() => {
    const match = log.output().match(new RegExp(`Auwla \\(${runtime}\\): (http[^\\s]+)`));
    expect(match, log.output() + log.errors()).not.toBeNull();
    address = match![1]!;
  }, runtime === 'cloudflare' ? 90_000 : 60_000);
  return address;
}

/** The Windows short form of a path (`C:\Users\THEOPH~1\…`), as `%TEMP%` and `npm run`'s PATH can give it. */
function shortPath(path: string): string {
  const result = spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${path}") do @echo %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true });
  return result.stdout.trim();
}

describe('consistent CLI launcher', () => {
  it.each(['bun', 'node', 'vercel-bun', 'vercel-node', 'cloudflare'] as const)(
    'starts the built %s application and serves its own HTML, assets and endpoints', async (runtime) => {
      const root = await project(runtime);
      await writeFile(join(root, 'src/App.tsx'), `export function App() {
        let count = 0;
        return <button onClick={() => count++}>Fresh build {count}</button>;
      }`);
      const built = spawnSync('node', [cli, 'build'], { cwd: root, encoding: 'utf8', windowsHide: true });
      expect(built.status, built.stdout + built.stderr).toBe(0);
      if (runtime === 'cloudflare' || runtime.startsWith('vercel-')) {
        await writeFile(join(root, 'dist/server.js'), `throw new Error('Stale standalone entry was started');`);
      }
      // The Bun caller hands config loading off to Node and must still carry the shutdown through.
      const log = launch(runtime === 'vercel-bun' ? 'bun' : 'node', root, ['start', '--port', '0'], true);
      let address = '';
      await waitFor(() => {
        const match = log.output().match(/Auwla \(.+?\): (http[^\s]+)/);
        expect(match, log.output() + log.errors()).not.toBeNull();
        address = match![1]!;
      }, 60_000);
      const page = await fetch(address);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('Fresh build');
      const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
      expect(script).toBeDefined();
      const asset = await fetch(new URL(script!, address));
      expect(asset.headers.get('content-type')).toContain('javascript');
      expect((await fetch(new URL('/api/native', address))).status).toBe(200);

      const stopped = new Promise<number | null>(done => child!.once('exit', done));
      child!.disconnect();
      expect(await stopped, log.errors()).toBe(0);
    }, 90_000,
  );

  it('reports a missing build instead of starting an old standalone entry', async () => {
    const root = await project('vercel-bun');
    await mkdir(join(root, 'dist'));
    await writeFile(join(root, 'dist/server.js'), `throw new Error('Stale standalone entry was started');`);
    const result = spawnSync('node', [cli, 'start'], { cwd: root, encoding: 'utf8', windowsHide: true });
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stderr).toContain('[AW-P008]');
    expect(result.stderr).not.toContain('Stale standalone entry was started');

    await mkdir(join(root, '.auwla'), { recursive: true });
    await writeFile(join(root, '.auwla/start.json'), JSON.stringify({ runtime: 'bun', entry: 'dist/server.js' }));
    const different = spawnSync('node', [cli, 'start'], { cwd: root, encoding: 'utf8', windowsHide: true });
    expect(different.status, different.stdout + different.stderr).toBe(1);
    expect(different.stderr).toContain('[AW-P008]');
    expect(different.stderr).toContain("The last build targeted 'bun'");
    expect(different.stderr).not.toContain('Stale standalone entry was started');
  });

  it('installs the auwla command before the workspace builds the CLI', async () => {
    const parent = join(import.meta.dirname, 'fixtures/out');
    await mkdir(parent, { recursive: true });
    fixture = await mkdtemp(join(parent, 'install-cli-'));
    const packageDirectory = join(fixture, 'packages/vite');
    const appDirectory = join(fixture, 'website');
    const manifest = JSON.parse(await readFile(join(repository, 'packages/vite/package.json'), 'utf8'));
    const launcher = manifest.bin.auwla;
    await mkdir(dirname(join(packageDirectory, launcher)), { recursive: true });
    await mkdir(appDirectory);
    await copyFile(join(repository, 'packages/vite', launcher), join(packageDirectory, launcher));
    await writeFile(join(packageDirectory, 'package.json'), JSON.stringify({
      name: manifest.name, version: manifest.version, type: manifest.type, bin: manifest.bin,
    }));
    await writeFile(join(fixture, 'package.json'), JSON.stringify({
      name: 'launcher-fixture', private: true, workspaces: ['packages/*', 'website'],
    }));
    await writeFile(join(appDirectory, 'package.json'), JSON.stringify({
      name: 'launcher-website',
      dependencies: { [manifest.name]: 'workspace:*' },
      scripts: { build: 'auwla build' },
    }));

    const install = spawnSync(process.execPath, ['install', '--ignore-scripts'], { cwd: fixture, encoding: 'utf8' });
    expect(install.status, install.stdout + install.stderr).toBe(0);
    const dist = join(packageDirectory, 'dist');
    expect(existsSync(dist)).toBe(false);
    await mkdir(dist);
    await writeFile(join(dist, 'cli.js'), `console.log('CLI ' + process.argv[2]);`);

    const build = spawnSync(process.execPath, ['run', 'build'], { cwd: appDirectory, encoding: 'utf8' });
    expect(build.status, build.stdout + build.stderr).toBe(0);
    expect(build.stdout).toContain('CLI build');
  });

  // `npm run dev` in a folder reached by its short path runs the command by its short path too.
  // Node then loaded the CLI, and Vite with it, under that spelling, while the project's config
  // loaded them by the long one; the dev server answered Vite's own client with the page's HTML,
  // so the page never ran (found by create-auwla's packed test, whose temporary folder is short).
  it.skipIf(process.platform !== 'win32')('serves the development page when run by a Windows short path', async () => {
    const root = await project('node');
    const [shortRoot, shortCli] = [shortPath(root), shortPath(cli)];
    expect(shortRoot, '8.3 names are off on this volume, so a short path cannot be made').not.toBe(root);
    child = spawn('node', [shortCli, 'dev'], { cwd: shortRoot, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout!.on('data', chunk => { output += chunk.toString(); });
    child.stderr!.on('data', chunk => { output += chunk.toString(); });
    const address = await origin({ output: () => output, errors: () => '' }, 'node');
    for (const path of ['/@vite/client', '/src/main.ts']) {
      const response = await fetch(address + path);
      expect(response.headers.get('content-type'), `${path}\n${output}`).toContain('javascript');
    }
  }, 90_000);

  // The compiler does not yet emit the runtime's trace calls in development: devtools diagnostics
  // belong to the project (`wiki/decisions.md`, 2026-11-12) and are on hold with devtools (FINALIZE).
  it.skip('supports opt-in filtered runtime diagnostics in browser development', async () => {
    const root = await project('browser');
    await writeFile(join(root, 'src/App.tsx'), `export function App(){let count=0;return <button onClick={()=>count++}>{count}</button>;}`);
    const log = launch('bun', root, ['dev']);
    const address = await origin(log, 'browser');
    const compiled = await (await fetch(address + '/src/App.tsx')).text();
    expect(compiled).toContain('/hot.js'); expect(compiled).toContain('.traceEvent(');
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      const traces: string[] = [], errors: string[] = [];
      page.on('pageerror', error => errors.push(String(error)));
      page.on('console', message => { if (message.text().startsWith('[auwla:trace]')) traces.push(message.text()); });
      await page.goto(address, { waitUntil: 'networkidle0', timeout: 60_000 });
      await page.click('button');
      await page.waitForFunction(() => document.querySelector('button')!.textContent === '1');
      expect(traces).toEqual([]);
      await page.evaluate(() => { (globalThis as typeof globalThis & { __AUWLA_TRACE__?: unknown }).__AUWLA_TRACE__ = { component: 'App' }; });
      await page.click('button');
      await page.waitForFunction(() => document.querySelector('button')!.textContent === '2');
      for (const stage of ['event-started', 'write-published', 'binding-evaluated', 'dom-write']) {
        expect(traces.some(message => message.includes(stage)), traces.join('\n')).toBe(true);
      }
      await page.evaluate(() => { (globalThis as typeof globalThis & { __AUWLA_TRACE__?: unknown }).__AUWLA_TRACE__ = false; });
      const count = traces.length;
      await page.click('button');
      await page.waitForFunction(() => document.querySelector('button')!.textContent === '3');
      expect(traces).toHaveLength(count);
      expect(errors, log.output() + log.errors()).toEqual([]);
    } finally { await closeBrowser(browser); }
  }, 150_000);

  it('omits runtime diagnostics from production browser assets', async () => {
    const root = await project('browser');
    await writeFile(join(root, 'src/App.tsx'), `export function App(){let count=0;return <button onClick={()=>count++}>{count}</button>;}`);
    const log = launch('bun', root, ['build']);
    await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(0), 60_000);
    const assets = join(root, 'dist/assets');
    const scripts = (await readdir(assets)).filter(name => name.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const code = await readFile(join(assets, script), 'utf8');
      expect(code).not.toContain('__AUWLA_TRACE__');
      expect(code).not.toContain('auwla:trace');
      expect(code).not.toContain('/diagnostics');
    }
  }, 90_000);

  it('runs the repository type-generation script without an install-created local CLI shim', async () => {
    const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
    expect(manifest.scripts.types).toBe('node packages/vite/dist/cli.js types --config examples/fullstack/vite.config.ts');
    for (const script of Object.values(manifest.scripts) as string[]) {
      // The bare command, not a folder or package that ends in it (`packages/create-auwla build`).
      expect(script).not.toMatch(/(?<![\w/-])auwla\s+(?:dev|build|types)\b/);
    }
    const root = await project('browser');
    await mkdir(join(root, 'packages/vite'), { recursive: true });
    await symlink(join(repository, 'packages/vite/dist'), join(root, 'packages/vite/dist'), 'junction');
    await mkdir(join(root, 'examples/fullstack'), { recursive: true });
    await writeFile(join(root, 'examples/fullstack/vite.config.ts'), "export { default } from '../../vite.config.mts';");
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: { types: manifest.scripts.types } }));
    await writeFile(join(root, 'src/App.tsx'), 'export function App() { return <main route="/fresh">Fresh checkout</main>; }');
    expect(existsSync(join(root, 'node_modules/.bin/auwla'))).toBe(false);
    child = spawn('bun', ['run', 'types'], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let output = '';
    child.stdout!.on('data', chunk => { output += chunk.toString(); });
    child.stderr!.on('data', chunk => { output += chunk.toString(); });
    child.on('error', error => { output += String(error); });
    await waitFor(() => expect(child!.exitCode, output).toBe(0), 30_000);
    expect(output).toContain('project types generated');
    expect(await readFile(join(root, '.auwla/routes.d.ts'), 'utf8')).toContain('/fresh');
    expect(existsSync(join(root, 'node_modules/.bin/auwla'))).toBe(false);
    expect(existsSync(join(root, 'dist'))).toBe(false);
  }, 60_000);

  it.each(['node', 'bun'] as const)('generates project types from %s without starting a backend or emitting bundles', async caller => {
    const root = await project('node');
    await mkdir(join(root, 'server/functions'), { recursive: true });
    await writeFile(join(root, 'server/define.ts'), `import { createDefine } from '@auwla/server';
      export const define = createDefine<{ user: string }>();`);
    await writeFile(join(root, 'server/database.ts'), `import { define } from './define';
      export const database = define.service('database', () => { throw new Error('Services must not execute during types'); });`);
    await writeFile(join(root, 'server/functions/stories.ts'), `import { define } from '../define';
      export const getStories = define.function({ async get() { return [{ id: 'one', title: 'First story' }]; }, live: () => ['stories'] });`);
    await writeFile(join(root, 'src/App.tsx'), `import { getStories } from '#server-functions';
      import { Story } from '@views/Story';
      import { Custom } from 'custom:view';
      export function App() { const stories = getStories(); return <main><Story route="/stories/:id" /><Custom route="/custom" />{stories.map(s => <p>{s.title}</p>)}</main>; }`);
    await writeFile(join(root, 'src/Story.tsx'), 'export function Story() { return <p>Story page</p>; }');
    await writeFile(join(root, 'src/Custom.tsx'), 'export function Custom() { return <p>Custom resolved page</p>; }');
    await writeFile(join(root, 'server.ts'), 'throw new Error("Backend must not execute during types");');
    await writeFile(join(root, 'vite.config.mts'), `import auwla from ${JSON.stringify(plugin)};
      export default {
        root: import.meta.dirname, logLevel: 'error',
        resolve: { alias: { '@views': import.meta.dirname + '/src' } },
        optimizeDeps: { include: ['not-installed-optimizer-dependency'] },
        plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' }), {
          name: 'assert-types-only',
          resolveId(id) { if (id === 'custom:view') return import.meta.dirname + '/src/Custom.tsx'; },
          configureServer() { throw new Error('Types must not configure a dev server'); },
          generateBundle() { throw new Error('Types must not emit bundles'); },
        }],
      };`);
    const log = launch(caller, root, ['types', '--config', 'vite.config.mts']);
    await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(0), 30_000);
    expect(log.output()).toContain('project types generated');
    const declaration = join(root, '.auwla/server-functions.d.ts');
    expect(await readFile(declaration, 'utf8')).toContain('getStories');
    expect(await readFile(join(root, '.auwla/routes.d.ts'), 'utf8')).toContain('/stories/:id');
    expect(await readFile(join(root, '.auwla/routes.d.ts'), 'utf8')).toContain('/custom');
    const configTypes = await readFile(join(root, '.auwla/server-config.d.ts'), 'utf8');
    expect(configTypes).toContain('database'); expect(configTypes).toContain('DefinitionState');
    expect(existsSync(join(root, 'dist'))).toBe(false);
    expect(existsSync(join(root, 'node_modules/.vite'))).toBe(false);
    const before = (await stat(declaration)).mtimeMs;
    const repeat = launch(caller, root, ['types']);
    await waitFor(() => expect(child!.exitCode, repeat.output() + repeat.errors()).toBe(0), 30_000);
    expect((await stat(declaration)).mtimeMs).toBe(before);
    await writeFile(join(root, 'src/App.tsx'), 'export function App() { return <h1>No routes or functions</h1>; }');
    await writeFile(join(root, 'server/functions/stories.ts'), 'export {};');
    const removed = launch(caller, root, ['types']);
    await waitFor(() => expect(child!.exitCode, removed.output() + removed.errors()).toBe(0), 30_000);
    expect(existsSync(declaration)).toBe(false);
    expect(existsSync(join(root, '.auwla/routes.d.ts'))).toBe(false);
    await writeFile(join(root, 'vite.config.mts'), 'throw new Error("Type generation config failure");');
    const failed = launch(caller, root, ['types']);
    await waitFor(() => expect(child!.exitCode, failed.output() + failed.errors()).toBe(1), 30_000);
    expect(failed.errors()).toContain('Type generation config failure');
  }, 90_000);

  it('generates Cloudflare types without starting the Worker host', async () => {
    const root = await project('cloudflare');
    await writeFile(join(root, 'server.ts'), 'throw new Error("Worker must not execute during types");');
    await writeFile(join(root, 'src/App.tsx'), 'export function App() { return <main route="/worker">Worker</main>; }');
    const log = launch('node', root, ['types']);
    await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(0), 60_000);
    expect(await readFile(join(root, '.auwla/routes.d.ts'), 'utf8')).toContain('/worker');
    expect(existsSync(join(root, 'dist'))).toBe(false);
  }, 90_000);

  it.each(['node', 'cloudflare'] as const)('streams declared queries and generator functions on %s', async runtime => {
    const root = await project(runtime);
    await mkdir(join(root, 'server/functions'), { recursive: true });
    await writeFile(join(root, 'server/define.ts'), `import { createDefine } from '@auwla/server'; export const define = createDefine();`);
    await writeFile(join(root, 'server/functions/live.ts'), `import { define } from '../define';
      let count = 0;
      export const getCount = define.function({ live: () => ['count'], async get() { return count; } });
      export const increment = define.function({ updates: () => ['count', 'one'], async post() { return ++count; } });
      export const answer = define.function({ async *post() { yield 'a'; yield 'ab'; return 'ignored'; } });`);
    await writeFile(join(root, 'server.ts'), `import { createDefine, serve } from '@auwla/server';
      import { define } from './server/define'; import { App } from './src/App';
      const app = serve({ define }); app.ssr(App); export default app;`);
    const log = launch('node', root, ['dev']);
    const address = await origin(log, runtime);
    const response = await fetch(address + '/_fn/live/getCount', { headers: { 'x-aw-stream': 'live' }, signal: AbortSignal.timeout(20_000) });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const nextValue = async () => {
      for (;;) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary !== -1) {
          const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          if (!frame.startsWith('event: value')) continue;
          return JSON.parse(frame.split('\n')[1]!.slice(6)).value as number;
        }
        const part = await reader.read();
        if (part.done) throw new Error('Unexpected stream end');
        buffer += decoder.decode(part.value, { stream: true });
      }
    };
    try {
      expect(await nextValue()).toBe(0);
      const result = await fetch(address + '/_fn/live/increment', { method: 'POST' });
      expect(await result.json()).toBe(1);
      expect(result.headers.has('x-aw-updates')).toBe(true);
      expect(await nextValue()).toBe(1);
    } finally { await reader.cancel(); }
    const generated = await fetch(address + '/_fn/live/answer', { method: 'POST', headers: { 'x-aw-stream': 'generator' }, signal: AbortSignal.timeout(10_000) });
    const events = await generated.text();
    expect(events).toContain('"value":"a"'); expect(events).toContain('"value":"ab"');
    expect(events).toContain('event: done'); expect(events).not.toContain('ignored');
  }, 120_000);

  it.skipIf(!chrome)('hydrates routed source caches as arrays and reuses them after browser navigation', async () => {
    const root = await project('bun');
    await mkdir(join(root, 'server/functions'), { recursive: true });
    await writeFile(join(root, 'server/define.ts'), `import { createDefine } from '@auwla/server'; export const define = createDefine();`);
    await writeFile(join(root, 'server/functions/items.ts'), `import { define } from '../define';
      export const getExpeditions = define.function({ async get() { return [{ id: 'one', name: 'First' }]; } });`);
    await writeFile(join(root, 'src/App.tsx'), `import { getExpeditions } from '#server-functions';
      export function App() {
        return <main>
          <nav><a data-items route-to="/items">Items</a><a data-other route-to="/other">Other</a></nav>
          <List route="/items" /><p data-other-page route="/other">Other page</p>
        </main>;
      }
      function List() {
        const expeditions = $routed(({ routeState }) => {
          if (routeState.expeditions) return routeState.expeditions;
          const result = getExpeditions();
          routeState.expeditions = result;
          return result;
        });
        return <ul data-items-list>{expeditions.map(e => <li>{e.name}</li>)}</ul>;
      }`);
    const log = launch('node', root, ['dev']);
    const address = await origin(log, 'bun');
    const html = await (await fetch(address + '/items')).text();
    expect(html).toContain('<li>First</li>');
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      const requests: string[] = [];
      page.on('pageerror', error => errors.push(String(error)));
      page.on('request', request => { if (request.url().includes('/_fn/items/getExpeditions')) requests.push(request.url()); });
      await page.goto(address + '/items', { waitUntil: 'networkidle0' });
      expect(await page.$eval('[data-items-list]', element => element.textContent)).toBe('First');
      for (let visit = 0; visit < 2; visit++) {
        await page.click('[data-other]');
        await page.waitForSelector('[data-other-page]');
        await page.click('[data-items]');
        await page.waitForSelector('[data-items-list]');
        expect(await page.$eval('[data-items-list]', element => element.textContent)).toBe('First');
      }
      expect(errors).toEqual([]);
      expect(requests).toEqual([]);
    } finally { await closeBrowser(browser); }
  }, 90_000);

  it.each([['node', 'bun'], ['bun', 'node'], ['node', 'node'], ['bun', 'bun']] as const)(
    'honors configured runtime when launched by %s for %s', async (caller, runtime) => {
      const root = await project(runtime);
      const log = launch(caller, root, ['dev', '--config', 'vite.config.mts', '--port', '0']);
      const address = await origin(log, runtime);
      const response = await fetch(address + '/api/native');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        runtime,
        nativePort: runtime === 'bun' ? Number(new URL(address).port) : null,
        nativeMethod: runtime === 'node' ? 'GET' : null,
      });
    }, 90_000,
  );

  it('uses the same dev command for browser-only projects and discovers their config', async () => {
    const root = await project('browser');
    const log = launch('bun', root, ['dev']);
    const address = await origin(log, 'browser');
    expect(await (await fetch(address)).text()).toContain('<title>CLI fixture</title>');
    expect((await fetch(address + '/src/main.ts')).status).toBe(200);
  }, 90_000);

  it('hands a Bun invocation to Node tooling for real Cloudflare Workers', async () => {
    const root = await project('cloudflare');
    const log = launch('bun', root, ['dev']);
    const address = await origin(log, 'cloudflare');
    expect(await (await fetch(address + '/api/native')).json()).toMatchObject({ runtime: 'cloudflare' });
  }, 120_000);

  it('builds with the same command and forwards build failures', async () => {
    const root = await project('browser');
    const log = launch('bun', root, ['build']);
    await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(0), 30_000);
    expect(await readFile(join(root, 'dist/index.html'), 'utf8')).toContain('CLI fixture');
    await writeFile(join(root, 'vite.config.mts'), 'throw new Error("Deliberate config failure");');
    const failed = launch('bun', root, ['build']);
    await waitFor(() => expect(child!.exitCode, failed.output() + failed.errors()).toBe(1), 30_000);
    expect(failed.errors()).toContain('Deliberate config failure');
  }, 90_000);

  it('answers a mistake in the command with one line and the usage, not a stack', async () => {
    // `--host` crashed with Node's ERR_PARSE_ARGS_UNKNOWN_OPTION and its stack (found installing the
    // packed packages, FINALIZE G1.1).
    const root = await project('browser');
    for (const [caller, args, said] of [
      ['node', ['dev', '--host', '127.0.0.1'], "auwla: Unknown option '--host'."],
      ['bun', ['dev', '--host', '127.0.0.1'], "auwla: Unknown option '--host'."],
      ['node', ['serve'], 'Usage: auwla'],
    ] as const) {
      const log = launch(caller, root, [...args]);
      await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(2), 30_000);
      expect(log.errors()).toContain(said);
      expect(log.errors()).toContain('Usage: auwla [dev|build|start|deploy|types|package|desktop|phone|android|ios|push-keys]');
      expect(log.errors()).not.toMatch(/\n\s+at /);
    }
  }, 90_000);

  it('makes a pair of keys for push messages, as lines of settings', async () => {
    const root = await project('browser');
    const log = launch('node', root, ['push-keys']);
    await waitFor(() => expect(child!.exitCode, log.output() + log.errors()).toBe(0), 30_000);
    // Nothing else is said, so that it can go straight into a file.
    expect(log.output()).toMatch(/^PUSH_PUBLIC_KEY=B[\w-]{86}\r?\nPUSH_PRIVATE_KEY=[\w-]{43}\r?\n$/);
  }, 90_000);
});
