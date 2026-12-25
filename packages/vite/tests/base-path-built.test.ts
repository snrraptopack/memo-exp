/**
 * A built app served below a path, behind a proxy that sends only that path to it (FINALIZE P6).
 * Before 2026-11-27 the pages and files were below `/app/`, but the browser called `/_fn/…`,
 * `/_aw/live` and `/_aw/routed` at the root, which such a proxy sends elsewhere.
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
  'index.html': '<!doctype html><html><head><title>Below a base</title><link rel="icon" href="data:,"></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `import { getCookie } from '@auwla/server';
import { addNote, getNotes, watchNotes } from '#server-functions';
function Notes() {
  const notes = getNotes();
  const live = watchNotes();
  const routed = $routed(({ request }) => ({ visitor: getCookie(request, 'visitor') ?? 'nobody' }));
  return <section>
    <p data-read>{notes.join(',')}</p>
    <p data-live>{live.join(',')}</p>
    <p data-routed>{routed.visitor}</p>
    <button data-add onClick={() => addNote('second')}>Add</button>
    <a data-other route-to="/other">Other</a>
  </section>;
}
function Other() {
  const routed = $routed(({ request }) => ({ visitor: getCookie(request, 'visitor') ?? 'nobody', page: 'other' }));
  return <p data-other-page>{routed.page} for {routed.visitor}</p>;
}
export function App() {
  return <main>
    <Notes route="/" />
    <Other route="/other" />
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server/functions/notes.ts': `import { define } from '../define';
const notes = ['first'];
export const getNotes = define.function({ async get() { return [...notes]; } });
export const watchNotes = define.function({ live: () => ['notes'], async get() { return [...notes]; } });
export const addNote = define.function({ updates: () => ['notes'], async post(_context, text: string) { notes.push(text); return notes.length; } });`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define });
app.ssr(App);
export default app;`,
};

let fixture = '';
let host: ReturnType<typeof Bun.serve> | undefined;
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
/** What reached the proxy outside `/app/`, which a real one would send to another site. */
const outside: string[] = [];

beforeAll(async () => {
  if (chrome === undefined) return;
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'base-path-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', base: '/app/', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  host = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 60,
    fetch(request, server) {
      const path = new URL(request.url).pathname;
      if (path !== '/app' && !path.startsWith('/app/')) {
        // The browser asks for its icon at the root, whatever the page says.
        if (path !== '/favicon.ico') outside.push(path);
        return new Response('Another site', { status: 404 });
      }
      return backend.default.fetch(request, server);
    },
    // Live reads go over the app's WebSocket (`/app/_aw/live`), as `bun dist/server.js` serves it.
    websocket: backend.default.websocket,
  });
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 120_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  await host?.stop(true);
  if (fixture !== '') await rm(fixture, { recursive: true, force: true });
});

describe('an app served below /app/ behind a proxy', () => {
  it.skipIf(chrome === undefined)('reads, keeps a live read, runs routed work and changes data, all below the base', async () => {
    const page = await browser!.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const shows = (selector: string, value: string) => page.waitForFunction(
      (selector, value) => document.querySelector(selector)?.textContent === value,
      { timeout: 10_000, polling: 50 }, selector, value,
    ).catch(async (error: unknown) => {
      const shown = await page.evaluate(() => document.querySelector('main')?.outerHTML);
      throw new Error(`${String(error)}\n${shown}\n${errors.join('\n')}\noutside: ${outside.join(', ')}`);
    });
    try {
      await page.setCookie({ name: 'visitor', value: 'ada', url: host!.url.origin });
      await page.goto(host!.url.origin + '/app/', { waitUntil: 'load' });
      await shows('[data-read]', 'first');
      await shows('[data-live]', 'first');
      await shows('[data-routed]', 'ada');
      // A change from the browser reaches the server, and the live read shows it.
      await page.waitForFunction(() => document.querySelector('[data-add]') !== null);
      await page.click('[data-add]');
      await shows('[data-live]', 'first,second');
      // Client navigation runs the next page's routed work on the server, below the base.
      await page.click('[data-other]');
      await shows('[data-other-page]', 'other for ada');
      expect(new URL(page.url()).pathname).toBe('/app/other');
      expect(outside).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
