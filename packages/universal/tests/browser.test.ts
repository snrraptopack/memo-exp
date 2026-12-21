import { afterAll, expect, it } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { build, preview } from 'vite';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const executablePath = browserExecutable();
const copies: string[] = [];

afterAll(() => {
  for (const copy of copies) {
    rmSync(copy, { recursive: true, force: true });
  }
});

it.skipIf(executablePath === null)('builds the shared counter in Chromium', async () => {
  await runDemo('counter', exerciseSharedCounter);
}, 60_000);

it.skipIf(executablePath === null)('preserves SVG and cleans up removed web controls', async () => {
  await runDemo('counter', exerciseWebChecks, './WebChecks.auwla');
}, 60_000);

it.skipIf(executablePath === null)('builds the shared todo app in Chromium, styled by its <style> blocks', async () => {
  await runDemo('todo', exerciseTodos);
}, 60_000);

it.skipIf(executablePath === null)('builds the travel list in Chromium, with pictures, menus kept out of the head, and saved places', async () => {
  await runDemo('places', exercisePlaces);
}, 60_000);

type Browser = Awaited<ReturnType<typeof puppeteer.launch>>;

/** Build a copy of `fixtures/<name>` with Vite, preview it, and run `exercise` in Chromium. */
async function runDemo(
  name: string,
  exercise: (browser: Browser, url: string) => Promise<void>,
  entry?: string,
): Promise<void> {
  const root = mkdtempSync(join(import.meta.dir, `../.${name}-test-`));
  copies.push(root);
  cpSync(join(import.meta.dir, 'fixtures', name), root, { recursive: true });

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

async function exerciseTodos(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForSelector('.row');

  /** The task titles on screen, top to bottom. */
  function titles() {
    return page.$$eval('.list .row .title', (nodes) => nodes.map((node) => node.textContent));
  }

  /** A style property of the first element matching `selector`, as the browser computed it. */
  function style(selector: string, property: string) {
    return page.$eval(selector, (node, name) => getComputedStyle(node).getPropertyValue(name), property);
  }

  async function waitForTitles(expected: string[]) {
    await page.waitForFunction((wanted) => {
      const shown = Array.from(document.querySelectorAll('.list .row .title'), (node) => node.textContent);
      return JSON.stringify(shown) === JSON.stringify(wanted);
    }, {}, expected);
  }

  // Open tasks first, then finished ones. The <head> sets the page title.
  expect(await titles()).toEqual(['Style the todo app', 'Try it on Android', 'Render Auwla on the desktop']);
  expect(await page.$eval('.count', (node) => node.textContent)).toBe('2 left');
  expect(await page.title()).toBe('2 left · Todos');

  // The <style> blocks reach the built-ins' elements, scoped to their components.
  expect(await style('.app', 'display')).toBe('flex');
  expect(await style('.add', 'background-color')).toBe('rgb(59, 107, 90)');
  expect(await style('.row', 'background-color')).toBe('rgb(255, 255, 255)');
  expect(await style('.row.done .title', 'text-decoration-line')).toBe('line-through');
  expect(await page.$eval('.add', (node) => (node as HTMLButtonElement).disabled)).toBe(true);

  // Type a task and press Enter: it joins the open tasks and the input empties.
  await page.type('.input', 'Buy milk');
  await page.waitForSelector('.add:enabled');
  await page.keyboard.press('Enter');
  await waitForTitles(['Style the todo app', 'Try it on Android', 'Buy milk', 'Render Auwla on the desktop']);
  expect(await page.$eval('.input', (node) => (node as HTMLInputElement).value)).toBe('');
  expect(await page.title()).toBe('3 left · Todos');

  // Finish "Style the todo app": its row moves below the open tasks as the same element.
  const styleRow = await page.$('.list .row');
  await page.click('.list .row .check');
  await waitForTitles(['Try it on Android', 'Buy milk', 'Render Auwla on the desktop', 'Style the todo app']);
  expect(await styleRow!.evaluate((node) => node === document.querySelector('.list .row:last-child'))).toBe(true);
  expect(await styleRow!.evaluate((node) => node.className)).toBe('row done');
  expect(await page.title()).toBe('2 left · Todos');

  // The chosen filter is filled, and shows only its tasks.
  const [all, active, done] = await page.$$('.filter');
  await done!.click();
  await waitForTitles(['Render Auwla on the desktop', 'Style the todo app']);
  expect(await style('.filter.selected', 'background-color')).toBe('rgb(59, 107, 90)');
  await active!.click();
  await waitForTitles(['Try it on Android', 'Buy milk']);
  await all!.click();

  // Reopening a finished task takes its strike away, and finishing it again brings it back.
  await all!.click();
  await waitForTitles(['Try it on Android', 'Buy milk', 'Render Auwla on the desktop', 'Style the todo app']);
  await page.click('.list .row:last-child .check');
  await waitForTitles(['Style the todo app', 'Try it on Android', 'Buy milk', 'Render Auwla on the desktop']);
  expect(await style('.list .row:first-child .title', 'text-decoration-line')).toBe('none');
  await page.click('.list .row:first-child .check');
  await waitForTitles(['Try it on Android', 'Buy milk', 'Render Auwla on the desktop', 'Style the todo app']);

  // Clear the finished tasks while Done shows both: the list empties at once.
  await done!.click();
  await waitForTitles(['Render Auwla on the desktop', 'Style the todo app']);
  await page.click('.clear');
  await page.waitForSelector('.empty');
  expect(await titles()).toEqual([]);
  expect(await page.$eval('.empty', (node) => node.textContent)).toBe('Nothing here.');
  expect(await page.$eval('.clear', (node) => (node as HTMLButtonElement).disabled)).toBe(true);

  // All shows the open tasks again; then one is deleted.
  await all!.click();
  await waitForTitles(['Try it on Android', 'Buy milk']);
  const tryRow = (await page.$$('.list .row'))[0]!;
  await (await tryRow.$('.remove'))!.click();
  await waitForTitles(['Buy milk']);
  expect(await page.title()).toBe('1 left · Todos');

  /** The tasks `storage` saved, read straight from the browser's localStorage. */
  function savedTodos() {
    return page.evaluate(() => JSON.parse(localStorage.getItem('auwla:todos') ?? 'null'));
  }

  // Every change was saved, so the list that is left is in localStorage.
  expect(await savedTodos()).toEqual([{ id: 4, title: 'Buy milk', done: false }]);

  // A reload shows the saved task, not the first-start ones.
  await page.reload();
  await page.waitForSelector('.row');
  expect(await titles()).toEqual(['Buy milk']);
  expect(await page.title()).toBe('1 left · Todos');

  // A task added after the reload gets an id of its own, past the saved one.
  await page.type('.input', 'Walk the dog');
  await page.keyboard.press('Enter');
  await waitForTitles(['Buy milk', 'Walk the dog']);
  expect(await savedTodos()).toEqual([
    { id: 4, title: 'Buy milk', done: false },
    { id: 5, title: 'Walk the dog', done: false },
  ]);
}

async function exercisePlaces(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForSelector('.card');

  /** The places on screen, top to bottom. */
  function names() {
    return page.$$eval('.list .card .name', (nodes) => nodes.map((node) => node.textContent));
  }

  async function waitForNames(expected: string[]) {
    await page.waitForFunction((wanted) => {
      const shown = Array.from(document.querySelectorAll('.list .card .name'), (node) => node.textContent);
      return JSON.stringify(shown) === JSON.stringify(wanted);
    }, {}, expected);
  }

  /** A style property of the first element matching `selector`, as the browser computed it. */
  function style(selector: string, property: string) {
    return page.$eval(selector, (node, name) => getComputedStyle(node).getPropertyValue(name), property);
  }

  /** The card showing `name`, to act on its buttons. */
  async function card(name: string) {
    const cards = await page.$$('.list .card');
    for (const each of cards) {
      if (await each.$eval('.name', (node) => node.textContent) === name) return each;
    }
    throw new Error(`No card shows "${name}".`);
  }

  const first = ['Kyoto', 'Santorini', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'];
  expect(await names()).toEqual(first);
  expect(await page.title()).toBe('4 to go · Wanderlist');
  expect(await page.$eval('.summary', (node) => node.textContent)).toBe('4 to go · 2 visited');
  // The bar's width is the visited share, 2 of 6.
  expect(await page.$eval('.progress', (node) => (node as HTMLElement).style.width)).toBe('33%');

  // The pictures load, and fill their boxes.
  await page.waitForFunction(() => {
    const picture = document.querySelector<HTMLImageElement>('.card .picture');
    return picture !== null && picture.complete && picture.naturalWidth > 0;
  });
  expect(await style('.card .picture', 'object-fit')).toBe('cover');
  expect(await page.$eval('.card .picture', (node) => node.getAttribute('alt'))).toBe('Kyoto');

  // The <style> blocks reach the built-ins: a rounded card, a gradient on the add button.
  expect(await style('.card', 'border-top-left-radius')).toBe('22px');
  expect(await style('.add', 'background-image')).toContain('linear-gradient');

  // The window menus are for a native window: a browser's head never gets them.
  expect(await page.$$eval('head menu, head menuitem', (nodes) => nodes.length)).toBe(0);

  // Add a place with its country: it joins the top, and the input empties.
  await page.type('.input', 'Lisbon, Portugal');
  await page.keyboard.press('Enter');
  await waitForNames(['Lisbon', ...first]);
  expect(await (await card('Lisbon')).$eval('.country', (node) => node.textContent)).toBe('Portugal');
  expect(await page.$eval('.input', (node) => (node as HTMLInputElement).value)).toBe('');
  expect(await page.title()).toBe('5 to go · Wanderlist');

  // Mark Kyoto visited: its card gets the badge and the pale button.
  await (await (await card('Kyoto')).$('.visit'))!.click();
  await page.waitForFunction(() => document.querySelectorAll('.card.visited').length === 3);
  const kyoto = await card('Kyoto');
  expect(await kyoto.$eval('.badge-label', (node) => node.textContent)).toBe('✓ Been there');
  expect(await kyoto.$eval('.visit-label', (node) => node.textContent)).toBe('Visited');
  expect(await page.title()).toBe('4 to go · Wanderlist');

  // Show the visited places, then remove Santorini from there.
  const [all, , visited] = await page.$$('.segment');
  await visited!.click();
  await waitForNames(['Kyoto', 'Santorini', 'Reykjavík']);
  expect(await style('.segment.selected', 'background-color')).toBe('rgb(255, 255, 255)');
  await (await (await card('Santorini')).$('.remove'))!.click();
  await waitForNames(['Kyoto', 'Reykjavík']);
  await all!.click();
  await waitForNames(['Lisbon', 'Kyoto', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia']);

  // A reload shows the saved places, and a place added then gets an id of its own.
  await page.reload();
  await page.waitForSelector('.card');
  expect(await names()).toEqual(['Lisbon', 'Kyoto', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia']);
  await page.type('.input', 'Oslo');
  await page.keyboard.press('Enter');
  await waitForNames(['Oslo', 'Lisbon', 'Kyoto', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia']);
  expect(await (await card('Oslo')).$eval('.country', (node) => node.textContent)).toBe('Somewhere new');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('auwla:places') ?? 'null'));
  expect(saved.map((place: { id: number }) => place.id)).toEqual([8, 7, 1, 3, 4, 5, 6]);
}
