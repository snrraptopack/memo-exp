/**
 * What `compiled-calls.ts` decides, read from the emitted module. Behaviour is compared with
 * the reference in `tests/cases/handlers.compiled-calls.test.ts`.
 */
import { expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

function compile(source: string, modules: Record<string, string> = {}): string {
  return compileModules({ './App.tsx': source, ...modules }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
}

const app = (helpers: string, call: string) => `
  ${helpers}
  export function App() {
    let rows = [{ n: 1, label: 'a' }];
    return <main><button onClick={() => { ${call} }}>go</button><p>{rows[0].n}</p></main>;
  }`;

it('observes a compiled function\'s call by the edit clock, and the function reports its own edit', () => {
  const output = compile(app('function bump(row) { row.n++; }', 'bump(rows[0]);'));
  expect(output).toContain('_MD.observeCompiled([() => rows], [_mutated_rows]).finish(bump(rows[0]))');
  expect(output).toMatch(/function bump\(row\) \{\s*_MD\.mutationTarget\(row, "n", _\w+\)\.value\+\+;/);
  expect(output).not.toMatch(/observe(Mutation|Aliases)\(/);
});

it('keeps the snapshot for a callee it cannot vouch for', () => {
  const observed = (helpers: string, call: string) => /observe(Mutation|Aliases)\(/.test(compile(app(helpers, call)));
  expect(observed('async function bump(row) { row.n++; }', 'bump(rows[0]);')).toBe(true);
  expect(observed('function* bump(row) { row.n++; }', 'bump(rows[0]).next();')).toBe(true);
  expect(observed('function bump() { arguments[0].n++; }', 'bump(rows[0]);')).toBe(true);
  expect(observed('let bump = (row) => { row.n++; }; bump = window.other;', 'bump(rows[0]);')).toBe(true);
  expect(observed('const tools = { bump(row) { row.n++; } };', 'tools.bump(rows[0]);')).toBe(true);
});

const model = 'class Store { state = null; set(next) { this.state = next; } } export const store = new Store();';
const update = "import { store } from './store'; export function update(state) { store.set(state); }";

it('keeps the receiver barrier without snapshotting a closed store and its input', () => {
  const out = compileModules({
    './main.ts': update,
    './store.ts': model,
    './View.tsx': "import { store as data } from './store'; export function View() { const s = data.state; return <p>{s}</p>; }",
  }, { entries: ['./main.ts', './View.tsx'] });
  expect(out['./main.ts']).not.toMatch(/observe(Mutation|Aliases)\(/);
  expect(out['./store.ts']).toContain('ownedTarget(this, "state", _mutated_store, true)');
});

it('keeps observation when the instance, method, or constructor can escape', () => {
  const observed = (source: string, extra = '', open = false) => {
    const out = compileModules({
      './main.ts': update,
      './store.ts': source,
      './other.ts': "import { store as other } from './store'; " + extra,
    }, open ? {} : { entries: ['./main.ts', './other.ts'] });
    // In a program with foreign code the runtime makes the call, and compares what it was handed later.
    return /observe(Mutation|Aliases)\(|callHanded\(/.test(out['./main.ts']!);
  };
  expect(observed(model, '', true)).toBe(true);
  for (const extra of [
    'other.set = replacement;', 'expose(other);', 'other.state();', 'delete other.state;',
    'other[method]();', 'Object.setPrototypeOf(other, replacement);', 'eval(code);',
    "export * as publicStore from './store';",
  ]) expect(observed(model, extra)).toBe(true);
  for (const source of [
    'export ' + model,
    model + 'export { Store };',
    model + 'Store.prototype.set = replacement;',
    model.replace('state = null;', 'set state(next) { external(next); }'),
    model.replace('state = null;', 'constructor() { return replacement; }'),
    model.replace('this.state = next;', 'this.state.push(next);'),
    model.replace('class Store', 'class Store extends Base'),
  ]) expect(observed(source)).toBe(true);
});

it('reports parameter edits inside compiled class methods without snapshotting callers', () => {
  const out = compileModules({
    './main.ts': update,
    './store.ts': model.replace('this.state = next;', 'next.x++;'),
  }, { entries: ['./main.ts'] });
  expect(out['./main.ts']).not.toMatch(/observe(Mutation|Aliases)\(/);
  expect(out['./store.ts']).toContain('mutationTarget(next, "x"');
});

it('makes a plain call when every value the call is given is an alias', () => {
  const output = compileModules({
    './model.ts': `
      function bump(row) { row.n++; }
      export function bumpAll(list) { for (const row of list) bump(row); }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./model.ts']!;
  expect(output).toMatch(/for \(const row of list\) bump\(row\);/);
  expect(output).not.toMatch(/observe(Mutation|Compiled|Aliases)\(/);
});

it('does not report through an event listener\'s or a host ref callback\'s parameter', () => {
  const instrumented = (source: string) => compile(source).includes('mutationTarget(event') || /observe\w+\(\[\(\) => (event|node)\]/.test(compile(source));
  expect(instrumented(`
    function submit(event) { event.preventDefault(); event.handled = true; }
    export function App() { return <form onSubmit={submit}><button>go</button></form>; }`)).toBe(false);
  expect(instrumented(`
    export function App() {
      const submit = (event) => { event.preventDefault(); event.handled = true; };
      return <form onSubmit={submit}><button>go</button></form>;
    }`)).toBe(false);
  expect(instrumented(`
    export function App() {
      window.addEventListener('resize', (event) => { event.handled = true; });
      return <p>x</p>;
    }`)).toBe(false);
  expect(instrumented(`
    export function App() { return <input ref={(node) => node?.focus()} />; }`)).toBe(false);
  // Called by the program too, so the parameter can hold program state.
  expect(instrumented(`
    function submit(event) { event.handled = true; }
    export function App() { const fake = {}; submit(fake); return <form onSubmit={submit}>{fake.handled}</form>; }`)).toBe(true);
});

it('lets a known method run an inline compiled callback without observing the method', () => {
  const output = compile(app('const unknown = { touch(row) { row.n++; } };', 'rows.forEach((row) => unknown.touch(row));'));
  // The method is a plain call; the callback observes the foreign call it makes.
  expect(output).toMatch(/\{\s*rows\.forEach\(\(row\) =>/);
  expect(output).not.toContain('.finish(rows.forEach(');
  expect(output).toContain('observeAliases([row])');
});

it('reads a host constructor\'s arguments without observing it', () => {
  const output = compileModules({
    './model.ts': `export function make(count, entries) { return [new Array(count), new Map(entries)]; }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./model.ts']!;
  expect(output).not.toMatch(/observe(Mutation|Compiled|Aliases)\(/);
});

it('treats custom runtimePath and Window.focus as host/framework rather than foreign code', () => {
  const output = compileModules({
    './App.tsx': `
      import { headValue } from 'custom-native-runtime';
      export function App() {
        function bump() { window.focus(); }
        return <button onClick={bump}>{headValue('ok')}</button>;
      }
    `,
  }, { runtimePath: 'custom-native-runtime' })['./App.tsx']!;
  expect(output).not.toContain('callHanded');
  expect(output).not.toContain('touchedByForeign');
});

it('keeps temporary host constructions and options literals off touchable even in foreign programs', () => {
  const output = compileModules({
    './App.tsx': `
      import { external } from 'third-party-lib';
      export function format(time: number, tz: string) {
        return new Date(time).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric' });
      }
      export function App() {
        return <p>{format(Date.now(), 'UTC')}{external()}</p>;
      }
    `,
  }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  const fn = output.slice(output.indexOf('export function format'), output.indexOf('export function App'));
  // Receiver `new Date(time)` is not watched (receiver flag `false`; only `time` is checked),
  // and options literal `{ timeZone: tz, hour: 'numeric' }` uses negative index `-2` (values only).
  expect(fn).toContain('[-2], false');
  expect(fn).toContain('new Date(_MD.touchedByForeign(time))');
});
