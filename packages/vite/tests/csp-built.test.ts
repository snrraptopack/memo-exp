/**
 * A strict Content Security Policy on a built app, in each render mode (FINALIZE G1.8). One page
 * is served as `resolve` (streamed and buffered delivery), `shell` and `stream`, behind middleware
 * that sends `script-src 'self' 'nonce-…'` with a fresh nonce per request. Each must render, load
 * its data, take over in the browser (a click counts) and break no rule of the policy. Only
 * `stream` sends inline scripts that run. The page also shows a server page with its own
 * `<style>`, which needs the nonce in every mode (`RenderPolicy.nonce`): until 2026-11-27 its
 * styles were refused under `style-src 'self'`, on the first paint and again when the browser
 * rebuilt them. The page streamed without a nonce is refused, which shows the policy is
 * enforced here at all.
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
  'index.html': '<!doctype html><html><head><title>Policy</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `import { getItems, getNotice } from '#server-functions';
import { Group } from '@auwla/data';
function Pending() { return <p data-pending>Loading</p>; }
export function App() {
  let clicks = 0;
  const items = getItems();
  const notice = getNotice();
  return <main>
    <Group pending={Pending}><ul>{items.map((item) => <li key={item.id}>{item.title}</li>)}</ul></Group>
    {notice}
    <button data-count onClick={() => clicks++}>{clicks}</button>
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine(); export { page } from '@auwla/server';`,
  // A server page with its own styles: rendered on the server, its CSS sent with it.
  'server/Notice.auwla': `export function Notice() {
  <style>
    .notice { color: rgb(0, 0, 128); }
  </style>

  return <p class="notice" data-notice>"From the server"</p>;
}`,
  'server/functions/notice.tsx': `import { define, page } from '../define'; import { Notice } from '../Notice.auwla';
export const getNotice = define.function({ async get() { return page(<Notice />); } });`,
  'server/functions/items.ts': `import { define } from '../define';
export const getItems = define.function({ async get() {
  // Slow enough that streaming sends the shell first and patches the list in later.
  await new Promise((done) => setTimeout(done, 300));
  return [{ id: 1, title: 'First item' }, { id: 2, title: 'Second item' }];
} });`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define'; import { App } from './src/App';
const nonces = new WeakMap<Request, string>();
const app = serve({ define });
app.use(async (context, next) => {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  nonces.set(context.request, nonce);
  const response = await next();
  response.headers.set('content-security-policy', [
    "default-src 'self'", "script-src 'self' 'nonce-" + nonce + "'", "style-src 'self' 'nonce-" + nonce + "'",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  ].join('; '));
  return response;
});
const nonce = (request: Request) => nonces.get(request);
app.ssr('/buffered', App, { delivery: 'buffer', nonce });
app.ssr('/shell', App, { mode: 'shell', nonce });
app.ssr('/stream', App, { mode: 'stream', nonce });
app.ssr('/stream-without-nonce', App, { mode: 'stream' });
app.ssr(App, { nonce });
export default app;`,
};

let fixture = '';
let host: ReturnType<typeof Bun.serve> | undefined;
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;

beforeAll(async () => {
  if (chrome === undefined) return;
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'csp-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch });
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 120_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  await host?.stop(true);
  if (fixture !== '') await rm(fixture, { recursive: true, force: true });
});

/** Opens a path, collecting each rule the page broke (the browser's own event) and each error. */
async function open(path: string): Promise<{ page: Page; violations: () => Promise<string[]>; errors: string[]; html: string }> {
  const page = await browser!.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.evaluateOnNewDocument(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener('securitypolicyviolation', (event) => seen.push(`${event.violatedDirective} ${event.blockedURI} ${event.sample}`));
  });
  const response = await page.goto(host!.url.origin + path, { waitUntil: 'networkidle0' });
  expect(response!.headers()['content-security-policy']).toContain("script-src 'self' 'nonce-");
  return {
    page, errors, html: await response!.text(),
    violations: () => page.evaluate(() => (window as unknown as { violations: string[] }).violations),
  };
}

describe('a strict Content Security Policy on a built app', () => {
  for (const [name, path] of [
    ['resolve, streamed delivery (the default)', '/'],
    ['resolve, buffered delivery', '/buffered'],
    ['shell', '/shell'],
    ['stream, with the nonce', '/stream'],
  ] as const) {
    it.skipIf(chrome === undefined)(`${name}: renders, loads its data, takes over, and breaks no rule`, async () => {
      const { page, violations, errors, html } = await open(path);
      try {
        await page.waitForFunction(() => document.querySelectorAll('li').length === 2 && !document.querySelector('[data-pending]'), { timeout: 10_000, polling: 50 })
          .catch((error: unknown) => { throw new Error(`${String(error)}\n${errors.join('\n')}`); });
        // Nothing was refused, and the server page's own styles apply.
        const styles = await page.evaluate(() => [
          `meta nonce: ${document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce}`,
          ...[...document.querySelectorAll('style')].map((style) => `${style.outerHTML.slice(0, 60)} nonce=${style.nonce}`),
        ]);
        expect(await violations(), styles.join('\n')).toEqual([]);
        expect(await page.$eval('[data-notice]', (node) => getComputedStyle(node).color), html.match(/<head>[\s\S]*?<\/head>|<style[^>]*>[^<]*<\/style>/g)?.join('\n')).toBe('rgb(0, 0, 128)');
        await page.click('[data-count]');
        await page.waitForFunction(() => document.querySelector('[data-count]')?.textContent === '1', { timeout: 5_000, polling: 50 })
          .catch((error: unknown) => { throw new Error(`${String(error)}\n${errors.join('\n')}`); });
        expect(await violations()).toEqual([]);
        expect(errors).toEqual([]);
        // The page announces its nonce, for the styles the browser adds. A server page rendered on
        // the server sends its styles with it, carrying the nonce; `shell` sends loading states
        // only, so the browser adds them, with the announced nonce.
        expect(html).toMatch(/<meta property="csp-nonce" nonce="[^"]+">/);
        if (path !== '/shell') expect(html).toMatch(/<style data-aw-page-style nonce="[^"]+">/);
        else expect(html).not.toContain('<style data-aw-page-style');
        // Only `stream` sends a script that runs inline, and each carries the nonce.
        const inline = html.match(/<script(?![^>]*\b(?:src|type="application\/)[^>]*>)[^>]*>/g) ?? [];
        if (path === '/stream') {
          expect(inline.length).toBeGreaterThan(0);
          expect(inline.every((tag) => /\snonce="[^"]+"/.test(tag))).toBe(true);
        } else {
          expect(inline).toEqual([]);
        }
      } finally {
        await page.close();
      }
    }, 60_000);
  }

  it.skipIf(chrome === undefined)('stream without the nonce: the browser refuses its inline scripts', async () => {
    const { page, violations } = await open('/stream-without-nonce');
    try {
      expect((await violations()).some((violation) => violation.startsWith('script-src'))).toBe(true);
    } finally {
      await page.close();
    }
  }, 60_000);
});
