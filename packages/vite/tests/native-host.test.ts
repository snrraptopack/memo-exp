import { mkdir, mkdtemp, readFile, rm, writeFile, cp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { closeBrowser } from '../../../test-support/browser';
import { afterEach, describe, expect, it } from 'bun:test';
import { createBuilder, createLogger } from 'vite';
import auwla from '../src';
import { createDevServer, type NativeDevServer } from '../src/dev';
import { waitFor } from '../../../test-support/helpers';

let fixture: string | undefined;
let development: NativeDevServer | undefined;
afterEach(async () => {
  await development?.close(); development = undefined;
  if (fixture) await rm(fixture, { recursive: true, force: true });
  fixture = undefined;
});

const component = (label: string) => `export function App() {
  let count = 0;
  return <main><h1>${label}</h1><button onClick={() => count++}>{count}</button></main>;
}`;
const backend = (label: string) => `import { Hono } from 'hono';
import { serve } from '@auwla/server';
import { App } from './src/App';
import { define } from './server/define';
const aw = serve({ define });
aw.get('/api/framework', context => ({ label: '${label}', nativePort: context.platform?.port }));
aw.ssr(App);
const backend = new Hono();
backend.get('/api/native', c => c.json({ label: '${label}', bun: Bun.version, port: c.env.port }));
backend.all('*', c => aw.fetch(c.req.raw, { platform: c.env }));
export default backend;`;

async function project(): Promise<string> {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'native-host-'));
  await mkdir(join(fixture, 'src'));
  await mkdir(join(fixture, 'server/functions'), { recursive: true });
  await mkdir(join(fixture, 'public'));
  await writeFile(join(fixture, 'public/robots.txt'), 'User-agent: *');
  await writeFile(join(fixture, 'index.html'), '<!doctype html><html><head><title>Native host</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>');
  await writeFile(join(fixture, 'src/main.ts'), `import './style.css'; import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`);
  await writeFile(join(fixture, 'src/style.css'), 'h1 { color: rgb(12, 34, 56); }');
  await writeFile(join(fixture, 'src/App.tsx'), component('Before'));
  await writeFile(join(fixture, 'server/define.ts'), `import { createDefine } from '@auwla/server';
export const define = createDefine<Record<string, never>, { port: number }>();`);
  await writeFile(join(fixture, 'server.ts'), backend('before'));
  await writeFile(join(fixture, 'server/functions/greeting.ts'), `import { define } from '../define';
export const greeting = define.function({ get: async (_context, name: string) => ({ greeting: 'Hello ' + name }) });`);
  return fixture;
}

describe('backend-owned fullstack integration', () => {
  it('serves a scoped SSR stylesheet before the browser requests its module', async () => {
    const root = await project();
    await writeFile(join(root, 'src/App.auwla'), `
      <style>h1 { color: rgb(12, 34, 56); }</style>
      export function App() { return <h1>"Styled on first paint"</h1>; }
    `);
    await writeFile(join(root, 'src/main.ts'), `
      import { mount } from '@auwla/runtime';
      import { App } from './App.auwla';
      mount('root', App);
    `);
    await writeFile(join(root, 'server.ts'), backend('before').replace('./src/App', './src/App.auwla'));

    development = await createDevServer({
      root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
      server: { port: 0 },
    });
    const html = await (await fetch(development.origin)).text();
    expect(html).toContain('Styled on first paint');
    expect(html).toContain('<link rel="stylesheet" href="/src/App.auwla.css"');

    const stylesheet = await fetch(development.origin + '/src/App.auwla.css', {
      headers: { Accept: 'text/css,*/*;q=0.1' },
    });
    expect(stylesheet.status).toBe(200);
    expect(stylesheet.headers.get('content-type')).toContain('text/css');
    expect(await stylesheet.text()).toMatch(/h1:where\(\[data-aw-s-.*12, 34, 56/);
  }, 30_000);

  it('disposes initialized application services when the native listener cannot start', async () => {
    const root = await project();
    const marker = join(root, 'disposed.txt');
    await writeFile(join(root, 'server.ts'), `export default { fetch: () => new Response('Ready') };
      export async function dispose() { await Bun.write(${JSON.stringify(marker)}, 'closed'); }`);
    const occupied = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('Occupied') });
    try {
      await expect(createDevServer({ root, configFile: false, logLevel: 'silent',
        plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })],
        server: { port: occupied.port } })).rejects.toThrow();
      expect(await readFile(marker, 'utf8')).toBe('closed');
    } finally { await occupied.stop(true); }
  }, 30_000);

  it('runs Hono on native Bun, installs nested SSR/functions/assets, and reloads server modules', async () => {
    const root = await project();
    development = await createDevServer({ root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })], server: { port: 0 } });
    expect(development.runtime).toBe('bun');
    const origin = development.origin;
    const native = await (await fetch(origin + '/api/native')).json();
    expect(native).toEqual({ label: 'before', bun: Bun.version, port: Number(new URL(origin).port) });
    expect(await (await fetch(origin + '/api/framework')).json()).toEqual({ label: 'before', nativePort: native.port });
    const html = await (await fetch(origin)).text();
    expect(html).toContain('<h1>Before</h1>');
    expect(html).toContain('/@vite/client');
    expect(html).toContain('data-auwla-dev');
    expect((await fetch(origin + '/src/main.ts')).headers.get('content-type')).toContain('javascript');
    expect(await (await fetch(origin + '/_fn/greeting/greeting?name=Ada')).json()).toEqual({ greeting: 'Hello Ada' });
    const toolingAddress = development.vite.httpServer!.address();
    if (!toolingAddress || typeof toolingAddress === 'string') throw new Error('Missing tooling address');
    expect(toolingAddress.port).not.toBe(native.port);
    expect((await fetch(`http://127.0.0.1:${toolingAddress.port}/api/native`)).status).toBe(404);

    await writeFile(join(root, 'server.ts'), backend('after'));
    await waitFor(async () => expect(await (await fetch(origin + '/api/native')).json()).toEqual({ label: 'after', bun: Bun.version, port: native.port }), 10_000);
    await writeFile(join(root, 'src/App.tsx'), component('After'));
    await waitFor(async () => expect(await (await fetch(origin)).text()).toContain('<h1>After</h1>'), 10_000);
    await writeFile(join(root, 'server/functions/greeting.ts'), `import { define } from '../define';
export const greeting = define.function({ get: async (_context, name: string) => ({ greeting: 'Updated ' + name }) });`);
    await waitFor(async () => expect(await (await fetch(origin + '/_fn/greeting/greeting?name=Ada')).json()).toEqual({ greeting: 'Updated Ada' }), 10_000);
    for (const label of ['second', 'third']) {
      await writeFile(join(root, 'server.ts'), backend(label));
      await waitFor(async () => expect(await (await fetch(origin + '/api/native')).json()).toMatchObject({ label }), 10_000);
      await writeFile(join(root, 'src/App.tsx'), component(label));
      await waitFor(async () => expect(await (await fetch(origin)).text()).toContain('<h1>' + label + '</h1>'), 10_000);
    }
  }, 60_000);

  const chrome = [process.env.AUWLA_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium']
    .find((path): path is string => !!path && existsSync(path));

  it.skipIf(!chrome)('opens a new server-prepared route after overlapping dev edits', async () => {
    const root = await project();
    await writeFile(join(root, 'src/App.tsx'), `
      function Home() { return <h1>Home</h1>; }
      export function App() { return <main><Home route="/" /></main>; }
    `);
    const resumeRouteEdit = Promise.withResolvers<void>();
    let clientSawRouteEdit = false;
    let serverSawClientEdit = false;
    let serverSawRouteEdit = false;
    development = await createDevServer({
      root, configFile: false, logLevel: 'silent', server: { port: 0 },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' }), {
        name: 'overlap-dev-edits',
        enforce: 'post',
        async hotUpdate(update) {
          const file = basename(update.file);
          if (this.environment.name === 'client' && file === 'App.tsx') {
            clientSawRouteEdit = true;
            await resumeRouteEdit.promise;
          } else if (this.environment.name === 'ssr') {
            if (file === 'main.ts') serverSawClientEdit = true;
            if (file === 'App.tsx') serverSawRouteEdit = true;
          }
        },
      }],
    });
    const origin = development.origin;
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(origin, { waitUntil: 'networkidle0' });
      expect(await page.$eval('h1', node => node.textContent)).toBe('Home');

      const appPath = join(root, 'src/App.tsx');
      await writeFile(appPath, `
        function Home() { return <><h1>Home</h1><a route-to="/drafts">Drafts</a></>; }
        function Drafts() {
          const data = $routed(async ({ request, url }) => ({ title: 'Drafts from ' + url.pathname + ' (' + request.method + ')' }));
          return <h1>{data.title}</h1>;
        }
        export function App() { return <main><Home route="/" /><Drafts route="/drafts" /></main>; }
      `);
      await waitFor(() => expect(clientSawRouteEdit).toBe(true), 10_000);
      // A second save can complete its hooks while the first save is between environments.
      const mainPath = join(root, 'src/main.ts');
      const main = await readFile(mainPath, 'utf8');
      await writeFile(mainPath, `${main}\ndocument.documentElement.dataset.clientEdit = 'done';`);
      await waitFor(() => expect(serverSawClientEdit).toBe(true), 10_000);
      resumeRouteEdit.resolve();
      await waitFor(() => expect(serverSawRouteEdit).toBe(true), 10_000);

      await waitFor(async () => {
        const response = await fetch(origin + '/drafts');
        expect(await response.text()).toContain('<h1>Drafts from /drafts (GET)</h1>');
      }, 10_000);
      await page.waitForSelector('a[href="/drafts"]');
      await page.waitForFunction(() => document.documentElement.dataset.clientEdit === 'done');
      const [preparation] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'POST'
          && new URL(response.url()).pathname === '/_aw/routed', { timeout: 10_000 }),
        page.click('a[href="/drafts"]'),
      ]);
      expect(preparation.status()).toBe(200);
      await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Drafts from /drafts (POST)', { timeout: 10_000 });
      expect(new URL(page.url()).pathname).toBe('/drafts');
    } finally {
      resumeRouteEdit.resolve();
      await closeBrowser(browser);
    }
  }, 60_000);

  it.skipIf(!chrome)('hydrates and updates components and CSS without a browser reload on native Bun', async () => {
    const root = await project();
    development = await createDevServer({ root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })], server: { port: 0 } });
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(String(error)));
      await page.goto(development.origin, { waitUntil: 'networkidle0' });
      await page.click('button');
      await page.waitForFunction(() => document.querySelector('button')?.textContent === '1');
      await page.evaluate(() => { document.documentElement.dataset.hmrProbe = 'kept'; });
      await writeFile(join(root, 'src/App.tsx'), component('After'));
      await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'After');
      // The changed component is mounted again and keeps `let count = 0`, which the edit left as it was.
      expect(await page.$eval('button', element => element.textContent)).toBe('1');
      // It starts over from another first value.
      await writeFile(join(root, 'src/App.tsx'), component('Again').replace('let count = 0', 'let count = 5'));
      await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Again');
      expect(await page.$eval('button', element => element.textContent)).toBe('5');
      expect(await page.evaluate(() => document.documentElement.dataset.hmrProbe)).toBe('kept');
      await writeFile(join(root, 'src/style.css'), 'h1 { color: rgb(65, 43, 21); }');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('h1')!).color === 'rgb(65, 43, 21)');
      expect(errors).toEqual([]);
    } finally { await closeBrowser(browser); }
  }, 60_000);

  it('keeps in-flight streams alive and disposes retired server generations after they drain', async () => {
    const root = await project();
    const key = `native-dispose-${crypto.randomUUID()}`;
    const streamBackend = (version: string) => `export default { fetch(request) {
      if (new URL(request.url).pathname !== '/stream') return new Response('${version}');
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('${version}:start'));
        const timer = setTimeout(() => { controller.enqueue(new TextEncoder().encode(':end')); controller.close(); }, 3000);
        this.timer = timer;
      }, cancel() { clearTimeout(this.timer); } }));
    } };
    export function dispose() { (globalThis[${JSON.stringify(key)}] ??= []).push('${version}'); }`;
    await writeFile(join(root, 'server.ts'), streamBackend('old'));
    development = await createDevServer({ root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })], server: { port: 0 } });
    const stream = await fetch(development.origin + '/stream');
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('old:start');
    await writeFile(join(root, 'server.ts'), streamBackend('new'));
    await waitFor(async () => expect(await (await fetch(development!.origin)).text()).toBe('new'), 10_000);
    expect(Reflect.get(globalThis, key) ?? []).toEqual([]);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(':end');
    expect((await reader.read()).done).toBe(true);
    await waitFor(() => expect(Reflect.get(globalThis, key)).toEqual(['old']), 10_000);
    await development.close(); development = undefined;
    expect(Reflect.get(globalThis, key)).toEqual(['old', 'new']);
    Reflect.deleteProperty(globalThis, key);
  }, 60_000);

  it.each(['direct', 'multiplex'] as const)('retires %s live subscriptions so clients can reconnect to the replacement backend', async transport => {
    const root = await project();
    const filename = join(root, 'server/functions/greeting.ts');
    const source = (label: string) => `import {define} from '../define';
      export const observe=define.function({get:async()=>({label:'${label}'}),live:()=>['demo']});`;
    await writeFile(filename, source('before'));
    development = await createDevServer({ root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })], server: { port: 0 } });
    const origin = development.origin;
    const url = origin + '/_fn/greeting/observe';
    const connect = () => transport === 'direct'
      ? fetch(url, { headers: { 'x-aw-stream': 'live' } })
      : fetch(origin + '/_aw/live', { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', origin },
        body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 'notes', url, page: false }], unsubscribe: [] }) });
    const readLabel = async (reader: ReadableStreamDefaultReader<Uint8Array>, label: string) => {
      let text = '';
      while (!text.includes(`"label":"${label}"`)) {
        const next = await reader.read();
        if (next.done) throw new Error('Live stream ended before its initial snapshot');
        text += new TextDecoder().decode(next.value);
      }
      return text;
    };
    const response = await connect();
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    try {
      expect(await readLabel(reader, 'before')).toContain('"label":"before"');
      await writeFile(filename, source('after'));
      await waitFor(async () => expect(await (await fetch(url)).json()).toEqual({ label: 'after' }), 10_000);
      const end = await Promise.race([reader.read(), Bun.sleep(2_000).then(() => ({ done: false }))]);
      expect(end.done).toBe(true);
      const reconnected = await connect();
      const next = reconnected.body!.getReader();
      try { expect(await readLabel(next, 'after')).toContain('"label":"after"'); }
      finally { await next.cancel(); }
    } finally { await reader.cancel(); }
  }, 30_000);

  it('exposes the actual Bun server for native WebSocket upgrades', async () => {
    const root = await project();
    await writeFile(join(root, 'server.ts'), `export default {
      fetch(request, server) {
        if (server.upgrade(request, { data: { label: 'native' } })) return;
        return new Response('Upgrade required', { status: 426 });
      },
      websocket: { message(socket, message) { socket.send(socket.data.label + ':' + message); } }
    };`);
    development = await createDevServer({ root, configFile: false, logLevel: 'silent',
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })], server: { port: 0 } });
    const socket = new WebSocket(development.origin.replace('http:', 'ws:'));
    try {
      const message = new Promise<string>((done, reject) => {
        socket.onopen = () => socket.send('hello');
        socket.onmessage = event => done(String(event.data));
        socket.onerror = reject;
      });
      expect(await message).toBe('native:hello');
    } finally { socket.close(); }
  }, 30_000);

  it('runs actual Node in development and production with native request bindings and server HMR', async () => {
    const root = await project();
    const source = (label: string) => `import { Hono } from 'hono';
      import { serve } from '@auwla/server'; import { App } from './src/App';
      import { define } from './server/define';
      const app = serve({ define }); app.ssr(App);
      const backend = new Hono();
      backend.get('/api/native', c => c.json({ label: '${label}', node: process.versions.node, method: c.env.incoming.method }));
      backend.all('*', c => app.fetch(c.req.raw, { platform: c.env })); export default backend;`;
    await writeFile(join(root, 'server.ts'), source('before'));
    await writeFile(join(root, 'launch.mjs'), `import { createDevServer } from '@auwla/vite/dev';
      import auwla from '@auwla/vite';
      const server = await createDevServer({ root: import.meta.dirname, configFile: false, logLevel: 'silent',
        plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'node' })], server: { port: 0 } });
      console.log(JSON.stringify({ origin: server.origin, runtime: server.runtime }));
      process.on('SIGTERM', async () => { await server.close(); process.exit(0); });`);
    const child = spawn('node', [join(root, 'launch.mjs')], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '', errors = '';
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    try {
      await waitFor(() => expect(output, errors).toContain('"origin"'), 15_000);
      const { origin, runtime } = JSON.parse(output.trim());
      expect(runtime).toBe('node');
      expect(await (await fetch(origin + '/api/native')).json()).toMatchObject({ label: 'before', method: 'GET', node: expect.any(String) });
      expect(await (await fetch(origin)).text()).toContain('<h1>Before</h1>');
      expect((await fetch(origin + '/src/main.ts')).headers.get('content-type')).toContain('javascript');
      await writeFile(join(root, 'server.ts'), source('after'));
      await waitFor(async () => expect(await (await fetch(origin + '/api/native')).json()).toMatchObject({ label: 'after' }), 10_000);
    } finally {
      child.kill();
      await new Promise<void>(done => child.exitCode !== null ? done() : child.once('exit', () => done()));
    }
    await writeFile(join(root, 'server.ts'), source('production').replace('export default backend;',
      "export default { port: 0, hostname: '127.0.0.1', fetch: backend.fetch };"));
    await (await createBuilder({ root, configFile: false, logLevel: 'silent',
      resolve: { preserveSymlinks: true },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'node' })] })).buildApp();
    expect(await readFile(join(root, 'dist/server.js'), 'utf8')).not.toMatch(/['"]@auwla\/adapters(?:\/|['"])/);
    const production = spawn('node', [join(root, 'dist/server.js')], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    output = ''; errors = '';
    production.stdout.on('data', chunk => { output += chunk.toString(); });
    production.stderr.on('data', chunk => { errors += chunk.toString(); });
    try {
      await waitFor(() => expect(output, errors).toContain('http://'), 15_000);
      const origin = /http:\/\/[^\s]+/.exec(output)![0];
      expect(await (await fetch(origin + '/api/native')).json()).toMatchObject({ label: 'production', method: 'GET', node: expect.any(String) });
      const html = await (await fetch(origin)).text();
      expect(html).toContain('<h1>Before</h1>');
      expect(html).not.toContain('/@vite/client');
      const script = /<script[^>]+src="([^"]+)"/.exec(html)![1];
      expect((await fetch(origin + script)).headers.get('content-type')).toContain('javascript');
      expect(await (await fetch(origin + '/robots.txt')).text()).toBe('User-agent: *');
    } finally {
      production.kill();
      await new Promise<void>(done => production.exitCode !== null ? done() : production.once('exit', () => done()));
    }
  }, 45_000);

  it('prints the compiler warnings of the server build, once', async () => {
    const root = await project();
    await writeFile(join(root, 'src/App.tsx'), 'export function App() {\n  return <main><h1>{document.title}</h1></main>;\n}');
    const warned: string[] = [];
    const logger = createLogger('silent');
    logger.warn = message => { warned.push(message); };
    await (await createBuilder({ root, configFile: false, customLogger: logger, resolve: { preserveSymlinks: true },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'bun' })] })).buildApp();
    const warnings = warned.filter(message => message.startsWith('auwla: warning:'));
    expect(warnings).toEqual([expect.stringContaining('`document` is read while App renders')]);
    // The first line names the place; the code frame, why and how to fix follow it.
    expect(warnings[0]!.split('\n')[0]).toEndWith('(./src/App.tsx:2:21)');
    expect(warnings[0]).toContain('[AW-W001]');
  }, 60_000);

  it.each(['hono', 'serve'])('builds a movable %s backend with production SSR and assets without user installation', async kind => {
    const root = await project();
    if (kind === 'serve') await writeFile(join(root, 'server.ts'), `import { serve } from '@auwla/server';
      import { App } from './src/App';
      import { define } from './server/define';
      const app = serve({ define }); app.ssr(App);
      app.get('/api/native', context => ({ label: 'before', bun: Bun.version, port: context.platform?.port }));
      export default app;`);
    const builder = await createBuilder({ root, configFile: false, logLevel: 'silent', base: '/demo/',
      // Installed packages are externalized by default. Keep their paths in
      // node_modules so this covers that case instead of workspace linking.
      resolve: { preserveSymlinks: true },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'bun' })] });
    await builder.buildApp();
    const moved = join(root, 'relocated');
    await cp(join(root, 'dist'), moved, { recursive: true });
    await rm(join(root, 'dist'), { recursive: true, force: true });
    expect(await readFile(join(moved, 'server.js'), 'utf8')).not.toMatch(/['"]@auwla\/adapters(?:\/|['"])/);
    const { default: application } = await import(/* @vite-ignore */ pathToFileURL(join(moved, 'server.js')).href);
    const listener = Bun.serve({ port: 0, fetch: application.fetch });
    try {
      const origin = listener.url.origin;
      expect(await (await fetch(origin + '/api/native')).json()).toEqual({ label: 'before', bun: Bun.version, port: listener.port });
      expect(await (await fetch(origin + '/_fn/greeting/greeting?name=Ada')).json()).toEqual({ greeting: 'Hello Ada' });
      const html = await (await fetch(origin + '/demo/')).text();
      expect(html).toContain('<h1>Before</h1>');
      expect(html).not.toContain('/@vite/client');
      const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
      const css = /<link[^>]+href="([^"]+\.css)"/.exec(html)?.[1];
      expect(script).toStartWith('/demo/assets/');
      expect(css).toStartWith('/demo/assets/');
      const javascript = await fetch(origin + script);
      expect(javascript.status).toBe(200);
      expect(javascript.headers.get('content-type')).toContain('javascript');
      expect(await javascript.text()).not.toContain('<!doctype');
      expect((await fetch(origin + css)).headers.get('content-type')).toContain('text/css');
      expect(await (await fetch(origin + '/demo/robots.txt')).text()).toBe('User-agent: *');
      const head = await fetch(origin + script, { method: 'HEAD' });
      expect(head.status).toBe(200); expect(await head.text()).toBe('');
      expect((await fetch(origin + '/demo/assets/missing.js')).status).toBe(404);
      expect(await (await fetch(origin + '/demo/server.js')).text()).not.toBe(await readFile(join(moved, 'server.js'), 'utf8'));
    } finally { await listener.stop(true); }
  }, 60_000);
});
