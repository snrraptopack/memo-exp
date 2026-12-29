/** Row lists show what the general path shows, with the same row DOM identity. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setScheduler } from '@auwla/runtime/testing';
import * as runtime from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../tests/harness/compilers';
import { compileModules } from '../pipeline';

const hosts: HTMLElement[] = [];
let sequence = 0;
let rowSpy: ReturnType<typeof spyOn> | undefined;
/** What a test before this one left of a development build, where each row has two more markers. */
let developmentHooks: ReturnType<typeof runtime.installComponentHooks> = null;
beforeEach(() => {
  developmentHooks = runtime.installComponentHooks(null);
});
afterEach(() => {
  runtime.installComponentHooks(developmentHooks);
  rowSpy?.mockRestore();
  rowSpy = undefined;
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
});

function compile(source: string, optimize: boolean): string {
  return compileModules({ './App.tsx': source }, { runtimePath: '@auwla/runtime/testing', optimize })['./App.tsx']!;
}

async function mount(source: string, optimize: boolean) {
  const directory = join(import.meta.dirname, '../../tests/out/row-lists');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `case-${sequence++}-${optimize ? 'optimized' : 'general'}.js`);
  writeFileSync(file, compile(source, optimize));
  const module = await import(pathToFileURL(file).href);
  setScheduler((run) => run());
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(module.App('row-lists', null));
  const click = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!.click();
  return { host, click, module };
}

it('passes key first and only clean props to a component that reads its named fields', () => {
  // Use a stateful component so it stays a component call rather than lowering to a stateless leaf program.
  const source = (params: string, tag: string, body = 'let n = 0; return <li onClick={() => n++}>{data.id}{n}</li>;') => `
    function Row(${params}) { ${body} }
    export function App() {
      const rows = [{id: 1}];
      return <ul>{rows.map(item => item.id ? ${tag} : null)}</ul>;
    }`;
  const tag = '<Row key={item.id} data={item}/>';
  const ordinary = source('{ data }', tag);
  expect(compile(ordinary, true)).toContain('createKeyedField(Row, item.id, "data", item)');
  expect(compile(ordinary, false)).not.toMatch(/createKeyed(Component|Field)\(/);
  for (const other of [
    '<Row data={item} key={item.id}/>', '<Row key={item.id} {...item}/>',
    '<Row key={item.id} data={item} key={1}/>',
  ]) expect(compile(source('{ data }', other), true)).not.toMatch(/createKeyed(Component|Field)\(/);
  for (const other of [
    source('props', tag, 'let n = 0; return <li onClick={() => n++}>{props.data.id}{n}</li>;'),
    source('{ data }', tag, 'let n = 0; return <li onClick={() => n++}>{arguments[0].data.id}{n}</li>;'),
    source('{ data = {} }', tag),
    source('{ data, extra }', tag),
  ]) {
    const code = compile(other, true);
    expect(code).not.toContain('createKeyedField(');
    expect(code).not.toContain('createKeyedComponent(Row, item.id, { "data": item }, true)');
  }
});

it.each([false, true])('preserves inferred names in keyed props (optimize=%s)', async optimize => {
  const source = `
    export const names = [];
    function Row({ value }) { return <li>{value.name}</li>; }
    export function App() {
      return <ul>{[
        <Row key={1} value={(() => 1)} />,
        <Row key={2} value={function () {}} />,
        <Row key={3} value={class {}} />,
        <Row key={class { static observed = names.push(this.name); }} value={function named() {}} />
      ]}</ul>;
    }`;
  const { host, module } = await mount(source, optimize);
  expect([...host.querySelectorAll('li')].map(node => node.textContent)).toEqual(['value', 'value', 'value', 'named']);
  expect(module.names).toEqual(['key']);
});

it('delivers a single field through edits, instance-local writes and a change of branch', async () => {
  const source = `
    export const log = [];
    function read(label, value) { log.push(label); return value; }
    function Row({ data: item }) {
      return <li onClick={() => item = { name: 'local' }}>{item.name}</li>;
    }
    export function App() {
      const data = { name: 'before' };
      let step = 0;
      return <main><ul>{[step < 3
        ? <Row key={read('key', 1)} data={read('value', data)} />
        : <Row key={1} data={{name:'next'}} extra={step} />]}</ul>
        <button id="advance" onClick={() => { if (step === 0) data.name = 'edited'; step++; }} />
      </main>;
    }`;
  expect(compile(source, true)).toContain('createKeyedField(');
  const { host, click, module } = await mount(source, true);
  const first = host.querySelector('li')!;
  expect(first.textContent).toBe('before');
  click('advance');
  expect(first.textContent).toBe('edited');
  first.click();
  click('advance');
  expect(first.textContent).toBe('local');
  click('advance');
  expect(first.textContent).toBe('next');
  expect(host.querySelector('li')).toBe(first);
  expect(module.log).toEqual(['key', 'value', 'key', 'value', 'key', 'value']);
});

it('keeps prop evaluation order and updates an edited field in the same keyed instance', async () => {
  const source = `
    export const log = [];
    function read(name, value) { log.push(name); return value; }
    function Row({ data }) { let hits = 0; return <li onClick={() => hits++}>{data.name}</li>; }
    export function App() {
      const data = { name: 'before' };
      let round = 0;
      return <main><ul>{[<Row key={read('key', 1)} data={read('data', data)} round={round}/>]}</ul>
        <button id="edit" onClick={() => { data.name = 'after'; round++; }}/>
      </main>;
    }`;
  expect(compile(source, true)).toContain('createKeyedComponent(');
  const { host, click, module } = await mount(source, true);
  const first = host.querySelector('li')!;
  expect(first.textContent).toBe('before');
  expect(module.log).toEqual(['key', 'data']);
  click('edit');
  expect(host.querySelector('li')).toBe(first);
  expect(first.textContent).toBe('after');
  expect(module.log).toEqual(['key', 'data', 'key', 'data']);
});

it('keeps a whole props object stable when key-first JSX is evaluated again', async () => {
  const source = `
    export let seen;
    function Row(props) {
      return <li onClick={() => seen = props}>{props.data}</li>;
    }
    export function App() {
      let round = 0;
      return <main><ul>{[<Row key={round % 2} data={1}/>]}</ul>
        <button id="again" onClick={() => round += 2}/>
      </main>;
    }`;
  const { host, click, module } = await mount(source, true);
  const first = host.querySelector('li')!;
  first.click();
  const initial = module.seen;
  expect(initial).toEqual({ data: 1 });
  click('again');
  expect(host.querySelector('li')).toBe(first);
  first.click();
  expect(module.seen).toBe(initial);
});

it('moves a conditional component by its live branch after its original content was replaced', async () => {
  const { host, click } = await mount(`
    function A({id}) { return <i>{id}</i>; }
    function B({id}) { return <strong>{id}</strong>; }
    function Row({item}) {
      return <>{item.big ? <B id={item.id}/> : <A id={item.id}/>}</>;
    }
    export function App() {
      let items = [{id: 1}, {id: 2}, {id: 3}];
      return <main><div>{items.map(item => <Row key={item.id} item={item}/>)}</div>
        <button id="flip" onClick={() => items = [items[0], items[1], {id: 3, big: true}]}/>
        <button id="move" onClick={() => items = [items[2], items[0], items[1]]}/>
        <button id="drop" onClick={() => items = items.slice(1)}/>
        <button id="clear" onClick={() => items = []}/>
      </main>;
    }`, true);
  const root = host.querySelector('div')!;
  expect(root.childNodes.length).toBe(14);
  click('flip');
  const replacement = root.querySelector('strong')!;
  expect(replacement.textContent).toBe('3');
  click('move');
  expect(root.firstElementChild).toBe(replacement);
  expect(root.textContent).toBe('312');
  click('drop');
  expect(root.textContent).toBe('12');
  expect(root.childNodes.length).toBe(10);
  click('clear');
  expect(root.childNodes.length).toBe(2);
});

it('uses one node per row through a keyed choice of single element components', async () => {
  const { host, click } = await mount(`
    function A({ data }) { return <li>{data.id}</li>; }
    function B({ data }) { return <strong>{data.id}</strong>; }
    export function App() {
      let items = [{id: 1}, {id: 2, big: true}, {id: 3}];
      return <main><ul>{items.map(item => item.big
        ? <B key={item.id} data={item}/> : <A key={item.id} data={item}/>)}</ul>
        <button id="move" onClick={() => items = [items[2], {id: 4}, items[0], {id: 2}]}/>
        <button id="clear" onClick={() => items = []}/>
      </main>;
    }`, true);
  const root = host.querySelector('ul')!;
  const [a, b, c] = [...root.children];
  expect(root.childNodes.length).toBe(5);
  click('move');
  expect(root.textContent).toBe('3412');
  expect(root.children[0]).toBe(c!);
  expect(root.children[2]).toBe(a!);
  expect(root.children[3]).not.toBe(b!);
  expect(root.childNodes.length).toBe(6);
  click('clear');
  expect(root.childNodes.length).toBe(2);
});

/** Each step's rows as `node:text`, where node numbers the DOM elements in order of first appearance. */
async function trace(source: string, optimize: boolean, steps: number) {
  const { host, click } = await mount(source, optimize);
  const ids = new WeakMap<Element, number>();
  let next = 0;
  const shown = () => [...host.querySelectorAll('li')].map((row) => {
    if (!ids.has(row)) ids.set(row, ++next);
    return `${ids.get(row)}:${row.textContent}`;
  }).join(' ');
  const result = [shown()];
  for (let step = 0; step < steps; step++) {
    click('next');
    result.push(shown());
  }
  return result;
}

function watchRowUpdates(): number[] {
  const updated: number[] = [];
  const create = runtime.createRowList;
  rowSpy = spyOn(runtime, 'createRowList').mockImplementation((anchor, owner, key, factory, path) => {
    const watched = (item: unknown, index: number) => {
      const entry = factory(item, index);
      const update = entry.update;
      entry.update = (item, index) => { updated.push((item as { id: number }).id); update(item, index); };
      return entry;
    };
    // The runtime asks whether rows read their index by the factory's arity.
    Object.defineProperty(watched, 'length', { value: factory.length });
    return create(anchor, owner, key, watched, path);
  });
  return updated;
}

it.each(['local inline', 'shared inline', 'local component', 'shared component'])(
  'updates only the old and new selected row: %s', async (kind) => {
    const updated = watchRowUpdates();
    const shared = kind.startsWith('shared');
    const component = kind.endsWith('component');
    const state = 'let selected = 0;';
    const row = component
      ? shared ? '<Item key={row.id} row={row} />' : '<Item key={row.id} row={row} on={selected === row.id} />'
      : '<li key={row.id} class={selected === row.id ? "on" : ""}>{index}:{row.id}</li>';
    const source = `
      ${shared ? state : ''}
      ${component ? `function Item(props) { return <li class={${shared ? 'selected === props.row.id' : 'props.on'} ? 'on' : ''}>{props.row.id}</li>; }` : ''}
      export function App() {
        ${shared ? '' : state}
        let rows = Array.from({ length: 1000 }, (_, index) => ({ id: index + 1 }));
        return <main><ul>{rows.map((row, index) => ${row})}</ul>
          <button id="one" onClick={() => { selected = 1; }}>1</button>
          <button id="last" onClick={() => { selected = 1000; }}>last</button>
          <button id="reverse" onClick={() => { rows = rows.toReversed(); }}>reverse</button></main>;
      }`;
    expect(compile(source, true)).toContain('.route(');
    const { host, click } = await mount(source, true);
    const first = host.querySelector('li');
    click('one');
    expect(updated).toEqual([1]);
    updated.length = 0;
    click('last');
    expect(updated).toEqual([1, 1000]);
    expect(host.querySelectorAll('.on')).toHaveLength(1);
    updated.length = 0;
    click('last');
    expect(updated).toEqual([]);
    click('reverse');
    updated.length = 0;
    click('one');
    expect(updated).toEqual([1000, 1]);
    expect(host.querySelector('li:last-child')).toBe(first);
    expect(first?.className).toBe('on');
  },
);

// The benchmark's "update every 10th row": a closed list's edit names its item, so the next pass
// evaluates only edited rows, in a loop, through a row's own handler, and alongside a move.
it('evaluates only the rows whose items were edited', async () => {
  const updated = watchRowUpdates();
  const source = `
    function build(n) { const list = new Array(n); for (let i = 0; i < n; i++) list[i] = { id: i + 1, label: 'r' + (i + 1) }; return list; }
    export function App() {
      let rows = build(30);
      return <main><ul>{rows.map((row) => <li key={row.id} onClick={() => { row.label += '?'; }}>{row.label}</li>)}</ul>
        <button id="tenth" onClick={() => { for (let i = 0; i < rows.length; i += 10) rows[i].label += '!'; }}>10th</button>
        <button id="swap" onClick={() => { rows[3].label = 'x'; const t = rows[1]; rows[1] = rows[28]; rows[28] = t; }}>swap</button>
        <button id="all" onClick={() => { rows = rows.slice(); }}>all</button></main>;
    }`;
  const { host, click } = await mount(source, true);
  const labels = () => [...host.querySelectorAll('li')].map((row) => row.textContent);
  const nodes = [...host.querySelectorAll('li')];

  click('tenth');
  expect(updated).toEqual([1, 11, 21]);
  expect(labels().filter((label) => label!.endsWith('!'))).toEqual(['r1!', 'r11!', 'r21!']);
  updated.length = 0;
  host.querySelectorAll('li')[5]!.click();
  expect(updated).toEqual([6]);
  expect(labels()[5]).toBe('r6?');
  updated.length = 0;
  click('swap');
  expect(updated).toEqual([4]);
  expect(labels().slice(0, 4)).toEqual(['r1!', 'r29', 'r3', 'x']);
  expect(host.querySelectorAll('li')[1]).toBe(nodes[28]!);
  updated.length = 0;
  // No edit since: nothing is evaluated.
  click('all');
  expect(updated).toEqual([]);

  // The general path shows the same rows.
  const general = await mount(source, false);
  general.click('tenth');
  general.host.querySelectorAll('li')[5]!.click();
  general.click('swap');
  expect([...general.host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(labels());
});

// Rows that also read state outside the list, and call a function of the program that only
// computes from its arguments (tests/module-list-targeting.test.ts): an item edit evaluates its
// row alone; a change of the outside state evaluates every row.
it.each(['component', 'module'])('evaluates only edited rows when rows also read outside state (%s state)', async (where) => {
  const updated = watchRowUpdates();
  const state = `let rows = [{ id: 1, label: 'a' }, { id: 2, label: 'b' }, { id: 3, label: 'c' }];
      let suffix = '!';`;
  const source = `
    function format(label) { return label.toUpperCase(); }
    ${where === 'module' ? state : ''}
    export function App() {
      ${where === 'component' ? state : ''}
      return <main><ul>{rows.map((row) => <li key={row.id}>{format(row.label)}{suffix}</li>)}</ul>
        <button id="first" onClick={() => { rows[0].label = 'x'; }}>first</button>
        <button id="both" onClick={() => { rows[2].label = 'y'; suffix = '?'; }}>both</button>
        <button id="suffix" onClick={() => { suffix = '.'; }}>suffix</button></main>;
    }`;
  const { host, click } = await mount(source, true);
  const labels = () => [...host.querySelectorAll('li')].map((row) => row.textContent);
  click('first');
  expect(updated).toEqual([1]);
  expect(labels()).toEqual(['X!', 'B!', 'C!']);
  updated.length = 0;
  click('both');
  expect(updated).toEqual([1, 2, 3]);
  expect(labels()).toEqual(['X?', 'B?', 'Y?']);
  updated.length = 0;
  click('suffix');
  expect(updated).toEqual([1, 2, 3]);
  expect(labels()).toEqual(['X.', 'B.', 'Y.']);
  updated.length = 0;
  click('first');
  expect(updated).toEqual([1]);
  expect(labels()).toEqual(['X.', 'B.', 'Y.']);
});

// A row made in a pass edits a later row's item from its element's constructor
// (tests/owner-list-structure.test.ts): the reference renders rows in order and shows the edit, so
// the closed list asks whether an item was edited as it reaches each row, not once before the pass.
// One mount only: the element class is defined once, over the first mount's `items`.
it('shows an item edit made earlier in the same pass', async () => {
  const { host, click } = await mount(`
    export function App() {
      let items = [{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }];
      customElements.define('closed-pass-row', class extends HTMLElement {
        constructor() { super(); if (items.length === 4) items[2].label = 'changed'; }
      });
      return <main><button id="prepend" onClick={() => { items = [{ id: 4, label: 'four' }, items[0], items[1], items[2]]; }}>prepend</button>
        <ul>{items.map((item) => <closed-pass-row key={item.id}>{item.label}</closed-pass-row>)}</ul></main>;
    }`, true);
  click('prepend');
  expect([...host.querySelectorAll('closed-pass-row')].map((row) => row.textContent)).toEqual(['four', 'one', 'changed', 'three']);
});

it('merges multiple selection routes and updates their union once in row order', async () => {
  const updated = watchRowUpdates();
  const { host, click } = await mount(`
    export function App() {
      let selected = 0, hovered = 0;
      let rows = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
      return <main><ul>{rows.map((row) => <li key={row.id} class={selected === row.id || hovered === row.id ? 'on' : ''}>{row.id}</li>)}</ul>
        <button id="first" onClick={() => { selected = 1; hovered = 2; }}>first</button>
        <button id="next" onClick={() => { selected = 2; hovered = 3; }}>next</button></main>;
    }`, true);
  click('first');
  expect(updated).toEqual([1, 2]);
  updated.length = 0;
  click('next');
  expect(updated).toEqual([1, 2, 3]);
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['', 'on', 'on', '']);
});

it.each([true, false])('refreshes the full site when the selection also has a plain read (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    export function App() {
      let selected = 0;
      let rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
      return <main><ul>{rows.map((row) => <li key={row.id} title={selected} class={selected === row.id ? 'on' : ''}>{row.id}</li>)}</ul>
        <button id="one" onClick={() => { selected = 1; }}>1</button></main>;
    }`, optimize);
  click('one');
  expect([...host.querySelectorAll('li')].map((row) => `${row.className}/${row.title}`)).toEqual(['on/1', '/1', '/1']);
});

it.each([true, false])('disposes hidden routes and restores the current selection on remount (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let selected = 0;
    export function App() {
      let show = true;
      let rows = [{ id: 1 }, { id: 2 }];
      return <main>{show ? <ul>{rows.map((row) => <li key={row.id} class={selected === row.id ? 'on' : ''}>{row.id}</li>)}</ul> : <p>hidden</p>}
        <button id="one" onClick={() => { selected = 1; }}>1</button>
        <button id="two" onClick={() => { selected = 2; }}>2</button>
        <button id="toggle" onClick={() => { show = !show; }}>toggle</button></main>;
    }`, optimize);
  click('one');
  click('toggle');
  click('two');
  expect(host.querySelector('ul')).toBeNull();
  click('toggle');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['', 'on']);
});

it.each([true, false])('collects a shared read first reached by a selection (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let selected = 0;
    let theme = 'red';
    export function App() {
      let rows = [{ id: 1 }, { id: 2 }];
      return <main><ul>{rows.map((row) => <li key={row.id}
        class={selected === row.id ? theme : 'off'} title={selected !== row.id ? 'no' : 'yes'}>{row.id}</li>)}</ul>
        <button id="one" onClick={() => { selected = 1; }}>1</button>
        <button id="theme" onClick={() => { theme = 'blue'; }}>theme</button></main>;
    }`, optimize);
  click('one');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['red', 'off']);
  click('theme');
  expect([...host.querySelectorAll('li')].map((row) => `${row.className}/${row.title}`)).toEqual(['blue/yes', 'off/no']);
});

it.each([true, false])('retains selection dependencies through a custom map and back (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let selected = 0;
    const other = { map(callback) { return [callback({ id: 1 }), callback({ id: 2 })]; } };
    export function App() {
      let custom = false;
      let rows = [{ id: 1 }, { id: 2 }];
      return <main><ul>{(custom ? other : rows).map((row) => <li key={row.id} class={selected === row.id ? 'on' : ''}>{row.id}</li>)}</ul>
        <button id="one" onClick={() => { selected = 1; }}>1</button>
        <button id="two" onClick={() => { selected = 2; }}>2</button>
        <button id="toggle" onClick={() => { custom = !custom; }}>toggle</button></main>;
    }`, optimize);
  click('one');
  click('toggle');
  click('two');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['', 'on']);
  click('toggle');
  click('one');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['on', '']);
});

it.each([true, false])('specializes a shared leaf factory only for lists whose key matches (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let selected = 0;
    function Item(props) { return <li class={selected === props.row.id ? 'on' : ''}>{props.row.id}</li>; }
    export function App() {
      let rows = [{ id: 1, other: 11 }, { id: 2, other: 12 }];
      return <main><ul>{rows.map((row) => <Item key={row.id} row={row} />)}</ul>
        <ol>{rows.map((row) => <Item key={row.other} row={row} />)}</ol>
        <button id="one" onClick={() => { selected = 1; }}>1</button>
        <button id="two" onClick={() => { selected = 2; }}>2</button></main>;
    }`, optimize);
  click('one');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['on', '', 'on', '']);
  click('two');
  expect([...host.querySelectorAll('li')].map((row) => row.className)).toEqual(['', 'on', '', 'on']);
});

const steps = `
  let rows = [{ id: 1, l: 'a' }, { id: 2, l: 'b' }, { id: 3, l: 'c' }];
  const changes = [
    () => { rows = [rows[2], rows[0], rows[1]]; },
    () => { rows = [rows[0], rows[0], rows[1]]; },
    () => { rows = [{ id: 1, l: 'x' }, ...rows]; },
    () => { const holes = []; holes[2] = { id: 9, l: 'h' }; holes[0] = { id: 8, l: 'g' }; rows = holes; },
    () => { rows = [{ id: '1', l: 's' }, { id: 1, l: 'n' }, { id: null, l: 'z' }]; },
    () => { rows.reverse(); },
    () => { rows.splice(1, 1); },
    () => { rows[0].l = 'edited'; },
    () => { rows = []; },
    () => { rows = [{ id: 5, l: 'e' }]; },
  ];
  let step = 0;
`;

it.each(['<li key={row.id}>{row.l}</li>', '<li>{row.l}</li>', '<li key={row.id}>{index}{row.l}</li>'])(
  'keeps the general path\'s row identity through moves, duplicates, holes and edits: %s',
  async (row) => {
    const source = `${steps}
      export function App() {
        return <main><ul>{rows.map((row, index) => ${row})}</ul>
          <button id="next" onClick={() => { changes[step++](); }}>next</button></main>;
      }`;
    expect(compile(source, true)).toContain('createRowList(');
    const optimized = await trace(source, true, 10);
    const general = await trace(source, false, 10);
    expect(optimized).toEqual(general);
  },
);

it.each([true, false])('runs a row handler with the item its row shows now (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let rows = [{ id: 1, l: 'a' }, { id: 2, l: 'b' }];
    let picked = '';
    export function App() {
      return <main><p>{picked}</p><ul>{rows.map((row, index) =>
        <li key={row.id} onClick={() => { picked = row.l + index; }}>{row.l}</li>)}</ul>
        <button id="swap" onClick={() => { rows = [{ id: 2, l: 'B' }, { id: 1, l: 'A' }]; }}>swap</button></main>;
    }
  `, optimize);
  const first = () => host.querySelector('li')!;
  first().click();
  expect(host.querySelector('p')!.textContent).toBe('a0');
  click('swap');
  first().click();
  expect(host.querySelector('p')!.textContent).toBe('B0');
  host.querySelectorAll('li')[1]!.click();
  expect(host.querySelector('p')!.textContent).toBe('A1');
});

it.each([true, false])('shows a receiver whose map is not the intrinsic through the authored callback (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let rows = [{ id: 1 }];
    let custom = false;
    const other = { map(callback) { return [callback({ id: 7 }), callback({ id: 8 })]; } };
    export function App() {
      return <main><ul>{(custom ? other : rows).map((row) => <li key={row.id}>{row.id}</li>)}</ul>
        <button id="toggle" onClick={() => { custom = !custom; }}>toggle</button></main>;
    }
  `, optimize);
  const text = () => host.querySelector('ul')!.textContent;
  expect(text()).toBe('1');
  click('toggle');
  expect(text()).toBe('78');
  click('toggle');
  expect(text()).toBe('1');
});

it.each([true, false])('shows stored JSX and arrays inside rows and removes them with the row (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let rows = [{ id: 1, extra: <b>bold</b> }, { id: 2, extra: ['x', <i>y</i>] }, { id: 3, extra: 'plain' }];
    export function App() {
      return <main><ul>{rows.map((row) => <li key={row.id}>{row.extra}</li>)}</ul>
        <button id="drop" onClick={() => { rows = rows.slice(2); }}>drop</button></main>;
    }
  `, optimize);
  const html = () => host.querySelector('ul')!.innerHTML.replace(/<!--[^>]*-->/g, '');
  expect(html()).toBe('<li><b>bold</b></li><li>x<i>y</i></li><li>plain</li>');
  click('drop');
  expect(html()).toBe('<li>plain</li>');
});

it.each([true, false])('creates rows in the namespace where the list is shown (optimize: %p)', async (optimize) => {
  const { host } = await mount(`
    const circles = [{ id: 1, r: 2 }, { id: 2, r: 3 }];
    let shown = circles;
    export function App() {
      return <main><svg>{shown.map((circle) => <circle key={circle.id} r={circle.r} />)}</svg>
        <button onClick={() => { shown = []; }}>clear</button></main>;
    }
  `, optimize);
  const circles = [...host.querySelectorAll('circle')];
  expect(circles.map((circle) => circle.namespaceURI)).toEqual(['http://www.w3.org/2000/svg', 'http://www.w3.org/2000/svg']);
  expect(circles.map((circle) => circle.getAttribute('r'))).toEqual(['2', '3']);
});

it('keeps the general path when the key is not the first attribute or the row is not one element', () => {
  const source = (row: string) => `
    let rows = [{ id: 1 }];
    export function App() {
      return <main><ul>{rows.map((row) => ${row})}</ul><button onClick={() => { rows = []; }}>clear</button></main>;
    }`;
  expect(compile(source('<li title={row.id} key={row.id}>{row.id}</li>'), true)).not.toContain('createRowList(');
  expect(compile(source('<><li>{row.id}</li></>'), true)).not.toContain('createRowList(');
  expect(compile(source('<li key={row.id}>{row.id}</li>'), true)).toContain('createRowList(');
  expect(compile(source('<li key={row.id}>{row.id}</li>'), false)).not.toContain('createRowList(');
});

it.each(['<Item key={row.id} row={row} index={index} />', '<Item row={row} index={index} />'])(
  'keeps the general path\'s identity for leaf component rows: %s',
  async (row) => {
    const source = `${steps}
      let selected = 1;
      function Item(props) {
        return <li class={selected === props.row.id ? 'on' : ''}>{props.index}{props.row.l}</li>;
      }
      export function App() {
        return <main><ul>{rows.map((row, index) => ${row})}</ul>
          <button id="next" onClick={() => { changes[step++](); selected = 5; }}>next</button></main>;
      }`;
    expect(compile(source, true)).toContain('function _Item_row(');
    const optimized = await trace(source, true, 10);
    const general = await trace(source, false, 10);
    expect(optimized).toEqual(general);
  },
);

it.each(['<Item key={row.id} row={row} index={index} />', '<Item row={row} index={index} />'])(
  'keeps the general path\'s identity for destructuring component rows: %s',
  async (row) => {
    const source = `${steps}
      let selected = 1;
      function Item({ row, index: at }) {
        return <li class={selected === row.id ? 'on' : ''}>{at}{row.l}</li>;
      }
      export function App() {
        return <main><ul>{rows.map((row, index) => ${row})}</ul>
          <button id="next" onClick={() => { changes[step++](); selected = 5; }}>next</button></main>;
      }`;
    expect(compile(source, true)).toContain('function _Item_row(');
    const optimized = await trace(source, true, 10);
    const general = await trace(source, false, 10);
    expect(optimized).toEqual(general);
  },
);

it('routes a selection through a destructured prop only where it holds the key', () => {
  const source = (item: string, key: string, attributes: string) => compile(`
    let selected = 0;
    ${item}
    export function App() {
      let rows = [{ id: 1, other: 2 }];
      return <main><ul>{rows.map((row) => <Item key={${key}} ${attributes} />)}</ul>
        <button onClick={() => { selected = 1; }}>go</button></main>;
    }`, true);
  const routed = (output: string) => output.includes('.route(');
  const reads = 'function Item({ row }) { return <li class={selected === row.id ? "on" : ""}>{row.id}</li>; }';
  expect(routed(source(reads, 'row.id', 'row={row}'))).toBe(true);
  expect(routed(source(reads, 'row.other', 'row={row}'))).toBe(false);
  const scalar = 'function Item({ id }) { return <li class={selected === id ? "on" : ""}>{id}</li>; }';
  expect(routed(source(scalar, 'row.id', 'id={row.id}'))).toBe(true);
  expect(routed(source(scalar, 'row.id', 'id={row.other}'))).toBe(false);
  // Its own `selected` is a prop here, not the module's state.
  const shadowed = 'function Item({ selected, row }) { return <li class={selected === row.id ? "on" : ""}>{row.id}</li>; }';
  expect(routed(source(shadowed, 'row.id', 'row={row} selected={2}'))).toBe(false);
});

it.each([true, false])('passes the same props object to a method a component row calls (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    let rows = [{ id: 1 }, { id: 2 }];
    let seen = [];
    let shown = '';
    function select(id) { seen.push(this); shown = id + ':' + new Set(seen).size; }
    function Item(props) {
      return <li class={props.on ? 'on' : ''} onClick={() => { props.select(props.row.id); }}>{props.row.id}</li>;
    }
    export function App() {
      let tick = 0;
      return <main><p>{shown}</p><ul>{rows.map((row) => <Item key={row.id} row={row} on={tick > 1} select={select} />)}</ul>
        <button id="tick" onClick={() => { tick++; }}>tick</button></main>;
    }
  `, optimize);
  const first = () => host.querySelector('li')!;
  first().click();
  click('tick');
  first().click();
  // Props with the same fields keep the first object, as the general receiver does.
  expect(host.querySelector('p')!.textContent).toBe('1:1');
  click('tick');
  first().click();
  expect(host.querySelector('p')!.textContent).toBe('1:2');
  expect(first().className).toBe('on');
});

it.each([true, false])('shows edits a component row\'s handler makes through its props (optimize: %p)', async (optimize) => {
  const source = `
    let rows = [{ id: 1, label: 'a' }, { id: 2, label: 'b' }];
    let marked = 0;
    function mark(id) { this.row.label += '?'; marked = id; }
    function Item(props) {
      return <li onClick={() => { props.row.label += '!'; props.mark(props.row.id); }}>{props.row.label}</li>;
    }
    export function App() {
      return <main><p>{marked}</p><ul>{rows.map((row) => <Item key={row.id} row={row} mark={mark} />)}</ul></main>;
    }`;
  expect(compile(source, true)).toContain('_Item_row(');
  const { host } = await mount(source, optimize);
  host.querySelectorAll('li')[1]!.click();
  expect(host.querySelector('p')!.textContent).toBe('2');
  expect(host.querySelector('ul')!.textContent).toBe('ab!?');
  host.querySelectorAll('li')[0]!.click();
  expect(host.querySelector('ul')!.textContent).toBe('a!?b!?');
});

it('emits a component only if something other than its rows can use it', () => {
  const emitted = (declaration: string, extra = '', outside = '') => compile(`
    let rows = [{ id: 1 }];
    ${declaration}
    ${extra}
    export function App() {
      return <main>${outside}<ul>{rows.map((row) => <Item key={row.id} row={row} />)}</ul>
        <button onClick={() => { rows = []; }}>clear</button></main>;
    }`, true).includes('function Item(');

  const item = 'function Item({ row }) { return <li>{row.id}</li>; }';
  expect(emitted(item)).toBe(false);
  expect(emitted('function Item(props) { return <li>{props.row.id}</li>; }')).toBe(false);
  // With a closing tag too.
  expect(compile(`
    let rows = [{ id: 1 }];
    ${item}
    export function App() { return <ul>{rows.map((row) => <Item key={row.id} row={row}></Item>)}</ul>; }
  `, true)).not.toContain('function Item(');

  expect(emitted(`export ${item}`)).toBe(true);
  expect(emitted(`export default ${item}`)).toBe(true);
  expect(emitted(item, 'export { Item };')).toBe(true);
  expect(emitted(item, 'export { Item as Other };')).toBe(true);
  expect(emitted(item, 'export default Item;')).toBe(true);
  expect(emitted(item, 'globalThis.keep = Item;')).toBe(true);
  expect(emitted(item, 'console.log(Item.name);')).toBe(true);
  // Static child calls, keyed leaf calls, and stored leaf calls all compile through `_Item_row` / `_Item_program`;
  // spreads or children still need `function Item`.
  expect(emitted(item, '', '<Item row={{ id: 0 }} />')).toBe(false);
  expect(emitted(item, '', '<Item key={0} row={{ id: 0 }} />')).toBe(false);
  expect(emitted(item, 'const stored = <Item row={{ id: 0 }} />;')).toBe(false);
  expect(emitted(item, '', '<Item {...{ row: { id: 0 } }} />')).toBe(true);
  expect(emitted(item, '', '<Item row={{ id: 0 }}>child</Item>')).toBe(true);
  expect(emitted(item, 'eval("Item");')).toBe(true);
  // A general-position leaf call inside an array also lowers to `_Item_program`, so `function Item` is omitted.
  expect(emitted(item, '', '<ol>{rows.map((row) => [<Item row={row} />])}</ol>')).toBe(false);
  // Not a leaf, so it has no rows at all.
  expect(emitted('function Item({ row }) { let n = 0; return <li onClick={() => n++}>{n}</li>; }')).toBe(true);
});

it.each([true, false])('reaches a component kept for a use outside its rows (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    function Item({ row }) { return <li>{row.id}</li>; }
    const Kept = Item;
    export function App() {
      let rows = [{ id: 1 }];
      let shown = true;
      return <main>
        <ul>{rows.map((row) => <Item key={row.id} row={row} />)}{shown ? <Kept row={{ id: 9 }} /> : null}</ul>
        <button id="hide" onClick={() => { shown = false; }}>hide</button>
      </main>;
    }
  `, optimize);
  expect(host.querySelector('ul')!.textContent).toBe('19');
  click('hide');
  expect(host.querySelector('ul')!.textContent).toBe('1');
});

// Compared with the reference in `tests/cases/components.test.ts`. Here for its rows.
it.each([true, false])('takes a module-level copy of a copy of a component as a tag (optimize: %p)', async (optimize) => {
  const { host, click } = await mount(`
    function Item({ id }) { return <li>{id}</li>; }
    const First = Item;
    const Second = First;
    export function App() {
      let id = 1;
      return <main><button id="go" onClick={() => { id = 2; }}>go</button><ul><Second id={id} /></ul></main>;
    }
  `, optimize);
  expect(host.querySelector('ul')!.textContent).toBe('1');
  click('go');
  expect(host.querySelector('ul')!.textContent).toBe('2');
});

for (const handler of [
  'function onClick(e) { e.currentTarget.title = text; e.stopPropagation(); }',
  'const onClick = (e) => { e.currentTarget.title = text; e.stopPropagation(); };',
]) {
  it(`keeps a local listener on a compiled row and reads fresh props: ${handler}`, async () => {
    const source = `
      function Cell({ text }) {
        ${handler}
        return <li onClick={onClick}>{text}</li>;
      }
      export function App() {
        let items = [{ id: 1, text: 'first' }];
        return <main>
          <button id="edit" onClick={() => items = [{ id: 1, text: 'second' }]} />
          <ul>{items.map(item => <Cell key={item.id} text={item.text} />)}</ul>
        </main>;
      }`;
    const output = compile(source, true);
    expect(output.includes('_Cell_row(')).toBe(true);
    expect(output).toContain('setFixedListener(');
    expect(output).not.toContain('setListener(');
    for (const optimize of [true, false]) {
      const { host, click } = await mount(source, optimize);
      const cell = host.querySelector('li')!;
      let bubbled = false;
      host.querySelector('ul')!.addEventListener('click', () => { bubbled = true; });
      cell.click();
      expect(cell.title).toBe('first');
      click('edit');
      expect(cell === host.querySelector('li')).toBe(true);
      cell.click();
      expect(cell.title).toBe('second');
      expect(bubbled).toBe(false);
      clearCompiledApps();
    }
  });
}

it('keeps a replaceable handler prop dynamic beside a fixed local listener', async () => {
  const source = `
    function Cell({ onClick, text }) {
      function enter(e) { e.currentTarget.title = text; }
      return <li onClick={onClick} onMouseEnter={enter}>{text}</li>;
    }
    export function App() {
      let items = [{ id: 1, text: 'first', click: e => e.currentTarget.id = 'first' }];
      return <main>
        <button id="edit" onClick={() => items = [{ id: 1, text: 'second', click: e => e.currentTarget.id = 'second' }]} />
        <ul>{items.map(item => <Cell key={item.id} text={item.text} onClick={item.click} />)}</ul>
      </main>;
    }`;
  const output = compile(source, true);
  expect(output).toContain('_Cell_row(');
  expect(output).toContain('setListener(');
  for (const optimize of [true, false]) {
    const { host, click } = await mount(source, optimize);
    const cell = host.querySelector('li')!;
    cell.click();
    expect(cell.id).toBe('first');
    click('edit');
    expect(host.querySelector('li')).toBe(cell);
    cell.click();
    cell.dispatchEvent(new MouseEvent('mouseenter'));
    expect(cell.id).toBe('second');
    expect(cell.title).toBe('second');
    clearCompiledApps();
  }
});

it('compiles only leaf components as rows', () => {
  const source = (item: string) => `
    let rows = [{ id: 1 }];
    ${item}
    export function App() {
      return <main><ul>{rows.map((row) => <Item key={row.id} row={row} />)}</ul><button onClick={() => { rows = []; }}>clear</button></main>;
    }`;
  expect(compile(source('function Item(props) { return <li>{props.row.id}</li>; }'), true)).toContain('_Item_row(');
  expect(compile(source('function Item(props) { let n = 0; return <li onClick={() => n++}>{n}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item(props) { const label = props.row.id + 1; return <li>{label}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item(props) { function label() { return props.row.id; } return <li>{label()}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item(props) { function click() {} return <li onClick={click} title={click.name}/>; }'), true)).not.toContain('_Item_row(');
  // A destructuring leaf is a row when each field only reads a named prop into a name.
  expect(compile(source('function Item({ row }) { return <li>{row.id}</li>; }'), true)).toContain('_Item_row(');
  expect(compile(source('function Item({ row: r, "row": s }) { return <li>{r.id}{s.id}</li>; }'), true)).toContain('_Item_row(');
  expect(compile(source('function Item({ row = {} }) { return <li>{row.id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ row, ...rest }) { return <li>{row.id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ row: { id } }) { return <li>{id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ ["row"]: r }) { return <li>{r.id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ key, row }) { return <li>{row.id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ row } = {}) { return <li>{row.id}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item({ row }) { return <li onClick={() => { row = null; }}>{String(row)}</li>; }'), true)).not.toContain('_Item_row(');
  // A fragment of one element mounts that element; two roots are not one row node.
  expect(compile(source('function Item(props) { return <><li>{props.row.id}</li></>; }'), true)).toContain('_Item_row(');
  expect(compile(source('function Item(props) { return <><li>{props.row.id}</li><li /></>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item(props) { return <li>{props.row.id}</li>; } Item = () => null;'), true)).not.toContain('_Item_row(');
  // Edits of its props while it renders, rather than in a handler, keep the component.
  expect(compile(source('function Item(props) { return <li>{props.row.list.pop()}</li>; }'), true)).not.toContain('_Item_row(');
  expect(compile(source('function Item(props) { return <li onClick={() => { props.row.id++; }}>{props.row.id}</li>; }'), true)).toContain('_Item_row(');
});

// `.auwla`'s `const` in a `for` block lowers to `(row) => { const total = …; return <li …>; }`
// (FINALIZE D22). The row declares its names when made and works them out again before its
// sites on every update, so it shows what the general path shows, with the same row nodes.
describe('a row that declares a const', () => {
  const declared = (row: string) => `${steps}
    let unit = '€';
    export function App() {
      return <main><ul>{rows.map((row, index) => { ${row} })}</ul>
        <button id="next" onClick={() => { changes[step++](); }}>next</button>
        <button id="unit" onClick={() => { unit = '$'; }}>unit</button></main>;
    }`;

  it.each([
    'const label = row.l + index; return <li key={row.id}>{label}</li>;',
    'const upper = String(row.l).toUpperCase(); const shown = upper + unit; return <li key={row.id} title={upper}>{shown}</li>;',
    'const a = row.l, b = index; return <li>{a}{b}</li>;',
  ])('keeps the general path\'s rows and identity: %s', async (row) => {
    const source = declared(row);
    expect(compile(source, true)).toContain('createRowList(');
    expect(await trace(source, true, 10)).toEqual(await trace(source, false, 10));
  });

  it.each([true, false])('works a value out again when state outside the list changes (optimize: %p)', async (optimize) => {
    const { host, click } = await mount(declared('const shown = row.l + unit; return <li key={row.id}>{shown}</li>;'), optimize);
    const text = () => [...host.querySelectorAll('li')].map((row) => row.textContent);
    expect(text()).toEqual(['a€', 'b€', 'c€']);
    click('unit');
    expect(text()).toEqual(['a$', 'b$', 'c$']);
  });

  it.each([
    [true, 'module'], [false, 'module'], [true, 'component'], [false, 'component'],
  ])('runs a handler with the value its row shows now (optimize: %p, %s state)', async (optimize, where) => {
    const state = `let rows = [{ id: 1, l: 'a' }, { id: 2, l: 'b' }];
      let picked = '';`;
    const { host, click } = await mount(`
      ${where === 'module' ? state : ''}
      export function App() {
        ${where === 'component' ? state : ''}
        return <main><p>{picked}</p><ul>{rows.map((row) => {
          const label = row.l.toUpperCase();
          return <li key={row.id} onClick={() => { picked = label; }}>{label}</li>;
        })}</ul>
          <button id="swap" onClick={() => { rows = [{ id: 2, l: 'x' }, { id: 1, l: 'y' }]; }}>swap</button></main>;
      }`, optimize);
    host.querySelector('li')!.click();
    expect(host.querySelector('p')!.textContent).toBe('A');
    click('swap');
    host.querySelector('li')!.click();
    expect(host.querySelector('p')!.textContent).toBe('X');
  });

  it('runs a compiled row\'s handler with the plain value its row shows now', async () => {
    const source = `
      let rows = [{ id: 1, n: 1 }, { id: 2, n: 2 }];
      let picked = 0;
      export function App() {
        return <main><p>{picked}</p><ul>{rows.map((row) => {
          const twice = row.n * 2;
          return <li key={row.id} onClick={() => { picked = twice; }}>{twice}</li>;
        })}</ul>
          <button id="swap" onClick={() => { rows = [{ id: 2, n: 5 }, { id: 1, n: 7 }]; }}>swap</button></main>;
      }`;
    expect(compile(source, true)).toContain('createRowList(');
    const { host, click } = await mount(source, true);
    const first = host.querySelector('li');
    click('swap');
    expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['10', '14']);
    expect(host.querySelectorAll('li')[1]).toBe(first!);
    host.querySelector('li')!.click();
    expect(host.querySelector('p')!.textContent).toBe('10');
    first!.click();
    expect(host.querySelector('p')!.textContent).toBe('14');
  });

  it('passes a value to a leaf component row', async () => {
    const source = `
      function Item(props) { return <li>{props.text}</li>; }
      let rows = [{ id: 1, l: 'a' }, { id: 2, l: 'b' }];
      export function App() {
        return <main><ul>{rows.map((row) => { const text = row.l + '!'; return <Item key={row.id} text={text} />; })}</ul>
          <button id="edit" onClick={() => { rows = [{ id: 1, l: 'z' }, rows[1]]; }}>edit</button></main>;
      }`;
    expect(compile(source, true)).toContain('_Item_row(');
    const { host, click } = await mount(source, true);
    const first = host.querySelector('li');
    click('edit');
    expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['z!', 'b!']);
    expect(host.querySelector('li')).toBe(first);
  });

  // A closed list still skips rows whose items were not edited when a value only reads its item.
  it('evaluates only the rows whose items were edited', async () => {
    const updated = watchRowUpdates();
    const { host, click } = await mount(`
      export function App() {
        let rows = [{ id: 1, label: 'a' }, { id: 2, label: 'b' }, { id: 3, label: 'c' }];
        return <main><ul>{rows.map((row) => { const shown = row.label + '.'; return <li key={row.id}>{shown}</li>; })}</ul>
          <button id="second" onClick={() => { rows[1].label = 'x'; }}>second</button></main>;
      }`, true);
    click('second');
    expect(updated).toEqual([2]);
    expect([...host.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['a.', 'x.', 'c.']);
  });

  it('keeps the general path when the key reads a value, or the block does more', () => {
    const source = (body: string) => `
      let rows = [{ id: 1 }];
      export function App() {
        return <main><ul>{rows.map((row) => { ${body} })}</ul><button onClick={() => { rows = []; }}>clear</button></main>;
      }`;
    expect(compile(source('const id = row.id; return <li key={id}>{id}</li>;'), true)).not.toContain('createRowList(');
    expect(compile(source('const { id } = row; return <li key={row.id}>{id}</li>;'), true)).not.toContain('createRowList(');
    expect(compile(source('let id = row.id; return <li key={row.id}>{id}</li>;'), true)).not.toContain('createRowList(');
    expect(compile(source('if (row.id) {} return <li key={row.id}>{row.id}</li>;'), true)).not.toContain('createRowList(');
    expect(compile(source('const id = row.id * 2; return <li key={row.id}>{id}</li>;'), true)).toContain('createRowList(');
    // A value a handler reads is plain when it can only be a primitive; one that may be an
    // object a handler could edit is observed in the general path, and keeps it.
    expect(compile(source('const id = row.id * 2; return <li key={row.id} onClick={() => console.log(id)}>{id}</li>;'), true))
      .toContain('createRowList(');
    expect(compile(source('const info = row.info; return <li key={row.id} onClick={() => { info.seen = true; }}>{info.seen}</li>;'), true))
      .not.toContain('createRowList(');
  });
});

it('forwards single-prop destructured leaf rows directly without wrapper closures or invalidate', async () => {
  const source = `
    function Cell({ text }) {
      function onClick(e) { e.currentTarget.title = text; }
      return <td onClick={onClick}>{text}</td>;
    }
    export function App() {
      let cells = ['a', 'b'];
      return <main><table><tbody><tr>{cells.map((cell) => <Cell text={cell} />)}</tr></tbody></table>
        <button id="swap" onClick={() => { cells = ['x', 'y']; }}>swap</button></main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toMatch(/\(cell\) => _Cell_row\(_(?:row|slot)Owner\d*, cell\)/);
  expect(compiled).not.toContain('invalidate');
  expect(compiled.slice(compiled.indexOf('function _Cell_row'), compiled.indexOf('const _template'))).not.toContain('_slotOwner');

  const { host, click } = await mount(source, true);
  const cells = () => [...host.querySelectorAll('td')];
  expect(cells().map((td) => td.textContent)).toEqual(['a', 'b']);
  cells()[0]!.click();
  expect(cells()[0]!.title).toBe('a');
  click('swap');
  expect(cells().map((td) => td.textContent)).toEqual(['x', 'y']);
  cells()[0]!.click();
  expect(cells()[0]!.title).toBe('x');
});

it('evaluates positional leaf props in JSX attribute order across unused, unpassed and aliased fields', async () => {
  const source = `
    export const log = [];
    const makeRow = (id, aVal, bVal) => ({
      id,
      get a() { log.push('a'); return aVal; },
      get extra() { log.push('extra'); return 0; },
      get b() { log.push('b'); return bVal; },
    });
    function Row({ b, a, missing }) {
      return <li>{String(a)}:{String(b)}:{String(missing)}</li>;
    }
    function Alias({ row: r, 'row': s }) {
      return <li>{r.id}-{s.id}</li>;
    }
    export function App() {
      let rows = [makeRow(1, 'A1', 'B1')];
      return <main>
        <ul id="pos">{rows.map((item) => <Row key={item.id} a={item.a} extra={item.extra} b={item.b} />)}</ul>
        <ul id="alias">{rows.map((item) => <Alias key={item.id} row={item} />)}</ul>
        <button id="upd" onClick={() => { rows = [makeRow(1, 'A2', 'B2')]; }}>upd</button>
      </main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toMatch(/function _Row_row\(_rowOwner\d*, a, _unused\d*, b\)/);
  const { host, click, module } = await mount(source, true);
  expect(host.querySelector('#pos')!.textContent).toBe('A1:B1:undefined');
  expect(host.querySelector('#alias')!.textContent).toBe('1-1');
  expect(module.log).toEqual(['a', 'extra', 'b']);
  click('upd');
  expect(host.querySelector('#pos')!.textContent).toBe('A2:B2:undefined');
  expect(host.querySelector('#alias')!.textContent).toBe('1-1');
  expect(module.log).toEqual(['a', 'extra', 'b', 'a', 'extra', 'b']);
});

it('keeps object props for anonymous functions, duplicate attributes, and mutating leaf handlers', async () => {
  const source = `
    export const log = [];
    const item = {
      id: 1,
      n: 1,
      get first() { log.push('first'); return 1; },
      get second() { log.push('second'); return 2; },
    };
    function Fn({ fn, a }) { return <li data-a={a}>{fn.name}</li>; }
    function Edit({ data }) { return <li onClick={() => { data.n++; }}>{data.n}</li>; }
    export function App() {
      let rows = [item];
      return <main>
        <ul id="obj">{rows.map((row) => <Fn key={row.id} fn={() => {}} a={row.first} a={row.second} />)}</ul>
        <ul id="edit">{rows.map((row) => <Edit key={row.id} data={row} />)}</ul>
      </main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toMatch(/function _Fn_row\(_props\d*, _rowOwner\d*\)/);
  expect(compiled).toContain('invalidate');
  const { host, module } = await mount(source, true);
  const obj = host.querySelector('#obj li')!;
  expect(obj.textContent).toBe('fn');
  expect(obj.getAttribute('data-a')).toBe('2');
  expect(module.log).toEqual(['first', 'second']);
  const edit = host.querySelector('#edit li')! as HTMLElement;
  expect(edit.textContent).toBe('1');
  edit.click();
  expect(edit.textContent).toBe('2');
});

it('compiles read-only non-destructured props leaf rows positionally with direct passthrough', async () => {
  const source = `
    let selected = 1;
    function Row(props) {
      return <li
        class={selected === props.item.id ? 'danger' : ''}
        data-extra={String(props.extra)}
        onClick={() => { props.item.label += '!'; selected = props.item.id; }}
      >{props.item.id}:{props.item.label}</li>;
    }
    function Proto(props) { return <li>{typeof props.toString}:{props.item.id}</li>; }
    function WriteProp(props) { return <li onClick={() => { props.item = { id: 9 }; }}>{props.item.id}</li>; }
    export function App() {
      let rows = [{ id: 1, label: 'a' }, { id: 2, label: 'b' }];
      return <main>
        <ul id="pos">{rows.map((item) => <Row key={item.id} item={item} />)}</ul>
        <ul id="proto">{rows.map((item) => <Proto key={item.id} item={item} />)}</ul>
        <ul id="write">{rows.map((item) => <WriteProp key={item.id} item={item} />)}</ul>
      </main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toMatch(/function _Row_row\(_rowOwner\d*, _prop_item\d*\)/);
  expect(compiled).toMatch(/\(item\) => _Row_row\(_rowOwner\d*, item\)/);
  // Accessing inherited Object.prototype members or assigning to props.<key> keeps object props.
  expect(compiled).toMatch(/function _Proto_row\(props, _rowOwner\d*\)/);
  expect(compiled).toMatch(/function _WriteProp_row\(props, _rowOwner\d*\)/);

  const { host } = await mount(source, true);
  const items = () => [...host.querySelectorAll('#pos li')] as HTMLElement[];
  expect(items().map((li) => `${li.className}|${li.getAttribute('class')}|${li.dataset.extra}|${li.textContent}`)).toEqual([
    'danger|danger|undefined|1:a',
    '||undefined|2:b',
  ]);
  items()[1]!.click();
  expect(items().map((li) => `${li.className}|${li.textContent}`)).toEqual([
    '|1:a',
    'danger|2:b!',
  ]);
  expect([...host.querySelectorAll('#proto li')].map((li) => li.textContent)).toEqual(['function:1', 'function:2']);
});

it('uses direct className assignment for proven trimmed HTML strings and preserves edge cases', async () => {
  const source = `
    function SvgChild({ on }) { return <g class={on ? 'on' : ''} />; }
    export function App() {
      let on = false;
      let kind = 'primary';
      return <main>
        <div id="direct" class={on ? 'active' : ''}>d</div>
        <div id="tpl" class={\`btn \${kind}-item\`}>t</div>
        <div id="padded" class={on ? '  spaced  ' : ''}>p</div>
        <div id="nullable" class={on ? 'yes' : null}>n</div>
        <div id="withref" ref={(el) => { el.className = 'preset'; }} class={on ? 'on' : ''}>r</div>
        <svg id="svg"><rect class={on ? 'hit' : ''} /><SvgChild on={on} /></svg>
        <button id="toggle" onClick={() => { on = !on; kind = 'secondary'; }}>go</button>
      </main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toContain('.className = ');
  // Padded string, nullable class, and direct <svg> children stay on setClassAttribute.
  expect(compiled).toContain('_MD.setClassAttribute(');

  const { host, click } = await mount(source, true);
  const direct = host.querySelector('#direct')!;
  const tpl = host.querySelector('#tpl')!;
  const padded = host.querySelector('#padded')!;
  const nullable = host.querySelector('#nullable')!;
  const withref = host.querySelector('#withref')!;
  const rect = host.querySelector('#svg rect')!;
  const g = host.querySelector('#svg g')!;

  // Fresh mount with '' matches setClassAttribute / reference semantics (`class=""`),
  // while #withref keeps the class its post-mount ref assigned and updates cleanly on toggle.
  expect(direct.className).toBe('');
  expect(direct.getAttribute('class')).toBe('');
  expect(tpl.className).toBe('btn primary-item');
  expect(withref.className).toBe('preset');
  expect(nullable.getAttribute('class')).toBeNull();
  expect(g.getAttribute('class')).toBe('');

  click('toggle');
  expect(direct.className).toBe('active');
  expect(tpl.className).toBe('btn secondary-item');
  expect(padded.className).toBe('spaced');
  expect(nullable.className).toBe('yes');
  expect(withref.className).toBe('on');
  expect(rect.getAttribute('class')).toBe('hit');
  expect(g.getAttribute('class')).toBe('on');

  click('toggle');
  expect(direct.className).toBe('');
  expect(withref.className).toBe('');
  expect(nullable.getAttribute('class')).toBeNull();
  expect(g.getAttribute('class')).toBe('');
});

it.each([true, false])('mounts static unkeyed leaf component calls directly and keeps reactive, SVG, and fallback semantics (optimize: %p)', async (optimize) => {
  const source = `
    let theme = 'light';
    function Badge({ label }) {
      function onClick(e) { e.currentTarget.title = label; }
      return <span class="badge" onClick={onClick}>{label}:{theme}</span>;
    }
    function SvgDot({ r }) { return <circle r={r} />; }
    function Keyed({ label }) { return <b>{label}</b>; }
    export function App() {
      let label = 'one';
      let radius = '4';
      let show = true;
      let k = 1;
      return <main>
        <div id="direct"><Badge label={label} /></div>
        <div id="branch">{show ? <span><Badge label={'b:' + label} /></span> : <em>off</em>}</div>
        <svg id="svg"><SvgDot r={radius} /></svg>
        <div id="keyed"><Keyed key={k} label={label} /></div>
        <button id="label" onClick={() => { label = 'two'; radius = '8'; }}>label</button>
        <button id="theme" onClick={() => { theme = 'dark'; }}>theme</button>
        <button id="toggle" onClick={() => { show = !show; }}>toggle</button>
        <button id="rekey" onClick={() => { k = 2; }}>rekey</button>
      </main>;
    }`;
  if (optimize) {
    const compiled = compile(source, true);
    expect(compiled).toContain('_Badge_row(');
    expect(compiled).toContain('_SvgDot_row(');
    expect(compiled).not.toContain('function Badge(');
    expect(compiled).not.toContain('function SvgDot(');
    // Keyed leaf component call lowers to a bounded leaf RenderProgram so dynamic key remounting is preserved without an entity.
    expect(compiled).toContain('_Keyed_program');
    expect(compiled).not.toContain('function Keyed(');
  }
  const { host, click } = await mount(source, optimize);
  const directBadge = host.querySelector('#direct .badge')! as HTMLElement;
  const keyedBefore = host.querySelector('#keyed b')!;
  expect(directBadge.textContent).toBe('one:light');
  expect(host.querySelector('#branch .badge')!.textContent).toBe('b:one:light');
  expect(host.querySelector('#svg circle')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect(host.querySelector('#svg circle')!.getAttribute('r')).toBe('4');

  directBadge.click();
  expect(directBadge.title).toBe('one');

  // Updating props updates the leaf in place without remounting its DOM node.
  click('label');
  expect(host.querySelector('#direct .badge')).toBe(directBadge);
  expect(directBadge.textContent).toBe('two:light');
  expect(host.querySelector('#branch .badge')!.textContent).toBe('b:two:light');
  expect(host.querySelector('#svg circle')!.getAttribute('r')).toBe('8');
  directBadge.click();
  expect(directBadge.title).toBe('two');

  // Updating external module state read inside the leaf still updates through the caller's collector.
  click('theme');
  expect(directBadge.textContent).toBe('two:dark');
  expect(host.querySelector('#branch .badge')!.textContent).toBe('b:two:dark');

  // Conditional branch disposal & remount cleanly disposes and recreates the leaf.
  click('toggle');
  expect(host.querySelector('#branch em')!.textContent).toBe('off');
  click('toggle');
  expect(host.querySelector('#branch .badge')!.textContent).toBe('b:two:dark');

  // Keyed leaf program still remounts on key change.
  click('rekey');
  expect(host.querySelector('#keyed b')).not.toBe(keyedBefore);
});

it.each([true, false])('lowers nested row lists inside leaf row components and keeps updates, listeners, and disposal exact (optimize: %p)', async (optimize) => {
  const source = `
    function Cell({ text }) {
      function onClick(e) { e.currentTarget.title = text; e.stopPropagation(); }
      return <td onClick={onClick}>{text}</td>;
    }
    function Row({ item }) {
      return <tr class={item.active ? 'row active' : 'row'} data-id={item.id}>
        <Cell text={'#' + item.id} />
        {item.props.map((cell) => <Cell text={cell} />)}
      </tr>;
    }
    export function App() {
      let rows = [
        { id: 1, active: false, props: ['a', 'b'] },
        { id: 2, active: true, props: ['c', 'd'] },
      ];
      return <main>
        <table><tbody>{rows.map((item) => <Row key={item.id} item={item} />)}</tbody></table>
        <button id="edit" onClick={() => { rows = [{ id: 2, active: false, props: ['c2', 'd', 'e'] }, rows[0]]; }}>edit</button>
        <button id="clear" onClick={() => { rows = []; }}>clear</button>
      </main>;
    }`;
  if (optimize) {
    const compiled = compile(source, true);
    expect(compiled).toContain('_Row_row(');
    expect(compiled).toContain('_Cell_row(');
    expect(compiled).not.toContain('function Row(');
    expect(compiled).not.toContain('function Cell(');
  }
  const { host, click } = await mount(source, optimize);
  const trs = () => [...host.querySelectorAll('tr')];
  expect(trs().length).toBe(2);
  const row2 = trs()[1]!;
  expect(row2.className).toBe('row active');
  expect([...row2.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['#2', 'c', 'd']);
  const firstPropCell = row2.querySelectorAll('td')[1]! as HTMLElement;
  firstPropCell.click();
  expect(firstPropCell.title).toBe('c');

  click('edit');
  expect(trs()[0]).toBe(row2);
  expect(row2.className).toBe('row');
  expect([...row2.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['#2', 'c2', 'd', 'e']);
  firstPropCell.click();
  expect(firstPropCell.title).toBe('c2');

  click('clear');
  expect(trs().length).toBe(0);
});

it.each([true, false])('lowers general-position leaf calls to bounded RenderPrograms with reactive tracking and teardown (optimize: %p)', async (optimize) => {
  const source = `
    export const log = [];
    let prefix = 'p1';
    function read(label, value) { log.push(label); return value; }
    function Leaf({ data }) { return <li class="leaf">{prefix}:{data.label}</li>; }
    export function App() {
      let items = [{ id: 1, label: 'a', show: true }, { id: 2, label: 'b', show: true }];
      return <main>
        <ul>{items.map((item) => item.show ? <Leaf data={read('d' + item.id, item)} key={read('k' + item.id, item.id)} /> : null)}</ul>
        <button id="prefix" onClick={() => { prefix = 'p2'; }}>prefix</button>
        <button id="mutate" onClick={() => { items[0].label = 'a2'; }}>mutate</button>
        <button id="hide" onClick={() => { items = [items[1]]; }}>hide</button>
      </main>;
    }`;
  if (optimize) {
    const compiled = compile(source, true);
    expect(compiled).toContain('_Leaf_program');
    expect(compiled).toContain('createKeyedRenderValue(_Leaf_program');
    expect(compiled).not.toContain('function Leaf(');
  }
  const { host, click, module } = await mount(source, optimize);
  const lis = () => [...host.querySelectorAll('li')];
  expect(lis().map((li) => li.textContent)).toEqual(['p1:a', 'p1:b']);
  expect(module.log).toEqual(['d1', 'k1', 'd2', 'k2']);
  const firstLi = lis()[0]!;
  const secondLi = lis()[1]!;

  // External reactive module state read inside Leaf updates via lazy beginLeaf/endLeaf subscription.
  click('prefix');
  expect(lis()[0]).toBe(firstLi);
  expect(lis().map((li) => li.textContent)).toEqual(['p2:a', 'p2:b']);

  // In-place item mutation updates the keyed leaf in place without remounting.
  click('mutate');
  expect(lis()[0]).toBe(firstLi);
  expect(lis().map((li) => li.textContent)).toEqual(['p2:a2', 'p2:b']);

  // Removing the first item disposes its lazy leaf entity cleanly; subsequent reactive updates only touch surviving leaves.
  click('hide');
  expect(lis()).toEqual([secondLi]);
  expect(secondLi.textContent).toBe('p2:b');
});

it.each([true, false])('skips unchanged rows in pure non-closed row lists while following edits and tracked reads (optimize: %p)', async (optimize) => {
  const source = `
    let tag = 't1';
    function Cell({ text }) { return <td>{text}</td>; }
    function Row({ item }) {
      return <tr class={item.active ? 'on' : ''}>
        <Cell text={tag + ':' + item.label} />
        {item.cells.map((c) => <Cell text={c} />)}
      </tr>;
    }
    function Grid({ items }) {
      return <table><tbody>{items.map((item) => <Row key={item.id} item={item} />)}</tbody></table>;
    }
    export function App() {
      let state = {
        items: [
          { id: 1, label: 'a', active: false, cells: ['x', 'y'] },
          { id: 2, label: 'b', active: false, cells: ['z'] },
          { id: 3, label: 'c', active: false, cells: ['w'] },
        ],
      };
      return <main>
        <Grid items={state.items} />
        <button id="sort" onClick={() => { state = { items: [state.items[2], state.items[0], state.items[1]] }; }}>sort</button>
        <button id="filter" onClick={() => { state = { items: [state.items[0], state.items[2]] }; }}>filter</button>
        <button id="activate" onClick={() => { state = { items: [{ ...state.items[0], active: true }, state.items[1]] }; }}>activate</button>
        <button id="mutate" onClick={() => { state.items[1].cells.push('q'); }}>mutate</button>
        <button id="tag" onClick={() => { tag = 't2'; }}>tag</button>
      </main>;
    }`;
  if (optimize) {
    const compiled = compile(source, true);
    expect(compiled).toContain('.map(items, _MD.reuseRow)');
    expect(compiled).toContain('.map(item.cells, _MD.reuseRow)');
    expect(compiled).not.toContain('.watch()');
  }
  const { host, click } = await mount(source, optimize);
  const textOf = () => [...host.querySelectorAll('tr')].map((tr) => `${tr.className}|${[...tr.querySelectorAll('td')].map((td) => td.textContent).join(',')}`);
  const row1 = host.querySelectorAll('tr')[0]!;
  expect(textOf()).toEqual(['|t1:a,x,y', '|t1:b,z', '|t1:c,w']);

  click('sort');
  expect(host.querySelectorAll('tr')[1]).toBe(row1);
  expect(textOf()).toEqual(['|t1:c,w', '|t1:a,x,y', '|t1:b,z']);

  click('filter');
  expect(textOf()).toEqual(['|t1:c,w', '|t1:b,z']);

  click('activate');
  expect(textOf()).toEqual(['on|t1:c,w', '|t1:b,z']);

  click('mutate');
  expect(textOf()).toEqual(['on|t1:c,w', '|t1:b,z,q']);

  click('tag');
  expect(textOf()).toEqual(['on|t2:c,w', '|t2:b,z,q']);
});

it('routes item.id === selected in O(1) as well as selected === item.id', async () => {
  const updated = watchRowUpdates();
  const source = `
    export function App() {
      let rows = [{ id: 1, label: 'a' }, { id: 2, label: 'b' }, { id: 3, label: 'c' }];
      let selected = 1;
      return <main>
        <ul>{rows.map((row) => <li key={row.id} class={row.id === selected ? 'danger' : ''}>{row.label}</li>)}</ul>
        <button id="pick" onClick={() => { selected = 3; }}>pick</button>
      </main>;
    }`;
  const compiled = compile(source, true);
  expect(compiled).toContain('_rowList.route(');
  expect(compiled).toContain('row.id === selected');
  const { host, click } = await mount(source, true);
  expect([...host.querySelectorAll('li')].map((li) => li.className)).toEqual(['danger', '', '']);
  updated.length = 0;
  click('pick');
  expect([...host.querySelectorAll('li')].map((li) => li.className)).toEqual(['', '', 'danger']);
  // Only the deselected row (1) and newly selected row (3) re-evaluated.
  expect(updated).toEqual([1, 3]);
});

// A row has no instance, so it cannot hold the pending policy its component would give what waits.
// Each of these failed to compile: the row's program named a `_sourcePolicy` nothing declared.
it.each([
  ['shows another component', `
    function Name({ x }) { return <b>{x}</b>; }
    function Row({ x }) { return <li><Name x={x} /></li>; }`],
  ['shows data the module reads', `
    const team = $fetch('/team');
    function Row({ x }) { return <li>{x}{team.name}</li>; }`],
])('compiles a list of a component that %s, where the page reads data', (_what, components) => {
  const source = `import { $fetch } from '@auwla/data';${components}
    export function App() {
      let rows = [1, 2];
      const user = $fetch('/user');
      return <main onClick={() => { rows = []; }}><ul>{rows.map((row) => <Row key={row} x={row} />)}</ul>{user.name}</main>;
    }`;
  for (const routedEnvironment of ['client', 'server'] as const) {
    const { './App.tsx': code } = compileModules({ './App.tsx': source }, { routedEnvironment, resolveImport: () => false });
    expect(code).toContain('App');
  }
});

it('keeps a compiled row for a component that waits for nothing, where the page reads data', () => {
  const { './App.tsx': code } = compileModules({ './App.tsx': `import { $fetch } from '@auwla/data';
    function Row({ x }) { return <li>{x.name}</li>; }
    export function App() {
      let rows = [{ id: 1, name: 'a' }];
      const user = $fetch('/user');
      return <main onClick={() => { rows = []; }}><ul>{rows.map((row) => <Row key={row.id} x={row} />)}</ul>{user.name}</main>;
    }` }, { resolveImport: () => false });
  expect(code).toContain('_Row_row');
});

it.each([true, false])('lowers nested element row lists and preserves cell identity and updates (optimize: %s)', async (optimize) => {
  const source = `
    export function App() {
      let rows = [
        { id: 1, active: false, cells: [{ id: 'a', text: '1a' }, { id: 'b', text: '1b' }] },
        { id: 2, active: false, cells: [{ id: 'a', text: '2a' }, { id: 'b', text: '2b' }] },
      ];
      return (
        <div
          onClick={() => {
            rows = [
              { id: 1, active: true, cells: [{ id: 'a', text: '1a*' }, { id: 'b', text: '1b' }] },
              { id: 2, active: false, cells: [{ id: 'b', text: '2b' }, { id: 'c', text: '2c' }] },
            ];
          }}
        >
          <table><tbody>
            {rows.map((r) => (
              <tr key={r.id} class={r.active ? 'on' : 'off'}>
                {r.cells.map((c) => <td key={c.id}>{c.text}</td>)}
              </tr>
            ))}
          </tbody></table>
        </div>
      );
    }
  `;
  if (optimize) {
    const code = compileModules({ './App.tsx': source }, { resolveImport: () => false })['./App.tsx']!;
    expect((code.match(/createRowList\(/g) ?? []).length).toBe(2);
    expect(code).not.toContain('createRowCache');
    const serverCode = compileModules({ './App.tsx': source }, { routedEnvironment: 'server', resolveImport: () => false })['./App.tsx']!;
    expect(serverCode).toContain('viewRowList');
  }
  const { host } = await mount(source, optimize);
  const firstRow = host.querySelector('tr')!;
  const firstCell = firstRow.querySelector('td')!;
  const secondRowCellB = host.querySelectorAll('tr')[1]!.querySelectorAll('td')[1]!;
  expect(host.querySelectorAll('td').length).toBe(4);
  expect(firstCell.textContent).toBe('1a');

  host.querySelector('div')!.dispatchEvent(new Event('click'));
  const trs = host.querySelectorAll('tr');
  expect(trs[0]).toBe(firstRow);
  expect(trs[0]!.className).toBe('on');
  expect(trs[0]!.querySelector('td')).toBe(firstCell);
  expect(firstCell.textContent).toBe('1a*');
  const row2Cells = trs[1]!.querySelectorAll('td');
  expect(row2Cells[0]).toBe(secondRowCellB);
  expect(row2Cells[0]!.textContent).toBe('2b');
  expect(row2Cells[1]!.textContent).toBe('2c');
});

it('lowers sole static single-key style objects to setStyleProperty and keeps fallbacks intact', async () => {
  const source = `
    export function App() {
      let x = 10;
      let multi = { color: 'red', backgroundColor: 'blue' };
      return (
        <div onClick={() => { x = x === 10 ? 40 : 0; }}>
          <span id="single" style={{ transform: 'translateX(' + x + 'px)' }}>a</span>
          <span id="custom" style={{ '--step': x }}>b</span>
          <span id="multi" style={multi}>c</span>
          <span id="both" style="color: green" style={{ opacity: x > 0 ? 1 : 0 }}>d</span>
        </div>
      );
    }
  `;
  const code = compileModules({ './App.tsx': source }, { resolveImport: () => false })['./App.tsx']!;
  expect(code).toContain('setStyleProperty(');
  expect(code).toContain('"transform"');
  expect(code).toContain('"--step"');
  expect(code).toContain('setStyleValue(');

  const { host } = await mount(source, true);
  const single = host.querySelector('#single') as HTMLElement;
  const custom = host.querySelector('#custom') as HTMLElement;
  expect(single.style.getPropertyValue('transform')).toBe('translateX(10px)');
  expect(custom.style.getPropertyValue('--step')).toBe('10');

  host.querySelector('div')!.dispatchEvent(new Event('click'));
  expect(single.style.getPropertyValue('transform')).toBe('translateX(40px)');
  expect(custom.style.getPropertyValue('--step')).toBe('40');
});

it('initializes and updates keyed row-list single-key styles via setStyleProperty on both mount and update', async () => {
  const source = `
    export function App() {
      let boxes = [
        { id: 1, transform: 'translateX(0px)' },
        { id: 2, transform: 'translateX(5px)' },
      ];
      return (
        <div onClick={() => { boxes = [{ id: 1, transform: 'translateX(20px)' }, boxes[1]!]; }}>
          {boxes.map((b) => (
            <span key={b.id} class="box" style={{ transform: b.transform }} />
          ))}
        </div>
      );
    }
  `;
  const code = compileModules({ './App.tsx': source }, { resolveImport: () => false })['./App.tsx']!;
  expect(code).toContain('setStyleProperty(');
  expect(code).not.toContain('setStyleValue(');

  const { host } = await mount(source, true);
  const spans = host.querySelectorAll('span.box');
  expect(spans.length).toBe(2);
  expect((spans[0] as HTMLElement).style.getPropertyValue('transform')).toBe('translateX(0px)');
  expect((spans[1] as HTMLElement).style.getPropertyValue('transform')).toBe('translateX(5px)');

  host.querySelector('div')!.dispatchEvent(new Event('click'));
  expect((spans[0] as HTMLElement).style.getPropertyValue('transform')).toBe('translateX(20px)');
  expect((spans[1] as HTMLElement).style.getPropertyValue('transform')).toBe('translateX(5px)');
});

it.each([true, false])('lowers self-recursive stateless leaf components into row factories and preserves identity and updates (optimize: %s)', async (optimize) => {
  const source = `
    interface TreeNode { id: number; label: string; open?: boolean; children: TreeNode[]; }
    function TreeItem({ node, depth }: { node: TreeNode; depth: number }) {
      return (
        <li data-id={node.id} data-depth={depth} class={node.children.length === 0 ? 'leaf' : 'container'}>
          <span>{node.label}</span>
          {node.children.length > 0 && (
            <ul>{node.children.map((n) => <TreeItem key={n.id} node={n} depth={depth + 1} />)}</ul>
          )}
        </li>
      );
    }
    function Tree({ nodes }: { nodes: TreeNode[] }) {
      return <ul class="tree">{nodes.map((n) => <TreeItem key={n.id} node={n} depth={0} />)}</ul>;
    }
    export function App() {
      let nodes: TreeNode[] = [
        { id: 1, label: 'a', children: [{ id: 11, label: 'a1', children: [] }, { id: 12, label: 'a2', children: [] }] },
        { id: 2, label: 'b', children: [] },
      ];
      return (
        <div>
          <Tree nodes={nodes} />
          <button id="rev" onClick={() => { nodes = [...nodes].reverse(); }}>rev</button>
          <button id="toggle" onClick={() => {
            nodes = [
              { id: 1, label: 'a-leaf', children: [] },
              { id: 2, label: 'b-parent', children: [{ id: 21, label: 'b1', children: [] }] },
            ];
          }}>toggle</button>
        </div>
      );
    }
  `;

  if (optimize) {
    const code = compileModules({ './App.tsx': source }, { resolveImport: () => false })['./App.tsx']!;
    expect(code).toContain('_TreeItem_row');
    expect(code).toContain('_Tree_row');
    expect(code).not.toContain('function TreeItem(');
    expect(code).not.toContain('function Tree(');
    expect(code).not.toContain('valueBranch');
  }

  const { host } = await mount(source, optimize);
  const li1 = host.querySelector('li[data-id="1"]')!;
  const li2 = host.querySelector('li[data-id="2"]')!;
  expect(li1.className).toBe('container');
  expect(li2.className).toBe('leaf');
  expect(host.querySelector('li[data-id="11"]')!.getAttribute('data-depth')).toBe('1');

  host.querySelector('#rev')!.dispatchEvent(new Event('click'));
  const topLis = host.querySelectorAll('ul.tree > li');
  expect(topLis[0]).toBe(li2);
  expect(topLis[1]).toBe(li1);

  host.querySelector('#toggle')!.dispatchEvent(new Event('click'));
  expect(host.querySelector('li[data-id="1"]')!.className).toBe('leaf');
  expect(host.querySelector('li[data-id="11"]')).toBeNull();
  expect(host.querySelector('li[data-id="2"]')!.className).toBe('container');
  expect(host.querySelector('li[data-id="21"]')!.getAttribute('data-depth')).toBe('1');
});

it.each([true, false])('supports recursive leaf rows with local mutating handlers and direct unconditional children (optimize: %s)', async (optimize) => {
  const source = `
    interface Item { id: number; label: string; count: number; children: Item[]; }
    function DirectNode({ item }: { item: Item }) {
      return (
        <li data-id={item.id}>
          <button onClick={() => { item.count++; }}>{item.label + ':' + item.count}</button>
          <ul>{item.children.map((c) => <DirectNode key={c.id} item={c} />)}</ul>
        </li>
      );
    }
    export function App() {
      let items: Item[] = [{ id: 1, label: 'root', count: 0, children: [{ id: 2, label: 'child', count: 0, children: [] }] }];
      return <ul class="root">{items.map((item) => <DirectNode key={item.id} item={item} />)}</ul>;
    }
  `;

  if (optimize) {
    const code = compileModules({ './App.tsx': source }, { resolveImport: () => false })['./App.tsx']!;
    expect(code).toContain('_DirectNode_row');
    expect(code).not.toContain('function DirectNode(');
  }

  const { host } = await mount(source, optimize);
  const childBtn = host.querySelector('li[data-id="2"] > button')!;
  expect(childBtn.textContent).toBe('child:0');
  childBtn.dispatchEvent(new Event('click'));
  expect(host.querySelector('li[data-id="2"] > button')!.textContent).toBe('child:1');
});
