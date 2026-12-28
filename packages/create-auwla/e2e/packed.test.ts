/**
 * Gate 1's test (FINALIZE G1.2): Auwla as someone outside this repository gets it. Every package
 * the starter needs is packed (`bun pm pack`, which writes real versions for `workspace:*`) into a
 * folder outside the repository. `auwla-create` runs from its own tarball, as `npx auwla-create`
 * runs it, and the project installs from the tarballs: with npm for a Node server, with Bun for a
 * Bun server. Each is type-checked and built, its built server runs where it is deployed (`dist/`,
 * `package.json` and the lockfile, production dependencies installed), and the page is used in a browser for over a minute (`expectNotesFlow`): rendered on the server, a form
 * adds a note, the other tab gets it through the live read, and still does a minute later. The Node
 * project also runs in development, and the editor extension is used in it (G1.4,
 * `expectEditorWorks`), so `bun run build` must have built `packages/editor-vscode` too.
 *
 * The universal full-stack starter installs the same way, with `@auwla/universal` from its tarball:
 * it is checked through that package's `.auwla` mapper, built for the web and natively
 * (`dist/native/app.bundle`), and its deployed server used in a browser
 * (`expectUniversalNotesFlow`). Its desktop runs are `packages/universal`'s smoke checks.
 *
 * Installing takes minutes, so this is not part of `bun run test`: run `bun run test:packed` after
 * `bun run build` at the repository root. It needs the network (Vite and TypeScript come from npm),
 * Node, Bun, and a Chromium browser (`AUWLA_CHROME_PATH`). `.github/workflows/packed.yml` runs it on
 * Linux, macOS and Windows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Template } from '../src/create';
import { expectNotesFlow, expectUniversalNotesFlow, freePort, run, serve, stopAll } from '../tests/support';

const repository = resolve(import.meta.dirname, '../../..');
/** What a full-stack starter installs, directly or through another package, and the starter itself. */
const PACKAGES = ['adapters', 'runtime', 'events', 'data', 'router', 'compiler', 'jsx-plus', 'server', 'vite', 'devtools', 'universal', 'create-auwla'];
/** Over a minute: past the live connection's heartbeats and any idle timeout on the way. */
const STAY_OPEN = 65_000;

let root = '';
/** Each package's tarball, by package name, as a `file:` dependency. */
const tarballs: Record<string, string> = {};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'auwla-packed-'));
  const destination = join(root, 'tarballs');
  for (const folder of PACKAGES) {
    const directory = join(repository, 'packages', folder);
    if (!existsSync(join(directory, 'dist'))) throw new Error(`packages/${folder} has no dist/: run \`bun run build\` at the repository root first.`);
    const { name, version } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as { name: string; version: string };
    run(directory, 'bun', ['pm', 'pack', '--destination', destination, '--quiet']);
    const file = join(destination, `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`);
    if (!existsSync(file)) throw new Error(`bun pm pack wrote no ${file}`);
    tarballs[name] = `file:${file.replaceAll('\\', '/')}`;
  }
}, 600_000);

// Four installed projects to delete: well past the default five seconds on a slow disk.
afterAll(async () => {
  stopAll();
  if (root !== '') await rm(root, { recursive: true, force: true });
}, 120_000);

/**
 * `npx auwla-create` from the tarball, then the project's `@auwla/*` dependencies pointed at the
 * tarballs: directly for its own, through `overrides` for those its packages depend on.
 */
async function createStarter(name: string, runtime: 'node' | 'bun' | 'cloudflare', template: Template = 'fullstack'): Promise<string> {
  run(root, 'npm', ['exec', '--yes', `--package=${tarballs['auwla-create']}`, '--', 'auwla-create', name,
    '--template', template, '--runtime', runtime, '--no-install', '--no-git']);
  const directory = join(root, name);
  const manifestPath = join(directory, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, Record<string, string>>;
  for (const field of ['dependencies', 'devDependencies']) {
    for (const dependency of Object.keys(manifest[field] ?? {})) {
      if (dependency.startsWith('@auwla/')) manifest[field]![dependency] = tarballs[dependency]!;
    }
  }
  manifest.overrides = Object.fromEntries(Object.entries(tarballs).filter(([dependency]) => dependency.startsWith('@auwla/')));
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return directory;
}

/**
 * The built app as the READMEs deploy it: `dist/`, `package.json` and the lockfile in a folder of
 * their own, with only the production dependencies installed at the locked versions. The server
 * build leaves packages as imports (only the host adapters are bundled), so they must be installed
 * where it runs. The folder sits beside the project, so the lockfile's relative tarball paths hold.
 */
async function deploy(directory: string, manager: 'npm' | 'bun'): Promise<string> {
  const copy = join(root, `${directory.split(/[\\/]/).at(-1)}-deployed`);
  const lockfile = manager === 'npm' ? 'package-lock.json' : 'bun.lock';
  await cp(join(directory, 'dist'), join(copy, 'dist'), { recursive: true });
  for (const file of ['package.json', lockfile]) await cp(join(directory, file), join(copy, file));
  run(copy, manager, manager === 'npm'
    ? ['ci', '--omit=dev', '--no-audit', '--no-fund']
    : ['install', '--production', '--frozen-lockfile'], 600_000);
  return copy;
}

/** A JSON-RPC client over the content-mapper protocol's framed stdio, as TypeScript speaks it. */
function mapperClient(child: ChildProcess) {
  let buffer = Buffer.alloc(0);
  let next = 0;
  const pending = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  child.stdout!.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())![1]);
      if (buffer.length < headerEnd + 4 + length) return;
      const message = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString());
      buffer = buffer.subarray(headerEnd + 4 + length);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  return <T>(method: string, params: unknown) => new Promise<T>((resolve, reject) => {
    const id = ++next;
    pending.set(id, message => message.error ? reject(new Error(message.error.message)) : resolve(message.result as T));
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    child.stdin!.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  });
}

/**
 * G1.4: the editor extension in a project that isn't this repository. The built extension, copied
 * on its own outside the repository as a VSIX installs it, is activated with the project as the
 * open folder (`editor-host.cjs` supplies the editor API). It must register the `.auwla` mapper
 * the project installed, and that mapper, started as TypeScript starts it (the registration's
 * command, in its folder), must read the starter's page without a problem.
 */
async function expectEditorWorks(project: string): Promise<void> {
  const installed = join(root, 'editor-extension');
  await cp(join(repository, 'packages/editor-vscode/dist'), join(installed, 'dist'), { recursive: true });
  const host = spawnSync('node', [join(import.meta.dirname, 'editor-host.cjs'), join(installed, 'dist/extension.cjs'), project], { encoding: 'utf8' });
  expect(host.status, host.stderr).toBe(0);
  const registrations = JSON.parse(host.stdout) as { contributions: { extensions: string[]; inferredProjectContribution: { manifest: { exec: string[]; cwd: { fsPath: string } } } }[] }[];
  expect(registrations).toHaveLength(1);
  const [contribution] = registrations[0]!.contributions;
  expect(contribution!.extensions).toEqual(['.auwla']);
  const { manifest } = contribution!.inferredProjectContribution;
  expect(realpathSync.native(manifest.cwd.fsPath)).toBe(realpathSync.native(join(project, 'node_modules/@auwla/jsx-plus')));

  const mapper = spawn(manifest.exec[0]!, manifest.exec.slice(1), { cwd: manifest.cwd.fsPath, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let errors = '';
  mapper.stderr!.on('data', chunk => { errors += chunk; });
  try {
    const request = mapperClient(mapper);
    expect(await request<{ positionEncoding: string }>('initialize', { positionEncodings: ['utf-16'] })).toMatchObject({ positionEncoding: 'utf-16' });
    expect(await request('openProject', { projectHandle: 'starter', configFileName: join(project, 'tsconfig.json'), compilerOptions: {} })).toEqual({ optionDiagnostics: [] });
    const page = join(project, 'src/App.auwla');
    const result = await request<{ text: string; diagnostics?: unknown[] }>('transform', { projectHandle: 'starter', fileName: page, content: await readFile(page, 'utf8') });
    expect(result.text, errors).toContain('getNotes');
    expect(result.diagnostics ?? [], errors).toEqual([]);
  } finally {
    mapper.kill();
  }
}

describe('the packed full-stack starter', () => {
  it('on Node: installed with npm, checked, edited, run in development, then built and run for over a minute', async () => {
    const directory = await createStarter('node-app', 'node');
    run(directory, 'npm', ['install', '--no-audit', '--no-fund'], 600_000);
    run(directory, 'npm', ['run', 'check']);
    await expectEditorWorks(directory);

    const port = await freePort();
    const development = await serve(directory, 'npm', ['run', 'dev', '--', '--port', String(port)], port);
    await expectNotesFlow(development);
    development.stop();

    run(directory, 'npm', ['run', 'build']);
    expect(existsSync(join(directory, 'dist/server.js'))).toBe(true);
    const built = await serve(await deploy(directory, 'npm'), 'node', ['dist/server.js'], await freePort());
    await expectNotesFlow(built, { stayOpen: STAY_OPEN });
    built.stop();
  }, 900_000);

  it('on Bun: installed with Bun, checked, then built and run for over a minute', async () => {
    const directory = await createStarter('bun-app', 'bun');
    run(directory, 'bun', ['install'], 600_000);
    run(directory, 'bun', ['run', 'check']);
    run(directory, 'bun', ['run', 'build']);
    const built = await serve(await deploy(directory, 'bun'), 'bun', ['dist/server.js'], await freePort());
    await expectNotesFlow(built, { stayOpen: STAY_OPEN });
    built.stop();
  }, 900_000);

  it('on Cloudflare: builds cf output from a fresh install and serves it in workerd', async () => {
    const directory = await createStarter('cloudflare-app', 'cloudflare');
    run(directory, 'bun', ['install'], 600_000);
    run(directory, 'bun', ['run', 'cf-typegen']);
    run(directory, 'bun', ['run', 'check']);

    const devPort = await freePort();
    const development = await serve(directory, 'bun', ['run', 'dev', '--port', String(devPort)], devPort);
    const page = await fetch(development.origin);
    expect(page.ok).toBe(true);
    expect(await page.text()).toContain('This page was rendered on the server.');
    development.stop();

    run(directory, 'bun', ['run', 'build']);
    expect(existsSync(join(directory, '.cloudflare/output/v1/config.json'))).toBe(true);
    run(directory, 'bun', ['x', '--no-install', 'cf', 'deploy', '--prebuilt', '--dry-run']);
    const port = await freePort();
    const built = await serve(directory, 'bun', ['run', 'start', '--port', String(port)], port);
    await expectNotesFlow(built);
    built.stop();
  }, 900_000);
});

describe('the packed universal starter', () => {
  // `@auwla/universal` runs from `node_modules` here, as built JavaScript: its `.auwla` mapper for
  // `npm run check`, and the native build `npm run build` runs after the web build.
  it('full-stack on Node: installed with npm, checked, built for the web and natively, then run built', async () => {
    const directory = await createStarter('universal-app', 'node', 'universal-fullstack');
    run(directory, 'npm', ['install', '--no-audit', '--no-fund'], 600_000);
    run(directory, 'npm', ['run', 'check']);
    run(directory, 'npm', ['run', 'build']);
    expect(existsSync(join(directory, 'dist/server.js'))).toBe(true);
    expect(existsSync(join(directory, 'dist/native/app.bundle'))).toBe(true);

    const built = await serve(await deploy(directory, 'npm'), 'node', ['dist/server.js'], await freePort());
    await expectUniversalNotesFlow(built);
    built.stop();
  }, 900_000);
});
