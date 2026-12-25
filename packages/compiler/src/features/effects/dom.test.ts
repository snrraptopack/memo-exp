/** Emission invariants for the lifecycle path, independent of DOM comparison. */
import { expect, it } from 'bun:test';
import { parse } from 'yuku';
import { findAll } from '../../core/syntax';
import { compileModules } from '../../pipeline';

it('registers the generated site disposer separately from authored cleanup', () => {
  const output = compileModules({ './App.tsx': `
    export function App({ data }) {
      $cleanup(() => console.log('leave'));
      return <li>{data.id}</li>;
    }
  ` })['./App.tsx']!;
  expect(output).toMatch(/\bownedCleanup\(/);
  expect(output).toMatch(/\bcleanupSites\(/);
});

it('emits valid JavaScript for effects, async cleanup and refs without exception wrappers', () => {
  const output = compileModules({ './App.tsx': `
    function install(callback) { $effect(callback); }
    export function App() {
      let show = true;
      let node;
      let count = 0;
      $cleanup(() => console.log('leave'));
      if (show) install(async () => { const value = count; await Promise.resolve(); return () => console.log(value); });
      return <main><div ref={node} /><p>{count}</p><button onClick={() => count++}>next</button></main>;
    }
  ` })['./App.tsx']!;
  const parsed = parse(output, { lang: 'js', sourceType: 'module' });
  expect(parsed.diagnostics).toEqual([]);
  expect(findAll(parsed.program, ['TryStatement', 'JSXElement', 'JSXFragment'])).toHaveLength(0);
  expect(output).toContain('.ownedEffect(');
  expect(output).toContain('.ownedCleanup(');
  expect(output).toContain('.assignRef(');
  expect(output).toContain('.ownCleanup(');
});

it('leaves shadowed lifecycle functions with ordinary call semantics', () => {
  const output = compileModules({ './App.tsx': `
    const $effect = callback => callback();
    const $cleanup = callback => callback();
    export function App() { $effect(() => {}); $cleanup(() => {}); return <p />; }
  ` })['./App.tsx']!;
  expect(output).not.toContain('.ownedEffect(');
  expect(output).not.toContain('.ownedCleanup(');
});

it('tracks reactive locals and keeps raw source handles in ownedSourceEffect inputs without wrapping setTimeout as a source builder', () => {
  const output = compileModules({
    './fn.ts': `import { createPageSource as __aw_source } from '@auwla/data/internal';
      export function findStore(q: string) { return __aw_source('/_fn/find', { q }); }`,
    './App.tsx': `
      import { findStore } from './fn';
      const LOOKUP_DELAY_MS = 220;
      export function App() {
        let query = '';
        let settledQuery = '';
        const match = findStore(settledQuery);
        $effect(() => {
          const next = query;
          const timer = setTimeout(() => { settledQuery = next; }, LOOKUP_DELAY_MS);
          return () => clearTimeout(timer);
        });
        $effect(() => {
          console.log(match);
        });
        return <main>
          <input value={query} onInput={(e) => { query = e.currentTarget.value; }} />
          <p>{match}</p>
        </main>;
      }
    `,
  })['./App.tsx']!;

  // Timer inside $effect runs outside render scopes and must not be wrapped in recordSourceBuilder.
  expect(output).toMatch(/const timer = setTimeout\(/);
  expect(output).not.toMatch(/recordSourceBuilder\([^)]*setTimeout/);

  // Reactive `query` in ownedSourceEffect's input list must be tracked via trackRead (not unwrapped
  // via readSourceValue), and `match` must stay a raw source handle inside readInputs().
  const inputReaders = [...output.matchAll(/ownedSourceEffect\([\s\S]*?,\s*\(\) => \[([^\]]*)\],\s*_id\)/g)].map((m) => m[1]!);
  expect(inputReaders).toHaveLength(2);
  expect(inputReaders[0]).toMatch(/trackRead\([^,]+,\s*query\b/);
  expect(inputReaders[0]).not.toContain('readSourceValue');
  expect(inputReaders[1]).toMatch(/trackRead\([^,]+,\s*match\b/);
  expect(inputReaders[1]).not.toContain('readSourceValue');
});
