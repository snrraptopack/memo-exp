import { afterAll, expect, it } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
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

it.skipIf(executablePath === null)('builds and runs the universal counter in Chromium', async () => {
  const root = mkdtempSync(join(import.meta.dir, '../.counter-test-'));
  copies.push(root);
  cpSync(fixture, root, { recursive: true });

  await build({ root, logLevel: 'silent' });

  const host = await preview({ root, logLevel: 'silent', preview: { host: '127.0.0.1', port: 0 } });

  await (async () => {
    const url = host.resolvedUrls?.local[0];
    expect(url).toBeDefined();

    const browser = await puppeteer.launch({ executablePath: executablePath!, args: ['--no-sandbox'] });
    await exerciseCounter(browser, url!).finally(() => closeBrowser(browser));
  })().finally(() => host.close());
}, 35_000);

async function exerciseCounter(browser: Awaited<ReturnType<typeof puppeteer.launch>>, url: string): Promise<void> {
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

  // The web renderer should provide native focus and keyboard activation.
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
