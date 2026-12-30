/**
 * Which names a guard asks for (`fold-inputs.ts`). What the page then shows is in `tests/cases/sources.conditions.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

function compiled(before: string, shown: string): string {
  return compileModules({ './App.tsx': `
    import { $fetch } from '@auwla/data';
    export function App() {
      const a = $fetch('/a');
      const b = $fetch('/b');
      const c = $fetch('/c');
      let n = 0;
      ${before}
      return <p onClick={() => n++}>{${shown}}</p>;
    }
  ` })['./App.tsx']!;
}

/** The list of the last guard made by `call`, without the names of the runtime. */
function listOf(code: string, call: string): string {
  const start = code.indexOf('() => ', code.lastIndexOf(`${call}(`)) + '() => '.length;
  let depth = 0;
  let end = start;
  for (; depth > 0 || code[end] !== ','; end++) {
    if ('([{'.includes(code[end]!)) depth++;
    if (')]}'.includes(code[end]!)) depth--;
  }
  return code.slice(start, end)
    .replaceAll('_data.', '')
    // A test is written once more in the guarded code, which takes its value from here.
    .replace(/sourceChoice\(_sourceChoices\w*, \d+, \(\) => (.*?)\)(?=, (?:\(\) =>|\[|inputs))/g, '$1');
}

/** What the guard of an expression asks for. */
const asks = (shown: string) => listOf(compiled('', shown), 'whenSourceInputs');
/** What the guard of a statement asks for. */
const asksToRun = (statement: string) => listOf(compiled(`let text = ''; ${statement}`, 'text'), 'runSourceBuilder');

describe('what a guard asks for', () => {
  it('asks once for what a test and a side read, with no choice to make', () => {
    expect(asks("a.ok ? a.name : 'x'")).toBe('[a]');
    expect(asks('a.ok && a.name')).toBe('[a]');
    expect(asks('n ? a.name : a.title')).toBe('[a]');
    expect(asks("(a.ok ? 'y' : 'x') + a.name")).toBe('[a]');
  });

  it("asks in the test's own list for what is also listed beside the condition", () => {
    expect(asks("(a.ok ? b.name : 'x') + a.name"))
      .toBe('[a, ...sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok, () => [b], () => [])]');
    expect(asks("(n ? (a.ok ? b.name : 'x') : 'y') + a.name")).toContain('sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok');
    expect(asks("((a.ok ? b.ok : c.ok) ? c.name : 'x') + a.name")).toContain('sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok');
    expect(asksToRun("if (n < 5) { text = a.name; switch (a.ok) { case true: text += b.name; } }"))
      .toContain('sourceSwitchInputs(() => [a], () => readSourceValue(a).ok');
  });

  it('leaves out of a side what is listed beside the condition or read by its test', () => {
    expect(asks('(a.ok ? a.name + b.name : c.name) + c.title'))
      .toBe('[c, ...sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok, () => [b], () => [])]');
  });

  it('leaves out of a test what a test before it has waited for', () => {
    expect(asks("a.ok ? (a.big ? b.name : 'x') : c.name")).toBe('sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok, '
      + '() => sourceBranchInputs("?", () => [], () => readSourceValue(a).big, () => [b], () => []), () => [c])');

    const cases = asksToRun('switch (n) { case a.one: text = b.name; break; case a.two: text = c.name; }');
    expect(cases).toContain('{ test: () => readSourceValue(a).one, inputs: () => [a], body: () => [b], ends: true }');
    expect(cases).toContain('{ test: () => readSourceValue(a).two, inputs: () => [], body: () => [c], ends: false }');
  });

  it("asks once for what two statements of a case read, and not for what the case's test reads", () => {
    expect(asksToRun('switch (n) { case 1: text = c.name; case b.ok: text += a.name; text += a.title; }'))
      .toContain('{ test: () => readSourceValue(b).ok, inputs: () => [b], body: () => [a], ends: false }');
  });

  it('asks again for a name that the code gives another value', () => {
    const list = asksToRun('let one = a; if (one.ok) { one = b; if (one.ok) text = one.name + c.name; }');
    expect(list.match(/sourceBranchInputs\("\?", \(\) => \[sourceBindingInput\(one, /g)).toHaveLength(2);
  });

  it('gives the list of a single condition as it is', () => {
    expect(asks("a.ok ? b.name : 'x'")).toBe('sourceBranchInputs("?", () => [a], () => readSourceValue(a).ok, () => [b], () => [])');
  });
});
