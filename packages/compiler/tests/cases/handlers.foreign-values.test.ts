/**
 * Values made by code the compiler does not compile (`features/handlers/foreign-values.ts`).
 * Their getters, setters and conversions run that code where no call shows. Here the foreign
 * code is code run from text (`new Function`, `eval`), whose body the compiler never sees, like
 * a package's. Each getter changes program state, and the page must show it.
 *
 * The first case is a regression the self-reporting calls brought (`compiled-calls.ts`); the
 * others also failed at `3b92329`, where the read-only helper proof made the call plain.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

/** Shows `count` after mount, then after each step. */
const counts = (...values: readonly string[]) => (root: HTMLElement, index: number) => {
  expect(root.querySelector('p')!.textContent).toBe(values[index]);
};

/** A getter whose body the compiler never sees. It changes the `count` of what it was handed. */
const foreign = `new Function('state', 'return { get value() { state.count++; return 1; } };')`;

behaves('foreign values: a helper reads the getter of what it got back from foreign code', {
  source: `
    const make = ${foreign};
    function read(state) { const box = make(state); return box.value; }
    export function App() {
      const state = { count: 0 };
      return <main><p>{state.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

behaves('foreign values: a helper is handed the foreign object, which keeps the state', {
  source: `
    function read(box) { return box.value; }
    export function App() {
      const state = { count: 0 };
      const box = ${foreign}(state);
      return <main><p>{state.count}</p><button onClick={() => { read(box); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

behaves('foreign values: the foreign object is stored in the state a helper is handed', {
  source: `
    function read(s) { return s.box.value; }
    export function App() {
      const state = { count: 0, box: null };
      state.box = ${foreign}(state);
      return <main><p>{state.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: the foreign object is pushed into a list in the state', {
  source: `
    function readAll(s) { let total = 0; for (const box of s.boxes) total += box.value; return total; }
    export function App() {
      const state = { count: 0, boxes: [] };
      state.boxes.push(${foreign}(state));
      return <main><p>{state.count}</p><button onClick={() => { readAll(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: the foreign object is assigned after its declaration', {
  source: `
    function read(box) { return box.value; }
    export function App() {
      const state = { count: 0 };
      let box = null;
      box = ${foreign}(state);
      return <main><p>{state.count}</p><button onClick={() => { read(box); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: an inline callback of a known method reads the foreign getter', {
  source: `
    export function App() {
      const state = { count: 0 };
      const box = ${foreign}(state);
      const items = [1, 2];
      return <main><p>{state.count}</p>
        <button onClick={() => { items.map((item) => item + box.value); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '2'),
});

behaves('foreign values: a getter made by eval, through window', {
  source: `
    function read(box) { return box.value; }
    export function App() {
      const state = { count: 0 };
      const box = window.eval('(state) => ({ get value() { state.count++; return 1; } })')(state);
      return <main><p>{state.count}</p><button onClick={() => { read(box); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a listener reads the foreign getter itself', {
  source: `
    export function App() {
      const state = { count: 0 };
      const box = ${foreign}(state);
      let total = 0;
      return <main><p>{state.count}</p><button onClick={() => { total += box.value; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

behaves('foreign values: a listener converts the foreign object to a string', {
  source: `
    export function App() {
      const state = { count: 0 };
      const box = new Function('state', 'return { toString() { state.count++; return "x"; } };')(state);
      let text = '';
      return <main><p>{state.count}</p><button onClick={() => { text = 'a' + box; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a listener iterates a foreign iterable after an await', {
  source: `
    export function App() {
      const state = { count: 0 };
      const steps = new Function('state', 'return { *[Symbol.iterator]() { state.count++; yield 1; } };')(state);
      return <main><p>{state.count}</p>
        <button onClick={async () => { await null; for (const step of steps) void step; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a listener calls a helper that reads a module-level foreign getter', {
  source: `
    const state = { count: 0 };
    const box = ${foreign}(state);
    function peek() { return box.value; }
    export function App() {
      return <main><p>{state.count}</p><button onClick={() => { peek(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

behaves('foreign values: a plain helper beside them still updates the page', {
  source: `
    function bump(s) { s.count++; }
    export function App() {
      const state = { count: 0 };
      const other = ${foreign}({ count: 0 });
      return <main><p>{state.count}</p><button onClick={() => { bump(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});
