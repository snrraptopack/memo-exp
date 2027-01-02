import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer, { type Browser } from 'puppeteer-core';
import { afterEach, describe, expect, it } from 'bun:test';
import { createDevServer } from '../src/dev';
import type { NativeDevServer } from '../src/dev';
import auwla from '../src';

const repository = resolve(import.meta.dirname, '../../..');
const runtime = resolve(repository, 'packages/runtime/src/index.ts');
const runtimeHot = resolve(repository, 'packages/runtime/src/hot.ts');
const runtimeHydrate = resolve(repository, 'packages/runtime/src/hydrate.ts');
const runtimeServer = resolve(repository, 'packages/runtime/src/server.ts');
const data = resolve(repository, 'packages/data/src/index.ts');
const dataInternal = resolve(repository, 'packages/data/src/internal.ts');
const dataJsonLoss = resolve(repository, 'packages/data/src/json-loss.ts');
const router = resolve(repository, 'packages/router/src/index.ts');
const routerInternal = resolve(repository, 'packages/router/src/internal.ts');
const serverIndex = resolve(repository, 'packages/server/src/index.ts');
const serverRouter = resolve(repository, 'packages/server/src/http-router.ts');

function chromeExecutable(): string | null {
  const configured = process.env.AUWLA_CHROME_PATH;
  const candidates = [
    configured,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find(
    (candidate): candidate is string =>
      candidate !== undefined && existsSync(candidate),
  ) ?? null;
}

let vite: NativeDevServer | undefined;
let browser: Browser | undefined;
let fixture: string | undefined;

afterEach(async () => {
  await browser?.close();
  browser = undefined;
  await vite?.close();
  vite = undefined;
  if (fixture !== undefined) {
    await rm(fixture, { recursive: true, force: true });
    fixture = undefined;
  }
}, 30_000);

describe('fullstack browser integration', () => {
  it.skipIf(!chromeExecutable())('hydrates facade sources, rebinds parameters, and settles event-created results', async () => {
    const executablePath = chromeExecutable();
    if (executablePath === null) {

      return;
    }

    fixture = await mkdtemp(join(tmpdir(), 'auwla-fullstack-browser-'));
    const functions = resolve(fixture, 'server/functions');
    await mkdir(functions, { recursive: true });
    await writeFile(resolve(fixture, 'server/define.ts'), `
      import { createDefine } from '@auwla/server';
      export const define = createDefine();
    `);
    await writeFile(resolve(fixture, 'index.html'), `
      <!doctype html>
      <html>
        <head><title>Fullstack fixture</title></head>
        <body>
          <div id="root"><!--ssr-outlet--></div>
          <script type="module" src="/main.ts"></script>
        </body>
      </html>
    `);
    await writeFile(resolve(fixture, 'styles.css'), `
      main { color: rgb(12, 34, 56); }
    `);
    await writeFile(resolve(functions, 'stories.ts'), `
      import { define } from '../define';
      const stories = [
        { id: 1, title: 'First', votes: 3 },
        { id: 2, title: 'Second', votes: 5 },
      ];
      export const getStories = define.function({
        async get() {
          return stories;
        },
      });
      const storyIdSchema = {
        '~standard': {
          version: 1,
          vendor: 'browser-fixture',
          validate(value: unknown) {
            return typeof value === 'number'
              ? { value }
              : { issues: [{ message: 'Expected a numeric story ID' }] };
          },
        },
      };
      export const getStory = define.function({
        input: storyIdSchema,
        async get(_context, id) {
          return stories.find(story => story.id === id) ?? null;
        },
      });
      export const postVote = define.function({ post: async (_context, id: number) => {
        const story = stories.find(candidate => candidate.id === id);
        if (story === undefined) throw new Error('Missing story');
        await new Promise(resolve => setTimeout(resolve, 100));
        if (id === 2) throw new Error('Vote rejected');
        story.votes++;
        return { id: story.id, votes: story.votes };
      } });
    `);
    await writeFile(resolve(fixture, 'App.tsx'), `
      import { getStories, getStory, postVote } from '#server-functions';
      import { $read, $track } from '@auwla/data';
      import { route } from '@auwla/router';
      export function App() {
        let selectedId = null as number | null;
        let lastVote = null as { id: number; votes: number } | null;
        let voted = false;
        const stories = getStories();
        const tab = route.query.get('tab') ?? 'board';
        return <main route="/">
          <section data-page="home" route="/">
            <nav>
              <a data-tab="board" route-to={{ path: '/', query: { tab: 'board' } }}>Board</a>
              <a data-tab="activity" route-to={{ path: '/', query: { tab: 'activity' } }}>Activity</a>
            </nav>
            {tab === 'board' && <section data-panel="board">Board panel</section>}
            {tab === 'activity' && <section data-panel="activity">Activity panel</section>}
            <ul>{stories.map(story => <li key={story.id}>
              <span>{story.title}: {story.votes}</span>
              <button data-detail={story.id} onClick={() => { selectedId = story.id; }}>Details</button>
              <button data-vote={story.id} onClick={() => {
                // A POST returns a promise; \`$read\` makes it a source to track (docs/data.md).
                lastVote = $read(postVote(story.id));
                voted = true;
                const tracked = $track(lastVote);
                story.votes++;
                tracked.onError(() => { story.votes--; });
              }}>Vote</button>
              <a data-open-project={story.id} route-to={{
                path: '/projects/:storyId',
                params: { storyId: story.id },
              }}>Open project</a>
            </li>)}</ul>
            {selectedId !== null && <Detail id={selectedId} />}
            {/* Not \`lastVote !== null\`: that reads the payload, and a failed vote has none. */}
            {voted && <output>
              {$track(lastVote).pending
                ? 'Voting'
                : $track(lastVote).error !== null
                  ? 'Vote failed'
                  : 'Voted #' + lastVote.id}
            </output>}
          </section>
          <section data-page="project" route="/projects/:storyId">
            <h1>Project {route.params.storyId}</h1>
            <a data-switch-project route-to={{
              path: '/projects/:storyId',
              params: { storyId: route.params.storyId === '1' ? 2 : 1 },
            }}>Switch project</a>
            <a data-back-home route-to="/">Back</a>
          </section>
        </main>;
      }
      function Detail({ id }: { id: number }) {
        const story = getStory(id);
        return <article>{story?.title ?? 'Missing'}</article>;
      }
    `);
    // The app starts the devtools itself, as an app installing `@auwla/devtools` does.
    await mkdir(resolve(fixture, 'node_modules/@auwla'), { recursive: true });
    // A junction, which Windows lets anyone make. Elsewhere the kind is not looked at.
    await symlink(resolve(repository, 'packages/devtools'), resolve(fixture, 'node_modules/@auwla/devtools'), 'junction');
    await writeFile(resolve(fixture, 'main.ts'), `
      import { mount } from '@auwla/runtime';
      import { startDevtools } from '@auwla/devtools';
      import { App } from './App';
      import './styles.css';
      mount('root', App);
      if (import.meta.env.DEV) startDevtools();
    `);
    await writeFile(resolve(fixture, 'server.ts'), `
      import { serve } from '@auwla/server';
      import { App } from './App';
      import { define } from './server/define';
      const app = serve({ define });
      app.ssr(App);
      export default app;
    `);

    vite = await createDevServer({
      root: fixture,
      configFile: false,
      appType: 'custom',
      logLevel: 'silent',
      resolve: {
        alias: [
          { find: '@auwla/runtime/server', replacement: runtimeServer },
          { find: '@auwla/runtime/hot', replacement: runtimeHot },
          { find: '@auwla/runtime/hydrate', replacement: runtimeHydrate },
          { find: '@auwla/runtime', replacement: runtime },
          { find: '@auwla/data/internal', replacement: dataInternal },
          { find: '@auwla/data/json-loss', replacement: dataJsonLoss },
          { find: '@auwla/data', replacement: data },
          { find: '@auwla/router/internal', replacement: routerInternal },
          { find: '@auwla/router', replacement: router },
          { find: '@auwla/server/router', replacement: serverRouter },
          { find: '@auwla/server', replacement: serverIndex },
        ],
      },
      plugins: [auwla({
        clientEntry: 'main.ts',
        serverEntry: 'server.ts',
        server: 'server',
      })],
      server: { host: '127.0.0.1', port: 0 },
    });
    const origin = vite.origin;
    const documentResponse = await fetch(`${origin}/?tab=activity`);
    const html = await documentResponse.text();
    expect(documentResponse.status, html).toBe(200);
    expect(html).toContain('<li');
    expect(html).toContain('Activity panel');
    expect(html).not.toContain('Board panel');
    expect(html).toContain(
      '<link rel="stylesheet" href="/styles.css" data-auwla-dev>',
    );
    expect(html.indexOf('data-auwla-dev')).toBeLessThan(
      html.indexOf('</head>'),
    );

    browser = await puppeteer.launch({ headless: true, executablePath });
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    const documentRequests: string[] = [];
    const failedPostRequests: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('requestfailed', request => {
      if (request.url().includes('/postVote')) {
        failedPostRequests.push(request.failure()?.errorText ?? 'failed');
      }
    });
    page.on('request', request => {
      if (request.resourceType() === 'document') {
        documentRequests.push(request.url());
      }
    });
    await page.goto(`${origin}/?tab=activity`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForFunction(
      () => document.querySelectorAll('li').length === 2,
      { timeout: 10_000 },
    );
    expect(await page.$eval('main', element => getComputedStyle(element).color))
      .toBe('rgb(12, 34, 56)');
    expect(await page.$eval('[data-panel]', element => element.textContent))
      .toBe('Activity panel');
    await page.waitForFunction(
      () => document.querySelector('auwla-devtools')?.shadowRoot?.querySelector('.launcher'),
    );
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Alt');
    await page.waitForFunction(
      () => document.querySelector('auwla-devtools')?.shadowRoot?.querySelector('.toolbar'),
      { timeout: 5_000 },
    );
    await page.click('li span');
    await page.waitForFunction(
      () => document.querySelector('auwla-devtools')?.shadowRoot?.querySelector('.panel h1'),
      { timeout: 5_000 },
    );
    const inspected = await page.evaluate(
      () => document.querySelector('auwla-devtools')?.shadowRoot?.querySelector('.panel')?.textContent,
    );
    // The panel names the component and where it is defined (its
    // source line), and the value that the text shows.
    expect(inspected).toMatch(/AppApp\.tsx:\d+/);
    expect(inspected).toContain('story.title');
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Alt');
    await page.waitForFunction(
      () => document.querySelector('auwla-devtools')?.shadowRoot?.querySelector('.launcher'),
    );
    documentRequests.length = 0;

    await page.click('[data-tab="board"]');
    await page.waitForFunction(
      () => document.querySelector('[data-panel]')?.textContent === 'Board panel',
    );
    await page.click('[data-tab="activity"]');
    await page.waitForFunction(
      () => document.querySelector('[data-panel]')?.textContent === 'Activity panel',
    );
    await page.click('[data-tab="board"]');
    await page.waitForFunction(
      () => document.querySelector('[data-panel]')?.textContent === 'Board panel',
    );

    await page.click('[data-detail="2"]');
    try {
      await page.waitForFunction(
        () => document.querySelector('article')?.textContent === 'Second',
        { timeout: 5_000 },
      );
    } catch (error) {
      const diagnostics = await page.evaluate(() => ({
        url: location.href,
        body: document.body.innerHTML,
      }));
      throw new Error(
        `Details did not render after route updates: ${JSON.stringify({
          ...diagnostics,
          pageErrors,
          documentRequests,
        })}`,
        { cause: error },
      );
    }
    await page.click('[data-detail="1"]');
    await page.waitForFunction(() => document.querySelector('article')?.textContent === 'First');
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-vote="1"]');
      if (button === null) throw new Error('Missing vote button');
      for (let index = 0; index < 12; index++) button.click();
    });
    await page.waitForFunction(() => document.querySelector('output')?.textContent === 'Voted #1');
    await page.waitForFunction(
      () => document.querySelector('li span')?.textContent === 'First: 15',
    );
    await page.click('[data-vote="2"]');
    await page.waitForFunction(() => document.querySelector('output')?.textContent === 'Vote failed');
    // The failed vote rolled back its optimistic write.
    await page.waitForFunction(() => document.querySelectorAll('li span')[1]?.textContent === 'Second: 5');
    await page.click('[data-detail="2"]');
    await page.waitForFunction(() => document.querySelector('article')?.textContent === 'Second');

    await page.click('[data-open-project="1"]');
    await page.waitForFunction(
      () => document.querySelector('[data-page="project"] h1')?.textContent === 'Project 1',
    );
    expect(await page.$$eval('[data-page]', elements => elements.length)).toBe(1);
    expect(await page.$$eval('[data-page="home"]', elements => elements.length)).toBe(0);
    await page.click('[data-switch-project]');
    await page.waitForFunction(
      () => document.querySelector('[data-page="project"] h1')?.textContent === 'Project 2',
    );
    expect(await page.$$eval('[data-page="project"]', elements => elements.length)).toBe(1);
    await page.click('[data-back-home]');
    await page.waitForFunction(
      () => document.querySelector('[data-page="home"]') !== null,
    );
    expect(await page.$$eval('[data-page]', elements => elements.length)).toBe(1);

    expect(documentRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failedPostRequests).toEqual([]);
  }, 60_000);
});
