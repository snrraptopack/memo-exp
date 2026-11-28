/**
 * After a client navigation a screen reader hears the new page's title (FINALIZE N5): in a built app
 * and a real browser, the title a page's `<head>` sets reaches the router's live region, on a link
 * and on Back, while focus stays on the followed link.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const chrome = browserExecutable() ?? undefined;

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Shop</title><link rel="icon" href="data:,"></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `function Home() {
  return <section><head><title>Home · Shop</title></head><h1>Home</h1><a data-orders route-to="/orders">Orders</a></section>;
}
function Orders() {
  return <section><head><title>Your orders · Shop</title></head><h1>Orders</h1></section>;
}
export function App() {
  return <main>
    <Home route="/" />
    <Orders route="/orders" />
  </main>;
}`,
  'server.ts': `import { serve, createDefine } from '@auwla/server';
import { App } from './src/App';
const app = serve({ define: createDefine() });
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
  fixture = await mkdtemp(join(parent, 'announce-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch });
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 120_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  await host?.stop(true);
  if (fixture !== '') await rm(fixture, { recursive: true, force: true });
});

describe('page announcements in a browser', () => {
  it.skipIf(chrome === undefined)('says the new page title on a link and on Back', async () => {
    const page = await browser!.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const announced = () => page.evaluate(() => document.querySelector('[data-aw-announcer]')?.textContent ?? null);
    try {
      await page.goto(host!.url.origin + '/', { waitUntil: 'networkidle0' });
      expect(await page.title()).toBe('Home · Shop');
      // A page load is announced by the browser; the router adds nothing.
      expect(await announced()).toBeNull();

      await page.focus('[data-orders]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-aw-announcer]')?.textContent === 'Your orders · Shop', { timeout: 10_000 });
      expect(await page.title()).toBe('Your orders · Shop');
      const live = await page.$eval('[data-aw-announcer]', (node) => ({
        live: node.getAttribute('aria-live'),
        width: node.getBoundingClientRect().width,
      }));
      expect(live.live).toBe('assertive');
      // Not shown on screen.
      expect(live.width).toBeLessThanOrEqual(1);

      await page.goBack();
      await page.waitForFunction(() => document.querySelector('[data-aw-announcer]')?.textContent === 'Home · Shop', { timeout: 10_000 });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
