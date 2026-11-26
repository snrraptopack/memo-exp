/**
 * Live reads on a built server, Node and Bun, as a browser sees them through a proxy (FINALIZE L2):
 * a read left idle for two minutes stays on one connection, a proxy that answers 502 for a while is
 * recovered from, and so is a restart of the server.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import puppeteer, { type Page } from 'puppeteer-core';
import { afterEach, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import memoizedDom from '../src';
import { closeBrowser } from '../../../test-support/browser';
import { waitFor } from '../../../test-support/helpers';

const chrome = [process.env.MMD_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path));

const IDLE_MILLISECONDS = 125_000;

let fixture: string | undefined;
const running = new Set<ChildProcess>();

afterEach(async () => {
  for (const child of running) await stop(child);
  if (fixture) await rm(fixture, { recursive: true, force: true });
  fixture = undefined;
});

async function stop(child: ChildProcess): Promise<void> {
  running.delete(child);
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(done => child.once('exit', () => done()));
  child.kill();
  await exited;
}

/** A page that shows a live count, and the functions that read and change it. */
async function project(): Promise<string> {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'built-live-'));
  await mkdir(join(fixture, 'src'));
  await mkdir(join(fixture, 'server/functions'), { recursive: true });
  await writeFile(join(fixture, 'index.html'), '<!doctype html><html><head><title>Built live</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
  await writeFile(join(fixture, 'src/main.ts'), `import { mount } from '@memoized-dom/runtime'; import { App } from './App'; mount('root', App);`);
  await writeFile(join(fixture, 'src/App.tsx'), `import { getCount } from '#server-functions';
export function App() {
  const count = getCount();
  return <main><p data-count>{count}</p><p data-state>{$track(count).error !== null ? 'failing' : $track(count).streaming ? 'live' : 'waiting'}</p></main>;
}`);
  await writeFile(join(fixture, 'server/define.ts'), `import { createDefine } from '@memoized-dom/server'; export const define = createDefine();`);
  await writeFile(join(fixture, 'server/functions/count.ts'), `import { define } from '../define';
let count = 0;
export const getCount = define.function({ live: () => ['count'], async get() { return count; } });
export const increment = define.function({ updates: () => ['count'], async post() { return ++count; } });`);
  await writeFile(join(fixture, 'server.ts'), `import { serve } from '@memoized-dom/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define, trustProxy: true }); app.ssr(App); export default app;`);
  return fixture;
}

/** A port nothing listens on, so the server can be started on it again after a restart. */
function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port!;
  probe.stop(true);
  return port;
}

async function start(runtime: 'node' | 'bun', root: string, port: number): Promise<{ child: ChildProcess; log: () => string }> {
  const child = spawn(runtime, [join(root, 'dist/server.js')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PORT: String(port) },
  });
  running.add(child);
  let log = '';
  child.stdout!.on('data', chunk => { log += chunk.toString(); });
  child.stderr!.on('data', chunk => { log += chunk.toString(); });
  await waitFor(async () => expect((await fetch(`http://127.0.0.1:${port}/`).catch(() => undefined))?.status, log).toBe(200), 20_000);
  return { child, log: () => log };
}

/**
 * A proxy in front of the server, as a host has: it says which host the browser asked for, and can
 * answer 502 and cut the streams going through it. It counts the live streams it opened.
 */
function proxy(upstream: string) {
  const state = { failing: false, streams: 0 };
  const open = new Set<() => void>();
  const badGateway = () => new Response('Bad gateway', { status: 502 });
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      if (state.failing) return badGateway();
      const url = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set('x-forwarded-host', url.host);
      headers.set('x-forwarded-proto', 'http');
      const response = await fetch(upstream + url.pathname + url.search, {
        method: request.method, headers, redirect: 'manual', signal: request.signal,
        ...(request.body === null ? {} : { body: request.body, duplex: 'half' }),
      } as RequestInit).catch(() => undefined);
      // The server is down, or restarting.
      if (response === undefined) return badGateway();
      if (!response.headers.get('content-type')?.includes('text/event-stream')) return response;
      state.streams++;
      // Passed on through a stream the proxy can end, as one does when its upstream goes away.
      const reader = response.body!.getReader();
      let end = () => {};
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          let ended = false;
          end = () => {
            if (ended) return;
            ended = true;
            open.delete(end);
            controller.close();
            void reader.cancel().catch(() => {});
          };
          open.add(end);
        },
        async pull(controller) {
          const next = await reader.read().catch(() => ({ done: true as const, value: undefined }));
          if (!open.has(end)) return;
          if (next.done) end();
          else controller.enqueue(next.value);
        },
        cancel() { end(); },
      }, { highWaterMark: 0 });
      return new Response(body, { status: response.status, headers: response.headers });
    },
  });
  return {
    origin: server.url.origin,
    state,
    /** Answer 502 from now on, and end the streams already open. */
    fail() {
      state.failing = true;
      for (const end of [...open]) end();
    },
    recover() { state.failing = false; },
    stop: () => server.stop(true),
  };
}

const shows = (page: Page, count: number, timeout: number) => page.waitForFunction(
  value => document.querySelector('[data-count]')?.textContent === String(value)
    && document.querySelector('[data-state]')?.textContent === 'live',
  { timeout, polling: 200 }, count,
);

it.skipIf(!chrome).each(['node', 'bun'] as const)('keeps live reads working on a built %s server', async runtime => {
  const root = await project();
  await (await createBuilder({ root, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [memoizedDom({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime })] })).buildApp();
  const port = freePort();
  const upstream = `http://127.0.0.1:${port}`;
  let server = await start(runtime, root, port);
  const front = proxy(upstream);
  const increment = async () => (await fetch(upstream + '/_fn/count/increment', { method: 'POST' })).json();
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  const errors: string[] = [];
  let stage = 'loading';
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.text().startsWith('UNHANDLED')) errors.push(message.text()); });
    await page.evaluateOnNewDocument(() => addEventListener('unhandledrejection', event => console.log('UNHANDLED ' + (event.reason as Error)?.stack)));
    await page.goto(front.origin, { waitUntil: 'domcontentloaded' });
    await shows(page, 0, 30_000);

    stage = 'idle';
    // `streaming` is true from when the connection starts; wait until the proxy has its answer.
    await waitFor(() => expect(front.state.streams).toBe(1), 10_000);
    const streams = front.state.streams;
    await new Promise(done => setTimeout(done, IDLE_MILLISECONDS));
    expect(await increment()).toBe(1);
    await shows(page, 1, 10_000);
    // The same connection carried it: nothing timed out and reconnected.
    expect(front.state.streams).toBe(streams);

    stage = 'proxy answering 502';
    front.fail();
    // The read keeps its value and says it is failing (D10), until the server answers again.
    await page.waitForFunction(() => document.querySelector('[data-state]')?.textContent === 'failing', { timeout: 15_000, polling: 100 });
    expect(await increment()).toBe(2);
    await new Promise(done => setTimeout(done, 3_000));
    // The last value stays while it can't reach the server.
    expect(await page.$eval('[data-count]', node => node.textContent)).toBe('1');
    front.recover();
    await shows(page, 2, 45_000);

    stage = 'restart';
    await stop(server.child);
    server = await start(runtime, root, port);
    // A new process starts its count again; the page reconnects and reads it.
    await shows(page, 0, 45_000);
    expect(await increment()).toBe(1);
    await shows(page, 1, 10_000);
    expect(errors).toEqual([]);
  } catch (error) {
    throw new Error(`${runtime}, ${stage}: ${String(error)}\nBrowser errors: ${errors.join('\n')}\nServer: ${server.log()}`);
  } finally {
    await closeBrowser(browser);
    front.stop();
  }
}, IDLE_MILLISECONDS + 240_000);
