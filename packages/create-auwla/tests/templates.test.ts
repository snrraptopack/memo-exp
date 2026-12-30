/**
 * Each template as a person gets it: generated, type-checked by its own `check` steps, built, and
 * run, with the browser doing what the starter's page invites (`expectNotesFlow`). The projects
 * are written inside this package, so the workspace's packages resolve without installing. Their
 * built servers import the framework as an installed project's do, and find it here through the
 * workspace; deploying one, with its install, is tested by `e2e/packed.test.ts`, which installs
 * the starter from packed tarballs. That gate also runs the Cloudflare starter with its own
 * Cloudflare Vite plugin v2, while this workspace still tests projects using v1. Slow: about a minute here.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createProject, type Runtime, type Template } from '../src/create';
import { expectNotesFlow, expectTasksFlow, expectUniversalNotesFlow, freePort, run, serve, stopAll } from './support';

const repository = resolve(import.meta.dirname, '../../..');
const out = resolve(import.meta.dirname, 'out');
const cli = join(repository, 'packages/vite/dist/cli.js');
const tsc = join(repository, 'node_modules/typescript/bin/tsc');
const versions = JSON.parse(await readFile(resolve(import.meta.dirname, '../dist/versions.json'), 'utf8')) as Record<string, string>;
afterAll(() => {
  stopAll();
});

async function generate(name: string, template: Template, runtime: Runtime): Promise<string> {
  const directory = join(out, `e2e-${name}`);
  await rm(directory, { recursive: true, force: true });
  await createProject(resolve(import.meta.dirname, '../templates'), { directory, template, runtime, packageManager: 'npm', versions });
  return directory;
}

/** The template's `check` script, with the type generators it runs or tells the person to run. */
function check(cwd: string, template: Template): void {
  if (template === 'fullstack' || template === 'universal-fullstack') run(cwd, 'node', [cli, 'types']);
  run(cwd, 'node', [tsc, '--runExternalCode', '--pretty', 'false']);
}

describe('templates', () => {
  it('browser: checks and builds to static files', async () => {
    const directory = await generate('browser', 'browser', 'node');
    check(directory, 'browser');
    run(directory, 'node', [cli, 'build']);
    expect(existsSync(join(directory, 'dist/index.html'))).toBe(true);
    expect((await readdir(join(directory, 'dist/assets'))).some(file => file.endsWith('.js'))).toBe(true);
  }, 600_000);

  it('full-stack on Node: checks, runs in development, and runs built', async () => {
    const directory = await generate('node', 'fullstack', 'node');
    check(directory, 'fullstack');
    const port = await freePort();
    const development = await serve(directory, 'node', [cli, 'dev', '--port', String(port)], port);
    await expectNotesFlow(development);
    development.stop();

    run(directory, 'node', [cli, 'build']);
    await expectNotesFlow(await serve(directory, 'node', ['dist/server.js'], await freePort()));
  }, 600_000);

  it('full-stack on Bun: checks and runs built', async () => {
    const directory = await generate('bun', 'fullstack', 'bun');
    check(directory, 'fullstack');
    run(directory, 'node', [cli, 'build']);
    await expectNotesFlow(await serve(directory, 'bun', ['dist/server.js'], await freePort()));
  }, 600_000);

  // The universal starters also build the native app. Their desktop runs are the universal
  // package's smoke checks (`packages/universal/tests/smoke`).
  it('universal: checks, builds the web and native apps, and runs in a browser', async () => {
    const directory = await generate('universal', 'universal', 'node');
    check(directory, 'universal');
    run(directory, 'node', [cli, 'build']);
    expect(existsSync(join(directory, 'dist/index.html'))).toBe(true);
    expect(existsSync(join(directory, 'dist/native/app.bundle'))).toBe(true);

    const port = await freePort();
    await expectTasksFlow(await serve(directory, 'node', [cli, 'start', '--port', String(port)], port), 'e2e-universal');
  }, 600_000);

  it.each(['node', 'bun'] as const)('universal full-stack on %s: checks, builds the web and native apps, and runs built', async (runtime) => {
    const directory = await generate(`universal-${runtime}`, 'universal-fullstack', runtime);
    check(directory, 'universal-fullstack');
    run(directory, 'node', [cli, 'build']);
    expect(existsSync(join(directory, 'dist/native/app.bundle'))).toBe(true);
    await expectUniversalNotesFlow(await serve(directory, runtime, ['dist/server.js'], await freePort()));
  }, 600_000);
});
