/** What a developer waits for: the development server's start, and an edit to be seen. */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import type { App } from './apps';
import { folderOf, nextPort, QUIET } from './servers';
import { firstClickOf, pressUntilItWorks } from './visits';

export interface Development {
  /** Milliseconds from the command until a click on the page works, with no caches. */
  readonly start: number;
  /** Milliseconds from each saved edit until the page shows it. */
  readonly edits: readonly number[];
  /** How many of the edits left the page's state as it was. */
  readonly kept: number;
}

const HEADING = 'Listening room';
const PRESSES = 3;

/** What the frameworks keep between runs. */
const CACHES = ['.next', '.nuxt', '.output', '.svelte-kit', '.nitro', '.tanstack', '.vessel', '.auwla',
  'node_modules/.cache', 'node_modules/.vite', 'node_modules/.nitro', 'node_modules/.vite-temp'];

export function clearCaches(app: App): void {
  for (const cache of CACHES) rmSync(join(folderOf(app), cache), { recursive: true, force: true });
}

const now = () => performance.timeOrigin + performance.now();

/** The command and everything it started. */
function end(pid: number): void {
  for (const child of Bun.spawnSync(['pgrep', '-P', String(pid)]).stdout.toString().split('\n').filter(Boolean)) end(Number(child));
  try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ }
}

export async function develop(browser: Browser, app: App, howMany: number): Promise<Development> {
  clearCaches(app);
  const folder = folderOf(app);
  const view = join(folder, app.view);
  const original = readFileSync(view, 'utf8');
  if (!original.includes(HEADING)) throw new Error(`${view} has no "${HEADING}"`);

  const port = nextPort();
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.evaluateOnNewDocument(pressUntilItWorks);

  const started = now();
  const child = Bun.spawn(['node', ...app.dev(port)], {
    cwd: folder, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
    env: { ...process.env, NODE_ENV: 'development', BENCH_RUNTIME: 'node', PORT: String(port), ...QUIET },
  });
  try {
    for (;;) {
      if (child.exitCode !== null) throw new Error(`${app.name}'s development server ended`);
      if (now() - started > 120_000) throw new Error(`${app.name}'s development server never answered`);
      // It may listen on either address of `localhost`, and answer with a page that waits.
      const loaded = await page.goto(`http://localhost:${port}/records/one`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        .then((answer) => answer?.ok() ?? false, () => false);
      if (loaded) break;
      await Bun.sleep(20);
    }
    const start = await firstClickOf(page, 120_000) - started;

    // Some reload the page once, when they have found what it imports.
    await Bun.sleep(3000);
    await firstClickOf(page);
    const edits: number[] = [];
    let kept = 0;
    for (let edit = 1; edit <= howMany; edit++) {
      await page.evaluate(async (presses) => {
        const button = document.getElementById('count')!;
        while (Number(/\d+/.exec(button.textContent ?? '')?.[0]) < presses) {
          button.click();
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      }, PRESSES);
      const before = await page.$eval('#count', (button) => button.textContent);
      const heading = `${HEADING} ${edit}`;
      const seen = page.waitForFunction((text) => (document.querySelector('h1')?.textContent === text
        ? performance.timeOrigin + performance.now() : undefined), { timeout: 20_000, polling: 'mutation' }, heading);
      await Bun.sleep(100);
      const saved = now();
      writeFileSync(view, original.replace(HEADING, heading));
      edits.push(await (await seen).jsonValue() as number - saved);
      await Bun.sleep(500);
      if (await page.$eval('#count', (button) => button.textContent) === before) kept++;
    }
    return { start, edits, kept };
  } finally {
    writeFileSync(view, original);
    end(child.pid);
    await child.exited;
    await context.close();
  }
}
