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
  expect(output).not.toContain('observeMutation(');
});

it('keeps the snapshot for a callee it cannot vouch for', () => {
  const observed = (helpers: string, call: string) => compile(app(helpers, call)).includes('observeMutation(');
  expect(observed('async function bump(row) { row.n++; }', 'bump(rows[0]);')).toBe(true);
  expect(observed('function* bump(row) { row.n++; }', 'bump(rows[0]).next();')).toBe(true);
  expect(observed('function bump() { arguments[0].n++; }', 'bump(rows[0]);')).toBe(true);
  expect(observed('let bump = (row) => { row.n++; }; bump = window.other;', 'bump(rows[0]);')).toBe(true);
  expect(observed('const tools = { bump(row) { row.n++; } };', 'tools.bump(rows[0]);')).toBe(true);
});

it('makes a plain call when every value the call is given is an alias', () => {
  const output = compileModules({
    './model.ts': `
      function bump(row) { row.n++; }
      export function bumpAll(list) { for (const row of list) bump(row); }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./model.ts']!;
  expect(output).toMatch(/for \(const row of list\) bump\(row\);/);
  expect(output).not.toMatch(/observe(Mutation|Compiled)\(/);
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
  expect(output).toContain('observeMutation([() => row]');
});

it('reads a host constructor\'s arguments without observing it', () => {
  const output = compileModules({
    './model.ts': `export function make(count, entries) { return [new Array(count), new Map(entries)]; }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./model.ts']!;
  expect(output).not.toMatch(/observe(Mutation|Compiled)\(/);
});
