/** `<table>`: which widths its columns get, and how the page finds them out (`elements/table/`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { columnsOf, longestWord, roomNeeded, roomWanted, widthsOf, type CellSize } from '../../elements/table/columns';
import { endPage, flushPage, html, make, NativeNode, nativeText, notesOf, setStyleNotes, startPage, type FakeElement, type Node } from './drawn-page';

await import('../../elements/table/table');

describe('the widths of columns', () => {
  const cell = (column: number, least: number, most: number, more: Partial<CellSize> = {}): CellSize => ({ column, span: 1, least, most, ...more });

  it('are those of the widest cell in each, where there is room', () => {
    const columns = columnsOf([cell(0, 10, 50), cell(1, 20, 30), cell(0, 40, 45)], 0);
    expect(roomWanted(columns)).toBe(80);
    expect(widthsOf(columns, 80)).toEqual([50, 30]);
    // More than they want goes to each by what is in it.
    expect(widthsOf(columns, 160)).toEqual([100, 60]);
  });

  it('are between the longest word and the whole line, where there is less', () => {
    const columns = columnsOf([cell(0, 20, 100), cell(1, 40, 40)], 0);
    expect(roomNeeded(columns)).toBe(60);
    expect(widthsOf(columns, 100)).toEqual([60, 40]);
    // No less than the longest words.
    expect(widthsOf(columns, 10)).toEqual([20, 40]);
  });

  it('go by the width that a cell asks for itself', () => {
    const fixed = columnsOf([cell(0, 90, 90, { isFixed: true }), cell(1, 10, 30)], 0);
    expect(widthsOf(fixed, 300)).toEqual([90, 210]);
    const parts = columnsOf([cell(0, 10, 20, { share: 0.25 }), cell(1, 10, 30)], 0);
    expect(widthsOf(parts, 400)).toEqual([100, 300]);
    // The other one is to have three quarters, and one of a quarter is as wide as it wants.
    expect(roomWanted(parts)).toBe(80);
  });

  it('have room together for a cell that goes over several', () => {
    const columns = columnsOf([cell(0, 10, 10), cell(1, 30, 30), { column: 0, span: 2, least: 90, most: 90 }], 10);
    expect(widthsOf(columns, roomWanted(columns)).map(Math.round)).toEqual([20, 60]);
  });

  it('leave a word whole', () => {
    expect(longestWord('Accra')).toBe(1);
    expect(longestWord('')).toBe(0);
    expect(longestWord('aaaa bb')).toBeGreaterThan(4 / 7);
    expect(longestWord('one two three four')).toBeLessThan(0.45);
  });
});

/** A page whose letters are ten pixels wide, and that is as wide as `room`. */
let room = 1000;
/** How often the page asked how wide each cell is. */
let looks = new Map<string, number>();

interface Shown extends FakeElement { classes?: string; readonly children: Shown[] }
const parentOf = (element: Shown) => (globalThis as unknown as { __GetParent(child: Shown): Shown | undefined }).__GetParent(element);
const has = (element: Shown | undefined, name: string) => element?.classes?.split(' ').includes(name) === true;
const wordsIn = (element: Shown): string => (element.content ?? '') + element.children.map(wordsIn).join('');

function wide(element: Shown): number {
  const parent = parentOf(element);
  if (has(element, 'aw-td') || has(element, 'aw-th')) {
    return has(parent, 'aw-row-laid') ? inColumns(element, parent!) : natural(element);
  }
  if (has(element, 'aw-table')) {
    const least = Number(/min-width: ([\d.]+)px/.exec(element.styles ?? '')?.[1] ?? 0);
    return Math.max(least, has(element, 'full') ? room : Math.min(room, natural(element)));
  }
  return has(element, 'aw-main') ? room : parent === undefined ? room : wide(parent);
}

/** None before the page has given them. */
const columnsIn = (table: Shown) => (/--aw-columns: ([^;]*);/.exec(table.styles ?? '')?.[1] ?? '').split(' ').filter(Boolean).map(parseFloat);

function tableOf(element: Shown): Shown {
  return has(element, 'aw-table') ? element : tableOf(parentOf(element)!);
}

function inColumns(cell: Shown, row: Shown): number {
  const own = columnsIn(tableOf(row));
  const span = Number(/span (\d+)/.exec(cell.styles ?? '')?.[1] ?? 1);
  const start = Number(/grid-column: (\d+) \//.exec(cell.styles ?? '')?.[1] ?? row.children.indexOf(cell) + 1) - 1;
  return own.slice(start, start + span).reduce((sum, one) => sum + one, 0);
}

function natural(element: Shown): number {
  if (element.content !== undefined) {
    return element.content.length * 10;
  }
  const widths = element.children.map((child) => (has(child, 'aw-table') ? wide(child) : natural(child)));
  if (has(element, 'aw-row-laid')) {
    return columnsIn(tableOf(element)).reduce((sum, one) => sum + one, 0);
  }
  return has(element, 'aw-tr') ? widths.reduce((sum, one) => sum + one, 0) : Math.max(0, ...widths);
}

beforeEach(() => {
  startPage();
  room = 1000;
  looks = new Map();
  stubGlobal('__SetClasses', (element: Shown, classes: string) => { element.classes = classes; });
  stubGlobal('__CreateRawText', (content: string) => ({ ...make(), content }));
  stubGlobal('__SetAttribute', (element: Shown, name: string, value: string) => {
    if (name === 'text') {
      element.content = value;
    }
  });
  stubGlobal('__InvokeUIMethod', (element: Shown, _method: string, _given: unknown, answer: (said: unknown) => void) => {
    if (has(element, 'aw-td')) {
      looks.set(wordsIn(element), (looks.get(wordsIn(element)) ?? 0) + 1);
    }
    answer({ code: 0, data: { left: 0, top: 0, width: wide(element), height: 20 } });
  });
});
afterEach(() => {
  main?.remove();
  endPage();
});

const IN_TEMPLATE = '["table",0]';
let main: Node | undefined;
function pageOf(css = 'table { border-spacing: 0 } td { padding: 0 }'): Node {
  setStyleNotes(notesOf(css, IN_TEMPLATE).notes);
  const page = NativeNode.page(make() as never);
  return main = html('main', {}, page);
}

type Cell = string | Readonly<Record<string, string>>;
function rowOf(table: Node, ...cells: Cell[]): Node {
  const row = html('tr', {}, table);
  for (const cell of cells) {
    const { words, ...attributes } = typeof cell === 'string' ? { words: cell } : cell;
    html('td', attributes, row).appendChild(nativeText(words!));
  }
  return row;
}
const shown = (node: Node) => node.outerElement as unknown as Shown;
const columns = (table: Node) => columnsIn(shown(table));

describe('a <table>', () => {
  it('has the same columns in each row, as wide as what is in them', () => {
    const table = html('table', {}, pageOf());
    const rows = [rowOf(html('thead', {}, table), 'Name', 'Count'), rowOf(html('tbody', {}, table), 'Akosua', '3')];
    flushPage();
    expect(columns(table)).toEqual([60, 50]);
    expect(rows.map((row) => has(shown(row), 'aw-row-laid'))).toEqual([true, true]);
  });

  it('looks again at the row that changed, and at no other', () => {
    const table = html('table', {}, pageOf());
    const rows = [rowOf(table, 'Ama', 'one'), rowOf(table, 'Kofi', 'two')];
    flushPage();
    looks.clear();
    (rows[0]!.childNodes[0]!.firstChild as Node).data = 'Ama Mensah';
    flushPage();
    expect(columns(table)).toEqual([100, 30]);
    expect([...looks.keys()].sort()).toEqual(['Ama Mensah', 'one']);

    rowOf(table, 'A long name in it', 'x');
    rows[1]!.remove();
    flushPage();
    expect(columns(table)).toEqual([170, 30]);
  });

  it('does not for a row that only looks otherwise, as with the mouse over it', () => {
    const table = html('table', {}, pageOf('.on { background: red } table { border-spacing: 0 }'));
    const row = rowOf(table, 'Ama', 'one');
    flushPage();
    looks.clear();
    row.className = 'on';
    flushPage();
    expect(shown(row).classes).toContain('on');
    expect(looks.size).toBe(0);
  });

  it('leaves each column its longest word, and goes on over the edge where not even those have room', () => {
    room = 100;
    const table = html('table', {}, pageOf());
    rowOf(table, 'aaaa aaaa aaaa', 'bbbb');
    flushPage();
    expect(columns(table).reduce((sum, one) => sum + one, 0)).toBe(100);
    expect(columns(table)[1]).toBe(40);

    room = 50;
    rowOf(table, 'a', 'b');
    flushPage();
    const [first, second] = columns(table) as [number, number];
    expect([first >= 40, second]).toEqual([true, 40]);
    expect(shown(table).styles).toContain(`min-width: ${first + second}px`);
    expect(shown(table).styles).toContain(`--aw-row-least: ${first + second}px`);
  });

  it('shares out all of its width, by what a cell asks for', () => {
    room = 400;
    const table = html('table', { class: 'full' }, pageOf('table { width: 100%; border-spacing: 0 } .part { width: 25% }'));
    rowOf(table, { class: 'part', words: 'a' }, 'b', 'b');
    flushPage();
    expect(columns(table)).toEqual([100, 150, 150]);
    expect(shown(table.childNodes[0]!.childNodes[0]!).styles).toContain('width: auto !important');
  });

  it('has the same width for each with `table-layout: fixed`', () => {
    room = 300;
    const table = html('table', { class: 'full' }, pageOf('table { width: 100%; table-layout: fixed; border-spacing: 0 }'));
    rowOf(table, 'a', 'b', 'a very long text');
    flushPage();
    expect(columns(table)).toEqual([100, 100, 100]);
  });

  it('goes by its `<col>`s', () => {
    room = 400;
    for (const [layout, wanted] of [['auto', [200, 80, 120]], ['fixed', [200, 80, 120]]] as const) {
      const table = html('table', { class: 'full' }, pageOf(`table { width: 100%; table-layout: ${layout}; border-spacing: 0 }`));
      const cols = html('colgroup', {}, table);
      html('col', { style: 'width: 50%' }, cols);
      const second = html('col', { width: '80' }, cols);
      rowOf(table, 'a', 'b', 'c');
      flushPage();
      expect(columns(table)).toEqual([...wanted]);
      second.setAttribute('width', '100');
      flushPage();
      expect(columns(table)).toEqual([200, 100, 100]);
      table.remove();
    }
  });

  it('puts a cell over several columns or rows, and those beside it where there is room', () => {
    const table = html('table', {}, pageOf());
    const first = rowOf(table, { rowspan: '2', words: 'tall' }, { colspan: '2', words: 'over both of them' });
    const second = rowOf(table, 'one', 'two');
    flushPage();
    const styles = [...first.childNodes, ...second.childNodes].map((cell) => /grid-column: [^;]*/.exec(shown(cell).styles ?? '')?.[0] ?? '');
    expect(styles).toEqual(['', 'grid-column: span 2', 'grid-column: 2 / span 1', '']);
    expect(columns(table)).toEqual([40, 85, 85]);
  });

  it('counts no cell that is hidden, until it shows', () => {
    const table = html('table', {}, pageOf('.gone { display: none } table { border-spacing: 0 }'));
    const row = rowOf(table, { class: 'gone', words: 'wider than all' }, 'Ama');
    flushPage();
    expect(columns(table)).toEqual([30]);
    (row.childNodes[0] as Node).className = '';
    flushPage();
    expect(columns(table)).toEqual([140, 30]);
  });

  it('is laid out before the one that it is in a cell of', () => {
    const outer = html('table', {}, pageOf());
    const cell = html('td', {}, html('tr', {}, outer));
    const inner = html('table', {}, cell);
    rowOf(inner, 'aaaa', 'b');
    rowOf(inner, 'a', 'bbbb');
    flushPage();
    expect(columns(inner)).toEqual([40, 40]);
    expect(columns(outer)).toEqual([80]);
  });

  it('leaves the rows alone that the app has as boxes', () => {
    const table = html('table', {}, pageOf('tr { display: block }'));
    const row = rowOf(table, 'card', 'price');
    flushPage();
    expect(has(shown(row), 'aw-row-laid')).toBe(false);
  });

  it('has its cells apart by two pixels, or over one another by their edge', () => {
    const table = html('table', {}, pageOf('.joined { border-collapse: collapse } td { border: 1px solid red }'));
    rowOf(table, 'a', 'b');
    flushPage();
    expect(shown(table).styles).toContain('--aw-row-above: 2px; --aw-row-side: 2px; --aw-row-end: 2px; --aw-cell-over: 0px; padding-bottom: 2px;');
    table.className = 'joined';
    flushPage();
    expect(shown(table).styles).toContain('--aw-row-above: -1px; --aw-row-side: 1px; --aw-row-end: 0px; --aw-cell-over: -1px; padding-top: 1px; border-width: 0px;');
  });
});

describe('the styles of a table', () => {
  const hintsOf = (css: string, code = IN_TEMPLATE) => Object.assign({}, ...notesOf(css, code).notes.hints) as Record<string, unknown>;

  it('are told to the page only in an app with one', () => {
    expect(hintsOf('.a { white-space: nowrap }')).toMatchObject({ noWrap: true });
    expect(hintsOf('.a { white-space: nowrap }', '["div",0]').noWrap).toBeUndefined();
  });

  it('say how wide a cell and its edges are', () => {
    expect(hintsOf(':root { --w: 2rem } .a { width: var(--w); border: thin solid red; border-bottom-width: 3px }')).toMatchObject({ cellWidth: '32px', rimTop: 1, rimLeft: 1, rimBottom: 3 });
    expect(hintsOf('.a { width: max-content; border-style: none }')).toMatchObject({ cellWidth: '', rimTop: 0 });
    expect(hintsOf('.a { border-spacing: 4px 6px; table-layout: fixed }')).toMatchObject({ spaceAcross: 4, spaceDown: 6, evenly: true });
  });

  it('put what is in a cell at its top, and the caption below, by variables that go down to them', () => {
    const { lynx } = notesOf('tr { vertical-align: top } table { caption-side: bottom }', IN_TEMPLATE);
    expect(lynx).toContain('--aw-cell-place:flex-start');
    expect(lynx).toContain('--aw-caption-place:1');
  });

  it('show a part of it again', () => {
    expect(notesOf('.a { display: table-cell } .b { display: table-row } .c { display: table-row-group }', IN_TEMPLATE).lynx)
      .toBe('.a{display:flex}.b{display:grid;grid-auto-flow:column}.c{display:linear}');
  });
});
