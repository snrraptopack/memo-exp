/**
 * What the starter tests share: starting and stopping servers, and each starter's page used as a
 * person uses it: the full-stack notes (`expectNotesFlow`), and the universal starters' tasks and
 * notes (`expectTasksFlow`, `expectUniversalNotesFlow`). `tests/templates.test.ts` runs the
 * templates against the workspace; `e2e/packed.test.ts` runs a starter installed from packed
 * tarballs.
 */
import { expect } from 'bun:test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import puppeteer, { type Page } from 'puppeteer-core';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

export const environment: NodeJS.ProcessEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', NODE_ENV: undefined };

/** Runs a command to completion; it must succeed. Package managers need a shell on Windows. */
export function run(cwd: string, command: string, args: readonly string[], timeout = 300_000): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: environment, timeout, shell: process.platform === 'win32' });
  const output = `${result.stdout}${result.stderr}`;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status ?? result.error?.message}):\n${output}`);
  return output;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
  const { port } = server.address() as { port: number };
  await new Promise(closed => server.close(closed));
  return port;
}

/** Servers a test started, stopped by `stopAll` even when the test fails. */
const running: ChildProcess[] = [];

/** Starts a server and waits until its page answers. */
export interface Server {
  readonly origin: string;
  /** What the server printed so far, for a failure's message. */
  output(): string;
  stop(): void;
}

export async function serve(cwd: string, command: string, args: readonly string[], port: number): Promise<Server> {
  const child = spawn(command, args, {
    cwd, env: { ...environment, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    shell: process.platform === 'win32' && !command.includes('/') && !command.includes('\\'),
  });
  running.push(child);
  let output = '';
  child.stdout!.on('data', chunk => { output += chunk; });
  child.stderr!.on('data', chunk => { output += chunk; });
  // The address the server prints. Vite listens on this name alone, which Windows reads as IPv6's `::1`.
  const origin = `http://localhost:${port}`;
  for (let attempt = 0; attempt < 480; attempt++) {
    if (child.exitCode !== null) throw new Error(`${command} ${args.join(' ')} exited:\n${output}`);
    if (await fetch(origin).then(response => response.ok, () => false)) return { origin, output: () => output, stop: () => stop(child) };
    await Bun.sleep(250);
  }
  stop(child);
  throw new Error(`${command} ${args.join(' ')} never answered:\n${output}`);
}

/** Ends a server and what it started (workerd, a Bun child), by its process id. */
function stop(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill();
}

export function stopAll(): void {
  for (const child of running.splice(0)) stop(child);
}

/**
 * The starter's notes page, as a person uses it, in two tabs: rendered on the server, an empty note
 * is refused with the server's message, and a note added in one tab appears in the other through
 * the live read, and the field clears. With `stayOpen`, both tabs then stay open that long, and a
 * second note must still reach the other tab: the live read holds past heartbeats and timeouts.
 */
export async function expectNotesFlow(server: Server, options: { stayOpen?: number } = {}): Promise<void> {
  const { origin } = server;
  const html = (await (await fetch(origin)).text()).replace(/<!--[^>]*-->/g, '');
  expect(html).toContain('This page was rendered on the server.');
  expect(html).toContain('No notes yet.');

  const executable = browserExecutable();
  if (executable === null) throw new Error('No Chromium browser found: set AUWLA_CHROME_PATH.');
  const browser = await puppeteer.launch({ executablePath: executable, headless: true, protocolTimeout: 30_000 });
  const errors: string[] = [];
  // Everything the tabs did, for a failure's message.
  const started = Date.now();
  const log: string[] = [];
  const open = async (name: string) => {
    const page = await browser.newPage();
    const note = (line: string) => log.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${name}: ${line}`);
    page.on('pageerror', error => { errors.push(String(error)); note(`pageerror ${String(error)}`); });
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) note(`navigated to ${frame.url()}`); });
    page.on('response', response => {
      const type = response.headers()['content-type'] ?? '';
      if (response.request().resourceType() === 'script' && !type.includes('javascript')) note(`script ${response.url()} answered ${response.status()} ${type}`);
    });
    page.on('console', message => {
      note(`${message.type()} ${message.text().slice(0, 300)}`);
      // The refused empty note is a 400 the browser logs; anything else is a failure.
      if (message.type() === 'error' && !message.text().includes('status of 400')) errors.push(message.text());
    });
    // Loaded and taken over: in development an installed project's runtime arrives as many
    // modules, and a click before the app takes over the page is a plain form submit. At most two
    // connections stay open: the live read's, and one more.
    await page.goto(origin, { waitUntil: 'networkidle2' });
    return page;
  };
  let writer: Awaited<ReturnType<typeof open>> | undefined;
  try {
    writer = await open('writer');
    const reader = await open('reader');
    // A tab behind another doesn't render, and Puppeteer's click waits for the element to render.
    await writer.bringToFront();
    const field = 'input[aria-label="New note"]';
    // First the refusal: the server's message appears only once the app runs the form.
    await writer.click('button[type="submit"]');
    await writer.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent === 'Write something first.', { timeout: 15_000, polling: 100 });

    const page = writer;
    const add = async (note: string) => {
      await page.type(field, note);
      await page.click('button[type="submit"]');
      for (const tab of [page, reader]) {
        await tab.waitForFunction(
          (text: string) => [...document.querySelectorAll('li .note-text, li')].some(item => item.textContent?.trim() === text),
          { timeout: 15_000, polling: 100 }, note);
      }
      expect(await page.$eval(field, input => (input as HTMLInputElement).value)).toBe('');
    };
    await add('First note');

    if (options.stayOpen !== undefined) {
      await Bun.sleep(options.stayOpen);
      await add('Second note');
    }
    expect(errors).toEqual([]);
  } catch (failure) {
    // What the tabs, the page and the server did, since a browser failure says little on its own.
    const main = await writer?.$eval('main', element => element.outerHTML).catch(() => '(no page)');
    throw new Error([
      String(failure), '', 'Tabs:', ...log, '', 'Writer page:', main ?? '(not opened)', '', 'Server:', server.output().slice(-6_000),
    ].join('\n'));
  } finally {
    await closeBrowser(browser);
  }
}

/** The text of every element matching `selector`, in order. */
async function textsOf(page: Page, selector: string): Promise<string[]> {
  return await page.$$eval(selector, elements => elements.map(element => element.textContent?.trim() ?? ''));
}

/** Wait until the elements matching `selector` show exactly `expected`, in order. */
async function waitForTexts(page: Page, selector: string, expected: readonly string[]): Promise<void> {
  await page.waitForFunction(
    (query: string, wanted: string[]) => {
      const shown = [...document.querySelectorAll(query)].map(element => element.textContent?.trim() ?? '');
      return shown.length === wanted.length && shown.every((text, index) => text === wanted[index]);
    },
    { timeout: 15_000, polling: 100 },
    selector,
    [...expected],
  );
}

/** A Chromium browser, or a failure that says how to give the tests one. */
async function launchBrowser() {
  const executable = browserExecutable();
  if (executable === null) throw new Error('No Chromium browser found: set AUWLA_CHROME_PATH.');
  return await puppeteer.launch({ executablePath: executable, headless: true, protocolTimeout: 30_000 });
}

/**
 * The universal starter's tasks in a browser, as a person uses them: it starts with its two tasks
 * and the title `2 left · <name>`; a task typed and submitted with Enter joins the top and the
 * field empties; ticking it leaves two open; and the page loaded again shows the same tasks, saved
 * in `localStorage`.
 */
export async function expectTasksFlow(server: Server, name: string): Promise<void> {
  const browser = await launchBrowser();
  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => { errors.push(String(error)); });
    await page.goto(server.origin, { waitUntil: 'networkidle0' });

    const firstTasks = ['Edit src/App.auwla and save to see the change', 'Open the same app in a desktop window'];
    await waitForTexts(page, '.task-title', firstTasks);
    expect(await page.title()).toBe(`2 left · ${name}`);

    await page.type('.input', 'Buy milk');
    await page.keyboard.press('Enter');
    await waitForTexts(page, '.task-title', ['Buy milk', ...firstTasks]);
    expect(await page.$eval('.input', input => (input as HTMLInputElement).value)).toBe('');
    await waitForTexts(page, '.badge-label', ['3 left']);

    // Tick the new task: the first row's check.
    await page.click('.row .check');
    await waitForTexts(page, '.badge-label', ['2 left']);
    expect(await page.title()).toBe(`2 left · ${name}`);

    await page.reload({ waitUntil: 'networkidle0' });
    await waitForTexts(page, '.task-title', ['Buy milk', ...firstTasks]);
    expect(await page.$$eval('.row', rows => rows.map(row => row.classList.contains('done')))).toEqual([true, false, false]);
    expect(errors).toEqual([]);
  } catch (failure) {
    throw new Error(`${String(failure)}\n\nPage errors: ${errors.join('\n')}\n\nServer: ${server.output().slice(-4_000)}`);
  } finally {
    await closeBrowser(browser);
  }
}

/**
 * The universal full-stack starter's notes in a browser, in two tabs: rendered on the server, an
 * empty note is refused with the server's message, and a note added in one tab appears in the
 * other through the live read, and the field empties.
 */
export async function expectUniversalNotesFlow(server: Server): Promise<void> {
  const html = (await (await fetch(server.origin)).text()).replace(/<!--[^>]*-->/g, '');
  expect(html).toContain('Open it in a browser and on the desktop');
  expect(html).toContain('No notes yet.');

  const browser = await launchBrowser();
  const errors: string[] = [];
  try {
    const open = async () => {
      const page = await browser.newPage();
      page.on('pageerror', error => { errors.push(String(error)); });
      page.on('console', message => {
        // The refused empty note is a 400 the browser logs; anything else is a failure.
        if (message.type() === 'error' && !message.text().includes('status of 400')) errors.push(message.text());
      });
      await page.goto(server.origin, { waitUntil: 'networkidle2' });
      return page;
    };
    const writer = await open();
    const reader = await open();
    await writer.bringToFront();

    // The refusal: the server's message shows once the app has taken the page over.
    await writer.click('.add');
    await waitForTexts(writer, '.failure', ['Write something first.']);

    await writer.type('.input', 'First note');
    await writer.click('.add');
    for (const tab of [writer, reader]) {
      await waitForTexts(tab, '.note-text', ['First note']);
    }
    expect(await textsOf(writer, '.failure')).toEqual([]);
    expect(await writer.$eval('.input', input => (input as HTMLInputElement).value)).toBe('');
    expect(errors).toEqual([]);
  } catch (failure) {
    throw new Error(`${String(failure)}\n\nPage errors: ${errors.join('\n')}\n\nServer: ${server.output().slice(-4_000)}`);
  } finally {
    await closeBrowser(browser);
  }
}
