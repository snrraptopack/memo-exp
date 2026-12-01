import { afterAll, expect, it } from 'bun:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import viteAdapter from '@auwla/vite';
import puppeteer, { type Browser } from 'puppeteer-core';
import { createServer, type ViteDevServer } from 'vite';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

let root: string | undefined;
let server: ViteDevServer | undefined;
let browser: Browser | undefined;
const chrome = browserExecutable();

afterAll(async () => {
  if (browser) {
    await closeBrowser(browser);
  }
  await server?.close();
  if (root) {
    await rm(root, { recursive: true, force: true });
  }
});

it.skipIf(chrome === null)('patches a prose edit while keeping the mounted counter and its state', async () => {
  root = await mkdtemp(join(import.meta.dirname, '../.document-hot-'));
  await cp(join(import.meta.dirname, 'fixtures/guide'), root, { recursive: true });
  server = await createServer({
    root, configFile: false, logLevel: 'error',
    plugins: [viteAdapter({ clientEntry: 'src/main.ts' })],
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') {
    throw new Error('The development server has no TCP port');
  }
  browser = await puppeteer.launch({ executablePath: chrome!, args: ['--no-sandbox'], headless: true });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'networkidle0' });
  const originalButton = await page.waitForSelector('button');
  await originalButton!.click();
  await page.waitForFunction(() => document.querySelector('button')?.textContent === 'Count: 1');

  const guide = join(root, 'src/Guide.auwla.md');
  const source = await readFile(guide, 'utf8');
  await writeFile(guide, source.replace('Edit this paragraph.', 'This paragraph changed.'));
  await page.waitForFunction(() => [...document.querySelectorAll('p')].some(p => p.textContent === 'This paragraph changed.'), { timeout: 10000 });
  expect(await originalButton!.evaluate(node => node === document.querySelector('button'))).toBe(true);
  expect(await originalButton!.evaluate(node => node.textContent)).toBe('Count: 1');
  await originalButton!.click();
  await page.waitForFunction(() => document.querySelector('button')?.textContent === 'Count: 2');

  await writeFile(guide, source.replace('Edit this paragraph.', 'A second edit.'));
  await page.waitForFunction(() => [...document.querySelectorAll('p')].some(p => p.textContent === 'A second edit.'), { timeout: 10000 });
  expect(await originalButton!.evaluate(node => node.textContent)).toBe('Count: 2');

  await writeFile(guide, source.replace('Document imports work', 'The heading changed'));
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'The heading changed', { timeout: 10000 });
}, 30_000);
