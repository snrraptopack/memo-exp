/**
 * Signing in as someone else without a page load (FINALIZE G1.23), in a built app and a real
 * browser. Before 2026-11-27 a read that stayed on screen, a module-level read and the layout's
 * `$routed` kept the first person's data, and `clearDataRuntime()` left readers idle for good.
 * `reloadData()` loads every read again, and the router prepares and builds the page anew.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer, { type Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const chrome = browserExecutable() ?? undefined;

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Accounts</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/session.ts': `import { whoAmI } from '#server-functions';\nexport const me = whoAmI();`,
  'src/App.tsx': `import { reloadData } from '@auwla/data';
import { navigate } from '@auwla/router';
import { getCookie } from '@auwla/server';
import { signIn, whoAmI, liveName } from '#server-functions';
import { me } from './session';
function Orders() {
  const mine = whoAmI();
  const live = liveName();
  let typed = '';
  return <section>
    <p data-read>{mine.name}</p>
    <p data-live>{live.name}</p>
    <input data-typed value={typed} onInput={(event) => { typed = event.currentTarget.value; }} />
  </section>;
}
function Shell() {
  const account = $routed(({ request }) => ({ name: getCookie(request, 'who') ?? 'nobody' }));
  return <div>
    <header data-routed>{account.name}</header>
    <p data-module>{me.name}</p>
    <Orders route="/" />
  </div>;
}
export function App() {
  async function switchAccount() {
    await signIn('ben');
    reloadData();
  }
  async function switchAndGo() {
    await signIn('ben');
    reloadData();
    navigate('/', { replace: true });
  }
  return <main>
    <button data-switch onClick={switchAccount}>Switch</button>
    <button data-switch-go onClick={switchAndGo}>Switch and go</button>
    <Shell route="/" />
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server/functions/account.ts': `import { getCookie, json, setCookie } from '@auwla/server';
import { define } from '../define';
export const whoAmI = define.function({ async get({ request }) { return { name: getCookie(request, 'who') ?? 'nobody' }; } });
export const liveName = define.function({
  live: ({ request }) => ['name', getCookie(request, 'who') ?? 'nobody'],
  async get({ request }) { return { name: getCookie(request, 'who') ?? 'nobody' }; },
});
export const signIn = define.function({
  async post(_context, name: string) {
    const response = json({ name });
    setCookie(response, 'who', name);
    return response;
  },
});`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define });
app.ssr(App);
export default app;`,
};

let fixture = '';
let host: ReturnType<typeof Bun.serve> | undefined;
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;

beforeAll(async () => {
  if (chrome === undefined) return;
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'reload-data-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  // Live reads go over the app's WebSocket (`/_aw/live`), as `bun dist/server.js` serves it.
  host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch, websocket: backend.default.websocket });
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 120_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  await host?.stop(true);
  if (fixture !== '') await rm(fixture, { recursive: true, force: true });
});

async function text(page: Page, selector: string): Promise<string | null | undefined> {
  return page.$eval(selector, (node) => node.textContent).catch(() => undefined);
}

describe('reloadData after signing in as someone else', () => {
  // The page shown is where most apps go after signing out: `reloadData(); navigate('/', { replace: true })`.
  it.skipIf(chrome === undefined).each([
    ['', '[data-switch]'],
    [' as the app goes to the page it is on', '[data-switch-go]'],
  ])('shows the person signed in now everywhere, without a page load%s', async (_when, button) => {
    const page = await browser!.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const refused: string[] = [];
    page.on('response', (response) => { if (response.status() >= 400) refused.push(`${response.status()} ${response.url()}`); });
    const shows = (name: string) => page.waitForFunction((name) => ['[data-routed]', '[data-module]', '[data-read]', '[data-live]']
      .every((selector) => document.querySelector(selector)?.textContent === name), { timeout: 10_000, polling: 50 }, name)
      .catch(async (error: unknown) => {
        const shown = await page.evaluate(() => document.querySelector('main')?.outerHTML);
        throw new Error(`${String(error)}\n${shown}\n${errors.join('\n')}`);
      });
    try {
      await page.setCookie({ name: 'who', value: 'ana', url: host!.url.origin });
      // Not `networkidle0`: the live read's connection stays open.
      await page.goto(host!.url.origin + '/', { waitUntil: 'load' });
      await shows('ana');
      // Taken over: the input responds.
      await page.waitForFunction(() => document.querySelector('[data-live]') !== null);
      await page.type('[data-typed]', 'draft');
      await page.evaluate(() => { (window as unknown as { marker: boolean }).marker = true; });

      const clicked = Date.now();
      await page.click(button);
      await shows('ben');
      // The live read opened a new connection as the new person at once, rather than being refused
      // on the old one (403) and waiting to reconnect.
      expect(Date.now() - clicked).toBeLessThan(1_000);
      expect(refused).toEqual([]);
      // The same document, with the routed page built anew: what the first person typed is gone.
      expect(await page.evaluate(() => (window as unknown as { marker?: boolean }).marker)).toBe(true);
      expect(await page.$eval('[data-typed]', (node) => (node as HTMLInputElement).value)).toBe('');
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
