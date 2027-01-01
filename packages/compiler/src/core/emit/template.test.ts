/**
 * A component's returned roots (`template.ts`, `whole`). `components.test.ts` compares the DOM
 * with the reference: "several roots: values at the roots grow and shrink in place".
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const compile = (source: string) => compileModules({ './App.tsx': source })['./App.tsx']!;

describe("a component's roots", () => {
  it('returns the clone of several roots, with no fragment per value', () => {
    const code = compile(`
      export function List({ items, more }) { return <>{items}<p>mid</p>{more && <b>more</b>}</>; }`);
    // The clone already holds every root; what a value expands into stays beside its text.
    expect(code).not.toContain('createDocumentFragment');
    expect(code).toMatch(/return _clone\d*;/);
  });

  it('keeps the fragment of a root value that is the only root', () => {
    // Its value can expand into several nodes, and the caller inserts the whole range.
    const code = compile(`export function One({ items }) { return <>{items}</>; }`);
    expect(code).toContain('createDocumentFragment');
    expect(code).toMatch(/return _valueRoot\d*;/);
  });
});

/**
 * A server program's templates are views (`emitViewNodes`, `wiki/compiler/server-html.md`). Every case renders
 * both ways in `tests/delivery/views.test.ts`; these check what the program holds.
 */
describe('a server view', () => {
  const server = (source: string) => compileModules({ './App.tsx': source }, { routedEnvironment: 'server' })['./App.tsx']!;

  it('writes a text into its hole, with no node and no walk to one', () => {
    const code = server(`export function App() { let n = 1; return <p onClick={() => n++}>a {n} b</p>; }`);
    expect(code).toContain('_MD.cloneView(');
    expect(code).not.toContain('cloneTemplate');
    expect(code).not.toMatch(/firstChild|nextSibling/);
    // The text hole is written, and its anchor is never made.
    expect(code).toMatch(/_view\.t\(\d+, /);
    expect(code).not.toMatch(/_view\.a\(/);
  });

  it('gives an element with sites a record, and a region a record in its hole', () => {
    const code = server(`export function App() { let on = false; return <main><button class={on ? 'on' : ''} onClick={() => on = !on}>go</button>{on && <i>on</i>}</main>; }`);
    expect(code).toMatch(/createViewTemplate\(\[.*\], \[\d+\]\)/);
    expect(code).toMatch(/const _button\d* = _view\.e\(\d+\);/);
    // The conditional prints from its hole (`viewCond`); no anchor node is made.
    expect(code).toMatch(/_MD\.viewCond\(_view, \d+, /);
    expect(code).not.toMatch(/_view\.a\(/);
  });

  it('counts the fragment the browser program makes for a root region', () => {
    // The browser's `createDocumentFragment` is a numbered creation; the view takes its number.
    const code = server(`export function App() { let on = false; return <>{on && <i>on</i>}</>; }`);
    expect(code).not.toContain('createDocumentFragment');
    expect(code).toMatch(/createViewTemplate\(\[null\], \[\], 1\)/);
  });

  it('notes no site in a dev server build, so no text asks for a node', () => {
    // The devtools read a browser's nodes; a dev server's build noted each site on its anchor,
    // the one use of `a(k)` left (2026-12-12).
    const code = compileModules({ './App.tsx': `export function App() { let n = 1; return <p onClick={() => n++}>a {n} b</p>; }` },
      { routedEnvironment: 'server', hot: true })['./App.tsx']!;
    expect(code).not.toContain('noteSite');
    expect(code).not.toMatch(/_view\.a\(/);
  });

  it("prints a stateless stored value from its values, with the mount's writes", () => {
    // `emitPrintedFill`: the checked sites skip the key; a record is written by its setter, a text
    // as text.
    const code = server(`export function App({ id, label, on }) {
      const item = <li key={id} class={on ? 'on' : ''} title={label}>{label}</li>;
      return <ul>{item}</ul>;
    }`);
    expect(code).toMatch(/print: \{ template: _template\d*, values: \[1, 2, 3\], fill\(/);
    expect(code).toMatch(/_MD\.setClassAttribute\(_record\d*, _value\d+\);/);
    expect(code).toMatch(/_MD\.setAttributeValue\(_record\d*, "title", _value\d+\);/);
    expect(code).toMatch(/_view\d+\.t\(\d+, _MD\.textValue\(_value\d+\)\);\s+\}, cuts: \[0, 1\], write\(/);
    // The writer (`emitPrintedWriter`): the same setters on a fresh record, the text site's raw value
    // to the server's `text`, and one expression of the constant HTML between the cuts.
    expect(code).toMatch(/const (_record\d+) = _element\d*\(0\);\s+_MD\.setClassAttribute\(\1, _value\d+\);/);
    expect(code).toMatch(/return `\$\{_record\d+\.openTag\(_markers\d*\)\}\$\{(_statics\d*)\[1\]\}\$\{_text\d*\(_values\d+\[_o\d* \+ 3\]\)\}\$\{\1\[2\]\}`;/);
    // The browser's build has no such field.
    expect(compile(`export function App({ label }) { const item = <li>{label}</li>; return <ul>{item}</ul>; }`)).not.toContain('print:');
  });

  it('prints through the view a row whose HTML the writer cannot give', () => {
    // Several roots, an element written with its own rules, a property that can set children: a
    // fill, and no writer.
    for (const item of [
      '<><b>{label}</b><i /></>',
      '<li><select value={label}><option>a</option></select></li>',
      '<li innerHTML={label} />',
      '<li><input value={label} /></li>',
    ]) {
      const code = server(`export function App({ label }) { const item = ${item}; return <ul>{item}</ul>; }`);
      expect(code).toContain('print: {');
      expect(code).not.toContain(', cuts: ');
    }
  });

  it('mounts a stored value that needs more than its values: a listener, a ref', () => {
    for (const item of [
      '<li onClick={() => label}>{label}</li>',
      '<li ref={(node) => node}>{label}</li>',
    ]) {
      const code = server(`export function App({ label }) { const item = ${item}; return <ul>{item}</ul>; }`);
      expect(code).toContain('_renderProgram');
      expect(code).not.toContain('print: {');
    }
  });

  it('returns an empty view for a component that renders nothing', () => {
    // The browser returns an empty fragment, one numbered creation; the view takes its number and
    // prints nothing, so the server makes no string node for it.
    const code = server(`export function Nothing() { return <></>; }`);
    expect(code).toContain('return _MD.emptyView();');
    expect(code).not.toContain('createDocumentFragment');
  });

  it('uses classTag for class-only printed elements and omits watchShown on the server', () => {
    const rowCode = server(`
      import { rows, selected } from 'external-data';
      export function App() {
        return <table><tbody>{rows.map((row) => <tr key={row.id} class={row.id === selected ? 'danger' : ''}><td>{row.label}</td></tr>)}</tbody></table>;
      }
    `);
    expect(rowCode).not.toContain('watchShown');
    expect(rowCode).toMatch(/write\(_values\d*, _statics\d*, _text\d*, _element\d*, _markers\d*, (_classTag\d*), (_o\d*) = 0\)/);
    expect(rowCode).toMatch(/return `\$\{_classTag\d*\(0, _values\d+\[_o\d* \+ 1\], 1\)\}\$\{_text\d*\(_values\d+\[_o\d* \+ 2\]\)\}\$\{_statics\d*\[2\]\}`;/);
    expect(rowCode).not.toMatch(/write\([^)]*\)\s*\{[^}]*setClassAttribute/);
    expect(rowCode).toMatch(/_MD\.createPrintedList\(rows, false, _renderProgram\d*, 3, 0, \(_buf\d*, (_o\d*), row\) => \{/);

    // Static attributes, multiple dynamic attributes, or <form> keep element records.
    for (const item of [
      '<li data-static="1" class={on ? "on" : ""}>{label}</li>',
      '<li class={on ? "on" : ""} title={label}>{label}</li>',
      '<form class={on ? "on" : ""}>{label}</form>',
    ]) {
      const kept = server(`export function App({ on, label }) { const item = ${item}; return <div>{item}</div>; }`);
      expect(kept).toMatch(/write\(_values\d*, _statics\d*, _text\d*, _element\d*, _markers\d*, _classTag\d*, _o\d* = 0\)/);
      expect(kept).toContain('_element');
    }
  });

  it('emits createPrintedList on the server for map and Array.from with printable rows, and keeps browser builds untouched', () => {
    const mapped = server(`
      import { rows, selected } from 'external-data';
      export function App() {
        return <ul>{rows.map((row, index) => <li><span>{index}</span><span>{row.id === selected ? row.label : ''}</span></li>)}</ul>;
      }
    `);
    expect(mapped).toMatch(/_MD\.createPrintedList\(rows, false, _renderProgram\d*, 2, null, \(_buf\d*, (_o\d*), row, index\) => \{\s*_buf\d*\[\1\] = index;\s*_buf\d*\[\1 \+ 1\] = row\.id === selected \? row\.label : '';\s*\}\)/);

    const from = server(`
      import { rows, selected } from 'external-data';
      export function App() {
        return <table><tbody>{Array.from(rows, (row) => <tr key={row.id} class={row.id === selected ? 'on' : ''}><td>{row.id}</td><td>{row.label}</td></tr>)}</tbody></table>;
      }
    `);
    expect(from).toMatch(/_MD\.createPrintedList\(rows, true, _renderProgram\d*, 4, 0, \(_buf\d*, (_o\d*), row\) => \{/);

    // Non-site assignment stays ordinary RenderValue[] creation, and browser builds never emit createPrintedList.
    const assigned = server(`
      import { rows, selected } from 'external-data';
      export function App() {
        const items = rows.map((row) => <li class={row.id === selected ? 'on' : ''}>{row.label}</li>);
        return <ul>{items}</ul>;
      }
    `);
    expect(assigned).not.toContain('createPrintedList');

    const browser = compile(`
      import { rows, selected } from 'external-data';
      export function App() {
        return <ul>{rows.map((row) => <li class={row.id === selected ? 'on' : ''}>{row.label}</li>)}</ul>;
      }
    `);
    expect(browser).not.toContain('createPrintedList');
  });

  it('emits printable viewRowList specs for reactive inline and leaf component rows on the server', () => {
    const comp = server(`
      let rows = [{ id: 1, label: 'a', active: true }];
      function TableRow({ item }) {
        return <tr class={item.active ? 'active' : 'idle'}><td>{item.id}</td><td>{item.label}</td></tr>;
      }
      export function App() {
        return <table><tbody>{rows.map((row) => <TableRow item={row} key={row.id} />)}</tbody></table>;
      }
    `);
    // Pure callback-param prop before `key` still compiles as a leaf component row list with flat printing.
    expect(comp).toContain('_TableRow_row_print');
    expect(comp).toContain('_TableRow_row_capture');
    expect(comp).not.toContain('function TableRow(');
    expect(comp).toMatch(/_MD\.viewRowList\(_view\d*, \d+, _slotOwner\d*, \(row\) => row\.id, \(row\) => _TableRow_row\(_rowOwner\d*, row\), void 0, _TableRow_row_print\d*, 3, _TableRow_row_capture\d*\)/);

    const inline = server(`
      let rows = [{ id: 1, label: 'a' }];
      export function App() {
        return <ul>{rows.map((row) => <li key={row.id} class={row.id > 0 ? 'ok' : ''}>{row.label}</li>)}</ul>;
      }
    `);
    expect(inline).toMatch(/_MD\.viewRowList\(_view\d*, \d+, _slotOwner\d*, \(row\) => row\.id, [\s\S]*?, void 0, _rowPrint\d*, 2, \(_buf\d*, _o\d*, row\) => \{/);
  });

  it('folds static-only printed row elements into statics and lowers single plain attributes to classTag', () => {
    // Keyed static-only element folds directly into statics with zero element() calls.
    const staticKeyed = server(`
      import { rows } from 'external-data';
      export function App() {
        return <ul>{rows.map((row) => <li key={row.id} class="row"><span>{row.label}</span></li>)}</ul>;
      }
    `);
    expect(staticKeyed).toMatch(/cuts: \[2\], write\(_values\d*, _statics\d*, _text\d*, _element\d*, _markers\d*, _classTag\d*, _o\d* = 0\) \{\s*return `\$\{_statics\d*\[0\]\}\$\{_text\d*\(_values\d*\[_o\d*(?: \+ 1)?\]\)\}\$\{_statics\d*\[1\]\}`;\s*\}/);

    // Single plain dynamic attribute (even alongside non-colliding static attributes) uses classTag(..., attrName).
    const plainAttr = server(`
      import { rows } from 'external-data';
      export function App() {
        return <ul>{rows.map((row) => <li key={row.id} class="item" data-id={row.id}><a class="link" href={row.url}>{row.label}</a></li>)}</ul>;
      }
    `);
    expect(plainAttr).toContain('"data-id"');
    expect(plainAttr).toContain('"href"');
    expect(plainAttr).not.toMatch(/write\([^)]*\)\s*\{[^}]*setAttributeValue/);

    // Non-list text templates also use plan.classTag(..., attrName) for single plain dynamic attributes.
    const textAttr = server(`
      export function Link({ url, label }) {
        return <a class="link" href={url}>{label}</a>;
      }
    `);
    expect(textAttr).toMatch(/\.classTag\(0, _value\d*, 2, "href"\)/);
    expect(textAttr).not.toContain('.element(0)');

    // <form>, <option>, colliding static attributes, style, and action stay off classTag.
    for (const item of [
      '<form key={row.id} onSubmit={() => {}}>{row.label}</form>',
      '<form key={row.id} data-id={row.id}>{row.label}</form>',
      '<option key={row.id} value={row.id}>{row.label}</option>',
      '<a key={row.id} HREF="/fallback" href={row.url}>{row.label}</a>',
      '<li key={row.id} style={row.style}>{row.label}</li>',
    ]) {
      const kept = server(`
        import { rows } from 'external-data';
        export function App() { return <div>{rows.map((row) => ${item})}</div>; }
      `);
      expect(kept).not.toMatch(/\.classTag\(|_classTag\d*\(/);
    }
  });
});
