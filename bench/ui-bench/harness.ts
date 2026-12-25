import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from 'puppeteer-core';
import { compileModules } from '@auwla/compiler';
import { browserBundle } from './browser';

export const cache = join(import.meta.dirname, '.cache');
mkdirSync(cache, { recursive: true });
const revision = 'efacae672bbf4133360a928305876ee1de643e64';
const hashes = {
  'uibench.js': 'dee511c4289d3c560d8517a003aed2e0f11ad3edee951752a5cdf35dc8a25276',
  'styles.css': '9bde0e22607d2f06743952ce20a2a487d69ad600bcd4ca6d082920fabab7efa0',
};

async function asset(name: keyof typeof hashes) {
  const path = join(cache, revision + '-' + name);
  let contents: string;
  if (existsSync(path)) contents = readFileSync(path, 'utf8');
  else {
    const url = `https://raw.githubusercontent.com/localvoid/uibench-base/${revision}/gh-pages/0.1.0/${name}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`auwla: ${url} returned ${response.status}`);
    contents = await response.text();
  }
  if (createHash('sha256').update(contents).digest('hex') !== hashes[name]) {
    throw new Error(`auwla: unexpected UIBench checksum for ${path}`);
  }
  if (!existsSync(path)) writeFileSync(path, contents);
  return contents;
}

export type Store = 'class' | 'setter';
export async function compileApp(store: Store, sourceRuntime: boolean) {
  const source = readFileSync(join(import.meta.dirname, 'Main.auwla'), 'utf8');
  const useClass = store === 'class';
  const output = compileModules({
    './Main.auwla': useClass
      ? source.replace('import { getState }', 'import { store }').replace('getState()', 'store.state')
      : source,
    './store.ts': useClass
      ? 'class Store { state: any = null; set(next: any) { this.state = next; } } export const store = new Store();'
      : 'let current: any = null; export function setState(next: any) { current = next; } export function getState() { return current; }',
    './main.ts': `
      import { mount, setScheduler } from '@auwla/runtime';
      import { Main } from './Main.auwla';
      import { ${useClass ? 'store' : 'setState'} } from './store';
      setScheduler(run => run());
      let mounted = false;
      window.update = (state: any) => {
        ${useClass ? 'store.set(state)' : 'setState(state)'};
        if (!mounted) {
          mount('App', Main);
          mounted = true;
        }
      };`,
  }, { entries: ['./main.ts'] });
  return browserBundle(output, sourceRuntime);
}

interface TreeNode { id: number; container: boolean; children: TreeNode[] }
interface State {
  location: 'table' | 'anim' | 'tree';
  table: { items: { id: number; active: boolean; props: string[] }[] };
  anim: { items: { id: number; time: number }[] };
  tree: { root: TreeNode };
}
interface Test { name: string; from: State; to: State }
export type Samples = Record<string, number[]>;
declare global {
  interface Window {
    update(value: unknown): void;
    uibench: {
      config: { iterations: number; fullRenderTime: boolean; tests: Test[] };
      init(name: string, version: string): void;
      run(update: typeof window.update, finish: (samples: Samples) => void, filter?: string): void;
    };
  }
}

/** Use the upstream entry point unchanged. A filtered smoke run also initializes
 * its complete desktop matrix, which the checks and profiling probes replay. */
export async function loadApp(browser: Browser, bundle: string, iterations: number, full: boolean, filter?: string) {
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1280, height: 800 });
    // Serve an isolated origin entirely in memory for sub-millisecond clocks.
    await page.setRequestInterception(true);
    page.on('request', request => {
      void request.respond({
        contentType: 'text/html',
        headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
        body: '<!doctype html><div id="App"></div>',
      });
    });
    await page.goto('http://127.0.0.1/');
    if (!await page.evaluate(() => crossOriginIsolated)) throw Error('Expected an isolated page');
    await page.addStyleTag({ content: await asset('styles.css') });
    await page.addScriptTag({ content: await asset('uibench.js') });
    await page.addScriptTag({ content: bundle + '\n//# sourceURL=auwla-app.js' });
    const samples = await page.evaluate(({ iterations, full, filter }) => new Promise<Samples>((resolve, reject) => {
      window.addEventListener('error', e => reject(new Error(e.message)));
      const bench = window.uibench;
      bench.init('Auwla', 'workspace');
      bench.config.iterations = iterations || 1;
      bench.config.fullRenderTime = full;
      bench.run(window.update, results => {
        const expected = bench.config.tests.filter(test => !filter || test.name.includes(filter));
        if (!expected.length || Object.keys(results).length !== expected.length ||
            expected.some(test => results[test.name]?.length !== bench.config.iterations)) {
          reject(Error('Unexpected sample count for ' + (filter || 'all 96 cases')));
          return;
        }
        resolve(results);
      }, filter);
    }), { iterations, full, filter: iterations ? filter : 'table/[100,4]/render' });
    return { page, samples };
  } catch (error) {
    await page.close();
    throw error;
  }
}

export function checkMatrix(page: Page) {
  return page.evaluate(() => {
    const tests = window.uibench.config.tests;
    if (tests.length !== 96 || new Set(tests.map(t => t.name)).size !== 96) throw Error('Expected 96 desktop cases');
    function matches(node: Element | undefined, data: TreeNode): boolean {
      if (!node) return false;
      if (!data.container) return node.matches('li.TreeLeaf') && node.textContent === String(data.id);
      return node.matches('ul.TreeNode') && node.children.length === data.children.length
        && data.children.every((item, index) => matches(node.children[index], item));
    }
    for (const test of tests) {
      for (const state of [test.from, test.to]) {
        window.update(state);
        const main = document.querySelector('#App .Main')!;
        const correct = state.location === 'tree'
          ? matches(main.querySelector('.Tree')!.children[0], state.tree.root)
          : state.location === 'table'
            ? checkTable(main, state.table.items)
            : checkAnim(main, state.anim.items);
        if (!correct || main.children.length !== 1) throw Error('Wrong DOM for ' + test.name);
      }
    }
    return tests.length;

    function checkTable(main: Element, items: State['table']['items']) {
      const rows = main.querySelectorAll('tbody > tr.TableRow');
      return rows.length === items.length && items.every((item, index) => {
        const row = rows[index]!;
        return row.getAttribute('data-id') === String(item.id) && row.classList.contains('active') === item.active
          && row.children.length === item.props.length + 1 && row.children[0]!.textContent === '#' + item.id
          && item.props.every((value, i) => row.children[i + 1]!.textContent === value);
      });
    }
    function checkAnim(main: Element, items: State['anim']['items']) {
      const boxes = main.querySelectorAll<HTMLElement>('.AnimBox');
      return boxes.length === items.length && items.every((item, index) => {
        const box = boxes[index]!;
        return box.dataset.id === String(item.id) && box.style.borderRadius === item.time % 10 + 'px';
      });
    }
  });
}
