/**
 * The native target's smoke checks, on the desktop: `bun run smoke` in `packages/universal`.
 *
 * Each check runs a Lynx bundle in a windowless Lynxtron window and drives it the way a person
 * would, then compares what the page reports with what it must show:
 *
 * - the counter, the todo list and the travel list (`desktop-smoke.js`), each built from its
 *   fixture with its checks (`<app>-probe.ts`);
 * - the network check (`network-smoke.js`): the web platform's `fetch` against a test server;
 * - Huddle (`huddle-smoke.js`): the full-stack app against its real server, in two windows.
 *
 * This builds every bundle first, each into its own folder under `.auwla/` beside this file (not
 * committed), then runs the checks one after another, and stops at the first that fails.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lynxtronCommandLine } from '../../src/lynxtron.ts';
import { buildNative, bundleLynxPage } from '../../src/native-build.ts';

const SMOKE_FOLDER = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(SMOKE_FOLDER, '..', 'fixtures');
const BUNDLES = join(SMOKE_FOLDER, '.auwla');
const REPOSITORY = join(SMOKE_FOLDER, '..', '..', '..', '..');

/** Lynxtron's command line, which runs a script in Lynxtron's main process. */
const LYNXTRON = lynxtronCommandLine(import.meta.url);

/** The apps checked by `desktop-smoke.js`, each a fixture with a `main.ts`. */
const CLIENT_APPS = ['counter', 'todo', 'places'];

/** Run a command, showing its output; stop everything when it fails. */
function run(what: string, command: string, args: readonly string[]): void {
  console.log(`\n${what}`);
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: SMOKE_FOLDER });
  if (result.status !== 0) {
    console.error(`${what} failed.`);
    process.exit(result.status ?? 1);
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

console.log('\nEvery smoke check passed.');
