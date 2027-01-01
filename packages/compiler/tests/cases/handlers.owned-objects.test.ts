/**
 * Stores into an object only its own name reaches skip the alias walk
 * (`optimize/owned-objects.ts`, `wiki/compiler/handlers.md`). What its fields hold can still be
 * reached through other names, and an edit there must still reach its readers, before and after
 * the field is replaced.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const show = (values: string[]) => (root: HTMLElement, index: number) => {
  expect(root.querySelector('p')!.textContent).toBe(values[index]!);
};

behaves('owned object: a child edits an item a replaced field holds', {
  source: `const store = { state: { items: [{ n: 0 }] } };
  function Child(props) {
    return <button id="bump" onClick={() => props.item.n++}>{props.item.n}</button>;
  }
  export function App() {
    return <main><p>{store.state.items[0].n}</p>
      <button id="swap" onClick={() => { store.state = { items: [{ n: 10 }] }; }}>swap</button>
      <Child item={store.state.items[0]} /></main>;
  }`,
  steps: [{ click: '#bump' }, { click: '#swap' }, { click: '#bump' }],
  check: show(['0', '1', '10', '11']),
});

behaves('owned object: a field is replaced before anything edits through an alias', {
  source: `const store = { state: { items: [{ n: 0 }] } };
  function Child(props) {
    return <button id="bump" onClick={() => props.item.n++}>{props.item.n}</button>;
  }
  export function App() {
    return <main><p>{store.state.items[0].n}</p>
      <button id="swap" onClick={() => { store.state = { items: [{ n: 10 }] }; }}>swap</button>
      <Child item={store.state.items[0]} /></main>;
  }`,
  steps: [{ click: '#swap' }, { click: '#bump' }, { click: '#bump' }],
  check: show(['0', '10', '11', '12']),
});

behaves('owned object: a component-local object edited by its handlers', {
  source: `export function App() {
    const form = { name: 'a', tags: [] };
    const label = form.name + ':' + form.tags.length;
    return <main><p>{label}</p>
      <button id="rename" onClick={() => { form.name = form.name + 'b'; }}>rename</button>
      <button id="tag" onClick={() => { form.tags = [...form.tags, 'x']; }}>tag</button></main>;
  }`,
  steps: [{ click: '#rename' }, { click: '#tag' }],
  check: show(['a:0', 'ab:0', 'ab:1']),
});

behaves('owned object: a derived list over a replaced field, edited through a row', {
  source: `const store = { state: { rows: [{ id: 1, done: false }, { id: 2, done: false }] } };
  export function App() {
    const open = store.state.rows.filter((row) => !row.done);
    return <main><p>{open.length}:{store.state.rows.length}</p>
      <ul>{open.map((row) => <li key={row.id}><button id={'done' + row.id} onClick={() => { row.done = true; }}>{row.id}</button></li>)}</ul>
      <button id="add" onClick={() => { store.state = { rows: [...store.state.rows, { id: 3, done: false }] }; }}>add</button></main>;
  }`,
  steps: [{ click: '#done1' }, { click: '#add' }, { click: '#done3' }],
  check: show(['2:2', '1:2', '2:3', '1:3']),
});
