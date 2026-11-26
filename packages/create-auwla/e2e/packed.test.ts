/**
 * Gate 1's test (FINALIZE G1.2): Auwla as someone outside this repository gets it. Every package
 * the starter needs is packed (`bun pm pack`, which writes real versions for `workspace:*`) into a
 * folder outside the repository. `create-auwla` runs from its own tarball, as `npm create auwla`
 * runs it, and the project installs from the tarballs: with npm for a Node server, with Bun for a
 * Bun server. Each is type-checked and built, its built server runs where it is deployed (`dist/`,
 * `package.json` and the lockfile, production dependencies installed), and the page is used in a browser for over a minute (`expectNotesFlow`): rendered on the server, a form
 * adds a note, the other tab gets it through the live read, and still does a minute later. The Node
 * project also runs in development.
 *
 * Installing takes minutes, so this is not part of `bun run test`: run `bun run test:packed` after
 * `bun run build` at the repository root. It needs the network (Vite and TypeScript come from npm),
 * Node, Bun, and a Chromium browser (`AUWLA_CHROME_PATH`). `.github/workflows/packed.yml` runs it on
 * Linux, macOS and Windows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expectNotesFlow, freePort, run, serve, stopAll } from '../tests/support';

const repository = resolve(import.meta.dirname, '../../..');
/** What a full-stack starter installs, directly or through another package, and the starter itself. */
const PACKAGES = ['adapters', 'runtime', 'data', 'router', 'compiler', 'jsx-plus', 'server', 'vite', 'create-auwla'];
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
 * `npm create auwla` from the tarball, then the project's `@auwla/*` dependencies pointed at the
 * tarballs: directly for its own, through `overrides` for those its packages depend on.
 */
async function createStarter(name: string, runtime: 'node' | 'bun'): Promise<string> {
  run(root, 'npm', ['exec', '--yes', `--package=${tarballs['create-auwla']}`, '--', 'create-auwla', name,
    '--template', 'fullstack', '--runtime', runtime, '--no-install', '--no-git']);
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

describe('the packed full-stack starter', () => {
  it('on Node: installed with npm, checked, run in development, then built and run for over a minute', async () => {
    const directory = await createStarter('node-app', 'node');
    run(directory, 'npm', ['install', '--no-audit', '--no-fund'], 600_000);
    run(directory, 'npm', ['run', 'check']);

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
});
