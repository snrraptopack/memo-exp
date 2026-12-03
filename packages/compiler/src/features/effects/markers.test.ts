/** `$effect` and `$cleanup` are called directly or refused (`markers.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

function compile(source: string): void {
  compileModules({ './App.tsx': source });
}

describe('lifecycle markers are called directly', () => {
  it('refuses $effect stored in a variable, with what to write instead', () => {
    expect(() => compile(`
      export function App() { let n = 0; const run = $effect; run(() => { n; }); return <p>{n}</p>; }
    `)).toThrow([
      'auwla: `$effect` is used here as a value instead of being called (./App.tsx:2:54)',
      '',
      '  2 | export function App() { let n = 0; const run = $effect; run(() => { n; }); return <p>{n}</p>; }',
      '    |                                                ^',
      '',
      'Why: The compiler replaces each `$effect(…)` call with its own code, so there is no `$effect` function to pass around or call later.',
      'Fix: Call `$effect` directly where the effect is declared, with a function.',
      '  Not like this:',
      '    const run = $effect;',
      '    run(() => save(draft));',
      '  Like this:     $effect(() => save(draft));',
      '',
      '[AW-E001] docs-next/reference/errors.md#aw-e001',
    ].join('\n'));
  });

  it('refuses $cleanup passed along or inspected', () => {
    expect(() => compile(`
      function later(register) { register(() => {}); }
      export function App() { later($cleanup); return <p/>; }
    `)).toThrow('auwla: `$cleanup` is used here as a value instead of being called (./App.tsx:3:37)');
    expect(() => compile(`
      export function App() { return <p>{typeof $cleanup}</p>; }
    `)).toThrow('Fix: Call `$cleanup` directly where the cleanup is declared, with a function.');
  });

  it('accepts direct calls, in a component and in a helper', () => {
    expect(() => compile(`
      function useTimer() { const id = setInterval(() => {}, 1000); $cleanup(() => clearInterval(id)); }
      export function App() { let n = 0; $effect(() => { n; }); useTimer(); return <p>{n}</p>; }
    `)).not.toThrow();
  });

  it('leaves a module its own function named $effect', () => {
    expect(() => compile(`
      function $effect(callback) { return callback; }
      export function App() { const run = $effect; run(() => {}); return <p/>; }
    `)).not.toThrow();
  });
});
