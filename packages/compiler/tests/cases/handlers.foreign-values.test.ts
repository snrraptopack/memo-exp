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

// Values crossing between the program and foreign code are registered as values, wherever they
// cross (`foreign-crossings.ts`). A third review, 2026-12-05, found three ways the names led
// astray: `globalThis.sdk(state)` read as a host function, a watched global read by name (its
// getter ran again; a module `const` of the same name threw), and `remember(current())`, whose
// argument names nothing. Each kind of crossing has a case: after `#go` hands or takes a value,
// foreign code changes it in `#tick`, and the page must show it.

/** A library foreign code made: it keeps what it is given, and `tick` changes it and its own `inner`. */
const library = `const lib = new Function(\`
  let kept = null;
  const inner = { count: 0 };
  return {
    remember(value) { kept = value; },
    tick() { if (kept !== null) kept.count++; inner.count++; },
    set target(value) { kept = value; },
    tag(strings, value) { kept = value; return ''; },
    get current() { return inner; },
    load() { return Promise.resolve(inner); },
    *each() { yield inner; },
    fail() { throw inner; },
    call(callback) { callback.call(inner); },
    attacher() { kept = this; },
  };
\`)();`;

/** The page of a crossing case: `item` and what `state.shown` holds; `go` is the crossing. */
const crossing = (go: string, prelude = '') => `
  ${library}
  ${prelude}
  export function App() {
    const item = { count: 0 };
    const state = { shown: null };
    const current = () => item;
    return (
      <main>
        <p>{item.count}:{state.shown === null ? '-' : state.shown.count}</p>
        <button id="go" onClick={async () => { ${go} }}>go</button>
        <button id="tick" onClick={() => { lib.tick(); }}>tick</button>
      </main>
    );
  }`;

const goThenTick = [{ click: '#go' }, { advance: 1 }, { click: '#tick' }];

behaves('foreign crossings: a global called through globalThis keeps what it is handed', {
  source: crossing('globalThis.sdk(item);', "new Function('let kept; globalThis.sdk = (v) => { kept = v; }; globalThis.sdkTick = () => { kept.count++; };')();")
    .replace('lib.tick();', 'lib.tick(); globalThis.sdkTick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: the same through window, by a computed name', {
  source: crossing("window['sdk'](item);", "new Function('let kept; globalThis.sdk = (v) => { kept = v; }; globalThis.sdkTick = () => { kept.count++; };')();")
    .replace('lib.tick();', 'lib.tick(); window.sdkTick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: watching a global runs no getter of it', {
  source: `
    new Function('globalThis.providerReads = 0; Object.defineProperty(globalThis, "Provider", { configurable: true, get() { globalThis.providerReads++; return { name: "p" }; } });')();
    export function App() {
      const state = { reads: 0 };
      return <main><p>{state.reads}</p><button onClick={() => { void globalThis.Provider.name; state.reads = globalThis.providerReads; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: counts('0', '1', '2'),
});

behaves('foreign crossings: a global read through globalThis beside a module const of its name', {
  source: `
    new Function('globalThis.Settings = { count: 3 };')();
    const Settings = 'local';
    export function App() {
      const state = { count: 0 };
      return <main><p>{Settings}:{state.count}</p><button onClick={() => { state.count = globalThis.Settings.count; }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }],
  check: counts('local:0', 'local:3'),
});

behaves('foreign crossings: an argument that is a call, not a name', {
  source: crossing('lib.remember(current());'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: a spread argument', {
  source: crossing('lib.remember(...[item]);'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: the receiver of a method foreign code made', {
  source: crossing('item.attach = lib.attacher; item.attach();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves("foreign crossings: a value given to a foreign object's setter", {
  source: crossing('lib.target = current();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: a value in a foreign tagged template', {
  source: crossing('lib.tag`${current()}`;'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: a value a host function hands to a foreign setter', {
  source: crossing('Object.assign(lib, { target: current() });'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves("foreign crossings: a foreign getter's result kept in state", {
  source: crossing('state.shown = lib.current;'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves('foreign crossings: an awaited foreign value kept in state', {
  source: crossing('state.shown = await lib.load();'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves('foreign crossings: what for-of takes from a foreign iterable', {
  source: crossing('for (const value of lib.each()) state.shown = value;'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves('foreign crossings: what a destructuring of a foreign value binds', {
  source: crossing('const { current: value } = lib; state.shown = value;'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves('foreign crossings: what a catch receives from foreign code', {
  source: crossing('try { lib.fail(); } catch (error) { state.shown = error; }'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves("foreign crossings: a callback's this, chosen by foreign code", {
  source: crossing('lib.call(function () { state.shown = this; });'),
  steps: goThenTick,
  check: counts('0:-', '0:0', '0:0', '0:1'),
});

behaves('foreign crossings: a value put on the global object for foreign code', {
  source: crossing('window.appItem = item;')
    .replace('lib.tick();', "new Function('globalThis.appItem.count++;')();"),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

// Where no call through the library follows, only the registry shows a change: the library
// changes what it gave on its own timer, then calls the program back. A view of the program's own
// state holding that value updates only if the getter's result was registered. The case above
// passes without that, through the view that reads `held` again, since `held` is known to hold
// what foreign code made; here a helper stores it, which that analysis does not follow.
behaves("foreign crossings: a getter's result the library changes on its own, then calls back", {
  source: `
    const lib = new Function(\`
      const inner = { count: 0 };
      const listeners = [];
      return {
        get current() { return inner; },
        onChange(listener) { listeners.push(listener); },
        later() { setTimeout(() => { inner.count++; for (const listener of listeners) listener(); }, 0); },
      };
    \`)();
    function put(box, value) { box.value = value; }
    export function App() {
      const held = { value: null };
      lib.onChange(() => {});
      return (
        <main>
          <p>{held.value === null ? '-' : held.value.count}</p>
          <button id="take" onClick={() => { put(held, lib.current); }}>take</button>
          <button id="later" onClick={() => { lib.later(); }}>later</button>
        </main>
      );
    }`,
  steps: [{ click: '#take' }, { click: '#later' }, { advance: 1 }],
  // The library's timer may run with the click's step or the next; by the last step it has.
  check: (root, index) => {
    if (index === 1) expect(root.querySelector('p')!.textContent).toBe('0');
    if (index === 3) expect(root.querySelector('p')!.textContent).toBe('1');
  },
});

// A member of a browser object holds what the program puts there (`hostMember`): no list of what
// browsers define. A fifth review, 2026-12-05: `document.sdk(state)` was taken for the browser's own
// code because it starts at `document`, so `state` was never registered.
const sdkScript = "new Function('let kept; globalThis.makeSdk = () => { const sdk = (v) => { kept = v; }; sdk.tick = () => { kept.count++; }; return sdk; };')();";

behaves('foreign crossings: an SDK the program attached to document', {
  source: crossing('document.sdk(item);', `${sdkScript}\ndocument.sdk = makeSdk();`)
    .replace('lib.tick();', 'lib.tick(); document.sdk.tick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: an SDK the program attached to document.body', {
  source: crossing('document.body.sdk(item);', `${sdkScript}\ndocument.body.sdk = makeSdk();`)
    .replace('lib.tick();', 'lib.tick(); document.body.sdk.tick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: an SDK attached to document through another name', {
  source: crossing('document.sdk(item);', `${sdkScript}\nconst page = document;\npage.sdk = makeSdk();`)
    .replace('lib.tick();', 'lib.tick(); document.sdk.tick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: an SDK code from text attached to document', {
  source: crossing('document.sdk(item);', "new Function('let kept; document.sdk = (v) => { kept = v; }; document.sdkTick = () => { kept.count++; };')();")
    .replace('lib.tick();', 'lib.tick(); document.sdkTick();'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves('foreign crossings: a spread of what a generator yields', {
  source: crossing('lib.remember(...items());', 'function* items() { yield shared; }\nconst shared = { count: 0 };')
    .replace('const item = { count: 0 };', 'const item = shared;'),
  steps: goThenTick,
  check: counts('0:-', '0:-', '0:-', '1:-'),
});

behaves("foreign crossings: registering a proxy the program made runs none of its traps", {
  source: `
    ${library}
    const calls = { traps: 0 };
    export function App() {
      const item = { count: 0 };
      const state = { traps: -1 };
      const current = () => new Proxy(item, { ownKeys(target) { calls.traps++; return Reflect.ownKeys(target); } });
      return (
        <main>
          <p>{item.count}:{state.traps}</p>
          <button id="go" onClick={() => { lib.remember(current()); state.traps = calls.traps; }}>go</button>
          <button id="tick" onClick={() => { lib.tick(); }}>tick</button>
        </main>
      );
    }`,
  steps: goThenTick,
  check: counts('0:-1', '0:0', '0:0', '1:0'),
});

// A sixth review, 2026-12-05: making a proxy and spreading an iterable must do exactly what the
// program wrote. The callee is found before the arguments run, so an argument that replaces it
// changes nothing; a spread iterates its iterable once, itself.
const whichCall = (made: string) => `
  ${library}
  export function App() {
    const item = { count: 0 };
    const state = { which: 0 };
    return (
      <main>
        <p>{state.which}</p>
        <button onClick={() => { ${made} }}>go</button>
      </main>
    );
  }`;

behaves('foreign crossings: Proxy.revocable is the one found before its arguments run', {
  source: whichCall(`const original = Proxy.revocable;
    const made = Proxy.revocable(item, (Proxy.revocable = () => ({ proxy: item, revoke() {}, replaced: true }), {}));
    Proxy.revocable = original;
    state.which = made.replaced === true ? 2 : 1;`),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign crossings: new Proxy constructs the Proxy found before its arguments run', {
  source: whichCall(`const original = globalThis.Proxy;
    const made = new Proxy(item, (globalThis.Proxy = function () { return { replaced: true }; }, {}));
    globalThis.Proxy = original;
    state.which = made.replaced === true ? 2 : 1;`),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign crossings: a spread iterates its generator once, and not through an array', {
  source: whichCall(`const echo = new Function('value', 'return value;');
    const original = Array.prototype[Symbol.iterator];
    const one = { id: 1 };
    // After yielding, the generator changes how an array holding just what it yielded iterates.
    const changed = new Function('original', 'one', 'return function () { return this.length === 1 && this[0] === one ? original.call([{ id: 2 }]) : original.call(this); };')(original, one);
    function* items() { yield one; Array.prototype[Symbol.iterator] = changed; }
    const got = echo(...items());
    Array.prototype[Symbol.iterator] = original;
    state.which = got.id;`),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign crossings: a spread reads each step of its iterator once', {
  source: whichCall(`const echo = new Function('a', 'b', 'return [a, b];');
    let reads = 0;
    const iterable = { [Symbol.iterator]() { let n = 0; return { next() { n++; return { get done() { reads++; return n > 2; }, get value() { reads++; return { n }; } }; } }; } };
    const got = echo(...iterable);
    state.which = reads * 10 + got[1].n;`),
  steps: [{ click: 'button' }],
  check: counts('0', '52'),
});

// A seventh review, 2026-12-05: registering what a call hands runs a foreign proxy's traps, so it
// must come after everything the call evaluates, right before the call, never between two of its
// arguments or steps of a spread. And the runtime calls what the program found with intrinsics it
// kept, never with what `Reflect` holds by then.
// The count sits in a closure: kept in an object the page can reach, each check would change it.
const spyScript = "const spying = new Function('return (target) => { let traps = 0; return { traps: () => traps, proxy: new Proxy(target, { ownKeys(t) { traps++; return Reflect.ownKeys(t); } }) }; };')();";
const handedOrder = (go: string, prelude = '') => `
  ${library}
  ${spyScript}
  const echo = new Function('...values', 'return values;');
  ${prelude}
  export function App() {
    const item = { count: 0 };
    const state = { which: -1 };
    return (
      <main>
        <p>{state.which}</p>
        <button onClick={() => { const { traps, proxy } = spying({ a: 1 }); const before = traps(); ${go} }}>go</button>
      </main>
    );
  }`;

behaves('foreign crossings: a spread is registered after its last step', {
  source: handedOrder('function* items() { yield proxy; yield traps() - before; } state.which = echo(...items())[1];'),
  steps: [{ click: 'button' }],
  check: counts('-1', '0'),
});

behaves('foreign crossings: an argument is registered after the arguments after it', {
  source: handedOrder('state.which = echo(proxy, traps() - before)[1];'),
  steps: [{ click: 'button' }],
  check: counts('-1', '0'),
});

behaves('foreign crossings: program data handed by name is registered after the arguments', {
  source: handedOrder('const box = { proxy, item }; state.which = echo(box, traps() - before)[1];'),
  steps: [{ click: 'button' }],
  check: counts('-1', '0'),
});

behaves('foreign crossings: a receiver is registered after the arguments', {
  source: handedOrder('const holder = { proxy, run: echo }; state.which = holder.run(traps() - before)[0];'),
  steps: [{ click: 'button' }],
  check: counts('-1', '0'),
});

behaves('foreign crossings: a tagged template is registered after its last part', {
  source: handedOrder('const tag = new Function("strings", "...values", "return values;"); state.which = tag`${proxy}${traps() - before}`[1];'),
  steps: [{ click: 'button' }],
  check: counts('-1', '0'),
});

behaves('foreign crossings: Proxy.revocable runs with no help from Reflect', {
  source: whichCall(`const apply = Reflect.apply;
    const made = Proxy.revocable(item, (Reflect.apply = () => ({ proxy: item, revoke() {}, replaced: true }), {}));
    Reflect.apply = apply;
    state.which = made.replaced === true ? 2 : 1;`),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign crossings: new Proxy runs with no help from Reflect', {
  source: whichCall(`const construct = Reflect.construct;
    const made = new Proxy(item, (Reflect.construct = () => ({ replaced: true }), {}));
    Reflect.construct = construct;
    state.which = made.replaced === true ? 2 : 1;`),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});

behaves('foreign crossings: a foreign call runs with no help from Reflect', {
  source: handedOrder(`const apply = Reflect.apply;
    const got = echo(item, (Reflect.apply = () => ['replaced', 2], 1));
    Reflect.apply = apply;
    state.which = got[1];`),
  steps: [{ click: 'button' }],
  check: counts('-1', '1'),
});

// An eighth review, 2026-12-05: a callee holding an optional chain may short-circuit to
// `undefined`; the call still evaluates its arguments, then fails. The runtime cannot read the
// method early there, so such a call stays the program's own. (That the method keeps its receiver
// when the chain does not stop is checked in `mutations.test.ts`: this harness's reference loses
// the receiver of a parenthesized optional chain.)
const skipping = (sdk: string, go: string) => `
  const sdk = new Function(${JSON.stringify(sdk)})();
  export function App() {
    const state = { which: 0 };
    const item = { count: 0 };
    let count = 0;
    const next = () => { count++; return item; };
    return (
      <main>
        <p>{state.which}</p>
        <button onClick={() => { ${go} }}>go</button>
      </main>
    );
  }`;

behaves('foreign crossings: a callee whose optional chain skips still evaluates the arguments', {
  source: skipping('return null;', 'try { (sdk?.methods.send)(next()); } catch { } state.which = count;'),
  steps: [{ click: 'button' }],
  check: counts('0', '1'),
});


behaves('foreign crossings: a parenthesized chain then a member fails before the arguments', {
  source: skipping('return null;', 'try { (sdk?.methods).send(next()); } catch { } state.which = count + 10;'),
  steps: [{ click: 'button' }],
  check: counts('0', '10'),
});

// The other kinds of crossing, checked for the same mistake: each only wraps a value.
const auditPage = (go: string) => `
  ${library}
  const calls = { traps: 0 };
  export function App() {
    const item = { count: 0 };
    const state = { which: 0 };
    return (
      <main>
        <p>{item.count}:{state.which}</p>
        <button id="go" onClick={() => { ${go} }}>go</button>
        <button id="tick" onClick={() => { lib.tick(); }}>tick</button>
      </main>
    );
  }`;

behaves('foreign crossings: destructuring into a member of a foreign object', {
  source: auditPage(`const holder = new Function('return {}')(); ({ a: holder.slot } = { a: item }); state.which = holder.slot === item ? 1 : 2;`),
  steps: [{ click: '#go' }],
  check: counts('0:0', '0:1'),
});
behaves('foreign crossings: a proxy made right in a foreign call runs none of its traps', {
  source: auditPage(`lib.remember(new Proxy(item, { ownKeys(target) { calls.traps++; return Reflect.ownKeys(target); } })); state.which = calls.traps;`),
  steps: [{ click: '#go' }, { click: '#tick' }],
  check: counts('0:0', '0:0', '1:0'),
});
behaves('foreign crossings: a revocable proxy made right in a foreign call runs none of its traps', {
  source: auditPage(`lib.remember(Proxy.revocable(item, { ownKeys(target) { calls.traps++; return Reflect.ownKeys(target); } }).proxy); state.which = calls.traps;`),
  steps: [{ click: '#go' }, { click: '#tick' }],
  check: counts('0:0', '0:0', '1:0'),
});
behaves('foreign crossings: a proxy through window', {
  source: auditPage(`lib.remember(new window.Proxy(item, { ownKeys(target) { calls.traps++; return Reflect.ownKeys(target); } })); state.which = calls.traps;`),
  steps: [{ click: '#go' }, { click: '#tick' }],
  check: counts('0:0', '0:0', '1:0'),
});

// A foreign call handed only a primitive registers and snapshots none of the list the primitive came
// from (`runtime/src/mutation.ts`, `handing`). What the library kept from an earlier call it can
// still edit, and the page must show it.
const primitivePage = (go: string) => `
  const lib = new Function(\`
    let kept = null;
    return {
      remember(value) { kept = value; },
      add(by) { kept.count += by; return by; },
      Adder: class { constructor(by) { kept.count += by; } },
      async addLater(by) { await null; await null; kept.count += by; },
    };
  \`)();
  export function App() {
    const rows = [{ count: 1 }, { count: 10 }];
    const total = rows[0].count + rows[1].count;
    let seen = 0;
    return (
      <main>
        <p>{rows[0].count}:{total}:{seen}</p>
        <button id="remember" onClick={() => { lib.remember(rows[0]); }}>remember</button>
        <button id="go" onClick={() => { ${go} }}>go</button>
      </main>
    );
  }`;
const rememberThenGo = [{ click: '#remember' }, { click: '#go' }, { click: '#go' }];

behaves('foreign crossings: a call handed a primitive edits a row kept earlier', {
  source: primitivePage('lib.add(rows[1].count); seen = rows[0].count;'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '11:21:11', '21:31:21'),
});
behaves('foreign crossings: `new` handed a primitive edits a row kept earlier', {
  source: primitivePage('new lib.Adder(rows[1].count); seen = rows[0].count;'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '11:21:11', '21:31:21'),
});
behaves('foreign crossings: an async call handed a primitive edits a row kept earlier', {
  source: primitivePage('lib.addLater(rows[1].count);'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '11:21:0', '21:31:0'),
});

// The same through an optional chain, whose call the program makes itself (`observeOptional`).
behaves('foreign crossings: an optional call handed a primitive edits a row kept earlier', {
  source: primitivePage('seen = lib?.add(rows[1].count);'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '11:21:10', '21:31:10'),
});
behaves('foreign crossings: an optional call awaiting its argument edits a row kept earlier', {
  source: primitivePage('void (async () => { seen = lib.add?.(await rows[1].count); })();'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '11:21:10', '21:31:10'),
});
behaves('foreign crossings: an optional call that is skipped evaluates no argument', {
  source: primitivePage('let runs = 0; seen = (lib.missing?.(++runs) ?? 5) + runs;'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '1:11:5', '1:11:5'),
});
behaves('foreign crossings: an optional call hands over an object', {
  source: primitivePage('lib?.remember(rows[1]); lib?.add(1);'),
  steps: rememberThenGo,
  check: counts('1:11:0', '1:11:0', '1:12:0', '1:13:0'),
});

// A receiver that only may be foreign may be the program's own, and is registered (`certainlyForeign`).
// The method is put on `box` where the compiler does not see it, so nothing marks `box` as foreign.
const maybeForeignReceiver = (attach: string) => `
  const lib = new Function(\`
    let kept = null;
    return {
      attach() { kept = this; },
      tick() { if (kept !== null) kept.count = (kept.count || 0) + 1; },
    };
  \`)();
  const put = (object) => { object['att' + 'ach'] = lib.attach; };
  export function App() {
    const box = { count: 0, attach() {} };
    put(box);
    let own = true;
    const target = own ? box : lib;
    return (
      <main>
        <p>{box.count}</p>
        <button id="attach" onClick={() => { ${attach} }}>attach</button>
        <button id="tick" onClick={() => { lib.tick(); }}>tick</button>
      </main>
    );
  }`;
const attachThenTick = [{ click: '#attach' }, { click: '#tick' }, { click: '#tick' }];

behaves('foreign crossings: a receiver chosen between the program\'s object and a library', {
  source: maybeForeignReceiver('(own ? box : lib).attach();'),
  steps: attachThenTick,
  check: counts('0', '0', '1', '2'),
});
for (const call of ['(own ? box : lib)?.attach();', '(own ? box : lib).attach?.();', '(box || lib)?.attach();', '(0, box)?.attach();']) {
  behaves(`foreign crossings: an optional call of a chosen receiver, ${call}`, {
    source: maybeForeignReceiver(call),
    steps: attachThenTick,
    check: counts('0', '0', '1', '2'),
  });
}
behaves('foreign crossings: a name that may hold the program\'s object or a library', {
  source: maybeForeignReceiver('target.attach();'),
  steps: attachThenTick,
  check: counts('0', '0', '1', '2'),
});
behaves('foreign crossings: the program\'s own receiver of an optional call', {
  source: maybeForeignReceiver('box.attach?.();'),
  steps: attachThenTick,
  check: counts('0', '0', '1', '2'),
});

// A name filled in later (`let sdk = null; … sdk = lib`) holds foreign code's value or nothing, so
// its calls register only what they hand (`certainlyForeign`). In module scope the call is in two
// owners' plans, the module's for `sdk` and the component's for `rows` (`mutations.ts`, `handOver`).
const latePage = (where: 'module' | 'component', first: string, then: string, load = 'sdk = lib;') => `
  const lib = new Function(\`
    let kept = null;
    return {
      sent: 0,
      keep(value) { kept = value; },
      poke(by) { this.sent++; if (kept !== null) kept.count = (kept.count || 0) + by; return by; },
      add(by) { if (kept !== null) kept.count += by; },
      async pokeLater(by) { await null; await null; kept.count += by; },
      attach() { kept = this; },
    };
  \`)();
  const own = { count: 0, sent: 0, attach() {} };
  const put = (object) => { object['att' + 'ach'] = lib.attach; };
  put(own);
  let loads = 0;
  ${where === 'module' ? 'let sdk = null;' : ''}
  export function App() {
    ${where === 'component' ? 'let sdk = null;' : ''}
    const rows = [{ count: 1 }, { count: 10 }];
    let seen = 0;
    return (
      <main>
        <p>{rows[0].count}:{seen}:{sdk === null ? 'off' : sdk.sent}:{own.count}</p>
        <button id="load" onClick={() => { ${load} }}>load</button>
        <button id="first" onClick={() => { ${first} }}>first</button>
        <button id="then" onClick={() => { ${then} }}>then</button>
      </main>
    );
  }`;
const beforeAndAfterLoad = [{ click: '#then' }, { click: '#load' }, { click: '#first' }, { click: '#then' }, { click: '#then' }];

for (const where of ['module', 'component'] as const) {
  behaves(`foreign crossings: a library a ${where} name receives later, called optionally`, {
    source: latePage(where, 'sdk?.keep(rows[0]);', 'seen = sdk?.poke(rows[1].count) ?? -1;'),
    steps: beforeAndAfterLoad,
    check: counts('1:0:off:0', '1:-1:off:0', '1:-1:0:0', '1:-1:0:0', '11:10:1:0', '21:10:2:0'),
  });
  behaves(`foreign crossings: a library a ${where} name receives later, called once it is there`, {
    source: latePage(where, 'sdk.keep(rows[0]);', 'if (sdk !== null) seen = sdk.poke(rows[1].count);'),
    steps: beforeAndAfterLoad,
    check: counts('1:0:off:0', '1:0:off:0', '1:0:0:0', '1:0:0:0', '11:10:1:0', '21:10:2:0'),
  });
  behaves(`foreign crossings: a library a ${where} name receives later edits a row once a promise settles`, {
    source: latePage(where, 'sdk?.keep(rows[0]);', 'void sdk?.pokeLater(rows[1].count);'),
    steps: beforeAndAfterLoad,
    check: counts('1:0:off:0', '1:0:off:0', '1:0:0:0', '1:0:0:0', '11:0:0:0', '21:0:0:0'),
  });
}
behaves('foreign crossings: a name that receives the program\'s own object, then a library', {
  source: latePage('module', 'sdk.attach();', 'if (sdk !== null) lib.add(rows[1].count);', 'sdk = loads++ === 0 ? own : lib;'),
  steps: beforeAndAfterLoad,
  check: counts('1:0:off:0', '1:0:off:0', '1:0:0:0', '1:0:0:0', '1:0:0:10', '1:0:0:20'),
});

// The app's own timers, microtasks, promises and async functions calling foreign code. After an
// `await` the app's code runs a stretch of its own, which ends with a check of what foreign code
// changed; the check a foreign call makes before it runs must not stand for that one (six of these
// failed at `3c11a3fc`).
const timerLibrary = `const lib = new Function(\`
  let kept = null;
  return {
    remember(value) { kept = value; },
    tick() { if (kept !== null) kept.count++; },
  };
\`)();`;

const timerPage = (go: string, prelude = '') => `
  ${timerLibrary}
  ${prelude}
  export function App() {
    const item = { count: 0 };
    return (
      <main>
        <p>{item.count}</p>
        <button id="go" onClick={() => { ${go} }}>go</button>
      </main>
    );
  }`;

const goThenWait = [{ click: '#go' }, { advance: 20 }];

behaves('timers: the app writes state in its own setTimeout', {
  source: timerPage('setTimeout(() => { item.count = 5; }, 10);'),
  steps: goThenWait,
  check: counts('0', '0', '5'),
});

behaves('timers: the app calls a library from its own setTimeout', {
  source: timerPage('lib.remember(item); setTimeout(() => { lib.tick(); }, 10);'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: the app hands a value to a library inside its setTimeout', {
  source: timerPage('setTimeout(() => { lib.remember(item); lib.tick(); }, 10);'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: a named function in a variable passed to setTimeout', {
  source: timerPage('const later = () => { lib.tick(); }; lib.remember(item); setTimeout(later, 10);'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: a module function passed to setTimeout through window', {
  source: timerPage('lib.remember(item); window.setTimeout(bump, 10);', 'function bump() { lib.tick(); }'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

// Under Bun 1.4.4 the fake clock is not where it was for the reference run when the compiled run
// starts, so a repeating or chained timer fires a different number of times within the same
// `advance` in the two runs. These cases stop after a fixed number of runs, take one long `advance`,
// and show the runs of the app's own callback beside the library's count: the two must match at
// every step (the library's last change shows with no later boundary of the app's).
const tickedPage = (go: string) => timerPage(go).replace('<p>{item.count}</p>', '<p>{item.count}:{runs.n}</p>')
  .replace('const item = { count: 0 };', 'const item = { count: 0 };\n    const runs = { n: 0 };');
const sameCount = (atLeast: number) => (root: HTMLElement, index: number, steps: number) => {
  const [shown, ran] = root.querySelector('p')!.textContent!.split(':').map(Number);
  expect(shown).toBe(ran);
  if (index === steps) expect(ran).toBeGreaterThanOrEqual(atLeast);
};

behaves('timers: setInterval calls a library each time', {
  source: tickedPage('lib.remember(item); const timer = setInterval(() => { lib.tick(); runs.n++; if (runs.n === 2) clearInterval(timer); }, 10);'),
  steps: [{ click: '#go' }, { advance: 50 }],
  check: (root, index) => sameCount(2)(root, index, 2),
});

behaves('timers: queueMicrotask calls a library', {
  source: timerPage('lib.remember(item); queueMicrotask(() => { lib.tick(); });'),
  steps: [{ click: '#go' }, { advance: 1 }],
  check: counts('0', '1', '1'),
});

behaves('timers: a promise callback calls a library', {
  source: timerPage('lib.remember(item); Promise.resolve().then(() => { lib.tick(); });'),
  steps: [{ click: '#go' }, { advance: 1 }],
  check: counts('0', '1', '1'),
});

behaves('timers: an async handler calls a library after a timer promise', {
  source: timerPage('lib.remember(item); void (async () => { await new Promise((r) => setTimeout(r, 10)); lib.tick(); })();'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: addEventListener on a non-element target calls a library', {
  source: timerPage("lib.remember(item); const target = new EventTarget(); target.addEventListener('x', () => { lib.tick(); }); setTimeout(() => target.dispatchEvent(new Event('x')), 10);"),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: requestAnimationFrame calls a library', {
  source: tickedPage('lib.remember(item); requestAnimationFrame(() => { lib.tick(); runs.n++; });'),
  steps: [{ click: '#go' }, { advance: 50 }],
  check: (root, index) => sameCount(1)(root, index, 2),
});

behaves('timers: an async handler awaits a timer, then calls a library', {
  source: timerPage('', '').replace('onClick={() => {  }}', 'onClick={async () => { lib.remember(item); await new Promise((r) => setTimeout(r, 10)); lib.tick(); }}'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: an async module function awaits a timer, then calls a library', {
  source: timerPage('lib.remember(item); void later();', 'async function later() { await new Promise((r) => setTimeout(r, 10)); lib.tick(); }'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: an async handler awaits a timer, then writes state', {
  source: timerPage('', '').replace('onClick={() => {  }}', 'onClick={async () => { await new Promise((r) => setTimeout(r, 10)); item.count = 7; }}'),
  steps: goThenWait,
  check: counts('0', '0', '7'),
});

const asyncTimerPage = (body: string, prelude = '') =>
  timerPage('', prelude).replace('onClick={() => {  }}', `onClick={async () => { lib.remember(item); await new Promise((r) => setTimeout(r, 10)); ${body} }}`);

behaves('timers: after an await, a library call whose result is kept', {
  source: asyncTimerPage('const result = lib.tick(); void result;'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: after an await, a helper that calls the library', {
  source: asyncTimerPage('helper();', 'function helper() { lib.tick(); }'),
  steps: goThenWait,
  check: counts('0', '0', '1'),
});

behaves('timers: after two awaits, the library is called between and after', {
  source: asyncTimerPage('lib.tick(); runs.n++; await Promise.resolve(); lib.tick(); runs.n++;')
    .replace('<p>{item.count}</p>', '<p>{item.count}:{runs.n}</p>')
    .replace('const item = { count: 0 };', 'const item = { count: 0 };\n    const runs = { n: 0 };'),
  // The second wait is a microtask, not a timer the continuation sets: whether Bun 1.4.4's fake
  // clock picks such a timer up within the same `advance` differed between the two runs.
  steps: [{ click: '#go' }, { advance: 20 }],
  check: (root, index) => sameCount(2)(root, index, 2),
});

behaves('timers: after an await, a library call then a state write', {
  source: asyncTimerPage('lib.tick(); item.count += 10;'),
  steps: goThenWait,
  check: counts('0', '0', '11'),
});

// Found by the devtools (2026-12-06): in a program with foreign code, an effect adding a new
// listener to a module's `Set` ran again forever. `Set.prototype.add` hands the listener over, so
// the set became touchable with its contents before the add; the call's observation reported the
// add, and the next check of touchable objects reported it again, from outside the effect, which
// woke the effect, whose cleanup and next run edited the set again. The page counts the effect's
// runs where the compiler does not look (the `<output>`'s own text), and stops it at 20.
behaves('foreign values: an effect adding a new listener to a module set runs once', {
  source: `
    const listeners = new Set();
    function listen(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; }
    const make = new Function('return {}');
    export function App() {
      let count = 0;
      const box = make();
      $effect(() => {
        const runs = document.querySelector('output');
        runs.textContent = String(Number(runs.textContent) + 1);
        if (Number(runs.textContent) > 20) return;
        return listen(() => { count++; });
      });
      return <main><p>{count}</p><output>0</output><button onClick={() => { for (const fn of listeners) fn(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check: (root, index) => {
    expect(root.querySelector('p')!.textContent).toBe(['0', '1', '2'][index]!);
    expect(root.querySelector('output')!.textContent).toBe('1');
  },
});
