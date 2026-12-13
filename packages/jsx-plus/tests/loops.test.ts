import { describe, expect, it } from 'bun:test';
import { SpanMap, SpanMapFeature } from 'typescript/ast';
import { compileModulesDetailed } from '@auwla/compiler';
import { auwlaSource, authoredOffset, JsxPlusError, normalize } from '../src';
import type { IfView } from '../src/model';
import { projectForChecking } from '../src/checking/project';

// Direct `for...of` children (spec G-FOR / S-FOR).

for (const [name, source, expected] of [
  ['one keyed element as the row',
    '<ul>for (const task of tasks) { <li key={task.id}>task.title</li> }</ul>',
    '<ul>{Array.from(tasks, (task) => <li key={task.id}>{task.title}</li>)}</ul>'],
  ['several children as a fragment row',
    '<dl>for (const term of terms) { <dt>term.name</dt> <dd>term.text</dd> }</dl>',
    '<dl>{Array.from(terms, (term) => <><dt>{term.name}</dt><dd>{term.text}</dd></>)}</dl>'],
  ['an expression-only body',
    '<p>for (const word of words) { word; " " }</p>',
    '<p>{Array.from(words, (word) => <>{word}{" "}</>)}</p>'],
  ['a destructuring binding',
    '<ol>for (const [index, task] of tasks.entries()) { <li>index + 1; ". "; task.title</li> }</ol>',
    '<ol>{Array.from(tasks.entries(), ([index, task]) => <li>{index + 1}{". "}{task.title}</li>)}</ol>'],
  ['an empty body',
    '<ul>for (const task of tasks) {}</ul>',
    '<ul>{Array.from(tasks, (task) => <></>)}</ul>'],
  ['a loop nested in a loop',
    '<table>for (const row of rows) { <tr>for (const cell of row) { <td>cell</td> }</tr> }</table>',
    '<table>{Array.from(rows, (row) => <tr>{Array.from(row, (cell) => <td>{cell}</td>)}</tr>)}</table>'],
  ['a conditional inside a loop',
    '<ul>for (const task of tasks) { if (task.done) { <li>task.title</li> } }</ul>',
    '<ul>{Array.from(tasks, (task) => (task.done)?<li>{task.title}</li>:null)}</ul>'],
  ['a conditional row with distinct keys and a local declaration',
    '<ul>for (const x of xs) { if (x.a) { const id = x.id; <A key={id} /> } else if (x.b) { <B key={x.id} /> } else { <C /> <D /> } }</ul>',
    '<ul>{Array.from(xs, (x) => (x.a)?(() => { const id = x.id; return <A key={id} />; })():(x.b)?<B key={x.id} />:<><C /><D /></>)}</ul>'],
  ['a nested conditional row with an authored fragment',
    '<ul>for (const x of xs) { if (x.a) { if (x.b) { <A key={x.id} /> } } else { <><B key={x.id} /></> } }</ul>',
    '<ul>{Array.from(xs, (x) => (x.a)?(x.b)?<A key={x.id} />:null:<><B key={x.id} /></>)}</ul>'],
  ['a loop inside a conditional',
    '<ul>if (ready) { for (const task of tasks) { <li>task</li> } }</ul>',
    '<ul>{(ready)?<>{Array.from(tasks, (task) => <li>{task}</li>)}</>:null}</ul>'],
  ['a loop after markup on the same line',
    '<ul><li>"first"</li> for (const task of tasks) { <li>task</li> } <li>"last"</li></ul>',
    '<ul><li>{"first"}</li>{Array.from(tasks, (task) => <li>{task}</li>)}<li>{"last"}</li></ul>'],
  // G-BOUNDARY rule 4 (r5): this used to report a misleading JPX1007.
  ['a conditional after markup on the same line',
    '<ul><li>"first"</li> if (ready) { <li>"ok"</li> }</ul>',
    '<ul><li>{"first"}</li>{(ready)?<><li>{"ok"}</li></>:null}</ul>'],
] as const) {
  it(`normalizes ${name}`, () => {
    const result = normalize(source);
    expect(result.code).toBe(expected);
    // Copied text stays exact even though the iterable now precedes the binding.
    for (const mapping of result.mappings) {
      expect(result.code.slice(...mapping.generated)).toBe(source.slice(...mapping.authored));
    }
  });
}

it('keeps the binding and iterable exactly mapped and the generated call unmapped', () => {
  const source = '<ul>for (const task of tasks) { <li>task</li> }</ul>';
  const result = normalize(source);
  const generatedCall = result.code.indexOf('Array.from');
  expect(authoredOffset(result.mappings, generatedCall)).toBeUndefined();
  expect(authoredOffset(result.mappings, result.code.indexOf('tasks'))).toBe(source.indexOf('tasks'));
  expect(authoredOffset(result.mappings, result.code.indexOf('(task)') + 1)).toBe(source.indexOf('task'));

  // TypeScript's own map agrees, so renaming `task` edits the authored binding.
  const projected = projectForChecking(source, './App.auwla');
  const map = new SpanMap(projected.mappings.map(([virtualStart, virtualLength, originalStart, originalLength, kind]) => ({
    virtualStart, virtualEnd: virtualStart + virtualLength, originalStart, originalEnd: originalStart + originalLength, kind,
  })));
  const binding = projected.text.indexOf('(task)') + 1;
  const mapped = map.virtualToOriginalSpanForFeature({ pos: binding, end: binding + 4 }, SpanMapFeature.Rename);
  expect(SpanMap.isExact(mapped.fidelity)).toBe(true);
  expect(mapped.range).toEqual({ pos: source.indexOf('task'), end: source.indexOf('task') + 4 });
});

for (const source of [
  '<ul>for (let task of tasks) { task }</ul>',
  '<ul>for (var task of tasks) { task }</ul>',
  '<ul>for (task of tasks) { task }</ul>',
  '<ul>for (const key in record) { key }</ul>',
  '<ul>for (let index = 0; index < 3; index++) { index }</ul>',
  '<ul>for await (const task of tasks) { task }</ul>',
]) {
  it(`reports JPX1010 at the for keyword in ${source}`, () => {
    const start = source.indexOf('for');
    expect(() => normalize(source)).toThrow(expect.objectContaining({ code: 'JPX1010', range: [start, start + 3] }));
  });
}

describe('a const in a block (G-DECLARE, S-DECLARE)', () => {
  it('runs before a loop row, which keeps its key', () => {
    const source = '<nav>for (const section of sections) { const current = section.path === path; '
      + '<a key={section.path} aria-current={current}>section.label</a> }</nav>';
    expect(normalize(source).code).toBe('<nav>{Array.from(sections, (section) => { const current = section.path === path; '
      + 'return <a key={section.path} aria-current={current}>{section.label}</a>; })}</nav>');
  });

  it('runs first even when written after markup, and ends at a line break', () => {
    const source = '<ul>for (const t of ts) {\n  <h3>t.a</h3>\n  const icon = <Icon kind={t.kind} />\n  const greeting = "Hi {t.b}"\n  icon greeting\n}</ul>';
    expect(normalize(source).code).toBe('<ul>{Array.from(ts, (t) => { const icon = <Icon kind={t.kind} />; '
      + 'const greeting = `Hi ${t.b}`; return <><h3>{t.a}</h3>{icon}{greeting}</>; })}</ul>');
  });

  // The compiler shows such a row through its compiled row list, as a row without one.
  it('compiles a row that declares a const as a row list', () => {
    const source = 'export function Cart() {\n  let items = [{ id: 1, price: 2, qty: 3 }];\n'
      + '  return <ul>for (const item of items) { const total = item.price * item.qty; <li key={item.id}>"{total}"</li> }</ul>;\n}\n';
    const output = compileModulesDetailed({ './Cart.auwla': source }, { languages: [auwlaSource] }).output['./Cart.auwla']!;
    expect(output).toContain('createRowList(');
    expect(output).toContain('total = item.price * item.qty;');
  });

  it('wraps only the if branch that declares one', () => {
    const source = '<p>if (user) { const { name } = user; "Hi {name}" } else if (guest) { "Guest" } else { const n = 0; n }</p>';
    expect(normalize(source).code).toBe('<p>{(user)?(() => { const { name } = user; return <>{`Hi ${name}`}</>; })()'
      + ':(guest)?<>{"Guest"}</>:(() => { const n = 0; return <>{n}</>; })()}</p>');
  });

  it('keeps the declaration in place in the view', () => {
    const source = '<p>if (a) { "x" const b = a.b; b }</p>';
    const block = (normalize(source).roots[0]!.children[0] as IfView).consequent;
    expect(block.children.map((child) => child.kind)).toEqual(['expression', 'declaration', 'expression']);
    const start = source.indexOf('const');
    expect(block.children[1]).toEqual({ kind: 'declaration', range: [start, start + 13], source: 'const b = a.b' });
  });

  it('refuses let, and says a value declared here is a const', () => {
    const source = '<ul>for (const t of ts) { let n = t; n }</ul>';
    expect(() => normalize(source)).toThrow(expect.objectContaining({
      code: 'JPX1015',
      range: [source.indexOf('let'), source.indexOf('; n')],
      explanation: expect.objectContaining({
        what: '`let n` is declared in markup, where a value is a `const`',
        fix: 'Use `const` for a value worked out from others. Declare state before the `return`.',
      }),
    }));
    expect(() => normalize('<ul>for (const t of ts) { var n = t; n }</ul>')).toThrow(expect.objectContaining({ code: 'JPX1015' }));
  });

  it('refuses a declaration directly in an element body', () => {
    expect(() => normalize('<p>const n = 1; n</p>')).toThrow(expect.objectContaining({
      code: 'JPX1015', range: [3, 14],
      explanation: expect.objectContaining({
        what: '`const n` is declared directly in markup',
        fix: 'Declare it before the `return`, or inside the `for` or `if` block that uses it.',
      }),
    }));
  });

  it('still refuses return, break and continue', () => {
    expect(() => normalize('<p>if (ready) { return }</p>')).toThrow(expect.objectContaining({
      code: 'JPX1015', explanation: expect.objectContaining({ what: '`return` is used in markup' }),
    }));
    expect(() => normalize('<ul>for (const task of tasks) { break }</ul>')).toThrow(expect.objectContaining({
      code: 'JPX1015', explanation: expect.objectContaining({ what: '`break` is used in markup' }),
    }));
    expect(() => normalize('<ul>for (const task of tasks) { const n = 1; continue }</ul>')).toThrow(expect.objectContaining({
      code: 'JPX1015', explanation: expect.objectContaining({ what: '`continue` is used in markup' }),
    }));
  });
});

it('rejects await in a loop body at its authored location', () => {
  // The body is a callback in the normalized program (S-FOR), so `await`
  // cannot keep its meaning there. Host validation reports it, not a crash.
  const source = 'export async function App() { return <ul>for (const id of ids) { <li>await load(id)</li> }</ul>; }';
  let caught: unknown;
  try {
    normalize(source);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(JsxPlusError);
  const range = (caught as JsxPlusError).range;
  expect(range[0]).toBeGreaterThanOrEqual(source.indexOf('await'));
  expect(range[0]).toBeLessThan(source.indexOf('load'));
});
