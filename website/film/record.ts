/**
 * Runs the film's app for real and keeps what each browser showed, after every key and click, in
 * `record.json`. It needs a new app, made by `npm create auwla`, and Microsoft Edge or Chrome:
 *
 *     bun film/record.ts <folder of the new app> [path of the browser]
 *
 * It writes `steps/` and `style.css` into that folder one after the other, as in the film.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { BrowserId } from '../src/film/data';

/** What a browser showed at one moment. */
export interface Snapshot {
  /** The page's HTML, as a place in `Recording.pages`. */
  h: number;
  /** The text field has the focus. */
  focus: boolean;
  /** The middle of the button and of the field. */
  button: [number, number] | null;
  input: [number, number] | null;
}

export interface Recording {
  pages: string[];
  tabs: Record<BrowserId, Record<string, Snapshot[]>>;
}

const PORT = 5199;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function record(app: string, browserPath: string): Promise<Recording> {
  const { default: puppeteer } = await import('puppeteer-core');
  const recording: Recording = { pages: [], tabs: { A: {}, B: {} } };
  let log = '';

  const copy = (from: string, to: string) => copyFileSync(new URL(from, import.meta.url), join(app, to));

  /** Saves a file, and waits until the dev server says that the page has it. */
  async function save(from: string, to: string, seen: string): Promise<void> {
    const before = log.length;
    copy(from, to);
    for (let tries = 0; !log.slice(before).includes(seen); tries++) {
      if (tries === 150) {
        throw new Error(`The dev server did not notice ${to}:\n${log}`);
      }
      await wait(100);
    }
    await wait(900);
  }

  rmSync(join(app, 'server/functions/todos.ts'), { force: true });
  rmSync(join(app, 'todos.db'), { force: true });
  copy('style.css', 'src/style.css');
  copy('steps/1.auwla', 'src/App.auwla');

  // Started without a shell in between, so that stopping it stops the server too.
  const command = join(dirname(createRequire(join(app, 'package.json')).resolve('@auwla/vite')), '../bin/auwla.js');
  const server = spawn('node', [command, 'dev', '--port', String(PORT)], { cwd: app });
  server.stdout.on('data', (text) => (log += text));
  server.stderr.on('data', (text) => (log += text));
  const browsers: Awaited<ReturnType<typeof puppeteer.launch>>[] = [];

  /** Someone at a browser of their own. */
  async function openTab(id: BrowserId) {
    const browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
    browsers.push(browser);
    const page = await browser.newPage();
    await page.setViewport({ width: 720, height: 560 });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await wait(1200);

    async function keep(label: string): Promise<void> {
      const { html, ...rest } = await page.evaluate(() => {
        const root = document.querySelector('#root')!;
        const copy = root.cloneNode(true) as HTMLElement;
        const field = root.querySelector('input');
        if (field) {
          copy.querySelector('input')!.setAttribute('value', field.value);
        }
        const middle = (name: string): [number, number] | null => {
          const box = root.querySelector(name)?.getBoundingClientRect();
          return box ? [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)] : null;
        };
        return {
          html: copy.innerHTML.replace(/<!--.*?-->/gs, '').replace(/ data-aw[\w-]*(="[^"]*")?/g, ''),
          focus: document.activeElement?.tagName === 'INPUT',
          button: middle('button'),
          input: middle('input'),
        };
      });
      let h = recording.pages.indexOf(html);
      if (h < 0) {
        h = recording.pages.push(html) - 1;
      }
      (recording.tabs[id][label] ??= []).push({ h, ...rest });
    }

    return {
      keep,
      async type(label: string, text: string) {
        await page.click('form input');
        await keep(label);
        for (const key of text) {
          await page.keyboard.type(key);
          await keep(label);
        }
      },
      async press(label: string) {
        await page.click('#root button');
        await wait(700);
        await keep(label);
      },
      async reload(label: string) {
        await page.reload();
        await wait(1000);
        await keep(label);
      },
      async hasForm() {
        await page.waitForSelector('form input');
        await wait(400);
      },
    };
  }

  try {
    while (!log.includes(`127.0.0.1:${PORT}`)) {
      await wait(100);
    }
    const a = await openTab('A');
    await a.keep('count');
    await a.press('count');
    await a.press('count');
    await a.press('count');

    copy('steps/2.auwla', 'src/App.auwla');
    await a.hasForm();
    await a.keep('todo');
    await a.type('type1', 'Water the plants');
    await a.press('add1');
    await a.type('type2', 'Call Ama');
    await a.press('add2');
    await a.reload('lost');

    await save('steps/3.ts', 'server/functions/todos.ts', 'todos.ts');
    await save('steps/3.auwla', 'src/App.auwla', 'App.auwla');
    await a.keep('server');
    await a.type('type3', 'Water the plants');
    await a.press('add3');
    await a.type('type3b', 'Call Ama');
    await a.press('add3b');
    await a.reload('kept');

    const b = await openTab('B');
    await b.keep('open');
    await a.type('type4', 'Buy bread');
    await a.press('add4');

    await save('steps/4.ts', 'server/functions/todos.ts', 'App.auwla');
    await wait(1500);
    await a.keep('live');
    await b.keep('live');
    await a.type('type5', 'Fix the bike');
    await a.press('add5');
    await b.keep('got5');
    await b.type('type6', 'Book the bus');
    await b.press('add6');
    await a.keep('got6');
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
    server.kill();
  }
  return recording;
}

if (import.meta.main) {
  const [app, browserPath = EDGE] = process.argv.slice(2);
  if (!app) {
    throw new Error('Name the folder of a new app: bun film/record.ts <folder>');
  }
  const recording = await record(resolve(app), browserPath);
  writeFileSync(new URL('record.json', import.meta.url), JSON.stringify(recording) + '\n');
  process.exit();
}
