import { afterAll, expect, it } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { build, preview } from 'vite';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const executablePath = browserExecutable();
const fixture = join(import.meta.dir, 'fixtures/counter');
const copies: string[] = [];

afterAll(() => {
  for (const copy of copies) {
    rmSync(copy, { recursive: true, force: true });
  }
});

it.skipIf(executablePath === null)('builds the shared counter in Chromium', async () => {
  await runDemo(exerciseSharedCounter);
}, 60_000);

it.skipIf(executablePath === null)('preserves SVG and cleans up removed web controls', async () => {
  await runDemo(exerciseWebChecks, './WebChecks.auwla');
}, 60_000);

type Browser = Awaited<ReturnType<typeof puppeteer.launch>>;

async function runDemo(exercise: (browser: Browser, url: string) => Promise<void>, entry?: string): Promise<void> {
  const root = mkdtempSync(join(import.meta.dir, '../.counter-test-'));
  copies.push(root);
  cpSync(fixture, root, { recursive: true });

  if (entry !== undefined) {
    const main = join(root, 'main.ts');
    const source = readFileSync(main, 'utf8');
    writeFileSync(main, source.replace('./App.auwla', entry));
  }

  await build({ root, logLevel: 'silent' });

  const host = await preview({ root, logLevel: 'silent', preview: { host: '127.0.0.1', port: 0 } });

  await (async () => {
    const url = host.resolvedUrls?.local[0];
    expect(url).toBeDefined();

    const browser = await puppeteer.launch({ executablePath: executablePath!, args: ['--no-sandbox'] });
    await exercise(browser, url!).finally(() => closeBrowser(browser));
  })().finally(() => host.close());
}

async function exerciseSharedCounter(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);

  const toggle = '#app > div > button';
  const first = '#app > div > div:nth-of-type(1)';
  const second = '#app > div > div:nth-of-type(2)';
  const button = `${first} button`;
  await page.waitForSelector(button);

  function labels(section: string) {
    return page.$$eval(`${section} span`, (nodes) => {
      return nodes.map((label) => label.textContent);
    });
  }

  expect(await page.$eval(toggle, (node) => node.textContent)).toBe('Toggle first counter');
  expect(await page.$$eval('#app button', (buttons) => buttons.length)).toBe(3);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);

  const countLabel = await page.$(`${first} span`);
  await page.focus(button);
  await page.keyboard.press('Space');
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${first} span`);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);

  await page.click(button);
  await page.click(button);
  await page.waitForSelector(`${button}:disabled`);
  await page.$eval(button, (node) => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(await labels(first)).toEqual(['Count 3', 'Double 6', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await countLabel!.evaluate((node, selector) => {
    return node === document.querySelector(selector);
  }, `${first} span`)).toBe(true);

  const secondButton = await page.$(`${second} button`);
  await page.click(`${second} button`);
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${second} span`);

  await page.click(toggle);
  await page.waitForSelector(button, { hidden: true });
  expect(await labels(first)).toEqual([]);
  expect(await labels(second)).toEqual(['Count 1', 'Double 2', 'Increment']);

  await page.click(toggle);
  await page.waitForSelector(`${button}:enabled`);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await countLabel!.evaluate((node) => node.isConnected)).toBe(false);
  expect(await secondButton!.evaluate((node, selector) => {
    return node === document.querySelector(selector);
  }, `${second} button`)).toBe(true);

  await page.click(button);
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${first} span`);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);
  expect(await labels(second)).toEqual(['Count 1', 'Double 2', 'Increment']);
}

async function exerciseWebChecks(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForSelector('[aria-label="First counter"] button');

  const first = '[aria-label="First counter"]';
  const second = '[aria-label="Second counter"]';
  const button = `${first} button`;

  function labels(section: string) {
    return page.$eval(section, (node) => {
      return Array.from(node.querySelectorAll('span'), (label) => label.textContent);
    });
  }

  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);

  const svgNamespaces = await page.$$eval('svg view, svg text', (nodes) => {
    return nodes.map((node) => node.namespaceURI);
  });
  expect(svgNamespaces).toEqual(['http://www.w3.org/2000/svg', 'http://www.w3.org/2000/svg']);

  await page.focus(button);
  await page.keyboard.press('Space');
  await page.waitForFunction((region) => document.querySelector(region)?.textContent?.includes('Count 1'), {}, first);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);

  await page.click(button);
  await page.click(button);
  await page.waitForSelector(`${button}:disabled`);
  await page.$eval(button, (node) => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(await labels(first)).toEqual(['Count 3', 'Double 6', 'Increment']);

  const toggle = '#app button';
  await page.click(toggle);
  await page.waitForSelector(button, { hidden: true });
  await page.click(toggle);
  await page.waitForSelector(button);

  // Keep an enabled button while its component is removed. The surviving
  // total would change if a late event reached the retired handler.
  const retired = await page.$(button);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  await page.click(toggle);
  await page.waitForSelector(button, { hidden: true });
  await retired!.evaluate((node) => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  await page.click(toggle);
  await page.waitForSelector(button);
  await page.click(button);
  await page.waitForFunction((region) => document.querySelector(region)?.textContent?.includes('Count 1'), {}, first);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await page.$eval('#press-count', (node) => node.textContent)).toBe('Total presses 4');
}
