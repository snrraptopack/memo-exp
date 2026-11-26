/**
 * Each template as a person gets it: generated, type-checked by its own `check` steps, built, and
 * run, with the browser doing what the starter's page invites: add a note, see it in a second tab
 * through the live read, and have an empty one refused. The projects are written inside this
 * package, so the workspace's packages resolve without installing; a built Bun or Node server runs
 * from a copy of `dist/` outside the repository, as it is deployed. Slow: minutes, not seconds.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';
import { createProject, type Runtime, type Template } from '../src/create';

const repository = resolve(import.meta.dirname, '../../..');
const out = resolve(import.meta.dirname, 'out');
const cli = join(repository, 'packages/vite/dist/cli.js');
const tsc = join(repository, 'node_modules/typescript/bin/tsc');
const wrangler = join(repository, 'node_modules/wrangler/bin/wrangler.js');
const vite = join(repository, 'node_modules/vite/bin/vite.js');
const versions = JSON.parse(await readFile(resolve(import.meta.dirname, '../dist/versions.json'), 'utf8')) as Record<string, string>;
const environment = { ...process.env, WRANGLER_SEND_METRICS: 'false', NODE_ENV: undefined };
const running: ChildProcess[] = [];
const copies: string[] = [];

afterAll(async () => {
  for (const child of running) stop(child);
  for (const copy of copies) await rm(copy, { recursive: true, force: true });
});

async function generate(name: string, template: Template, runtime: Runtime): Promise<string> {
  const directory = join(out, `e2e-${name}`);
  await rm(directory, { recursive: true, force: true });
  await createProject(resolve(import.meta.dirname, '../templates'), { directory, template, runtime, packageManager: 'npm', versions });
  return directory;
}

/** Runs a command to completion in the project; it must succeed. */
function run(cwd: string, command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: environment, timeout: 300_000 });
  const output = `${result.stdout}${result.stderr}`;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status}):\n${output}`);
  return output;
}

/** The template's `check` script, with the type generators it runs or tells the person to run. */
function check(cwd: string, template: Template, runtime: Runtime): void {
  if (template === 'fullstack' && runtime === 'cloudflare') run(cwd, 'node', [wrangler, 'types']);
  if (template === 'fullstack') run(cwd, 'node', [cli, 'types']);
  run(cwd, 'node', [tsc, '--runExternalCode', '--pretty', 'false']);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
  const { port } = server.address() as { port: number };
  await new Promise(closed => server.close(closed));
  return port;
}

/** Starts a server and waits until its page answers. */
async function serve(cwd: string, command: string, args: readonly string[], port: number): Promise<string> {
  const child = spawn(command, args, { cwd, env: { ...environment, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  running.push(child);
  let output = '';
  child.stdout!.on('data', chunk => { output += chunk; });
  child.stderr!.on('data', chunk => { output += chunk; });
  const origin = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 240; attempt++) {
    if (child.exitCode !== null) throw new Error(`${command} exited:\n${output}`);
    if (await fetch(origin).then(response => response.ok, () => false)) return origin;
    await Bun.sleep(250);
  }
  throw new Error(`${command} never answered:\n${output}`);
}

/** Ends a server and what it started (workerd, a Bun child), by its process id. */
function stop(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill();
}

/** The starter's page, as a person uses it, in two tabs. */
async function expectNotesFlow(origin: string): Promise<void> {
  const html = (await (await fetch(origin)).text()).replace(/<!--[^>]*-->/g, '');
  expect(html).toContain('This page was rendered on the server.');
  expect(html).toContain('No notes yet.');

  const browser = await puppeteer.launch({ executablePath: browserExecutable()!, headless: true, protocolTimeout: 30_000 });
  const errors: string[] = [];
  const open = async () => {
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    // The refused empty note is a 400 the browser logs; anything else is a failure.
    page.on('console', message => { if (message.type() === 'error' && !message.text().includes('status of 400')) errors.push(message.text()); });
    await page.goto(origin, { waitUntil: 'load' });
    return page;
  };
  try {
    const writer = await open();
    const reader = await open();
    // A tab behind another doesn't render, and Puppeteer's click waits for the element to render.
    await writer.bringToFront();
    const field = 'input[aria-label="New note"]';
    await writer.waitForFunction(() => document.querySelector('main') !== null);
    await Bun.sleep(1_000);
    await writer.type(field, 'First note');
    await writer.click('button[type="submit"]');
    const shown = (page: typeof writer) => page.waitForFunction(
      () => [...document.querySelectorAll('li')].some(item => item.textContent === 'First note'), { timeout: 15_000, polling: 100 });
    await shown(writer);
    await shown(reader);
    expect(await writer.$eval(field, input => (input as HTMLInputElement).value)).toBe('');

    await writer.click('button[type="submit"]');
    await writer.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent === 'Write something first.', { timeout: 15_000, polling: 100 });
    expect(errors).toEqual([]);
  } finally {
    await closeBrowser(browser);
  }
}

/** A copy of the built `dist/` outside the repository, where no `node_modules` can be found. */
async function deployed(directory: string): Promise<string> {
  const copy = await mkdtemp(join(tmpdir(), 'auwla-deployed-'));
  copies.push(copy);
  await cp(join(directory, 'dist'), copy, { recursive: true });
  return copy;
}

describe('templates', () => {
  it('browser: checks and builds to static files', async () => {
    const directory = await generate('browser', 'browser', 'node');
    check(directory, 'browser', 'node');
    run(directory, 'node', [cli, 'build']);
    expect(existsSync(join(directory, 'dist/index.html'))).toBe(true);
    expect((await readdir(join(directory, 'dist/assets'))).some(file => file.endsWith('.js'))).toBe(true);
  }, 600_000);

  it('full-stack on Node: checks, runs in development, and runs built from dist/ alone', async () => {
    const directory = await generate('node', 'fullstack', 'node');
    check(directory, 'fullstack', 'node');
    const port = await freePort();
    await expectNotesFlow(await serve(directory, 'node', [cli, 'dev', '--port', String(port)], port));
    stop(running.pop()!);

    run(directory, 'node', [cli, 'build']);
    const copy = await deployed(directory);
    await expectNotesFlow(await serve(copy, 'node', ['server.js'], await freePort()));
  }, 600_000);

  it('full-stack on Bun: checks and runs built from dist/ alone', async () => {
    const directory = await generate('bun', 'fullstack', 'bun');
    check(directory, 'fullstack', 'bun');
    run(directory, 'node', [cli, 'build']);
    const copy = await deployed(directory);
    await expectNotesFlow(await serve(copy, 'bun', ['server.js'], await freePort()));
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
