/**
 * Components a page written as text prints without an instance (`wiki5/text.md`, "A component with no
 * instance"). Nothing of it may show: each call in a component runs as often as it would with one,
 * whenever the instance is made later. `Date.UTC` stands for such a call: the compiler knows nothing
 * of the counting one it is replaced with here.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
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

it('gives a component the id its instance has', async () => {
  const { html } = await page(`
    function Field({ label }) { const input = $id(); return <p><label for={input}>{label}</label><input id={input} /></p>; }
    function Pair({ label }) { return <div><Field label={label} /><Field label="second" /></div>; }
    export function App() { return <main><Field label="a" /><Pair label="b" />{['c', 'd'].map((name) => <Field key={name} label={name} />)}</main>; }`);
  expect(new Set(html.match(/ id="[^"]+"/g))).toHaveProperty('size', 5);
});
