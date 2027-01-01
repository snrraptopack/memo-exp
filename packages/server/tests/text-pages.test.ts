/**
 * Pages written as text (`wiki/compiler/server-html.md`). Every kind of content has to give the HTML its views
 * give, numbers and comments included, because the browser adopts either the same way. The
 * compiler's cases compare the two as well (`compiler/tests/delivery/views.test.ts`); these are
 * the kinds that need a server's data, or that no case renders.
 */
import { describe, expect, it } from 'bun:test';
import { registerRootFactory } from '@auwla/runtime/server';
import { render } from '../src/index';
import { wholeNumbers } from '../../../test-support/page-numbers';
import { compileFixture } from './parity-harness';

type App = Parameters<typeof render>[0];

const PEOPLE: Record<string, unknown> = {
  '/user': { name: 'Ada', list: [1, 2] },
  '/team': { name: 'Compilers' },
};

/** Answers after a turn, or fails for a path it does not know. */
const answers = (async (input: RequestInfo | URL) => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  const path = new URL(String(input), 'http://localhost').pathname;
  return path in PEOPLE ? Response.json(PEOPLE[path]) : new Response('no', { status: 500 });
}) as unknown as typeof globalThis.fetch;

let fixtures = 0;

/** The page as views and as text, less what counts across the renders: a region's id, the file's name. */
async function bothWays(source: string): Promise<readonly [views: string, text: string]> {
  const written = async (text: boolean) => {
    // Module state is the program's own: each way gets a fresh module.
    const { serverModule } = await compileFixture(`text-${fixtures++}`, source, { routedEnvironment: 'server' });
    const { html } = await render(serverModule.App as App, { mode: 'resolve', markers: true, text, fetch: answers });
    return wholeNumbers(html).replace(/(?:text-|suspend|content|pending|error)\d+/g, '#');
  };
  return [await written(false), await written(true)];
}

const visible = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

async function same(source: string, shown: string): Promise<void> {
  const [views, text] = await bothWays(source);
  expect(text).toBe(views);
  expect(visible(text)).toBe(shown);
}

describe('a page written as text, by what it shows', () => {
  it('shows suspended content once all of it is ready', () => same(`
    import { $fetch, Group } from '@auwla/data';
    function Name() { const user = $fetch('/user'); return <b>{user.name}</b>; }
    export function App() {
      const team = $fetch('/team');
      return <main><Group suspend pending={() => <i>wait</i>}><p>{team.name}</p><Name /></Group><u>after</u></main>;
    }`, '<main><p>Compilers</p><b>Ada</b><u>after</u></main>'));

  it('shows the error UI for content whose request fails, and what follows it', () => same(`
    import { $fetch, Group } from '@auwla/data';
    function Name() { const user = $fetch('/missing'); return <b>{user.name}</b>; }
    export function App() {
      return <main><Group suspend pending={() => <i>wait</i>} error={({ error }) => <em>{error.kind}</em>}><Name /></Group><u>after</u></main>;
    }`, '<main><em>request</em><u>after</u></main>'));

  it('shows the error UI for content that crashes', () => same(`
    import { Group } from '@auwla/data';
    function Name() { throw new Error('broken'); return <b />; }
    export function App() {
      return <main><Group suspend error={({ error }) => <em>{error.message}</em>}><Name /></Group></main>;
    }`, '<main><em>broken</em></main>'));

  it('shows suspended content inside suspended content', () => same(`
    import { $fetch, Group } from '@auwla/data';
    function Name() { const user = $fetch('/user'); return <b>{user.name}</b>; }
    export function App() {
      const team = $fetch('/team');
      return <main><Group suspend pending="outer"><p>{team.name}</p><Group suspend pending="inner"><Name /></Group></Group></main>;
    }`, '<main><p>Compilers</p><b>Ada</b></main>'));

  it('calls a tag that names an ordinary function', () => same(`
    const views = { a({ v }) { return <b>a:{v}</b>; }, b({ v }) { return <i>b:{v}</i>; } };
    export function App() { let which = 'a'; const View = views[which]; return <p><View v={1} /><views.b v={2} /></p>; }`,
  '<p><b>a:1</b><i>b:2</i></p>'));

  it('shows components declared in a namespace', () => same(`
    namespace Ui { export function Label({ text }) { return <i>{text}</i>; } }
    export function App() { return <p><Ui.Label text="a" /></p>; }`, '<p><i>a</i></p>'));

  it('shows lists inside lists, and a list with holes', () => same(`
    function Tag({ n }) { let own = n; return <b onClick={() => own++}>{own}</b>; }
    export function App() {
      const rows = [[<Tag key="x" n={1} />, 'and', [<i>deep</i>]], , <u key="k">last</u>, null, 3];
      return <p>{rows}</p>;
    }`, '<p><b>1</b>and<i>deep</i><u>last</u>3</p>'));

  it('leaves nothing where a <head> block is written', () => same(`
    export function App() { let n = 1; return <main><head><title>{'Page ' + n}</title></head><h1>{n}</h1></main>; }`,
  '<main><h1>1</h1></main>'));
});

describe('a page written as text whose rendering writes state', () => {
  // Views run such a site once. A text view evaluates all its sites again after a write, so a site
  // that wrote kept writing, up to the most passes a page takes: `Hello!!!!!!!!!!`.
  const counter = 'let n = 0; function next() { return ++n; }';

  it('evaluates each site that writes once', () => same(
    `${counter} export function App() { return <p title={next()}>{n}<b>{next()}</b></p>; }`, '<p title="1">2<b>2</b></p>'));

  it('gives each row its id once', () => same(
    `${counter} export function App() { return <ul>{[1, 2, 3].map((x) => <li id={next()}>{x}</li>)}</ul>; }`,
    '<ul><li id="1">1</li><li id="2">2</li><li id="3">3</li></ul>'));

  it('gives each row its id once around a component', () => same(`${counter}
    function Own({ x }) { let s = 0; return <i onClick={() => s++}>{x}{s}</i>; }
    export function App() { return <ul>{[1, 2].map((x) => <li id={next()}><Own x={x} /></li>)}</ul>; }`,
  '<ul><li id="1"><i>10</i></li><li id="2"><i>20</i></li></ul>'));

  it('shows what a child wrote in what was already written', () => same(
    `let n = 0; function Up() { return <i>{++n}</i>; } export function App() { return <p>{n}<Up />{n}<Up />{n}</p>; }`,
    '<p>2<i>1</i>2<i>2</i>2</p>'));

  it('does not write again when data comes', () => same(`import { $fetch } from '@auwla/data'; ${counter}
    export function App() { const user = $fetch('/user'); return <p id={next()}>{user.name}<b>{next()}</b>{n}</p>; }`,
  '<p id="1">Ada<b>2</b>2</p>'));

  it('calls nothing again because data came', async () => {
    const calls = globalThis as unknown as { calls: string[] };
    calls.calls = [];
    await same(`import { $fetch } from '@auwla/data';
      const note = (name) => { globalThis.calls.push(name); return name; };
      function Name() { const user = $fetch('/user'); return <b>{note(user.name)}</b>; }
      export function App() { const team = $fetch('/team'); return <p title={note('title')}>{note('text')}<Name />{team.name}</p>; }`,
    '<p title="title">text<b>Ada</b>Compilers</p>');
    // Once as views, and once as text.
    expect(calls.calls.toSorted()).toEqual(['Ada', 'Ada', 'text', 'text', 'title', 'title']);
  });

  it('calls again for a status that changed', () => same(`import { $fetch, $track } from '@auwla/data';
    const show = (value) => String(value);
    export function App() { const user = $fetch('/user'); const waiting = $track(user).pending; return <p title={show(waiting)}>{show(waiting ? 'wait' : 'done')}{waiting ? show('a') : show('b')}<b>{user.name}</b></p>; }`,
  '<p title="false">doneb<b>Ada</b></p>'));

  it('writes for the rows of data once', () => same(`import { $fetch } from '@auwla/data'; ${counter}
    export function App() { const user = $fetch('/user'); return <p>{user.list.map((x) => <b id={next()}>{x}</b>)}{n}</p>; }`,
  '<p><b id="1">1</b><b id="2">2</b>2</p>'));
});

/**
 * A browser numbers a list's rows by their place in it as it is now, whatever it was while the server
 * waited for data. Before 2026-12-27 a row put in front had the number of the one it moved, so the
 * browser kept one node for two rows (review of 2026-12-27).
 */
describe('the numbers of rows whose place changed as data came', () => {
  const PARTS = `
    import { $fetch, $track } from '@auwla/data';
    const row = (id) => ({ id, name: 'n' + id, deep: [id, id + 1] });
    function Plain({ x }) { return <li>{x.name}</li>; }
    function Open({ x }) { let open = true; return <li onClick={() => { open = !open; }}>{open && <b>{x.name}</b>}</li>; }
    function Loads({ x }) { const got = $fetch('/user'); return <li>{x.name}{got.name}</li>; }
    function Two({ x }) { return <><li>{x.name}</li><li>2</li></>; }
    function Same({ x }) { return x; }`;
  const LISTS: readonly (readonly [string, string])[] = [
    ['stored markup in rows', 'rows.map((x) => <li key={x.id}>{<i>{x.name}</i>}</li>)'],
    ['a row that calls', 'rows.map((x) => <li key={x.id} title={String(x.id)}>{x.id > 1 ? <i>{x.name}</i> : x.name}</li>)'],
    ['components', 'rows.map((x) => <Plain key={x.id} x={x} />)'],
    ['components with state', 'rows.map((x) => <Open key={x.id} x={x} />)'],
    ['components that load', 'rows.map((x) => <Loads key={x.id} x={x} />)'],
    ['some components, some markup', 'rows.map((x) => x.id % 2 ? <Open key={x.id} x={x} /> : <li key={x.id}>{x.name}</li>)'],
    ['lists in rows', 'rows.map((x) => <li key={x.id}><ol>{x.deep.map((y) => <Open key={y} x={{ name: y }} />)}</ol></li>)'],
  ];
  const ORDERS: readonly (readonly [string, string, string])[] = [
    ['one is put in front', '[1]', '[2, 1]'],
    ['two are, and one is put between', '[1, 4]', '[2, 3, 1, 5, 4]'],
    ['they are turned around', '[1, 2, 3, 4]', '[4, 3, 2, 1]'],
    ['the first is taken away', '[1, 2, 3]', '[2, 3]'],
    ['some go and others come', '[1, 2, 3, 4, 5]', '[6, 5, 3, 7, 1]'],
  ];
  let answered = 0;

  const written = async (list: string, before: string, after: string, start: boolean) => {
    const { serverModule } = await compileFixture(`rows-${answered++}`, `${PARTS}
      export function App() {
        const u = $fetch('/user'); const busy = $track(u).pending;
        const rows = (${start ? 'busy' : 'false'} ? ${before} : ${after}).map(row);
        return <main><ul>{${list}}</ul><p>{u.name}</p></main>;
      }`, { routedEnvironment: 'server' });
    return (await render(serverModule.App as App, { mode: 'resolve', markers: true, text: true, fetch: answers })).html.replace(/rows-\d+/g, 'rows');
  };

  for (const [what, list] of LISTS) {
    it.each(ORDERS)(`${what}: %s`, async (_name, before, after) => {
      const moved = wholeNumbers(await written(list, before, after, true));
      expect(moved).toBe(wholeNumbers(await written(list, before, after, false)));
    });
  }

  it.each([
    ['rows of several nodes', 'rows.map((x) => <Two key={x.id} x={x} />)'],
    ['rows that are lists', 'rows.map((x) => x.deep.map((y) => <li key={y}>{y}</li>))'],
    ['components that show what they are given', 'rows.map((x) => <Same key={x.id} x={<Open x={x} />} />)'],
    ['several nodes among components', 'rows.map((x) => x.id % 2 ? <Two key={x.id} x={x} /> : <Open key={x.id} x={x} />)'],
  ])('are never the same for two: %s', async (_name, list) => {
    for (const [, before, after] of ORDERS) {
      const html = wholeNumbers(await written(list, before, after, true));
      const numbers = [...html.matchAll(/<!--\[([^>]*)-->/g)].map(([, number]) => number);
      expect(numbers.length).toBeGreaterThan(3);
      expect(new Set(numbers).size).toBe(numbers.length);
      expect(visible(html)).toBe(visible(await written(list, before, after, false)));
    }
  });
});

it('writes no comment and no payload in a page no browser program takes', async () => {
  const { serverModule } = await compileFixture('text-unmarked', `
    import { $fetch } from '@auwla/data';
    function Row({ of }) { return <li>{of}{of > 1 && <b>more</b>}</li>; }
    export function App() { const got = $fetch('/list'); return <main><h1>{got.name}</h1><ul>{[1, 2].map((of) => <Row key={of} of={of} />)}</ul></main>; }`, { routedEnvironment: 'server' });
  const key = 'a'.repeat(64);
  registerRootFactory(serverModule.App, {
    id: 'root', create: () => { throw new Error('mounted for a browser'); }, initialDelivery: { key, target: 'root', browser: 'none' },
  });
  const result = await render(serverModule.App, { mode: 'resolve', markers: true, initialKey: key, fetch: (async () => Response.json({ name: 'N' })) as unknown as typeof fetch });
  expect(result.html).toBe('<main><h1>N</h1><ul><li>1</li><li>2<b>more</b></li></ul></main>');
  expect(result.scriptTag).toBe('');
});
