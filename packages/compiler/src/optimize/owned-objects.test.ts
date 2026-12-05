/** Which stores `owned-objects.ts` lets skip the alias walk, read from the emitted module. */
import { expect, it } from 'bun:test';
import { compileModules } from '../pipeline';

function storeIn(declaration: string, uses = ''): string {
  return compileModules({
    './App.tsx': `
      ${declaration}
      ${uses}
      export function App() {
        return <main><p>{store.state}</p><button onClick={() => { store.state = store.state + 1; }}>go</button></main>;
      }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
}

const owned = (declaration: string, uses = '') => storeIn(declaration, uses).includes('ownedTarget(');

it('owns a literal reached only through member accesses of its name', () => {
  expect(owned('const store = { state: 0 };')).toBe(true);
  expect(owned('let store = { state: 0, items: [], nested: { a: 1 } };')).toBe(true);
  expect(owned('const store = { state: 0 };', 'function bump() { store.state++; delete store.extra; return store.items?.length; }')).toBe(true);
});

it('does not own an object its name hands out', () => {
  expect(owned('const store = { state: 0 };', 'console.log(store);')).toBe(false);
  expect(owned('const store = { state: 0 };', 'const other = store;')).toBe(false);
  expect(owned('const store = { state: 0 };', 'const list = [store];')).toBe(false);
  expect(owned('const store = { state: 0 };', 'function get() { return store; }')).toBe(false);
  expect(owned('const store = { state: 0, bump() { this.state++; } };', 'store.bump();')).toBe(false);
  expect(owned('const store = { state: 0, run: () => 1 };', 'store.run();')).toBe(false);
  expect(owned('export const store = { state: 0 };')).toBe(false);
  expect(owned('const store = { state: 0 };', 'export { store };')).toBe(false);
  expect(owned('let store = { state: 0 };', 'function reset() { store = { state: 0 }; }')).toBe(false);
  expect(owned('const store = makeStore();', 'function makeStore() { return { state: 0 }; }')).toBe(false);
  expect(owned('const store = { get state() { return 0; }, set state(v) {} };')).toBe(false);
  expect(owned('const store = { state: 0 };', 'eval("1");')).toBe(false);
});

it('skips the walk only for a store directly into the owned object', () => {
  const output = compileModules({
    './App.tsx': `
      const store = { state: { count: 0 } };
      export function App() {
        return <main><p>{store.state.count}</p>
          <button id="deep" onClick={() => { store.state.count++; }}>deep</button>
          <button id="swap" onClick={() => { store.state = { count: 0 }; }}>swap</button></main>;
      }`,
  }, { runtimePath: '@auwla/runtime/testing' })['./App.tsx']!;
  // `store.state.count++` edits the object `store.state` holds, which other names may reach.
  expect(output).toMatch(/mutationTarget\([^;]*"count"/);
  expect(output).toMatch(/ownedTarget\([^;]*"state"/);
});

it('leaves the general path alone when optimizations are off', () => {
  const output = compileModules({
    './App.tsx': `
      const store = { state: 0 };
      export function App() { return <button onClick={() => { store.state++; }}>{store.state}</button>; }`,
  }, { runtimePath: '@auwla/runtime/testing', optimize: false })['./App.tsx']!;
  expect(output).not.toContain('ownedTarget(');
});
