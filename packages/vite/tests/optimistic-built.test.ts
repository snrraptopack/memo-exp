/**
 * `optimistic` in a production build, where the compiler finds `@memoized-dom/utils` by itself
 * and compiles it as the app's own source (`wiki/compiler/linking.md`, "Publishing and installing
 * one"). The dev-server tests alias the package to its source outside the compiler, so they ran it
 * uncompiled, and a vote in a built app threw "Transparent data value was read before it
 * committed" (found in examples/fullstack).
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { afterEach, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import memoizedDom from '../src';
import { closeBrowser } from '../../../test-support/browser';

const chrome = [process.env.MMD_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path));

let fixture: string | undefined;
let host: ReturnType<typeof Bun.serve> | undefined;
afterEach(async () => {
  await host?.stop(true);
  host = undefined;
  if (fixture) await rm(fixture, { recursive: true, force: true });
  fixture = undefined;
});

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><html><head><title>Votes</title></head><body><div id="root"><!--ssr-outlet--></div><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import { mount } from '@memoized-dom/runtime'; import { App } from './App'; mount('root', App);`,
  'src/App.tsx': `import { getStories, vote } from '#server-functions';
import { $read, type ResolvedValue } from '@memoized-dom/data';
import { optimistic } from '@memoized-dom/utils';
export function App() {
  let lastVote = null as ResolvedValue<unknown> | null;
  let votedFor: number | null = null;
  const stories = getStories();
  const handleVote = optimistic({
    action: (id: number) => vote(id),
    apply(id) {
      const story = stories.find((it) => it.id === id);
      if (story) story.votes++;
      return () => stories.forEach((it) => { if (it.id === id) it.votes--; });
    },
    reconcile(saved) {
      stories.forEach((it) => { if (it.id === saved.id) it.votes = saved.votes; });
    },
  });
  return <main>
    <ul>{stories.map((story) => <li key={story.id}>
      <span data-votes={story.id}>{story.votes}</span>
      <button data-vote={story.id} onClick={() => { lastVote = $read(handleVote(story.id, { id: story.id })); votedFor = story.id; }}>Vote</button>
    </li>)}</ul>
    {votedFor !== null && <p data-status>{$track(lastVote!).pending ? 'Recording' : $track(lastVote!).error !== null ? 'Failed: ' + $track(lastVote!).error?.message : 'Recorded #' + votedFor}</p>}
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@memoized-dom/server'; export const define = createDefine();`,
  'server/functions/stories.ts': `import { define } from '../define';
const stories = [{ id: 1, title: 'First', votes: 3 }, { id: 2, title: 'Second', votes: 5 }];
export const getStories = define.function({ async get() { return stories; } });
export const vote = define.function({ async post(_context, id: number) {
  const story = stories.find((it) => it.id === id)!;
  await new Promise((done) => setTimeout(done, 100));
  story.votes++;
  return { id: story.id, votes: story.votes };
} });`,
  'server.ts': `import { serve } from '@memoized-dom/server';
import { define } from './server/define'; import { App } from './src/App';
const app = serve({ define }); app.ssr(App); export default app;`,
};

it.skipIf(chrome === undefined)('records a vote through optimistic in a built app', async () => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  fixture = await mkdtemp(join(parent, 'optimistic-built-'));
  for (const [name, text] of Object.entries(FILES)) {
    await mkdir(join(fixture, name, '..'), { recursive: true });
    await writeFile(join(fixture, name), text);
  }
  await (await createBuilder({ root: fixture, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [memoizedDom({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  const backend = await import(pathToFileURL(join(fixture, 'dist/server.js')).href);
  host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: backend.default.fetch });

  const browser = await puppeteer.launch({ executablePath: chrome!, headless: true });
  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(host.url.origin, { waitUntil: 'networkidle0' });
    expect(await page.$eval('[data-votes="1"]', (node) => node.textContent)).toBe('3');

    await page.click('[data-vote="1"]');
    // The change shows at once, then the server's count replaces it.
    await page.waitForFunction(() => document.querySelector('[data-votes="1"]')?.textContent === '4', { timeout: 5000, polling: 50 })
      .catch((error: unknown) => { throw new Error(`${String(error)}\n${errors.join('\n')}`); });
    await page.waitForFunction(() => document.querySelector('[data-status]')?.textContent === 'Recorded #1', { timeout: 10_000, polling: 100 })
      .catch((error: unknown) => { throw new Error(`${String(error)}\n${errors.join('\n')}`); });
    expect(await page.$eval('[data-votes="1"]', (node) => node.textContent)).toBe('4');
    expect(errors).toEqual([]);
  } finally {
    await closeBrowser(browser);
  }
}, 120_000);
