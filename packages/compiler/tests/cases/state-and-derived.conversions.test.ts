/**
 * Implicit conversions: `${value}`, `'' + value`, a text or attribute site. JavaScript converts an
 * object by calling its own `toString`, `valueOf` or `Symbol.toPrimitive`, and what that method
 * reads is read by the conversion (wiki/compiler/state-and-derived.md, "Conversions").
 */
import { afterEach, expect } from 'bun:test';
import { behaves } from '../harness/run';

// A case gives `Array.prototype` a hook, as an app could. Each test after it starts from the
// host's own method, holding nothing that case made.
const arrayToString = Array.prototype.toString;
afterEach(() => {
  Array.prototype.toString = arrayToString;
});

const show = (expected: string[], read: (p: Element) => string | null = (p) => p.textContent) => (container: HTMLElement, observation: number) => {
  expect(read(container.querySelector('p')!)).toBe(expected[observation]!);
};

/** A component whose `<p>` shows `shown`, after `setup`, with a button adding one to `n`. */
const component = (setup: string, shown = '{x}', attributes = '') => `
  export function App() {
    let n = 1;
    ${setup}
    return <main><p${attributes}>${shown}</p><button onClick={() => n++}>more</button></main>;
  }`;

/** The same with module state `total`, changed by the button through `bump()`. */
const module = (setup: string, shown = '{x}', attributes = '', before = '') => `
  let total = 1;
  function bump() { total++; }
  ${before}
  export function App() {
    ${setup}
    return <main><p${attributes}>${shown}</p><button onClick={bump}>more</button></main>;
  }`;

const twice = { steps: [{ click: 'button' }, { click: 'button' }], check: show(['1', '2', '3']) };

behaves('conversions: a template converting an object made in it', {
  source: component('const x = `${{ toString: () => n }}`;'), ...twice,
});

behaves('conversions: a template converting an object held in a name', {
  source: component('const box = { toString: () => n };\n    const x = `${box}`;'), ...twice,
});

behaves('conversions: a method written as a method', {
  source: component('const x = `${{ toString() { return n; } }}`;'), ...twice,
});

behaves('conversions: valueOf, through +', {
  source: component("const x = '' + { valueOf: () => n };"), ...twice,
});

behaves('conversions: Symbol.toPrimitive', {
  source: component('const x = `${{ [Symbol.toPrimitive]: () => n }}`;'), ...twice,
});

behaves('conversions: module state read by a template conversion', {
  source: module('const x = `${{ toString: () => total }}`;'), ...twice,
});

behaves('conversions: an object of the module converted in a component', {
  source: module('const x = `${box}`;', '{x}', '', 'const box = { toString: () => String(total) };'), ...twice,
});

// Literal data converts through `Array.prototype`, which the program may replace (review,
// 2026-12-04: the text stayed `1`). The hook knows the array by its item, not by reading `data`,
// which would make `data` reactive for another reason; every other array converts as before.
// It is installed on each render, so the newest hook, reading this render's `n`, answers first:
// the reference and the compiled program both install one in this process.
behaves('conversions: a property of literal data, through a replaced Array.prototype.toString', {
  source: component(`const data = { rows: ['aw-rows'] };
    Array.prototype.toString = ((inherited) => function (this: unknown[]) {
      return this[0] === 'aw-rows' ? String(n) : inherited.call(this);
    })(Array.prototype.toString);`, '{`${data.rows}`}'),
  ...twice,
});

behaves('conversions: a text site showing an object', {
  source: module('', '{box}', '', 'const box = { toString: () => String(total) };'), ...twice,
});

behaves('conversions: an attribute given an object', {
  source: module('', '"text"', ' title={box}', 'const box = { toString: () => String(total) };'),
  steps: twice.steps,
  check: show(['1', '2', '3'], (p) => p.getAttribute('title')),
});

behaves('conversions: rows showing objects', {
  source: module('const boxes = [box, box];', '{boxes.map((item) => <b>{item}</b>)}', '', 'const box = { toString: () => String(total) };'),
  steps: twice.steps,
  check: show(['11', '22', '33']),
});

behaves('conversions: rows of a component showing objects', {
  source: module('const boxes = [box, box];', '{boxes.map((item) => <Label value={item} />)}', '',
    'const box = { toString: () => String(total) };\n  function Label({ value }) { return <b>{value}</b>; }'),
  steps: twice.steps,
  check: show(['11', '22', '33']),
});

behaves('conversions: stored markup showing an object', {
  source: module('const shown = <b>{box}</b>;', '{shown}', '', 'const box = { toString: () => String(total) };'), ...twice,
});

behaves('conversions: a child component showing an object it was given', {
  source: module('', '<Label value={box} />', '',
    'const box = { toString: () => String(total) };\n  function Label({ value }) { return <b>{value}</b>; }'), ...twice,
});

behaves('conversions: a class instance converted in a template', {
  source: module('const x = `${new Box()}`;', '{x}', '', 'class Box { toString() { return String(total); } }'), ...twice,
});

behaves("conversions: an array's own toString given to an attribute", {
  source: module('', '"text"', ' title={items}', 'const items = [0];\n  items.toString = () => String(total);'),
  steps: twice.steps,
  check: show(['1', '2', '3'], (p) => p.getAttribute('title')),
});

behaves('conversions: an array holding itself given to an attribute', {
  source: module('', '"text"', ' title={items}', 'const box = { toString: () => String(total) };\n  const items = [box];\n  items.push(items);'),
  steps: twice.steps,
  check: show(['1,', '2,', '3,'], (p) => p.getAttribute('title')),
});

// A `toString` getter is read once per conversion: `packages/runtime/tests/convert-shown.test.ts`.
// Counting the reads here would write state while rendering, which the reference never settles.

behaves('conversions: an object with no conversion of its own is unaffected', {
  source: component('const x = `${n}:${{}}`;'),
  steps: twice.steps,
  check: show(['1:[object Object]', '2:[object Object]', '3:[object Object]']),
});
