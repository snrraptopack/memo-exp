/**
 * `$id()` in a built app and a real browser: the server writes the ids the browser computes, so the
 * browser adopts the server's nodes, every request gets the same ids, and each copy's label points
 * at its own input, rows included.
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
  // The inline script runs while the page parses, before the browser program: it keeps the server's inputs.
  'index.html': '<!doctype html><html><head><title>Ids</title><link rel="icon" href="data:,"></head><body><div id="root"><!--ssr-outlet--></div><script>window.served = [...document.querySelectorAll("#root input")];</script><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import '@auwla/runtime/hydrate'; import { mount } from '@auwla/runtime'; import { App } from './App';
mount('root', App, { onHydrateError: (error) => console.error('Hydration failed: ' + String(error)) });`,
  'src/App.tsx': `function Field(props: { label: string }) {
  const input = $id();
  const hint = $id();
  return <p>
    <label for={input}>{props.label}</label>
    <input id={input} aria-describedby={hint} />
    <small id={hint}>Required</small>
  </p>;
}
export function App() {
  let people = ['Ada', 'Grace'];
  return <main>
    <Field label="Billing" />
    <Field label="Shipping" />
    <section>{people.map((name) => <Field key={name} label={name} />)}</section>
    <button data-add onClick={() => { people = [...people, 'Linus']; }}>Add</button>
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
  fixture = await mkdtemp(join(parent, 'ids-built-'));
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

/** The ids and label targets in a page's markup, in document order. */
function idsIn(html: string): { ids: string[]; targets: string[] } {
  const root = html.slice(html.indexOf('<div id="root">') + '<div id="root">'.length);
  return {
    ids: [...root.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!),
    targets: [...root.matchAll(/ for="([^"]+)"/g)].map((match) => match[1]!),
  };
}

describe('$id() in a browser', () => {
  it.skipIf(chrome === undefined)('writes the same ids on the server and in the browser, one set per copy', async () => {
    const served = idsIn(await (await fetch(host!.url.origin + '/')).text());
    // Two fields and two rows, each with an input and a hint.
    expect(served.ids).toHaveLength(8);
    expect(new Set(served.ids).size).toBe(8);
    expect(served.targets).toEqual(served.ids.filter((_, index) => index % 2 === 0));
    // Ids come from the place in the tree, not from what the server rendered before.
    expect(idsIn(await (await fetch(host!.url.origin + '/')).text())).toEqual(served);

    const page = await browser!.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warn') errors.push(message.text()); });
    try {
      await page.goto(host!.url.origin + '/', { waitUntil: 'networkidle0' });
      const adopted = await page.evaluate(() => {
        const inputs = [...document.querySelectorAll('#root input')];
        const parsed = (window as unknown as { served: Element[] }).served;
        return {
          ids: [...document.querySelectorAll('#root [id]')].map((node) => node.id),
          targets: [...document.querySelectorAll('#root label')].map((node) => (node as HTMLLabelElement).htmlFor),
          // The browser program adopted the server's inputs rather than making new ones.
          kept: parsed.length === inputs.length && inputs.every((input, index) => input === parsed[index]),
        };
      });
      expect(adopted.ids).toEqual(served.ids);
      expect(adopted.targets).toEqual(served.targets);
      expect(adopted.kept).toBe(true);

      // Clicking each label focuses the input in its own copy.
      const labels = await page.$$('#root label');
      for (const [index, label] of labels.entries()) {
        await label.click();
        expect(await page.evaluate(() => document.activeElement?.id ?? null)).toBe(served.targets[index]!);
      }

      // A row added in the browser gets ids of its own.
      await page.click('[data-add]');
      await page.waitForFunction(() => document.querySelectorAll('#root input').length === 5, { timeout: 10_000 });
      const after = await page.evaluate(() => [...document.querySelectorAll('#root input')].map((node) => node.id));
      expect(new Set(after).size).toBe(5);
      expect(after.slice(0, 4)).toEqual(served.targets);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
