/**
 * State that an effect makes for itself (`features/state/shared-dom.ts`, `settlesItsReads`): a local that a callback shares,
 * in the effect or in a function it calls. When it changes later, the effect must not run again, to make another
 * (`wiki/compiler/effects.md`, "State an effect makes"). Found with a map that was made anew each time it moved.
 */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

/** Counts the runs of the effect, or of the function it calls. The program must not see it: what an effect reads runs it again. */
const count = 'tally();';
/** The count, begun again by each way of running the case as its module loads. */
const counter = `
  new Function('globalThis.made = 0;')();
  const tally = new Function('globalThis.made++;');`;

/** A class the compiler never sees: `move()` changes a field, and calls who listens. */
const library = `new Function(${JSON.stringify(`return class View {
  constructor() { this.moves = 0; this.listeners = []; }
  on(f) { this.listeners.push(f); return this; }
  move() { this.moves++; for (const f of this.listeners) f(); }
  getZoom() { return this.moves; }
}`)})()`;

function runsOnce(name: string, effect: string, outside = '', click = 'globalThis.up();') {
  behaves(`effects: ${name}`, {
    source: `
      ${counter}
      const View = ${library};
      ${outside}
      export function App() {
        let shown = 0;
        let view = null;
        $effect(${effect.includes('await') ? 'async ' : ''}() => { ${effect} });
        return <main><p>{shown}</p><button onClick={() => { ${click} }}>go</button></main>;
      }`,
    steps: [{ click: 'button' }, { click: 'button' }],
    check(root, index) {
      expect((globalThis as { made?: number }).made).toBe(1);
      expect(root.querySelector('p')!.textContent).toBe(String(index));
    },
  });
}

runsOnce('a library\'s object, asked by its own listener', `
  ${count}
  const made = new View();
  view = made;
  made.on(() => { shown = made.getZoom(); });
  return () => made.getZoom();`, '', 'view.move();');

runsOnce('a counter that the effect reads as well', `
  ${count}
  let n = 0;
  globalThis.up = () => { n++; shown = n; };
  void n;`);

runsOnce('a list that the effect reads as well', `
  ${count}
  const seen = [];
  globalThis.up = () => { seen.push(1); shown = seen.length; };
  void seen.length;`);

runsOnce('state that a function reads, which the effect calls at once', `
  ${count}
  const seen = { n: 0 };
  const show = () => { shown = seen.n; };
  show();
  globalThis.up = () => { seen.n++; show(); };`);

runsOnce('state with a value worked out from it', `
  ${count}
  let n = 0;
  const twice = n * 2;
  globalThis.up = () => { n++; shown = n + twice - twice; };
  void twice;`);

runsOnce('state in a loop of the effect, left early', `
  ${count}
  for (const step of [1, 2, 3]) {
    let n = 0;
    globalThis.up = () => { n++; shown = n; };
    void n;
    if (step === 2) break;
  }`);

runsOnce('state of an async effect, read before it waits', `
  ${count}
  let n = 0;
  globalThis.up = () => { n++; shown = n; };
  void n;
  await null;`);

runsOnce('state of a function that the effect calls', 'open((n) => { shown = n; });', `
  function open(tell) {
    ${count}
    let n = 0;
    globalThis.up = () => { n++; tell(n); };
    void n;
  }`);

runsOnce('state of a function that returns in the middle', 'open((n) => { shown = n; });', `
  function open(tell) {
    ${count}
    let n = 0;
    globalThis.up = () => { n++; tell(n); };
    if (n === 0) return n;
    return 5;
  }`);

behaves('effects: state made by a function is an input for what is read of it afterwards', {
  source: `
    function make() { let n = 0; return { up() { n++; }, get n() { return n; } }; }
    let kept = null;
    function store() { return kept ??= make(); }
    export function App() {
      let seen = '';
      $effect(() => { seen = 'n' + store().n; });
      return <main><p>{seen}</p><button onClick={() => { store().up(); }}>go</button></main>;
    }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check(root, index) {
    if (index > 0) expect(root.querySelector('p')!.textContent).toMatch(/^n[1-9]/);
  },
});
