/**
 * Edits whose object no name stands directly before (`core/resolve/writes.ts`, `editOfChosen`), and
 * `delete` at the end of an optional chain (`core/emit/chains.ts`).
 *
 * Until 2026-12-24 `(first ? a : b).n++` changed the object and left the page as it was, and
 * `delete own?.data.gone` threw with no `own`, or was no edit to the passes that prove a list or a
 * module's data unchanged.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

const show = (values: readonly string[]) => (root: HTMLElement, index: number) => {
  expect(root.querySelector('p')!.textContent).toBe(values[index]!);
};

// Edits `a`, then `b` twice, and shows both, so a page updated from the wrong one fails too.
function chosen(name: string, edit: string, values: readonly string[]): void {
  behaves(`edit shapes: ${name}`, {
    source: `export function App() {
      const a = { n: 1, list: [] };
      const b = { n: 5, list: [] };
      let first = true;
      return <main><p>{a.n ?? '-'}:{b.n ?? '-'}:{a.list.length}:{b.list.length}</p>
        <button id="edit" onClick={() => { ${edit} }}>edit</button>
        <button id="other" onClick={() => { first = !first; }}>other</button></main>;
    }`,
    steps: [{ click: '#edit' }, { click: '#other' }, { click: '#edit' }, { click: '#edit' }],
    check: show(values),
  });
}
const counted = ['1:5:0:0', '2:5:0:0', '2:5:0:0', '2:6:0:0', '2:7:0:0'];
const pushed = ['1:5:0:0', '1:5:1:0', '1:5:1:0', '1:5:1:1', '1:5:1:2'];
const patched = ['1:5:0:0', '9:5:0:0', '9:5:0:0', '9:9:0:0', '9:9:0:0'];
const removed = ['1:5:0:0', '-:5:0:0', '-:5:0:0', '-:-:0:0', '-:-:0:0'];

chosen('an update of whichever a condition picks', '(first ? a : b).n++;', counted);
chosen('a compound store of whichever a condition picks', '(first ? a : b).n += 1;', counted);
chosen('an update through && and ||', '((first && a) || b).n++;', counted);
chosen('an update through ??', '((first ? a : null) ?? b).n++;', counted);
chosen('an update of a sequence\'s last value', '(0, first ? a : b).n++;', counted);
chosen('an update of what an assignment gives', 'let held; (held = first ? a : b).n++;', counted);
chosen('an update of an array literal\'s element', '[a, b][first ? 0 : 1].n++;', counted);
chosen('an update of an object literal\'s property', `({ a, b })[first ? 'a' : 'b'].n++;`, counted);
chosen('a store of whichever a condition picks', '(first ? a : b).n = 9;', patched);
chosen('Object.assign to whichever a condition picks', 'Object.assign(first ? a : b, { n: 9 });', patched);
chosen('a destructuring store of whichever a condition picks', '[(first ? a : b).n] = [9];', patched);
chosen('a push to a list of whichever a condition picks', '(first ? a : b).list.push(1);', pushed);
chosen('an optional push to a list of whichever a condition picks', '(first ? a : b)?.list.push(1);', pushed);
chosen('a delete from whichever a condition picks', 'delete (first ? a : b).n;', removed);
chosen('an optional delete from whichever a condition picks', 'delete (first ? a : b)?.n;', removed);

// `own` is filled by the second click: first the chain stops, and `delete` gives true, then it deletes.
function deleted(name: string, operand: string, values: readonly string[]): void {
  behaves(`edit shapes: delete ${name}`, {
    source: `export function App() {
      const kept = { gone: 1, data: { gone: 1, stays: 2 } };
      let own = null;
      let keys = 0;
      let result = '-';
      return <main><p>{result}:{Object.keys(kept).join()}:{Object.keys(kept.data).join()}:{keys}</p>
        <button id="delete" onClick={() => { result = String(delete ${operand}); }}>delete</button>
        <button id="fill" onClick={() => { own = kept; }}>fill</button></main>;
    }`,
    steps: [{ click: '#delete' }, { click: '#fill' }, { click: '#delete' }],
    check: show(values),
  });
}
const nested = ['-:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:gone,data:stays:0'];

deleted('through an optional link', 'own?.data.gone', nested);
deleted('through two optional links', 'own?.data?.gone', nested);
deleted('at an optional link', 'own?.gone',
  ['-:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:data:gone,stays:0']);
deleted('evaluates no key where the chain stops', `own?.data[(keys++, 'gone')]`,
  ['-:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:gone,data:gone,stays:0', 'true:gone,data:stays:1']);

behaves('edit shapes: delete through an observed call the chain may skip', {
  source: `export function App() {
    const rows = [{ x: 1, y: 2 }];
    const api = { pick(list) { return list[0]; } };
    let maybe = null;
    let result = '-';
    return <main><p>{result}:{Object.keys(rows[0]).join()}</p>
      <button onClick={() => { result = String(delete maybe?.pick(rows).x); maybe = api; }}>go</button></main>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['-:x,y', 'true:x,y', 'true:y']),
});

behaves('edit shapes: delete still fails on a missing middle', {
  source: `export function App() {
    const own = {};
    let result = '-';
    return <main><p>{result}</p>
      <button onClick={() => { try { delete own?.data.gone; result = 'deleted'; } catch (error) { result = error.constructor.name; } }}>go</button></main>;
  }`,
  steps: [{ click: 'button' }],
  check: show(['-', 'TypeError']),
});

// Each list or object here is one a proof held unchanged, since it saw no edit of a field.
const tags = ['x,y', 'x,-', 'x,-'];
for (const [name, operand] of [
  ['an item by its index', 'rows[1]?.tag'],
  ['an item from at()', 'rows.at(1)?.tag'],
  ['an item from find()', 'rows.find((row) => row.id === 2)?.tag'],
] as const) {
  behaves(`edit shapes: delete from ${name} of a list`, {
    source: `export function App() {
      const rows = [{ id: 1, tag: 'x' }, { id: 2, tag: 'y' }];
      return <main><p>{rows.map((row) => <b key={row.id}>{row.tag ?? '-'}{row.id === 1 ? ',' : ''}</b>)}</p>
        <button onClick={() => { delete ${operand}; }}>go</button></main>;
    }`,
    steps: [{ click: 'button' }, { click: 'button' }],
    check: show(tags),
  });
}

behaves('edit shapes: delete from a module\'s constant list', {
  source: `
    const rows = [{ tag: 'x' }, { tag: 'y' }];
    export function App() {
      return <main><p>{rows.map((row) => row.tag ?? '-').join()}</p>
        <button onClick={() => { delete rows[1]?.tag; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(tags),
});

behaves('edit shapes: delete in a class through its own field', {
  source: `
    class Store {
      data = null;
      kept = { inner: { x: 1 } };
      drop() { return delete this.data?.inner.x; }
      fill() { this.data = this.kept; }
      shown() { return this.kept.inner.x ?? '-'; }
    }
    export function App() {
      const store = new Store();
      let result = '-';
      return <main><p>{store.shown()}:{result}</p>
        <button onClick={() => { result = String(store.drop()); store.fill(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: show(['1:-', '1:true', '-:true']),
});

behaves('edit shapes: delete from a global object', {
  source: `
    window.editShapes = { a: { x: 1 } };
    export function App() {
      return <main><p>{window.editShapes.a.x ?? '-'}</p>
        <button onClick={() => { delete window.editShapes?.a.x; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: show(['1', '-']),
});
