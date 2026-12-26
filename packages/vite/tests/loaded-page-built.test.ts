/**
 * A built page whose data comes from the app's own server functions, in a real browser: what the
 * server writes from loaded values (text, attributes, a list, an element that waits inside one that
 * doesn't) is what the browser's program expects, so it takes over the server's nodes, and later
 * changes update them. In each way a page is sent.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createBuilder } from 'vite';
import auwla from '../src';
import { browserExecutable, closeBrowser } from '../../../test-support/browser';

const chrome = browserExecutable() ?? undefined;

const files = (mode: string): Record<string, string> => ({
  // The inline script runs while the page parses, before the browser program: it keeps the server's nodes.
  'index.html': '<!doctype html><html><head><title>Loaded</title><link rel="icon" href="data:,"></head><body><div id="root"><!--ssr-outlet--></div><script>window.served = [...document.querySelectorAll("#root *")];</script><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': `import '@auwla/runtime/hydrate'; import { mount } from '@auwla/runtime'; import { App } from './App';
mount('root', App, { onHydrateError: (error) => console.error('Hydration failed: ' + String(error)) });`,
  'src/App.tsx': `import { Group } from '@auwla/data';
import { getAlbum, getShape } from '#server-functions';
const Spinner = () => <circle r="1" />;
export function App() {
  const album = getAlbum('blue');
  const shape = getShape();
  let filter = '';
  let pressed = 0;
  const shown = album.tracks.filter((track) => track.title.includes(filter));
  return <main title="page">
    <head><title>{album.name + ' · Loaded'}</title></head>
    <h1>{album.name}</h1>
    <a href={'/albums/' + album.id} class={pressed > 0 ? 'pressed' : 'new'} title={album.name}>{album.by}<img src={album.cover} alt="" /></a>
    <input value={filter} onInput={(event) => { filter = event.currentTarget.value; }} />
    <button onClick={() => pressed++}>{pressed} of {album.tracks.length}</button>
    <ol>{shown.map((track) => <li key={track.id} data-n={track.n}>{track.title} by {track.by}</li>)}</ol>
    <ul>{album.tags.map((tag) => <li>{tag}</li>)}</ul>
    <svg><Group pending={Spinner}><g class="kept"><circle r={shape.r} /></g></Group></svg>
    <button data-refresh onClick={() => $track(album).refresh()}>Again</button>
  </main>;
}`,
  'server/define.ts': `import { createDefine } from '@auwla/server'; export const define = createDefine();`,
  'server/functions/album.ts': `import { define } from '../define';
let asked = 0;
export const getAlbum = define.function({ async get(_context, id: string) {
  asked++;
  return { id, name: 'Blue ' + asked, by: 'Ada & <b>co</b>', cover: 'data:,', tags: ['old', 'loud'],
    tracks: [1, 2, 3].map((n) => ({ id: 't' + n, n: n * asked, title: 'Track ' + n, by: 'Lin' })) };
} });
export const getShape = define.function({ async get() { await new Promise((done) => setTimeout(done, 20)); return { r: 5 }; } });`,
  'server.ts': `import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App';
const app = serve({ define });
app.ssr(App, { mode: '${mode}' });
export default app;`,
});

let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
const folders: string[] = [];

beforeAll(async () => {
  if (chrome !== undefined) browser = await puppeteer.launch({ executablePath: chrome, headless: true });
}, 60_000);

afterAll(async () => {
  if (browser !== undefined) await closeBrowser(browser);
  for (const folder of folders) await rm(folder, { recursive: true, force: true });
});

async function build(mode: string): Promise<{ fetch(request: Request): Promise<Response> }> {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, 'loaded-page-'));
  folders.push(folder);
  for (const [name, text] of Object.entries(files(mode))) {
    await mkdir(join(folder, name, '..'), { recursive: true });
    await writeFile(join(folder, name), text);
  }
  await (await createBuilder({ root: folder, configFile: false, logLevel: 'silent', resolve: { preserveSymlinks: true },
    plugins: [auwla({ clientEntry: 'src/main.ts', serverEntry: 'server.ts', server: 'server' })] })).buildApp();
  return (await import(pathToFileURL(join(folder, 'dist/server.js')).href) as { default: { fetch(request: Request): Promise<Response> } }).default;
}

describe('a page made from what it loads', () => {
  it.skipIf(chrome === undefined).each(['resolve', 'stream', 'shell'])('mode %s: the browser takes over what the server wrote, and updates it', async (mode) => {
    const backend = await build(mode);
    const host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => backend.fetch(request) });
    try {
      const page = await browser!.newPage();
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
      await page.goto(`http://127.0.0.1:${host.port}/`, { waitUntil: 'networkidle0' });
      await page.waitForFunction(() => document.querySelector('circle')?.getAttribute('r') === '5' && document.querySelector('h1') !== null);

      const read = () => page.evaluate(() => {
        const text = (selector: string) => [...document.querySelectorAll(selector)].map((node) => node.textContent);
        const link = document.querySelector('#root a')!;
        return {
          title: document.title, heading: text('#root h1'), mains: document.querySelectorAll('main').length,
          link: [link.getAttribute('href'), link.className, link.getAttribute('title'), link.textContent, link.children.length],
          tracks: [...document.querySelectorAll('ol li')].map((row) => `${row.getAttribute('data-n')} ${row.textContent}`),
          tags: text('ul li'), count: text('#root button')[0], circles: [...document.querySelectorAll('g.kept circle')].map((circle) => circle.getAttribute('r')),
        };
      });
      const first = await read();
      const turn = Number(/\d+/.exec(first.heading[0]!)![0]);
      const loaded = (asked: number) => ({
        title: `Blue ${asked} · Loaded`, heading: [`Blue ${asked}`], mains: 1,
        link: ['/albums/blue', 'new', `Blue ${asked}`, 'Ada & <b>co</b>', 1],
        tracks: [1, 2, 3].map((n) => `${n * asked} Track ${n} by Lin`), tags: ['old', 'loud'], count: '0 of 3', circles: ['5'],
      });
      expect(first).toEqual(loaded(turn));
      if (mode === 'resolve') {
        // Every node is the server's.
        expect(await page.evaluate(() => {
          const { served } = window as unknown as { served: Element[] };
          return served.length > 15 && [...document.querySelectorAll('#root *')].every((node) => served.includes(node));
        })).toBe(true);
      }

      await page.click('#root button');
      await page.type('#root input', '2');
      const pressed = await read();
      expect(pressed.count).toBe('1 of 3');
      expect(pressed.link[1]).toBe('pressed');
      expect(pressed.tracks).toEqual([`${2 * turn} Track 2 by Lin`]);

      await page.click('[data-refresh]');
      await page.waitForFunction((text) => document.querySelector('h1')!.textContent !== text, {}, first.heading[0]!);
      const again = await read();
      const next = Number(/\d+/.exec(again.heading[0]!)![0]);
      expect(next).toBeGreaterThan(turn);
      expect(again).toEqual({ ...loaded(next), link: ['/albums/blue', 'pressed', `Blue ${next}`, 'Ada & <b>co</b>', 1], tracks: [`${2 * next} Track 2 by Lin`], count: '1 of 3' });
      expect(problems).toEqual([]);
      await page.close();
    } finally {
      await host.stop(true);
    }
  }, 60_000);
});
