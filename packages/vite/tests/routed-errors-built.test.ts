/**
 * A server `$routed` that returns `error({ message }, { status: 404 })`, in a built app and a real
 * browser (FINALIZE D7). Opened directly, the page answers 404 with the app's catch-all, and the
 * browser adopts that same page without asking the server again; a link to it from another page
 * shows the catch-all too. Until 2026-11-27 such a page answered 200 and showed nothing.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer, { type Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const chrome = browserExecutable() ?? undefined;

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Stories</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `import { error } from '@auwla/server';
function Home() { return <p data-home>Home</p>; }
function Story() {
  const story = $routed(({ params, request }) => {
    if (params.id === 'missing') return error({ message: 'No such story' }, { status: 404 });
    return { title: 'Story ' + params.id, language: request.headers.get('accept-language') };
  });
  return <article><h1 data-story>{story.title}</h1></article>;
}
function NotFound() {
  let clicks = 0;
  return <section><p data-not-found>Nothing here</p><button data-count onClick={() => clicks++}>{clicks}</button></section>;
}
export function App() {
  return <main route="/">
    <nav>
      <a route-to="/" data-to-home>Home</a>
      <a route-to={{ path: '/stories/:id', params: { id: '1' } }} data-to-found>Story 1</a>
      <a route-to={{ path: '/stories/:id', params: { id: 'missing' } }} data-to-missing>Missing</a>
    </nav>
    <Home route="/" />
    <Story route="/stories/:id" />
    <NotFound route="/*" />
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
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
  fixture = await mkdtemp(join(parent, 'routed-errors-built-'));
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

/** Opens a path, collecting errors and the `$routed` requests the browser sends. */
async function open(path: string): Promise<{ page: Page; status: number; errors: string[]; routed: string[] }> {
  const page = await browser!.newPage();
  const errors: string[] = [];
  const routed: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    // The browser logs the page's own 404, which is the point here; anything else is an error.
    if (message.type() === 'error' && message.location().url !== host!.url.origin + path) errors.push(message.text());
  });
  page.on('request', (request) => { if (request.url().includes('/_aw/routed')) routed.push(request.postData() ?? ''); });
  const response = await page.goto(host!.url.origin + path, { waitUntil: 'networkidle0' });
  return { page, status: response!.status(), errors, routed };
}

async function until(page: Page, errors: string[], test: () => boolean): Promise<void> {
  await page.waitForFunction(test, { timeout: 10_000, polling: 50 })
    .catch((error: unknown) => { throw new Error(`${String(error)}\n${errors.join('\n')}`); });
}

describe('a server $routed that returns error() in the browser', () => {
  it.skipIf(chrome === undefined)('opened directly: 404 with the catch-all, which the browser takes over as it is', async () => {
    const { page, status, errors, routed } = await open('/stories/missing');
    try {
      expect(status).toBe(404);
      expect(await page.$eval('[data-not-found]', (node) => node.textContent)).toBe('Nothing here');
      expect(await page.$('[data-story]')).toBeNull();
      // Taken over: the catch-all responds, and nothing asked the server for the story again.
      await page.click('[data-count]');
      await until(page, errors, () => document.querySelector('[data-count]')?.textContent === '1');
      expect(routed).toEqual([]);
      // A link away prepares the story it leads to, and shows it.
      await page.click('[data-to-found]');
      await until(page, errors, () => document.querySelector('[data-story]')?.textContent === 'Story 1');
      expect(await page.$('[data-not-found]')).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);

  it.skipIf(chrome === undefined)('keeps error() and the rest of @auwla/server out of the browser files', async () => {
    const files = (await readdir(join(fixture, 'dist'), { recursive: true }))
      .filter((name) => name.endsWith('.js') && !name.startsWith('server'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      expect(await readFile(join(fixture, 'dist', name), 'utf8')).not.toContain('requires an HTTP status');
    }
  });

  it.skipIf(chrome === undefined)('followed from another page: the catch-all at that URL', async () => {
    const { page, status, errors, routed } = await open('/');
    try {
      expect(status).toBe(200);
      await page.click('[data-to-missing]');
      await until(page, errors, () => document.querySelector('[data-not-found]') !== null);
      expect(new URL(page.url()).pathname).toBe('/stories/missing');
      expect(await page.$('[data-story]')).toBeNull();
      expect(routed).toHaveLength(1);
      // Back home, and to the missing story again: it is asked for again, and still missing.
      await page.click('[data-to-home]');
      await until(page, errors, () => document.querySelector('[data-home]') !== null);
      await page.click('[data-to-missing]');
      await until(page, errors, () => document.querySelector('[data-not-found]') !== null);
      expect(routed).toHaveLength(2);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
