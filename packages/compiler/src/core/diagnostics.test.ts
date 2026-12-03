import { describe, expect, test } from 'bun:test';
import { codeFrame, CompileError, compilerBug, formatWarning, warningAt, type Explanation } from './diagnostics';

const EFFECT: Explanation = {
  what: '`$effect` is used here as a value instead of being called',
  why: 'The compiler replaces each `$effect(…)` call with its own code, so there is no `$effect` function to pass around or call later.',
  fix: 'Call `$effect` directly where the effect is declared, with a function.',
  example: { before: 'const run = $effect;\nrun(() => save(draft));', after: '$effect(() => save(draft));' },
  code: 'AW-E001',
};

const SOURCE = 'export function App() {\n  const run = $effect;\n  return <p />;\n}\n';

describe('a compile error', () => {
  test('says what, where with the line quoted, why, how to fix, and its code, in that order', () => {
    const error = CompileError.at(EFFECT, './App.tsx', SOURCE, SOURCE.indexOf('$effect;'), '$effect'.length);
    expect(error.message).toBe([
      'auwla: `$effect` is used here as a value instead of being called (./App.tsx:2:15)',
      '',
      '  2 | const run = $effect;',
      '    |             ^^^^^^^',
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

  test('keeps what an editor shows apart: the reason without the place, the code, and the quoted line', () => {
    const error = CompileError.at(EFFECT, './App.tsx', SOURCE, SOURCE.indexOf('$effect;'));
    expect(error.reason).toBe([
      '`$effect` is used here as a value instead of being called.',
      'Why: The compiler replaces each `$effect(…)` call with its own code, so there is no `$effect` function to pass around or call later.',
      'Fix: Call `$effect` directly where the effect is declared, with a function.',
      '  Not like this:',
      '    const run = $effect;',
      '    run(() => save(draft));',
      '  Like this:     $effect(() => save(draft));',
    ].join('\n'));
    expect(error.code).toBe('AW-E001');
    expect(error.frame).toBe('  2 | const run = $effect;\n    |             ^');
    expect([error.line, error.column]).toEqual([2, 15]);
  });

  test('names only the file when no place in it is known', () => {
    const { example: _, ...plain } = EFFECT;
    const error = new CompileError(plain, './server/_middleware.ts');
    expect(error.message.split('\n')[0]).toBe('auwla: `$effect` is used here as a value instead of being called (./server/_middleware.ts)');
    expect(error.frame).toBeUndefined();
  });

  test('a compiler bug asks to be reported', () => {
    const error = new CompileError(compilerBug('this JSX was left uncompiled'), './App.tsx', 1, 1, 'const a = <b />;');
    expect(error.message).toContain('auwla: The compiler got this code wrong: this JSX was left uncompiled (./App.tsx:1:1)');
    expect(error.message).toContain('Why: Your code is fine; this is a bug in Auwla.');
    expect(error.message).toContain('Fix: Please report it');
    expect(error.code).toBe('AW-B001');
  });
});

describe('a warning', () => {
  test('is laid out as an error is, marked as a warning', () => {
    const warning = warningAt(EFFECT, './App.tsx', SOURCE, SOURCE.indexOf('$effect;'));
    expect(formatWarning(warning).split('\n').slice(0, 4)).toEqual([
      'auwla: warning: `$effect` is used here as a value instead of being called (./App.tsx:2:15)',
      '',
      '  2 | const run = $effect;',
      '    |             ^',
    ]);
    expect(warning.message).toStartWith('`$effect` is used here as a value instead of being called.\nWhy: ');
  });
});

describe('the quoted line', () => {
  test('leaves out the indentation, and keeps other tabs under the line so the marker lines up', () => {
    expect(codeFrame('\t\tconst a = b;', 1, 9, 5)).toBe('  1 | const a = b;\n    |       ^^^^^');
    expect(codeFrame('a\tb = c;', 1, 3, 1)).toBe('  1 | a\tb = c;\n    |  \t^');
  });

  test('widens the gutter for the line number', () => {
    const source = `${'\n'.repeat(119)}  oops();`;
    expect(codeFrame(source, 120, 3, 4)).toBe('  120 | oops();\n      | ^^^^');
  });

  test('cuts a long line around the column', () => {
    const line = `${'a'.repeat(150)}MARK${'b'.repeat(150)}`;
    const frame = codeFrame(line, 1, 151, 4)!;
    const [quoted, marker] = frame.split('\n');
    expect(quoted).toContain('…');
    expect(quoted!.indexOf('MARK')).toBe(marker!.indexOf('^^^^'));
  });

  test('marks at least one character, and no further than the line', () => {
    expect(codeFrame('ab', 1, 2, 0)).toBe('  1 | ab\n    |  ^');
    expect(codeFrame('ab', 1, 2, 10)).toBe('  1 | ab\n    |  ^');
  });

  test('is left out for a line the text does not have', () => {
    expect(codeFrame('one line', 3, 1, 1)).toBeUndefined();
  });
});
