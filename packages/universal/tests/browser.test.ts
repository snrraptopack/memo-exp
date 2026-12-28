import { afterAll, expect, it } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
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

it.skipIf(executablePath === null)('preserves SVG, and starts a removed counter afresh', async () => {
  await runDemo('counter', exerciseWebChecks, './WebChecks.auwla');
}, 60_000);

it.skipIf(executablePath === null)('builds the shared todo app in Chromium, styled by its <style> blocks', async () => {
  await runDemo('todo', exerciseTodos);
}, 60_000);

it.skipIf(executablePath === null)('builds the travel list in Chromium, with pictures, menus kept out of the head, and saved places', async () => {
  await runDemo('places', exercisePlaces);
}, 60_000);

it.skipIf(executablePath === null)('turns swiped pages and opens a dialog in Chromium', async () => {
  await runDemo('core', exercisePagesAndDialog);
}, 60_000);

it.skipIf(executablePath === null)('builds Huddle with its server, where two pages see each other\'s messages live', async () => {
  await runFullStackDemo('huddle', exerciseHuddle);
}, 120_000);

/** The core fixture's swiped pages, which snap to each, and its dialog, which is the browser's own. */
async function exercisePagesAndDialog(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);
  const shown = () => page.evaluate(() => {
    const pager = document.querySelector('.pager')!;
    const left = pager.getBoundingClientRect().left;
    const here = [...pager.children].filter((leaf) => Math.abs(leaf.getBoundingClientRect().left - left) < 1);
    return `${here.map((leaf) => leaf.textContent).join()}, ${document.querySelector('.page-number')!.textContent}`;
  });
  const settles = (wanted: string) => page.waitForFunction((text) => document.querySelector('.page-number')!.textContent === text, {}, wanted);
  const rest = () => new Promise((resolve) => { setTimeout(resolve, 700); });

  await page.waitForSelector('.pager');
  expect(await shown()).toBe('two, page 1');
  // The app turns it, then the person does.
  await page.evaluate(() => (document.querySelector('.pager-part') as HTMLElement).click());
  await rest();
  expect(await shown()).toBe('three, page 2');
  await page.evaluate(() => document.querySelector('.pager')!.scrollTo({ left: 0, behavior: 'smooth' }));
  await settles('page 0');
  expect(await shown()).toBe('one, page 0');

  const dialog = () => page.evaluate(() => {
    const open = document.querySelector('dialog');
    const box = open?.firstElementChild!.getBoundingClientRect();
    return `${document.querySelector('.answers')!.textContent}, ${open === null ? 'none' : `${open.matches(':modal')} ${box!.width === innerWidth && box!.height === innerHeight}`}`;
  });
  const ask = () => page.evaluate(() => (document.querySelector('.asking') as HTMLElement).click());
  await ask();
  expect(await dialog()).toBe('closed 0, true true');
  // Inside it nothing closes; beside its content, and with Esc, it does.
  await page.click('.sheet');
  expect(await dialog()).toBe('closed 0, true true');
  await page.mouse.click(5, 5);
  expect(await dialog()).toBe('closed 1, none');
  await ask();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('dialog') === null);
  expect(await dialog()).toBe('closed 2, none');
}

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

  // The app's view holds the toggle, the first counter's view, then the second counter.
  const toggle = '#app .toggle';
  const first = '#app > div > div:nth-of-type(2)';
  const second = '#app > div > div:nth-of-type(3)';
  const button = `${first} .increment`;
  await page.waitForSelector(button);

  function labels(section: string) {
    return page.$$eval(`${section} span`, (nodes) => {
      return nodes.map((label) => label.textContent);
    });
  }

  expect(await page.$eval(toggle, (node) => node.textContent)).toBe('Toggle first counter');
  expect(await page.$$eval('#app .toggle, #app .increment', (views) => views.length)).toBe(3);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);

  const countLabel = await page.$(`${first} span`);
  await page.click(button);
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${first} span`);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);

  await page.click(button);
  await page.click(button);
  // A disabled View says so with aria-disabled, and passes no click on to its handler.
  await page.waitForSelector(`${button}[aria-disabled="true"]`);
  await page.$eval(button, (node) => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(await labels(first)).toEqual(['Count 3', 'Double 6', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await countLabel!.evaluate((node, selector) => {
    return node === document.querySelector(selector);
  }, `${first} span`)).toBe(true);

  const secondButton = await page.$(`${second} .increment`);
  await page.click(`${second} .increment`);
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${second} span`);

  await page.click(toggle);
  await page.waitForSelector(button, { hidden: true });
  expect(await labels(first)).toEqual([]);
  expect(await labels(second)).toEqual(['Count 1', 'Double 2', 'Increment']);

  await page.click(toggle);
  await page.waitForSelector(`${button}:not([aria-disabled])`);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);
  expect(await countLabel!.evaluate((node) => node.isConnected)).toBe(false);
  expect(await secondButton!.evaluate((node, selector) => {
    return node === document.querySelector(selector);
  }, `${second} .increment`)).toBe(true);

  await page.click(button);
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent === 'Count 1', {}, `${first} span`);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);
  expect(await labels(second)).toEqual(['Count 1', 'Double 2', 'Increment']);
}

async function exerciseWebChecks(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForSelector('[aria-label="First counter"] .increment');

  const first = '[aria-label="First counter"]';
  const second = '[aria-label="Second counter"]';
  const button = `${first} .increment`;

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

  await page.click(button);
  await page.waitForFunction((region) => document.querySelector(region)?.textContent?.includes('Count 1'), {}, first);
  expect(await labels(first)).toEqual(['Count 1', 'Double 2', 'Increment']);
  expect(await labels(second)).toEqual(['Count 0', 'Double 0', 'Increment']);

  await page.click(button);
  await page.click(button);
  // A disabled View says so with aria-disabled, and passes no click on to its handler.
  await page.waitForSelector(`${button}[aria-disabled="true"]`);
  await page.$eval(button, (node) => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(await labels(first)).toEqual(['Count 3', 'Double 6', 'Increment']);

  const toggle = '#app .toggle';
  // Removing the first counter and showing it again starts it afresh.
  await page.click(toggle);
  await page.waitForSelector(button, { hidden: true });
  await page.click(toggle);
  await page.waitForSelector(button);
  expect(await labels(first)).toEqual(['Count 0', 'Double 0', 'Increment']);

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
  expect(await page.$eval('.add', (node) => node.getAttribute('aria-disabled'))).toBe('true');

  // Type a task and press Enter: it joins the open tasks and the input empties.
  await page.type('.input', 'Buy milk');
  await page.waitForSelector('.add:not([aria-disabled])');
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
  expect(await page.$eval('.clear', (node) => node.getAttribute('aria-disabled'))).toBe('true');

  // All shows the open tasks again; then one is deleted.
  await all!.click();
  await waitForTitles(['Try it on Android', 'Buy milk']);
  const tryRow = (await page.$$('.list .row'))[0]!;
  await (await tryRow.$('.remove'))!.click();
  await waitForTitles(['Buy milk']);
  expect(await page.title()).toBe('1 left · Todos');

  /** The tasks the app saved, read straight from the browser's localStorage. */
  function savedTodos() {
    return page.evaluate(() => JSON.parse(localStorage.getItem('todos') ?? 'null'));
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
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('places') ?? 'null'));
  expect(saved.map((place: { id: number }) => place.id)).toEqual([8, 7, 1, 3, 4, 5, 6]);
}

/**
 * Build a copy of the full-stack `fixtures/<name>` with Auwla's command line (client and server),
 * start its server with Bun, and run `exercise` in Chromium against it.
 */
async function runFullStackDemo(
  name: string,
  exercise: (browser: Browser, origin: string) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(import.meta.dir, `../.${name}-test-`));
  copies.push(root);
  cpSync(join(import.meta.dir, 'fixtures', name), root, { recursive: true });

  const cli = join(import.meta.dir, '../../vite/dist/cli.js');
  const built = spawnSync('node', [cli, 'build', '--config', join(root, 'vite.config.ts')], { encoding: 'utf8' });
  expect(built.status, built.stderr).toBe(0);
  // `universal: true`: the build also made the app's Lynx bundle, from the same files.
  expect(existsSync(join(root, 'dist', 'native', 'app.bundle'))).toBe(true);

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn('bun', [join(root, 'dist/server.js')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });

  try {
    await waitForServer(`${origin}/`);
    const browser = await puppeteer.launch({ executablePath: executablePath!, args: ['--no-sandbox'] });
    await exercise(browser, origin).finally(() => closeBrowser(browser));
  } finally {
    server.kill();
  }
}

/** A port nothing listens on, found by letting the system pick one. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address !== null ? address.port : 0));
    });
  });
}

/** Wait until `url` answers, for a server that has just started. */
async function waitForServer(url: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(100);
  }
  throw new Error(`${url} did not answer within 15 seconds.`);
}

async function exerciseHuddle(browser: Browser, origin: string): Promise<void> {
  const page = await browser.newPage();

  // Hold the app's scripts back until a name is typed into the server's page, as someone quick
  // would type before hydration: the name must survive it.
  let typedName!: () => void;
  const nameTyped = new Promise<void>((resolve) => {
    typedName = resolve;
  });
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.js')) {
      void nameTyped.then(() => request.continue());
    } else {
      void request.continue();
    }
  });
  // The page cannot finish loading while its scripts wait, so this waits for its HTML instead.
  const loading = page.goto(`${origin}/`);
  await page.waitForSelector('.identity-input');

  /** Each message on a channel page, as "author: text". */
  function messages(on: typeof page) {
    return on.$$eval('.message', (rows) => rows.map((row) => {
      return `${row.querySelector('.author')!.textContent}: ${row.querySelector('.text')!.textContent}`;
    }));
  }

  /** Wait until a channel page shows `count` messages. */
  function waitForMessages(on: typeof page, count: number) {
    // By time: the first page stands behind the second, and a page there gets no animation frames.
    return on.waitForFunction((wanted) => document.querySelectorAll('.message').length === wanted, { polling: 50 }, count);
  }

  // The server rendered the list, with each channel's newest message.
  await page.waitForSelector('.channel');
  expect(await page.$eval('.summary', (node) => node.textContent)).toBe('3 channels · 4 messages');
  expect(await page.$$eval('.channel .channel-name', (nodes) => nodes.map((node) => node.textContent)))
    .toEqual(['general', 'design', 'launch']);

  // Pick a name before the scripts run, then let them run: the page hydrates with the name kept.
  // Then open #general: a link, which the router follows without loading a page.
  await page.type('.identity-input', 'Web');
  typedName();
  await loading;
  await page.waitForFunction(() => document.querySelector('.badge-letters')?.textContent === 'W');
  expect(await page.$eval('.identity-input', (input) => (input as HTMLInputElement).value)).toBe('Web');
  await page.click('.channel');
  await page.waitForSelector('.room');
  expect(new URL(page.url()).pathname).toBe('/channels/general');
  expect(await page.$eval('.room', (node) => node.textContent)).toBe('#general');
  await waitForMessages(page, 2);

  // Send a message with Enter: it shows once the server has it, as one of this page's own.
  await page.type('.input', 'Hello from the browser');
  await page.keyboard.press('Enter');
  await waitForMessages(page, 3);
  expect((await messages(page))[2]).toBe('Web: Hello from the browser');
  expect(await page.$$eval('.message.mine', (rows) => rows.length)).toBe(1);

  // A second page on the same channel shows it too, and so do both when someone else writes.
  const second = await browser.newPage();
  await second.goto(`${origin}/channels/general`);
  await waitForMessages(second, 3);
  const posted = await fetch(`${origin}/_fn/chat/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channelId: 'general', author: 'Desk', text: 'Seen it on the desktop' }),
  });
  expect(posted.ok).toBe(true);
  await waitForMessages(page, 4);
  await waitForMessages(second, 4);
  expect((await messages(second))[3]).toBe('Desk: Seen it on the desktop');

  // Back to the list: the channel shows its newest message and its count. The first page has to be
  // in front again for Chromium to deliver the click.
  await page.bringToFront();
  await page.click('.back');
  await page.waitForSelector('.channel');
  expect(await page.$eval('.channel .channel-preview', (node) => node.textContent)).toBe('Desk: Seen it on the desktop');
  expect(await page.$eval('.channel .count-label', (node) => node.textContent)).toBe('4');
}
