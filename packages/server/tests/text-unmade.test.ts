/**
 * Components a page written as text prints without an instance (`wiki/compiler/server-html.md`, "A component with no
 * instance"). Nothing of it may show: each call in a component runs as often as it would with one,
 * whenever the instance is made later. `Date.UTC` stands for such a call: the compiler knows nothing
 * of the counting one it is replaced with here.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { render } from '../src/index';
import { wholeNumbers } from '../../../test-support/page-numbers';
import { compileFixture } from './parity-harness';

const DELAYS: Record<string, number> = { '/fast': 1, '/slow': 8 };
const answers = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input), 'http://localhost').pathname;
  await new Promise((resolve) => setTimeout(resolve, DELAYS[path]));
  return Response.json({ name: path, on: true });
}) as unknown as typeof globalThis.fetch;

const realUTC = Date.UTC;
let calls: number[] = [];
beforeEach(() => {
  calls = [];
  Date.UTC = (value) => { calls.push(value); return value * 10; };
});
afterEach(() => { Date.UTC = realUTC; });

let index = 0;

/** The page's HTML and its calls, checked to be the same as views and as text. */
async function page(source: string): Promise<{ html: string; calls: number[] }> {
  const { serverModule } = await compileFixture(`unmade-${index++}`, source, { routedEnvironment: 'server' });
  const shown: { html: string; calls: number[] }[] = [];
  for (const text of [false, true]) {
    calls = [];
    const { html } = await render(serverModule.App, { mode: 'resolve', markers: true, text, fetch: answers });
    shown.push({ html: html.replace(/<!--[\s\S]*?-->/g, ''), calls });
  }
  expect(shown[1]).toEqual(shown[0]!);
  return shown[1]!;
}

const DATA = `import { $fetch, $track } from '@auwla/data';`;

it('runs a call once while requests beside the component end', async () => {
  expect(await page(`${DATA}
    function Price({ value }) { const shown = '$' + Date.UTC(value); return <b title={shown}>{shown}</b>; }
    export function App() {
      const u = $fetch('/fast'); const v = $fetch('/slow');
      return <main>{u.name}<Price value={4} />{v.name}</main>;
    }`)).toEqual({ html: '<main>/fast<b title="$40">$40</b>/slow</main>', calls: [4] });
});

it('runs only the calls whose prop changed once data came', async () => {
  expect(await page(`${DATA}
    function Pair({ left, right }) { const first = Date.UTC(left); return <b title={Date.UTC(right)}>{first}{Date.UTC(7)}</b>; }
    export function App() {
      const u = $fetch('/fast'); const busy = $track(u).pending;
      return <main><Pair left={1} right={busy ? 2 : 3} />{u.name}</main>;
    }`)).toEqual({ html: '<main><b title="30">1070</b>/fast</main>', calls: [1, 2, 7, 3] });
});

it('runs a call that gives markup once', async () => {
  expect(await page(`
    function badge(value) { return <i>{Date.UTC(value)}</i>; }
    function Row({ value }) { const label = Date.UTC(1); return <p title={label}>{badge(value)}</p>; }
    export function App() { return <main><Row value={5} /></main>; }`))
    .toEqual({ html: '<main><p title="10"><i>50</i></p></main>', calls: [1, 5] });
});

it('follows module state that a call read before the instance was made', async () => {
  const { html } = await page(`${DATA}
    let mode = 'light';
    function theme() { return Date.UTC(1) + mode; }
    function set(value) { mode = value; return ''; }
    function Box({ title }) { const look = theme(); return <b class={look}>{title}</b>; }
    export function App() {
      const u = $fetch('/fast'); const busy = $track(u).pending;
      return <main><Box title={busy ? 'wait' : 'done'} />{busy ? '' : set('dark')}{u.name}</main>;
    }`);
  expect(html).toBe('<main><b class="10dark">done</b>/fast</main>');
});

it('keeps an object the setup made', async () => {
  expect(await page(`${DATA}
    let made = 0;
    function Child({ of, at }) { return <i>{of.id}{at}</i>; }
    function Box({ at }) { const own = { id: Date.UTC(1) }; const list = [own]; return <b><Child of={list[0]} at={at} /></b>; }
    export function App() {
      const u = $fetch('/fast'); const busy = $track(u).pending;
      return <main><Box at={busy ? 1 : 2} />{u.name}</main>;
    }`)).toEqual({ html: '<main><b><i>102</i></b>/fast</main>', calls: [1] });
});

it('keeps the components it shows when its own instance is made', async () => {
  expect(await page(`${DATA}
    let made = 0;
    function Child({ at }) { let id = ++made; return <i onClick={() => { id++; }}>{id}:{at}</i>; }
    function Box({ at }) { const label = Date.UTC(1); return <b title={label}><Child at={at} /><Child at="same" /></b>; }
    export function App() {
      const u = $fetch('/fast'); const busy = $track(u).pending;
      return <main><Box at={busy ? 'first' : 'then'} />{u.name}</main>;
    }`)).toEqual({ html: '<main><b title="10"><i>1:then</i><i>2:same</i></b>/fast</main>', calls: [1] });
});

it('shows a component that loads data inside one that does not', async () => {
  expect(await page(`${DATA}
    function User({ at }) { const user = $fetch(at); return <i>{user.name}{user.on && <s>{Date.UTC(2)}</s>}</i>; }
    function Box({ at }) { let open = true; return <b class={open ? 'on' : 'off'} onClick={() => { open = !open; }}><User at={at} />{open && <u>open</u>}</b>; }
    export function App() { return <main><Box at="/fast" /><Box at="/slow" /></main>; }`)).toEqual({
    html: '<main><b class="on"><i>/fast<s>20</s></i><u>open</u></b><b class="on"><i>/slow<s>20</s></i><u>open</u></b></main>', calls: [2, 2],
  });
});

it('shows what a condition gives when it is no branch', async () => {
  expect((await page(`
    function Count({ of }) { const many = of.length; return <b>{many && <i>{many}</i>}{of[0] || <u>none</u>}</b>; }
    export function App() { return <main><Count of={[]} /><Count of={['a']} /></main>; }`)).html)
    .toBe('<main><b>0<u>none</u></b><b><i>1</i>a</b></main>');
});

it('ends what a component inside it set up', async () => {
  const { serverModule } = await compileFixture(`unmade-${index++}`, `
    function Child() { $cleanup(() => { Date.UTC(9); }); return <i>child</i>; }
    function Box({ title }) { return <b title={title}><Child /></b>; }
    export function App() { return <main><Box title="a" /></main>; }`, { routedEnvironment: 'server' });
  const { html } = await render(serverModule.App, { mode: 'resolve', markers: false });
  expect(html).toBe('<main><b title="a"><i>child</i></b></main>');
  expect(calls).toEqual([9]);
});

it('shows an edit a component makes while it renders', async () => {
  // Views on a server keep what they printed before the edit; a browser shows it, and so does a page of text.
  const { serverModule } = await compileFixture(`unmade-${index++}`, `
    function rename(item) { item.name = 'edited'; return ''; }
    function Name({ item }) { return <i>{item.name}</i>; }
    function Edit({ item }) { return <b>{rename(item)}</b>; }
    export function App() { const item = { name: 'first' }; return <main><Name item={item} /><Edit item={item} /></main>; }`, { routedEnvironment: 'server' });
  const { html } = await render(serverModule.App, { mode: 'resolve', markers: false });
  expect(html).toBe('<main><i>edited</i><b></b></main>');
});

it('runs the calls of a row once when only a row of its own can show it', async () => {
  // The second row's name is markup, which its flat program finds after its calls.
  expect(await page(`
    export function App() {
      let rows = [{ id: 1, name: 'a', n: 2 }, { id: 2, name: <u>b</u>, n: 3 }, { id: 3, name: 'c', n: 0 }];
      return <ul onClick={() => { rows = []; }}>{rows.map((row) => <li key={row.id} title={Date.UTC(row.id)}>{row.n > 0 && <i>{Date.UTC(row.n)}</i>}{row.name}</li>)}</ul>;
    }`)).toEqual({
    html: '<ul><li title="10"><i>20</i>a</li><li title="20"><i>30</i><u>b</u></li><li title="30">c</li></ul>', calls: [1, 2, 2, 3, 3],
  });
});

it.each([
  ['a leaf component, after its own', `
    function Tag({ of }) { return <b>{of.name}{of.on && <i>{of.on}</i>}{of.last}</b>; }
    export function App() { let a = { name: 'n', on: 'yes', last: 'z' }; return <main onClick={() => { a = {}; }}><Tag of={a} /><Tag of={{ name: <u>m</u>, on: 'no' }} /></main>; }`],
  ['markup that shares its text with other markup', `
    function Tag({ of }) { return <b>{of}{of && <i>{of}</i>}</b>; }
    export function App() { let a = 'n'; const one = <Tag of={a} />; const two = <u>{a}</u>; return <main onClick={() => { a = ''; }}>{one}|{two}{a}</main>; }`],
])('gives the numbers a view gives to %s', async (_name, source) => {
  const { serverModule } = await compileFixture(`unmade-${index++}`, source, { routedEnvironment: 'server' });
  const [views, text] = await Promise.all([false, true].map(async (as) => wholeNumbers((await render(serverModule.App, { mode: 'resolve', markers: true, text: as })).html)));
  expect(text!).toBe(views!);
});

it('runs the calls of a stored leaf component once', async () => {
  expect(await page(`
    function Tag({ of, n }) { return <b title={Date.UTC(n)}>{of}{n > 0 && <i>{Date.UTC(n + 1)}</i>}</b>; }
    export function App() {
      let on = true;
      const shown = on ? <Tag of={<u>m</u>} n={1} /> : null;
      const all = [<Tag key="a" of="a" n={3} />, <Tag key="b" of={<u>b</u>} n={5} />];
      return <main onClick={() => { on = false; }}>{on && <div><Tag of="x" n={0} /></div>}<p>{shown}</p><p>{all}</p></main>;
    }`)).toEqual({
    html: '<main><div><b title="0">x</b></div><p><b title="10"><u>m</u><i>20</i></b></p><p><b title="30">a<i>40</i></b><b title="50"><u>b</u><i>60</i></b></p></main>',
    calls: [0, 1, 2, 3, 4, 5, 6],
  });
});

const EDIT = `function edit(item, name) { item.name = name; return ''; }`;

it('keeps what does not follow a prop another component edits', async () => {
  // Every call ran again before 2026-12-27: `serial` was 20 (review of 2026-12-27).
  const source = (more: string) => `${EDIT}
    let next = 0; function id() { next = Date.UTC(next + 1) / 10; return next; }
    function Box({ item, other }) { const serial = id(); ${more} }
    export function App() {
      const item = { name: 'first', size: 2 }; const other = { size: 4 };
      return <main><Box item={item} other={other} /><i>{edit(item, 'edited')}</i></main>;
    }`;
  expect(await page(source('return <b>{serial}:{item.name}</b>;'))).toEqual({ html: '<main><b>1:edited</b><i></i></main>', calls: [1] });
  // A call that reads the edited prop follows it, and one that reads another does not run again.
  const both = await page(source('const size = Date.UTC(other.size); const long = Date.UTC(item.name.length); return <b title={size}>{serial}:{long}</b>;'));
  expect(both).toEqual({ html: '<main><b title="40">1:60</b><i></i></main>', calls: [1, 4, 5, 6] });
  // The same where its markup calls, and shows a component of its own.
  const inner = await page(`${EDIT}
    function Name({ of, n }) { const at = Date.UTC(n); return <u>{at}{of.name}</u>; }
    function Box({ item }) { const at = Date.UTC(1); return <b title={Date.UTC(2)}>{at}{item.name.length > 5 && <i>{Date.UTC(3)}</i>}<Name of={item} n={4} /></b>; }
    export function App() { const item = { name: 'first' }; return <main><Box item={item} />{edit(item, 'edited')}</main>; }`);
  expect(inner).toEqual({ html: '<main><b title="20">10<i>30</i><u>40edited</u></b></main>', calls: [1, 2, 4, 3] });
});

it('keeps them through several edits, and beside requests', async () => {
  const { html, calls: ran } = await page(`${DATA} ${EDIT}
    function Box({ item, n }) { const serial = Date.UTC(n); const shown = item.name + Date.UTC(item.name.length); return <b>{serial}:{shown}</b>; }
    export function App() {
      const u = $fetch('/fast'); const v = $fetch('/slow'); const early = $track(u).pending; const late = $track(v).pending; const item = { name: 'one' };
      return <main><Box item={item} n={50} />{edit(item, early ? 'early' : late ? 'between' : 'at last')}<Box item={item} n={60} />{u.name}{v.name}</main>;
    }`);
  expect(html).toBe('<main><b>500:at last70</b><b>600:at last70</b>/fast/slow</main>');
  expect(ran.filter((value) => value >= 50)).toEqual([50, 60]);
});

describe('a property whose code the compiler does not see is read once', () => {
  const host = globalThis as { __host?: unknown };
  const sdk = { get label() { return Date.UTC(5); }, plain: 'p', deep: { get label() { return Date.UTC(6); } } };
  beforeEach(() => { host.__host = sdk; });
  afterEach(() => { delete host.__host; });

  it.each([
    ['of the host', '', '{globalThis.__host.label}'],
    ['further down', '', '{globalThis.__host.deep.label}'],
    ['held by a name', 'const sdk = globalThis.__host;', '{sdk.label}'],
    ['in an attribute', 'const sdk = globalThis.__host;', '<i title={sdk.label}>a</i>'],
    ['taken apart', 'const { label } = globalThis.__host;', '{label}'],
    ['given to a component', '', '<Show of={globalThis.__host} />'],
    ['given through two', '', '<Pass sdk={globalThis.__host} />'],
    ['given to a function', 'function shown(of) { return of.label; }', '{shown(globalThis.__host)}'],
    ['in the rows of a list', 'const all = [globalThis.__host];', '{all.map((one, at) => <i key={at}>{one.label}</i>)}'],
    ['installed by Object.create', 'const made = Object.create(null, { label: { get() { return Date.UTC(5); } } });', '{made.label}'],
    ['installed by a create taken from Object', 'const { create } = Object; const made = create(null, { label: { get() { return Date.UTC(5); } } });', '{made.label}'],
  ])('%s', async (_name, setup, shown) => {
    const { html, calls: ran } = await page(`${DATA}
      function Show({ of }) { return <b title={of.plain}>{of.label}</b>; }
      function Inner({ all }) { const { of } = all; return <u>{of.label}</u>; }
      function Pass({ sdk }) { const all = { of: sdk }; return <Inner all={all} />; }
      export function App() { ${setup} const u = $fetch('/fast'); const v = $fetch('/slow'); return <main><p>${shown}</p>{u.name}{v.name}</main>; }`);
    expect(html).toContain('/fast/slow</main>');
    expect(ran).toHaveLength(1);
  });

  it('and again when what it follows has changed', async () => {
    const { html } = await page(`${DATA}
      let count = 1;
      const counter = Object.create(null, { label: { get() { return 'n' + count; } } });
      function set(value) { count = value; return ''; }
      export function App() { const u = $fetch('/fast'); return <main><p>{counter.label}</p>{u.on ? set(2) : ''}{u.name}</main>; }`);
    expect(html).toBe('<main><p>n2</p>/fast</main>');
  });
});

it('gives a component the id its instance has', async () => {
  const { html } = await page(`
    function Field({ label }) { const input = $id(); return <p><label for={input}>{label}</label><input id={input} /></p>; }
    function Pair({ label }) { return <div><Field label={label} /><Field label="second" /></div>; }
    export function App() { return <main><Field label="a" /><Pair label="b" />{['c', 'd'].map((name) => <Field key={name} label={name} />)}</main>; }`);
  expect(new Set(html.match(/ id="[^"]+"/g))).toHaveProperty('size', 5);
});
