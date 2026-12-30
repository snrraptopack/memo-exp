/**
 * The native target's smoke checks, on the desktop: `bun run smoke` in `packages/universal`.
 *
 * Each check runs a Lynx bundle in a windowless Lynxtron window and drives it the way a person
 * would, then compares what the page reports with what it must show:
 *
 * - the counter, the todo list, the travel list and the phone fixture (`desktop-smoke.js`), each built from its
 *   fixture with its checks (`<app>-probe.ts`);
 * - the network check (`network-smoke.js`): the web platform's `fetch` against a test server;
 * - Huddle (`huddle-smoke.js`): the full-stack app against its real server, in two windows;
 * - the two universal starters `auwla-create` writes (`tasks-probe.ts`, `notes-probe.ts`), each
 *   written from the templates as a person gets it, the full-stack one on its own built server.
 *
 * This builds every bundle first, each into its own folder under `.auwla/` beside this file (not
 * committed), then runs the checks one after another, and stops at the first that fails.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProject, type Runtime, type Template } from '../../../create-auwla/src/create.ts';
import { lynxtronCommandLine } from '../../src/desktop/lynxtron.ts';
import { buildNative, bundleLynxPage } from '../../src/build/native-build.ts';

const SMOKE_FOLDER = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(SMOKE_FOLDER, '..', 'fixtures');
const BUNDLES = join(SMOKE_FOLDER, '.auwla');
const REPOSITORY = join(SMOKE_FOLDER, '..', '..', '..', '..');

/** Lynxtron's command line, which runs a script in Lynxtron's main process. */
const LYNXTRON = lynxtronCommandLine(import.meta.url);

/** The apps checked by `desktop-smoke.js`, each a fixture with a `main.ts`. */
const CLIENT_APPS = ['counter', 'todo', 'places', 'phone', 'motion', 'styles', 'form', 'routed', 'plugins', 'core', 'html', 'web'];

/** Auwla's command line (`auwla build`), from the workspace's `@auwla/vite`. */
const AUWLA = join(REPOSITORY, 'packages', 'vite', 'dist', 'cli.js');

/** Where the starters are written, each in a folder named as its app: `tasks`, `notes`. */
const STARTERS = join(BUNDLES, 'starters');

/** How Lynx writes down an error that nothing caught, such as one in a listener. */
const UNCAUGHT = /\bexception: .+/;

/**
 * Run a command and show its output. What it ended with: 0 when all is well. An error that nothing caught fails it too:
 * the page goes on after one, so what the check looks at may still be right.
 */
function outcomeOf(what: string, command: string, args: readonly string[]): number {
  console.log(`\n${what}`);
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, cwd: SMOKE_FOLDER });
  process.stdout.write(stdout);
  process.stderr.write(stderr);

  const uncaught = UNCAUGHT.exec(stdout + stderr)?.[0];
  if (uncaught !== undefined) {
    console.error(`An error that nothing caught: ${uncaught}`);
  }
  if (status !== 0 || uncaught !== undefined) {
    console.error(`${what} failed.`);
    return status || 1;
  }
  return 0;
}

/** Run a command, showing its output; stop everything when it fails. */
function run(what: string, command: string, args: readonly string[]): void {
  const status = outcomeOf(what, command, args);
  if (status !== 0) {
    process.exit(status);
  }
}

// The bundles. Each app's carries its checks, which its page runs when the host asks.
for (const name of CLIENT_APPS) {
  await buildNative({
    root: join(FIXTURES, name),
    clientEntry: 'main.ts',
    name,
    outDir: join(BUNDLES, name),
    checks: join(SMOKE_FOLDER, `${name}-probe.ts`),
  });
}

// Huddle's server is its web build's (`vite build`, which also makes its own Lynx bundle, without
// checks). The bundle checked here is built again with the checks.
run('Building Huddle with Vite', process.execPath, [
  join(REPOSITORY, 'packages', 'vite', 'dist', 'cli.js'),
  'build',
  '--config',
  join(FIXTURES, 'huddle', 'vite.config.ts'),
]);
await buildNative({
  root: join(FIXTURES, 'huddle'),
  clientEntry: 'main.ts',
  server: { entry: 'server.ts', folder: 'server' },
  name: 'huddle',
  outDir: join(BUNDLES, 'huddle'),
  checks: join(SMOKE_FOLDER, 'huddle-probe.ts'),
});

// The network check's page: no app, only the web platform (`network-page.ts`).
await bundleLynxPage({
  work: join(BUNDLES, 'network-page'),
  entry: join(SMOKE_FOLDER, 'network-page.ts'),
  name: 'network',
  outDir: join(BUNDLES, 'network'),
});

/**
 * Write one of `auwla-create`'s starters into `STARTERS/<name>`, as a person gets it. Its
 * `@auwla/*` packages resolve to this workspace's, so the versions it pins don't matter here.
 */
async function writeStarter(name: string, template: Template, runtime: Runtime): Promise<string> {
  const directory = join(STARTERS, name);
  rmSync(directory, { recursive: true, force: true });

  const versions: Record<string, string> = {};
  const packages = join(REPOSITORY, 'packages');
  for (const folder of readdirSync(packages)) {
    try {
      const manifest = JSON.parse(readFileSync(join(packages, folder, 'package.json'), 'utf8')) as { name: string; version: string };
      versions[manifest.name] = manifest.version;
    } catch {
      // Not a package.
    }
  }

  await createProject(join(packages, 'create-auwla', 'templates'), { directory, template, runtime, packageManager: 'npm', versions });
  return directory;
}

/** A port nothing listens on yet, for the full-stack starter's server. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  const address = server.address();
  await new Promise((closed) => server.close(closed));
  if (address === null || typeof address === 'string') {
    throw new Error('No free port.');
  }
  return address.port;
}

// The universal starter: no server, so its bundle is all it needs.
const tasks = await writeStarter('tasks', 'universal', 'node');
await buildNative({
  root: tasks,
  clientEntry: 'src/main.ts',
  name: 'tasks',
  outDir: join(BUNDLES, 'tasks'),
  checks: join(SMOKE_FOLDER, 'tasks-probe.ts'),
});

// The universal full-stack starter: `auwla build` makes its server (and its own bundle, without
// checks); the bundle checked here is built again with the checks.
const notes = await writeStarter('notes', 'universal-fullstack', 'node');
run('Building the universal full-stack starter', process.execPath, [AUWLA, 'build', '--root', notes]);
await buildNative({
  root: notes,
  clientEntry: 'src/main.ts',
  server: { entry: 'server.ts', folder: 'server' },
  name: 'notes',
  outDir: join(BUNDLES, 'notes'),
  checks: join(SMOKE_FOLDER, 'notes-probe.ts'),
});

// The checks.
for (const name of CLIENT_APPS) {
  run(`Checking ${name} on the desktop`, process.execPath, [
    LYNXTRON,
    join(SMOKE_FOLDER, 'desktop-smoke.js'),
    '--app',
    name,
    '--bundle',
    join(BUNDLES, name, `${name}.bundle`),
  ]);
}
run('Checking the network', process.execPath, [LYNXTRON, join(SMOKE_FOLDER, 'network-smoke.js'), '--bundle', join(BUNDLES, 'network', 'network.bundle')]);
run('Checking Huddle', process.execPath, [LYNXTRON, join(SMOKE_FOLDER, 'huddle-smoke.js'), '--bundle', join(BUNDLES, 'huddle', 'huddle.bundle')]);

run('Checking the universal starter on the desktop', process.execPath, [
  LYNXTRON,
  join(SMOKE_FOLDER, 'desktop-smoke.js'),
  '--app',
  'tasks',
  '--bundle',
  join(BUNDLES, 'tasks', 'tasks.bundle'),
]);

// The full-stack starter's own built server, started as `npm run start` starts it, on a free port.
const port = await freePort();
const notesServer = spawn(process.execPath, [join(notes, 'dist', 'server.js')], {
  cwd: notes,
  env: { ...process.env, PORT: String(port) },
  stdio: 'inherit',
});
const origin = `http://127.0.0.1:${port}`;
for (let attempt = 0; ; attempt++) {
  if (await fetch(origin).then((response) => response.ok, () => false)) {
    break;
  }
  if (attempt === 100 || notesServer.exitCode !== null) {
    notesServer.kill();
    console.error(`The universal full-stack starter's server did not answer at ${origin}.`);
    process.exit(1);
  }
  await new Promise((wait) => setTimeout(wait, 200));
}
// Not `run`, which ends the process on a failure: the server must be stopped either way.
const notesOutcome = outcomeOf('Checking the universal full-stack starter on the desktop', process.execPath, [
  LYNXTRON,
  join(SMOKE_FOLDER, 'desktop-smoke.js'),
  '--app',
  'notes',
  '--bundle',
  join(BUNDLES, 'notes', 'notes.bundle'),
  '--server',
  origin,
]);
notesServer.kill();
if (notesOutcome !== 0) {
  process.exit(notesOutcome);
}

console.log('\nEvery smoke check passed.');
