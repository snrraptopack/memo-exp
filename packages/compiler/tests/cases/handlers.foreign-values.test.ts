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
  expect(root.querySelector('p')!.textContent).toBe(values[index]!);
};

/** The arguments of a factory whose getter the compiler never sees: it bumps the `count` it was handed. */
const getter = `'state', 'return { get value() { state.count++; return 1; } };'`;
/** That factory: `${foreign}(state)` makes the getter's object. */
const foreign = `new Function(${getter})`;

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

// Found by review: a global factory, a value nested in a literal, and module state a local shadows.
behaves('foreign values, review: a getter from a global factory that no compiled code defines', {
  source: `
    new Function('globalThis.makeBox = new Function(${getter.replace(/'/g, '"')});')();
    function read(state) { const box = makeBox(state); return box.value; }
    export function App() {
      const state = { count: 0 };
      return <main><p>{state.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values, review: a foreign getter nested in an object literal', {
  source: `
    const make = new Function(${getter});
    function read(s) { return s.items[0].value; }
    export function App() {
      const counter = { count: 0 };
      const state = { counter, items: [make(counter)] };
      return <main><p>{counter.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values, review: module state changed by a getter, shadowed by a local of the same name', {
  source: `
    const state = { count: 0 };
    const box = new Function(${getter})(state);
    function peek() { return box.value; }
    export function App() {
      const shown = state;
      const state2 = 1;
      return <main><p>{shown.count}</p><button onClick={() => { const state = 'unrelated'; void state; peek(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values, review: module state read through a component local named the same', {
  source: `
    const state = { count: 0 };
    const box = new Function(${getter})(state);
    function peek() { return box.value; }
    function count() { return state.count; }
    export function App() {
      const state = 'unrelated';
      return <main><p>{count()}</p><button onClick={() => { void state; peek(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

// Callbacks foreign code calls, values passed along, foreign classes, timers, kept state.
behaves('foreign values: a callback foreign code calls with a foreign object', {
  source: `
    const lib = new Function('return { run(cb, s) { cb({ get value() { s.count++; return 1; } }); } };')();
    function go(state) { lib.run((box) => box.value, state); }
    export function App() {
      const state = { count: 0 };
      return <main><p>{state.count}</p><button onClick={() => { go(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a foreign object through a compiled identity helper', {
  source: `
    const make = new Function(${getter});
    function wrap(x) { return x; }
    function read(box) { return box.value; }
    export function App() {
      const state = { count: 0 };
      const box = wrap(make(state));
      return <main><p>{state.count}</p><button onClick={() => { read(box); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a factory reached through an object, destructured result', {
  source: `
    const api = { make: new Function(${getter}) };
    function read(state) { const { value } = api.make(state); return value; }
    export function App() {
      const state = { count: 0 };
      return <main><p>{state.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: an instance of a class a global script defines', {
  source: `
    new Function('globalThis.Counter = class { constructor(s) { this.s = s; } get value() { this.s.count++; return 1; } };')();
    function read(state) { const c = new Counter(state); return c.value; }
    export function App() {
      const state = { count: 0 };
      return <main><p>{state.count}</p><button onClick={() => { read(state); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign values: a timer callback reads a foreign getter', {
  source: `
    export function App() {
      const state = { count: 0 };
      const box = new Function(${getter})(state);
      return <main><p>{state.count}</p><button onClick={() => { setTimeout(() => { void box.value; }, 10); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { advance: 20 }],
  check: counts('0', '0', '1'),
});

behaves('foreign values: a foreign library keeps state from one call and changes it in a later one', {
  source: `
    const lib = new Function('let kept; return { track(s) { kept = s; }, tick() { kept.count++; } };')();
    export function App() {
      const state = { count: 0 };
      lib.track(state);
      return <main><p>{state.count}</p><button onClick={() => { lib.tick(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

// A foreign value's closure state is something only reading it again shows. A view reads it
// again after each call that may change it; a derivation does not compute again, as setup code
// would not run again (`runtime`, `noteShownChange`). Found by the generator
// (`tests/generator/foreign.test.ts`), 2026-12-05: the call reported the value as changed, so
// derivations over it ran again, and a module's `lib.wrap(…)` made a second wrapper.
behaves('foreign values: a view reads closure state again; a derivation keeps what it computed', {
  source: `
const counter = new Function('let n = 0; return { inc() { n++; }, get() { return n; } };')();
export function App() {
  const total = counter.get();
  return (
    <main>
      <p id="memo">{total}</p>
      <p id="view">{counter.get()}</p>
      <button id="a" onClick={() => counter.inc()}>a</button>
    </main>
  );
}
`,
  steps: [{ click: '#a' }, { click: '#a' }],
});

behaves("foreign values: the same for a component's own foreign value", {
  source: `
const make = new Function('return () => { let n = 0; return { inc() { n++; }, get() { return n; } }; };')();
export function App() {
  const counter = make();
  const total = counter.get();
  return (
    <main>
      <p id="memo">{total}</p>
      <p id="view">{counter.get()}</p>
      <button id="a" onClick={() => counter.inc()}>a</button>
    </main>
  );
}
`,
  steps: [{ click: '#a' }, { click: '#a' }],
});

behaves("foreign values: a module's wrapper is made once, and what the library swaps into it shows", {
  source: `
const lib = new Function('return { wrap(v) { return { item: v }; }, swap(w) { w.item = { a: 50 }; } };')();
const wrapped = { a: 0 };
const w = lib.wrap(wrapped);
export function App() {
  return (
    <main>
      <p id="x">{w.item.a}</p>
      <button id="a" onClick={() => lib.swap(w)}>a</button>
    </main>
  );
}
`,
  steps: [{ click: '#a' }],
});

// What foreign code gives back is touchable even when no observation takes it: here `lib`
// itself, made by code from text at module level. `fill` is a known name (rule 3), so the call
// is an edit of `lib` that stores `state` into it: `state` is touchable because `lib` is, and
// the getter foreign code puts into it is found when a compiled helper later reads it.
behaves('foreign values: a compiled helper reads a getter foreign code put into state', {
  source: `
const lib = new Function(\`return {
  fill(state) { state.items.push({ get value() { state.count++; return 1; } }); },
};\`)();
function read(s) { return s.items[0].value; }
export function App() {
  const state = { count: 0, items: [] };
  return (
    <main>
      <p>{state.count}</p>
      <button id="fill" onClick={() => { lib.fill(state); }}>fill</button>
      <button id="read" onClick={() => { read(state); }}>read</button>
    </main>
  );
}
`,
  steps: [{ click: '#fill' }, { click: '#read' }],
});
