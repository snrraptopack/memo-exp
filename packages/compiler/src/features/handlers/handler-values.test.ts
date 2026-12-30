/** An event attribute takes a function, not a change made as the component renders (`handler-values.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

/** Compile a component with `button` in it, which may use `open`, `count`, `ready` and `save`. */
function compile(button: string): void {
  compileModules({
    './App.tsx': `
      function Panel({ onToggle }) { return <button onClick={onToggle}>Panel</button>; }
      export function App() {
        let open = false, count = 0, ready = true, save;
        return <main>${button}<Panel onToggle={() => { open = !open; }} />{open}{count}</main>;
      }
    `,
  });
}

describe('an event attribute given a change', () => {
  it('is refused where the change is written, with the function to write instead', () => {
    expect(() => compile('<button onClick={open = !open}>Open</button>')).toThrow([
      'Why: The value of `onClick` is worked out as the component renders, so the change is made then, and not when the event happens. It can also make the component render again and again, which stops the page.',
      'Fix: Put it in a function.',
      '  Not like this: onClick={open = !open}',
      '  Like this:     onClick={() => { open = !open; }}',
      '',
      '[AW-C004] docs-next/reference/errors.md#aw-c004',
    ].join('\n'));
    expect(() => compile('<button onClick={open = !open}>Open</button>'))
      .toThrow('auwla: `onClick` is given a change, not a function to call later (./App.tsx:5:39)');
  });

  it('is refused in every form it is written in', () => {
    const changes = [
      'count++', '--count', 'count += 1', 'open = ready', '(open = true)', 'ready && (open = true)',
      'ready ? open = true : undefined', '(count = 1, open = true)', 'open = !open as boolean',
    ];
    for (const change of changes) {
      expect(() => compile(`<button onClick={${change}}>Open</button>`), change).toThrow('`onClick` is given a change');
    }
  });

  it('is refused for a component, which would call it later too', () => {
    expect(() => compile('<Panel onToggle={open = !open} />')).toThrow('`onToggle` is given a change');
  });

  it('leaves a function, and what may give one', () => {
    const handlers = [
      '() => open = !open', '() => { count++; }', 'save', 'ready ? save : undefined', 'ready && save',
      'save = () => { open = true; }', 'save ??= makeSave()',
    ];
    for (const handler of handlers) {
      expect(() => compile(`<button onClick={${handler}}>Open</button>`), handler).not.toThrow();
    }
  });
});
