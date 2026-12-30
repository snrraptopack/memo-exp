/**
 * Dates and numbers formatted on the server and again in a browser with another time zone and
 * language (FINALIZE G1.25, `docs-next/dates-and-languages.md`). The server runs in UTC; the
 * browser in Tokyo, in German.
 *
 * When the browser takes over, it computes every text again, so text formatted with the runtime's
 * defaults changes in front of the reader: the server's `1/15/2026, 11:30:00 PM` becomes
 * `16.1.2026, 08:30:00`, a different day. Nothing is reported, in development either. Text
 * formatted with an explicit language and time zone is the same on both sides, and doesn't change.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const chrome = browserExecutable() ?? undefined;

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Time</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `export function App() {
  let clicks = 0;
  const when = new Date(Date.UTC(2026, 0, 15, 23, 30));
  return <main>
    <p data-default>{when.toLocaleString()}</p>
    <p data-number>{(1234567.891).toLocaleString()}</p>
    <p data-explicit>{when.toLocaleString('en-GB', { timeZone: 'Europe/London' })}</p>
    <p data-explicit-number>{(1234567.891).toLocaleString('en-GB')}</p>
    <button data-count onClick={() => clicks++}>{clicks}</button>
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define }); app.ssr(App); export default app;`,
};

it.skipIf(chrome === undefined)('a date formatted with the defaults changes when the browser takes over; one with a language and zone does not', async () => {
  const zone = process.env.TZ;
  process.env.TZ = 'UTC';
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  const fixture = await mkdtemp(join(parent, 'locale-built-'));
  let host: ReturnType<typeof Bun.serve> | undefined;
  const browser = await puppeteer.launch({ executablePath: chrome!, headless: true, args: ['--lang=de-DE'] });
  try {
    for (const [name, text] of Object.entries(FILES)) {
      await mkdir(join(fixture, name, '..'), { recursive: true });
      await writeFile(join(fixture, name), text);
    }
    await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
      plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
    const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
    host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch });

    const page = await browser.newPage();
    await page.emulateTimezone('Asia/Tokyo');
    // Chrome on Linux takes its language from the environment and ignores `--lang`, so the page's
    // language is set directly as well, the same on every system.
    const session = await page.createCDPSession();
    await session.send('Emulation.setLocaleOverride', { locale: 'de-DE' });
    const logs: string[] = [];
    page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => logs.push(`pageerror: ${String(error)}`));
    const response = await page.goto(host.url.origin, { waitUntil: 'networkidle0' });
    const html = (await response!.text()).replace(/<!--[^>]*-->/g, '');
    const text = (name: string) => page.$eval(`[data-${name}]`, (node) => node.textContent);

    // The server's defaults: UTC, and its runtime's language.
    expect(html).toContain('<p data-default="true">1/15/2026, 11:30:00 PM</p>');
    expect(html).toContain('<p data-number="true">1,234,567.891</p>');
    // Taken over, the browser's: Tokyo and German. The day itself changed.
    expect(await text('default')).toBe('16.1.2026, 08:30:00');
    expect(await text('number')).toBe('1.234.567,891');
    // Stated explicitly, the same text on both sides.
    expect(html).toContain('<p data-explicit="true">15/01/2026, 23:30:00</p>');
    expect(await text('explicit')).toBe('15/01/2026, 23:30:00');
    expect(html).toContain('<p data-explicit-number="true">1,234,567.891</p>');
    expect(await text('explicit-number')).toBe('1,234,567.891');
    // The page works, and nothing said a word about the change.
    await page.click('[data-count]');
    await page.waitForFunction(() => document.querySelector('[data-count]')?.textContent === '1', { timeout: 5_000 });
    expect(logs).toEqual([]);
  } finally {
    await closeBrowser(browser);
    await host?.stop(true);
    await rm(fixture, { recursive: true, force: true });
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
}, 120_000);
