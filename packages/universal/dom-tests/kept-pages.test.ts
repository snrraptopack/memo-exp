/**
 * Pages that rest behind the one shown (`lynx/pages/kept-pages.ts`), with compiled apps and the real router. The page is a
 * browser's here, as nothing in this depends on Lynx. It has a folder, and so a process, of its own: the other tests here
 * check what a page has without a browser.
 */
import '../../../test-support/dom';
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMemoryRouteHistory, createRouteRuntime, setActiveRouteRuntime, type RouteHistory, type RouteRuntime } from '@auwla/router';
import { commit, getActiveApplicationRuntime } from '@auwla/runtime';
import { compileModules } from '../../compiler/src/pipeline';
import { KeptPages } from '../lynx/pages/kept-pages';
import type { Direction } from '../lynx/pages/page-motion';

/** The native tree's own way to take a page out (`native-tree.ts`). A browser's has no more to do than this. */
Object.assign(Node.prototype, { setAside(this: Node, node: Node) { this.removeChild(node); } });

/** What the pages of the test apps tell, in order. */
const told: string[] = [];
let sequence = 0;
const endings: (() => void)[] = [];

afterEach(() => {
  endings.splice(0).reverse().forEach((end) => end());
  told.length = 0;
});

interface Shown {
  readonly root: HTMLElement;
  readonly kept: KeptPages;
  go(path: string, options?: { readonly tab?: boolean }): Promise<void>;
  back(): Promise<void>;
}

/** Show the app `source` at `start`, with its pages kept. */
async function show(source: string, start = '/'): Promise<Shown> {
  const directory = join(import.meta.dirname, 'out/kept-pages');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `case-${sequence++}.js`);
  (globalThis as Record<string, unknown>).tell = (text: string) => told.push(text);
  writeFileSync(file, compileModules({ './App.auwla': source }, { runtimePath: '@auwla/runtime' })['./App.auwla']!);

  const history: RouteHistory = createMemoryRouteHistory({ initialEntries: [start] });
  const router: RouteRuntime = createRouteRuntime({ routeHistory: history });
  setActiveRouteRuntime(router);
  const kept = new KeptPages(getActiveApplicationRuntime(), () => router.route.matches.map(({ id }) => id));
  const { App } = await import(pathToFileURL(file).href) as { App: (id: string, parent: null) => Node };
  const { unregister } = await import('@auwla/runtime');
  const root = document.createElement('div');
  document.body.append(root);
  const id = `app${sequence}`;
  root.append(App(id, null));
  await settled();
  endings.push(() => {
    unregister(id);
    kept.close();
    router.dispose();
    setActiveRouteRuntime(null);
    root.remove();
  });

  /** Go somewhere as `page-motion.ts` does: the swap is what `during` runs. */
  async function swap(direction: Direction, byTab: boolean, act: () => void): Promise<void> {
    const from = history.location.key;
    kept.during({ from, to: () => history.location.key, direction: () => direction, byTab }, () => {
      act();
      commit();
    });
    await settled();
  }
  return {
    root,
    kept,
    go: (path, { tab = false } = {}) => swap('forward', tab, () => router.navigate(path)),
    back: () => swap('back', false, () => history.go(-1)),
  };
}

async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  commit();
}

/** The two ways routes are written in the apps this was made for: side by side, and in a list with a wrapper around each page. */
const PAGES = `
  function Home({ user }: { user: string }) {
    let count = 0;
    $effect(() => { tell('home starts'); return () => tell('home rests'); });
    $cleanup(() => tell('home ends'));
    return (
      <main class="home">
        <button onClick={() => { count++; }}>"count {count}"</button>
        <i>user</i>
      </main>
    );
  }
  function Store() {
    const id = $routeParam();
    return <main class="store">"store {id}"</main>;
  }`;
const SIDE_BY_SIDE = `
  import { route } from '@auwla/router';
  ${PAGES.replace('$routeParam()', "route.params.id")}
  export function App() {
    return <div><Home route="/" user="ama" /><Store route="/store/:id" /></div>;
  }`;
const IN_A_LIST = `
  import { route } from '@auwla/router';
  import { Transition } from '@auwla/runtime/transition';
  ${PAGES.replace('$routeParam()', "route.params.id")}
  function HomeRoute({ user }: { user: string }) { if (user === '') { return <p>"none"</p>; } return <Home user=user />; }
  function StoreRoute() { return <Store />; }
  export function App() {
    const user = 'ama';
    return <Transition name="page"><HomeRoute route="/" user=user /><StoreRoute route="/store/:id" /></Transition>;
  }`;

/** As the app Stores has them: what keeps the scroll position stands around each route, with a key of its own. */
const WITH_SCROLL = IN_A_LIST
  .replace("import { route }", "import { route, ScrollRestoration }")
  .replace('<Transition', '<ScrollRestoration><Transition').replace('</Transition>', '</Transition></ScrollRestoration>');

for (const [name, source] of [['side by side', SIDE_BY_SIDE], ['in a list, in wrappers', IN_A_LIST], ['with their scroll kept', WITH_SCROLL]] as const) {
  describe(`routes ${name}`, () => {
    it('shows the page a person goes back to as it was, with the same nodes', async () => {
      const { root, go, back } = await show(source);
      const home = root.querySelector('.home')!;
      home.querySelector('button')!.click();
      await settled();
      expect(home.textContent).toContain('count 1');

      await go('/store/a');
      expect(root.textContent).toBe('store a');
      expect(root.querySelector('.home')).toBeNull();

      await back();
      expect(root.querySelector('.home')).toBe(home);
      expect(root.querySelector('.store')).toBeNull();
      expect(home.textContent).toContain('count 1');
      // It works as before.
      home.querySelector('button')!.click();
      await settled();
      expect(home.textContent).toContain('count 2');
    });

    it('stops the effects of a page behind another, and starts them again', async () => {
      const { go, back } = await show(source);
      expect(told).toEqual(['home starts']);
      await go('/store/a');
      expect(told).toEqual(['home starts', 'home rests']);
      await back();
      expect(told).toEqual(['home starts', 'home rests', 'home starts']);
    });

    it('opens a new page for a link, and keeps the earlier one for going back', async () => {
      const { root, go, back } = await show(source);
      const first = root.querySelector('.home')!;
      first.querySelector('button')!.click();
      await settled();
      await go('/store/a');
      await go('/');
      expect(root.querySelector('.home')).not.toBe(first);
      expect(root.querySelector('.home')!.textContent).toContain('count 0');
      await back();
      expect(root.textContent).toBe('store a');
      await back();
      expect(root.querySelector('.home')).toBe(first);
    });

    it('gives each page back with its own parameter', async () => {
      const { root, go, back } = await show(source);
      await go('/store/a');
      await go('/store/b');
      expect(root.textContent).toBe('store b');
      await back();
      expect(root.textContent).toBe('store a');
    });

    it('keeps the pages of tabs, whichever way they are left', async () => {
      const { root, go } = await show(source);
      const home = root.querySelector('.home')!;
      await go('/store/a', { tab: true });
      const store = root.querySelector('.store')!;
      await go('/', { tab: true });
      expect(root.querySelector('.home')).toBe(home);
      await go('/store/a', { tab: true });
      expect(root.querySelector('.store')).toBe(store);
    });

    it('ends a page for good when it is left by going back, and when all of them end', async () => {
      const { root, kept, go, back } = await show(source, '/store/a');
      await go('/');
      await back();
      expect(told).toEqual(['home starts', 'home rests', 'home ends']);

      await go('/');
      await go('/store/b');
      told.length = 0;
      kept.endAll();
      expect(told).toEqual(['home ends']);
      await back();
      expect(root.querySelector('.home')!.textContent).toContain('count 0');
    });

    it('keeps five, and ends the one left the longest ago', async () => {
      const { go } = await show(source);
      for (const id of ['a', 'b', 'c', 'd', 'e']) {
        await go(`/store/${id}`);
      }
      expect(told).not.toContain('home ends');
      await go('/store/f');
      expect(told).toContain('home ends');
    });
  });
}

it('has the title of the page shown, and not of a deeper one behind it', async () => {
  const { go, back } = await show(`
    import { route } from '@auwla/router';
    function Heading() { let opened = 1; return <section><head><title>"Home {opened}"</title></head><button onClick={() => { opened++; }}>"open"</button></section>; }
    function Home() { return <main class="home"><Heading /></main>; }
    function Store() { return <main><head><title>"Store {route.params.id}"</title></head></main>; }
    function Plain() { return <main>"plain"</main>; }
    export function App() {
      return <div><head><title>"Stall"</title></head><Home route="/" /><Store route="/store/:id" /><Plain route="/plain" /></div>;
    }`);
  expect(document.title).toBe('Home 1');
  document.querySelector('button')!.click();
  await settled();
  expect(document.title).toBe('Home 2');

  await go('/store/a');
  expect(document.title).toBe('Store a');
  // One without a title has that of what is around it.
  await go('/plain');
  expect(document.title).toBe('Stall');
  await back();
  expect(document.title).toBe('Store a');
  await back();
  expect(document.title).toBe('Home 2');
});

it('has a page left end as ever where nothing keeps pages', async () => {
  const { kept, go, back, root } = await show(SIDE_BY_SIDE);
  const home = root.querySelector('.home')!;
  kept.close();
  await go('/store/a');
  expect(told).toEqual(['home starts', 'home rests', 'home ends']);
  await back();
  expect(root.querySelector('.home')).not.toBe(home);
});
