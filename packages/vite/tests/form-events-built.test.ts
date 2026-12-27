/**
 * `bind` and `@event` modifiers in a built page, with a real browser typing in it. Only a browser
 * has what these depend on: a number box that holds text on its way to a number, a `currentTarget`
 * cleared after dispatch, a caret, and options the user picks. The page comes from the server, so
 * the browser's program first takes over the server's nodes.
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
  'index.html': '<!doctype html><html><head><title>Form</title><link rel="icon" href="data:,"></head><body><div id="root"><!--ssr-outlet--></div><script>window.served = [...document.querySelectorAll("#root main *")];</script><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import '@auwla/runtime/hydrate'; import { mount } from '@auwla/runtime'; import { App } from './App.auwla';
mount('root', App, { onHydrateError: (error) => console.error('Hydration failed: ' + String(error)) });`,
  'src/App.auwla': `export function App() {
  let amount = 0;
  let name = 'Ada';
  let level = 150;
  let limit = 200;
  let color = 'green';
  let colors = ['red', 'green', 'blue'];
  let start = 'green';
  let found = '';
  let saves = 0;
  let other = 0;
  return (
    <main>
      <input id="amount" type="number" step="any" bind=amount />
      <input id="name" bind=name />
      <input id="level" type="range" bind=level max={limit} />
      <select id="color" bind=color>for (const each of colors) { <option key={each} value={each}>each</option> }</select>
      <select id="start" value={start}>for (const each of colors) { <option key={each} value={each}>each</option> }</select>
      <input id="search" @input.debounce(20)={found = $event.currentTarget.value} />
      <button id="save" @click.once={saves++; other++}>"Save"</button>
      <button id="other" @click={other++}>"Other"</button>
      <p id="state">"{amount}|{name}|{level}|{color}|{found}|{saves}|{other}"</p>
    </main>
  );
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';
const app = serve({ define });
app.ssr(App);
export default app;`,
};

let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
let folder = '';
let host: ReturnType<typeof Bun.serve> | undefined;

beforeAll(async () => {
  if (chrome === undefined) return;
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  folder = await mkdtemp(join(parent, 'form-events-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(folder, name, '..'), { recursive: true });
    await writeFile(join(folder, name), text);
  }
  await (await createBuilder({ root: folder, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const { default: backend } = await import(pathToFileURL(join(folder, 'dist/server.js')).href) as { default: { fetch(request: Request): Promise<Response> } };
  host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => backend.fetch(request) });
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 60_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  await host?.stop(true);
  if (folder !== '') await rm(folder, { recursive: true, force: true });
});

async function open(): Promise<{ page: Page; problems: string[] }> {
  const page = await browser!.newPage();
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  await page.goto(`http://127.0.0.1:${host!.port}/`, { waitUntil: 'networkidle0' });
  return { page, problems };
}

const state = async (page: Page) => (await page.$eval('#state', (node) => node.textContent!)).split('|');
const value = (page: Page, selector: string) => page.$eval(selector, (node) => (node as HTMLInputElement).value);

describe.skipIf(chrome === undefined)('a form in a real browser', () => {
  it('lets a number be typed however it is written', async () => {
    const { page, problems } = await open();
    for (const [typed, number] of [['1.05', 1.05], ['-0.5', -0.5], ['1e5', 100000], ['007', 7], ['10.0', 10]] as const) {
      await page.focus('#amount');
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      expect((await state(page))[0]).toBe('NaN');
      await page.keyboard.type(typed);
      expect([await value(page, '#amount'), (await state(page))[0]]).toEqual([typed, String(number)]);
    }
    expect(problems).toEqual([]);
    await page.close();
  }, 60_000);

  it('takes over the server\'s controls, and keeps the caret, the limits and the choices', async () => {
    const { page, problems } = await open();
    expect(await page.evaluate(() => {
      const { served } = window as unknown as { served: Element[] };
      return served.length > 10 && served.every((element) => element.isConnected);
    })).toBe(true);
    expect(await value(page, '#level')).toBe('150');

    await page.$eval('#name', (node) => (node as HTMLInputElement).setSelectionRange(1, 1));
    await page.focus('#name');
    await page.keyboard.type('XY');
    expect([await value(page, '#name'), await page.$eval('#name', (node) => (node as HTMLInputElement).selectionStart)]).toEqual(['AXYda', 3]);

    await page.select('#color', 'blue');
    await page.select('#start', 'red');
    await page.click('#other');
    expect([await value(page, '#color'), await value(page, '#start')]).toEqual(['blue', 'red']);

    await page.type('#search', 'milk');
    await page.waitForFunction(() => document.querySelector('#state')!.textContent!.includes('milk'));
    await page.click('#save');
    await page.click('#save');
    expect(await state(page)).toEqual(['0', 'AXYda', '150', 'blue', 'milk', '1', '2']);
    expect(problems).toEqual([]);
    await page.close();
  }, 60_000);
});
