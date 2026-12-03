/** `$snapshot(value)` initializes a declaration, and its reads are no input (`snapshot.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

function compile(source: string): string {
  return compileModules({ './App.tsx': source })['./App.tsx']!;
}

describe('$snapshot is a declaration initializer', () => {
  it('refuses $snapshot inside markup, where nothing keeps the value', () => {
    expect(() => compile(`export function App() { let n = 0; return <p>{$snapshot(n)}</p>; }`)).toThrow([
      'auwla: `$snapshot(…)` is called inside an expression (./App.tsx:1:47)',
      '',
      '  1 | export function App() { let n = 0; return <p>{$snapshot(n)}</p>; }',
      '    |                                               ^',
      '',
      'Why: The value it takes once is kept in the constant it initializes; inside a larger expression there is nowhere to keep it.',
      'Fix: Declare the snapshot as a constant of its own, then use the constant.',
      '  Not like this: send($snapshot(draft));',
      '  Like this:',
      '    const saved = $snapshot(draft);',
      '    send(saved);',
      '',
      '[AW-E002] docs-next/reference/errors.md#aw-e002',
    ].join('\n'));
  });

  it('refuses $snapshot inside a larger initializer', () => {
    expect(() => compile(`export function App() { let n = 0; const x = $snapshot(n) + 1; return <p>{x}</p>; }`))
      .toThrow('auwla: `$snapshot(…)` is called inside an expression (./App.tsx:1:46)');
  });

  it('refuses $snapshot as a value', () => {
    expect(() => compile(`export function App() { const take = $snapshot; return <p/>; }`))
      .toThrow('auwla: `$snapshot` is used here as a value instead of being called (./App.tsx:1:38)');
  });

  it('refuses $snapshot with no value, two values or a spread', () => {
    const cases = [
      ['', '`$snapshot()` is called with no value'],
      ['a, b', '`$snapshot(…)` is called with more than one value'],
      ['...list', '`$snapshot(…)` is given a spread (`...`) instead of one value'],
    ] as const;
    for (const [args, what] of cases) {
      expect(() => compile(`export function App() { const a = 1, b = 2, list = [a]; const x = $snapshot(${args}); return <p>{x}</p>; }`))
        .toThrow(`auwla: ${what} (./App.tsx:1:67)`);
    }
    expect(() => compile(`export function App() { const x = $snapshot(); return <p>{x}</p>; }`))
      .toThrow('Fix: Pass one value. For several, take a snapshot of each.');
  });

  it('reports the error at the call, in authored coordinates', () => {
    expect(() => compile(`export function App() {\n  let n = 0;\n  return <p>{$snapshot(n)}</p>;\n}`))
      .toThrow('./App.tsx:3:14');
  });
});

describe('$snapshot takes a value once', () => {
  it('reads its value untracked, and the binding follows nothing', () => {
    const code = compile(`
      export function App() { let count = 1; const initial = $snapshot(count); return <button onClick={() => count++}>{initial}</button>; }
    `);
    expect(code).toContain('const initial = _MD.untracked(() => count);');
    expect(code).not.toContain('$snapshot');
  });

  it('is an ordinary call in a module with its own $snapshot', () => {
    const code = compile(`
      function $snapshot(value) { return value; }
      export function App() { let n = 0; const x = $snapshot(n); return <button onClick={() => n++}>{x}</button>; }
    `);
    expect(code).toContain('$snapshot(n)');
    expect(code).not.toContain('untracked(() => n)');
  });

  it('works in a module with nothing else to compile', () => {
    const code = compileModules({
      './main.ts': `import { first } from './first'; console.log(first);`,
      './first.ts': `const start = Date.now(); export const first = $snapshot(start);`,
    })['./first.ts']!;
    expect(code).toContain('untracked(() => start)');
    expect(code).toContain('import * as');
  });
});
