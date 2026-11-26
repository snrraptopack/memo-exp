/**
 * Each template as a person gets it: generated, type-checked by its own `check` steps, built, and
 * run, with the browser doing what the starter's page invites (`expectNotesFlow`). The projects
 * are written inside this package, so the workspace's packages resolve without installing. Their
 * built servers import the framework as an installed project's do, and find it here through the
 * workspace; deploying one, with its install, is tested by `e2e/packed.test.ts`, which installs
 * the starter from packed tarballs. Slow: about a minute here.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createProject, type Runtime, type Template } from '../src/create';
import { expectNotesFlow, freePort, run, serve, stopAll } from './support';

const repository = resolve(import.meta.dirname, '../../..');
const out = resolve(import.meta.dirname, 'out');
const cli = join(repository, 'packages/vite/dist/cli.js');
const tsc = join(repository, 'node_modules/typescript/bin/tsc');
const wrangler = join(repository, 'node_modules/wrangler/bin/wrangler.js');
const vite = join(repository, 'node_modules/vite/bin/vite.js');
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
function check(cwd: string, template: Template, runtime: Runtime): void {
  if (template === 'fullstack' && runtime === 'cloudflare') run(cwd, 'node', [wrangler, 'types']);
  if (template === 'fullstack') run(cwd, 'node', [cli, 'types']);
  run(cwd, 'node', [tsc, '--runExternalCode', '--pretty', 'false']);
}

describe('templates', () => {
  it('browser: checks and builds to static files', async () => {
    const directory = await generate('browser', 'browser', 'node');
    check(directory, 'browser', 'node');
    run(directory, 'node', [cli, 'build']);
    expect(existsSync(join(directory, 'dist/index.html'))).toBe(true);
    expect((await readdir(join(directory, 'dist/assets'))).some(file => file.endsWith('.js'))).toBe(true);
  }, 600_000);

  it('full-stack on Node: checks, runs in development, and runs built', async () => {
    const directory = await generate('node', 'fullstack', 'node');
    check(directory, 'fullstack', 'node');
    const port = await freePort();
    const development = await serve(directory, 'node', [cli, 'dev', '--port', String(port)], port);
    await expectNotesFlow(development);
    development.stop();

    run(directory, 'node', [cli, 'build']);
    await expectNotesFlow(await serve(directory, 'node', ['dist/server.js'], await freePort()));
  }, 600_000);

  it('full-stack on Bun: checks and runs built', async () => {
    const directory = await generate('bun', 'fullstack', 'bun');
    check(directory, 'fullstack', 'bun');
    run(directory, 'node', [cli, 'build']);
    await expectNotesFlow(await serve(directory, 'bun', ['dist/server.js'], await freePort()));
  }, 600_000);

  it('full-stack on Cloudflare: checks with typed bindings, builds a deployable Worker and runs it in workerd', async () => {
    const directory = await generate('cloudflare', 'fullstack', 'cloudflare');
    check(directory, 'fullstack', 'cloudflare');
    run(directory, 'node', [cli, 'build']);
    const config = JSON.parse(await readFile(join(directory, 'dist/ssr/wrangler.json'), 'utf8'));
    // Each binding and flag once, or `wrangler deploy` refuses the config.
    expect(config.kv_namespaces).toEqual([{ binding: 'NOTES' }]);
    expect(config.compatibility_flags).toEqual(['nodejs_compat']);
    expect(config.assets).toMatchObject({ binding: 'ASSETS', run_worker_first: true });
    const port = await freePort();
    await expectNotesFlow(await serve(directory, 'node', [vite, 'preview', '--port', String(port), '--strictPort'], port));
  }, 600_000);
});
