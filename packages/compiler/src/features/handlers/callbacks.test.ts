/**
 * Callback boundaries (`callbacks.ts`) composed with other features' rewrites of the same body.
 * Behaviour of the boundaries themselves is in `tests/scheduling.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

describe('a handed-out callback keeps what other features put in its body', () => {
  it('declares the source readiness records it uses', () => {
    // A callback given to unknown code that builds a value from a source: readiness declares
    // per-call records at the top of its body, and the boundary instrumentation used to replace
    // that body with the authored one, so the records were used but never declared.
    const output = compileModules({
      './App.tsx': `
        import { $fetch } from '@auwla/data';
        import { register, wrap } from 'lib';
        register({ prepare: wrap(async (state, read) => {
          const result = await read($fetch('/api/items'));
          state.items = result.map((item) => item.name);
          return state;
        }) });
        export function App() { return <p>x</p>; }`,
    })['./App.tsx']!;

    // Each name's first appearance is its declaration.
    for (const name of ['_sourceStep', '_sourceBinding']) {
      const declared = output.indexOf(`const ${name} =`);
      expect(declared).toBeGreaterThan(-1);
      expect(output.indexOf(name)).toBe(declared + 'const '.length);
    }
    // Foreign code calls it, so the boundary also takes what that code passes (`foreign-values.ts`).
    expect(output).toContain('enterForeignCallback(state, read)');
  });

  it('skips redundant callback boundaries for local named intrinsic element handlers while keeping them when passed elsewhere', () => {
    const output = compileModules({
      './App.tsx': `
        function Child({ onDone }) { return <button onClick={onDone}>child</button>; }
        export function App() {
          let count = 0;
          const inc = () => { count++; };
          const passedToChild = () => { count++; };
          const passedToTimer = () => { count++; };
          setTimeout(passedToTimer, 10);
          return <main>
            <button onClick={inc}>{count}</button>
            <Child onDone={passedToChild} />
          </main>;
        }`,
    })['./App.tsx']!;

    const bodyOf = (name: string) => output.match(new RegExp(`(?:const|let) ${name} = \\(\\) => \\{[\\s\\S]*?\\};`))?.[0] ?? '';
    expect(bodyOf('inc').length).toBeGreaterThan(0);
    expect(bodyOf('inc')).not.toContain('enterCallback');
    expect(bodyOf('passedToChild')).toContain('enterCallback');
    expect(bodyOf('passedToTimer')).toContain('enterCallback');
  });
});
