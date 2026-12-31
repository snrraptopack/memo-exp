/**
 * `<table>`, on every platform. Lynx has none.
 *
 * Each row is a grid of its own (`html.css`), so a `<tr>` is a box like any other: with a background, an edge, a press. What
 * makes a table of them is that all have the same columns, and how wide those are goes by what is in every row. So the page
 * looks how wide each cell is with all its words on one line, works the columns out (`columns.ts`), and gives them to the
 * rows by one variable on the table. All of it happens before the frame is drawn.
 *
 *     <table>                                 --aw-columns: 220px 96px
 *       <tr><td>Ama Mensah</td><td>12</td>    [ Ama Mensah       |  12 ]
 *       <tr><td>Kofi</td><td>1,250</td>       [ Kofi             |1,250]
 *
 * - **A cell that changes** has its own row looked at again, and no other (`changed`). So have new rows, as in a long list
 *   whose rows come as the reader gets there (`far-rows.ts`).
 * - **Where the table has less room than its cells want**, each column keeps room for its longest word. Where it has more,
 *   what is left goes to the columns by how much is in them.
 * - **Cells that share their edges** (`border-collapse`) lie over each other by the width of an edge.
 * - **A cell over several rows** is only as tall as all of them once those are laid out: that is one more look (`stretch`).
 *
 * It is in an app only if that has a `<table>` (`BROWSER_PARTS`, `src/build/native-build.ts`).
 */
import { layTablesBy } from '../../lynx/layout/flow';
import { hearSize } from '../../lynx/layout/measured';
import { pixelRatio } from '../../lynx/platform';
import { hintsOf, type Hints } from '../../lynx/styles/style-notes';
import { addKind } from '../../lynx/tree/elements';
import { afterFlush, beforeFlush, showWhatChanged } from '../../lynx/tree/flush';
import { listen } from '../../lynx/tree/listeners';
import { placeNow } from '../../lynx/tree/measure';
import { htmlBox, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { columnsOf, longestWord, roomNeeded, roomWanted, widthsOf, type CellSize } from './columns';

const ELEMENT = 1;
const TEXT = 3;

/** What a browser leaves between the cells of a table that says nothing of it, in pixels. */
const USUAL_SPACE = 2;

/** Sizes that differ by less are the same. */
const SAME = 0.5;

const SECTIONS: ReadonlySet<string> = new Set(['thead', 'tbody', 'tfoot']);

/** How wide a cell is by itself. The least it can be is only asked for where there is too little room. */
interface Natural {
  readonly most: number;
  least: number | undefined;
}

/** A cell in its place. */
interface PlacedCell {
  readonly node: NativeNode;
  readonly row: number;
  readonly column: number;
  readonly span: number;
  readonly rows: number;
}

/** What is between the cells of a table and around them, in pixels. */
interface Spaces {
  /** Between two columns, and beside all of them together. */
  readonly gap: number;
  readonly sides: number;
  /** How far a cell lies over the one before it, where they share an edge. */
  readonly over: number;
  /** The table's style for that. */
  readonly style: string;
  /** The classes of its rows. */
  readonly rows: string;
}

class Table {
  /** The widths of the cells that were looked at. */
  private readonly natural = new Map<NativeNode, Natural>();
  /** The rows that something changed in. */
  private readonly touched = new Set<NativeNode>();
  /** What it goes by the width of, and how wide that was. */
  private around: { readonly node: NativeNode; width: number } | undefined;

  constructor(private readonly node: NativeNode) {}

  /** Something in `row` is another. Without one, it is which rows there are, or how much room. */
  heard(row?: NativeNode): void {
    if (row !== undefined) {
      this.touched.add(row);
    }
    if (heard.size === 0) {
      // At the end of all that is laid out for this flush, as many more rows may come with it.
      beforeFlush(prepareTables);
    }
    heard.add(this);
  }

  /** Have the rows that something changed in be as wide as their words again, to be looked at. */
  prepare(): void {
    for (const row of this.touched) {
      const isPart = hintsOf(row).asPart !== false;
      for (const child of row.childNodes) {
        this.natural.delete(child);
        const hasShare = isPart && child.nodeType === ELEMENT && partIn(saidOf(child).cellWidth ?? '') !== undefined;
        if (hasShare !== shares.has(child)) {
          shares[hasShare ? 'add' : 'delete'](child);
          child.showStyle();
        }
      }
      row.setRowClasses('');
    }
    this.touched.clear();
    this.hearAround();
  }

  /** How many elements it is in. */
  get depth(): number {
    let depth = 0;
    for (let around = this.node.parentNode; around !== null; around = around.parentNode) {
      depth += 1;
    }
    return depth;
  }

  layOut(): void {
    const { node, around } = this;
    if (!node.isConnected) {
      if (around !== undefined) {
        // It is laid out as it is back, when what it is in has a width again.
        around.width = 0;
      }
      return;
    }
    const rows = rowsOf(node);
    const placed = placesOf(rows);
    if (!this.look(placed)) {
      return;
    }

    const spaces = spacesOf(node, placed);
    for (const row of rows) {
      row.setRowClasses(spaces.rows);
    }
    showPlaces(placed);
    this.share(rows, placed, spaces);
    stretch(rows, placed);
    if (around !== undefined) {
      around.width = widthOf(around.node) ?? 0;
    }
  }

  /** Look how wide the cells are that nobody has looked at. Whether that could be: a table that is not shown has no widths. */
  private look(placed: readonly PlacedCell[]): boolean {
    const { natural } = this;
    if (placed.length === 0 || widthOf(this.node) === undefined) {
      return false;
    }
    const known = new Set(placed.map(({ node }) => node));
    for (const cell of natural.keys()) {
      if (!known.has(cell)) {
        natural.delete(cell);
      }
    }
    for (const { node } of placed) {
      if (!natural.has(node)) {
        natural.set(node, { most: widthOf(node) ?? 0, least: undefined });
        hearPictures(node);
      }
    }
    return true;
  }

  /** What the cells ask for. `asksLeast`: also how narrow they can be, which takes a closer look. */
  private sizes(placed: readonly PlacedCell[], over: number, asksLeast: boolean): CellSize[] {
    const asked = colsOf(this.node).map((width, column): CellSize => {
      const isFixed = width.endsWith('px');
      const most = isFixed ? Number.parseFloat(width) : 0;
      return { column, span: 1, least: 0, most, isFixed, share: partIn(width) };
    });
    const sizes = placed.map(({ node, column, span }) => {
      const natural = this.natural.get(node)!;
      const { cellWidth = '' } = saidOf(node);
      const isFixed = cellWidth.endsWith('px');
      if (asksLeast) {
        natural.least ??= isFixed || staysOnLine(node, this.node) ? natural.most : Math.min(leastOf(node), natural.most);
      }
      // In a column that is a bit too narrow, the last word would go on the next line.
      return { column, span, least: roundedUp(natural.least ?? 0) - over, most: roundedUp(natural.most) - over, isFixed, share: partIn(cellWidth) };
    });
    const count = Math.max(0, ...sizes.map(({ column, span }) => column + span));
    return [...asked.slice(0, count), ...sizes];
  }

  /** Give the columns their widths, by the room there is. */
  private share(rows: readonly NativeNode[], placed: readonly PlacedCell[], spaces: Spaces): void {
    const { node } = this;
    const { gap, sides, over, style } = spaces;
    const { cellWidth = '', evenly: isEven = false } = saidOf(node);
    const isWide = cellWidth !== '';
    const row = rows.find((one) => widthOf(one) !== undefined);
    if (row === undefined) {
      return;
    }
    let columns = columnsOf(this.sizes(placed, over, false), gap);
    const beside = sides + gap * Math.max(0, columns.length - 1);
    const wanted = roomWanted(columns);

    const scroller = scrollerAround(node);
    let room: number;
    /** What of its width it has to be told. */
    let own = '';
    if (scroller === node) {
      room = Math.min(widthOf(node) ?? 0, wanted + beside) - beside;
    } else if (scroller !== undefined) {
      // What is in a box that scrolls is as wide as it wants to be there. A table goes by how much of it is seen.
      const edges = Math.max(0, (widthOf(node) ?? 0) - (widthOf(row) ?? 0));
      const seen = roomIn(scroller, node);
      const width = !isWide ? Math.min(seen, wanted + beside + edges) : cellWidth.endsWith('px') ? Number.parseFloat(cellWidth) : (partIn(cellWidth) ?? 1) * seen;
      room = width - edges - beside;
      own = `width: ${rounded(width)}px; max-width: ${rounded(width)}px; box-sizing: border-box; `;
    } else {
      // As wide as it wants to be first: how much of that it gets goes by what it is in.
      show(node, `${style}--aw-row-least: 0px; --aw-columns: ${listOf(widthsOf(columns, wanted), spaces)}; `);
      showWhatChanged();
      room = (widthOf(row) ?? 0) - beside;
    }
    room = Math.max(0, room);

    let widths: number[];
    let rowLeast = 0;
    if (isEven && isWide) {
      widths = evenly(colsOf(node), placed, columns.length, room);
    } else {
      if (room < wanted - SAME) {
        columns = columnsOf(this.sizes(placed, over, true), gap);
      } else if (!isWide) {
        room = wanted;
      }
      const least = roomNeeded(columns);
      if (least > room + SAME) {
        // It goes on over the edge of what it is in, as in a browser. One that scrolls by itself stays as wide as it is.
        const width = rounded(least + beside);
        own += scroller === node ? '' : `min-width: ${width}px; `;
        rowLeast = width;
        room = least;
      }
      widths = widthsOf(columns, room);
    }
    show(node, `${style}${own}--aw-row-least: ${rowLeast}px; --aw-columns: ${listOf(widths, spaces)}; `);
    showWhatChanged();
  }

  /** Lay it out again as what it goes by gets another width. */
  private hearAround(): void {
    const node = scrollerAround(this.node) ?? this.node.parentNode;
    if (node === null || this.around?.node === node) {
      return;
    }
    const around = { node, width: 0 };
    this.around = around;
    const stop = hearSize(node, () => {
      if (this.around !== around) {
        stop();
      } else if (Math.abs((widthOf(node) ?? 0) - around.width) >= SAME) {
        // As it is now: this may be news of a width that it had on the way.
        this.heard();
      }
    });
  }
}

/** Those that something is another in, and those to be laid out after the flush that comes. */
const heard = new Set<Table>();
const loose = new Set<Table>();

function prepareTables(): void {
  const all = [...heard];
  heard.clear();
  all.forEach((table) => table.prepare());
  if (loose.size === 0) {
    afterFlush(layOutTables);
  }
  all.forEach((table) => loose.add(table));
}

/** One in the cell of another comes first: that cell is as wide as it. */
function layOutTables(): void {
  const all = [...loose].map((table) => ({ table, depth: table.depth })).sort((one, other) => other.depth - one.depth);
  loose.clear();
  all.forEach(({ table }) => table.layOut());
}

const tables = new WeakMap<NativeNode, Table>();

/** `node` may change how wide a cell is: tell the tables that it is in. */
function changed(node: NativeNode): void {
  let row: NativeNode | undefined;
  for (let around: NativeNode | null = node; around !== null; around = around.parentNode) {
    if (around.localName === 'tr') {
      row = around;
    } else if (around.localName === 'table') {
      let table = tables.get(around);
      if (table === undefined) {
        table = new Table(around);
        tables.set(around, table);
      }
      table.heard(row);
      row = undefined;
    }
  }
}

// ---- What the page says of the parts of a table --------------------------------------------------

/** What it adds to their styles. */
const styles = new WeakMap<NativeNode, string>();
/** The cells that ask for a part of the table, which is worked out here. Lynx would take it of the cell's own column. */
const shares = new WeakSet<NativeNode>();

function show(node: NativeNode, style: string): void {
  if ((styles.get(node) ?? '') !== style) {
    styles.set(node, style);
    node.showStyle();
  }
}

/** To whole pixels of the screen, of which there may be more than of the web's. */
const rounded = (size: number) => Math.round((Math.round(size * pixelRatio()) / pixelRatio()) * 1000) / 1000;
const roundedUp = (size: number) => Math.ceil(size * pixelRatio() - 0.05) / pixelRatio();

/**
 * The columns as CSS, each beginning and ending with a pixel of the screen, where the first begins at `start`. Between two that
 * end within one, what is behind them shows as a line.
 */
function listOf(widths: readonly number[], { sides, gap, over }: Spaces): string {
  const ratio = pixelRatio();
  let at = over > 0 ? sides : sides / 2;
  const sizes = widths.map((width) => {
    const start = Math.round(at * ratio) / ratio;
    at += width;
    const end = Math.round(at * ratio) / ratio;
    at += gap;
    return `${Math.round((end - start) * 1000) / 1000}px`;
  });
  return sizes.length === 0 ? 'none' : sizes.join(' ');
}

/** `40%` as 0.4. */
const partIn = (width: string) => (/^[\d.]+%$/.test(width) ? Number.parseFloat(width) / 100 : undefined);

/** What is said of it, by its rules, its own `style` and its `width`. */
function saidOf(node: NativeNode): Hints {
  const hints = hintsOf(node);
  const style = node.getAttribute('style');
  const own = (style === null ? undefined : /(?:^|[;\s])width\s*:\s*([\d.]+(?:px|%))/.exec(style)?.[1])
    ?? (hints.cellWidth === undefined ? widthSaid(node.getAttribute('width')) : undefined);
  return own === undefined ? hints : { ...hints, cellWidth: own };
}

/** `width="40%"`, `width="120"`. */
function widthSaid(width: string | null): string | undefined {
  const [, count, unit] = /^\s*([\d.]+)(%|px)?\s*$/.exec(width ?? '') ?? [];
  return count === undefined ? undefined : `${count}${unit ?? 'px'}`;
}

/** What is between the cells: the space that sets them apart, or the edge that two of them share. */
function spacesOf(table: NativeNode, placed: readonly PlacedCell[]): Spaces {
  const { joined = false, spaceAcross = USUAL_SPACE, spaceDown = USUAL_SPACE } = saidOf(table);
  if (!joined) {
    return {
      gap: spaceAcross, sides: 2 * spaceAcross, over: 0, rows: 'aw-row-laid aw-row-bare',
      style: `--aw-row-above: ${spaceDown}px; --aw-row-side: ${spaceAcross}px; --aw-row-end: ${spaceAcross}px; --aw-cell-over: 0px; ${spaceDown === 0 ? '' : `padding-bottom: ${spaceDown}px; `}`,
    };
  }
  const cell = placed.find(({ node }) => node.localName === 'td') ?? placed[0];
  const { rimTop = 0, rimRight = 0, rimBottom = 0, rimLeft = 0 } = cell === undefined ? {} : hintsOf(cell.node);
  // As wide as Lynx draws them: in whole pixels of the screen.
  const drawn = (rim: number) => (rim === 0 ? 0 : Math.max(1, Math.round(rim * pixelRatio())) / pixelRatio());
  const across = drawn(Math.min(rimLeft, rimRight));
  const down = drawn(Math.min(rimTop, rimBottom));
  // Around all of it is the edge of its cells, where these have one on each side.
  const edge = across > 0 && down > 0 ? 'border-width: 0px; ' : '';
  return {
    gap: 0, sides: across, over: across, rows: 'aw-row-laid',
    style: `--aw-row-above: ${-down}px; --aw-row-side: ${across}px; --aw-row-end: 0px; --aw-cell-over: ${-across}px; ${down === 0 ? '' : `padding-top: ${down}px; `}${edge}`,
  };
}

/** Have each cell stand in its columns. */
function showPlaces(placed: readonly PlacedCell[]): void {
  let before: PlacedCell | undefined;
  for (const cell of placed) {
    // One stands right behind the one before it, unless a cell from a row above is in between.
    const next = before?.row === cell.row ? before.column + before.span : 0;
    const start = next === cell.column ? '' : `${cell.column + 1} / `;
    show(cell.node, start === '' && cell.span === 1 ? '' : `grid-column: ${start}span ${cell.span}; `);
    before = cell;
  }
}

/** The widths of a table with `table-layout: fixed`: by what its `<col>`s and its first row ask for, and the same for all others. */
function evenly(cols: readonly string[], placed: readonly PlacedCell[], count: number, room: number): number[] {
  const widths = Array.from({ length: count }, (_none, index) => {
    const cell = placed.find(({ row, column, span }) => row === 0 && column === index && span === 1);
    const width = (cols[index] ?? '') !== '' ? cols[index]! : cell === undefined ? '' : saidOf(cell.node).cellWidth ?? '';
    const part = partIn(width);
    return part !== undefined ? part * room : width.endsWith('px') ? Number.parseFloat(width) : undefined;
  });
  const others = widths.filter((width) => width === undefined).length;
  const said = sumOf(widths.map((width = 0) => width));
  const scale = others === 0 && said > 0 ? room / said : 1;
  return widths.map((width) => (width === undefined ? Math.max(0, room - said) / others : width * scale));
}

/** Have each cell that goes over several rows be as tall as those. */
function stretch(rows: readonly NativeNode[], placed: readonly PlacedCell[]): void {
  rows.forEach((row) => show(row, ''));
  const tall = placed.filter((cell) => cell.rows > 1);
  if (tall.length === 0) {
    return;
  }
  // First without it in its row: how tall the rows are by themselves, and how tall it is.
  const across = new Map(tall.map(({ node }) => [node, styles.get(node) ?? '']));
  tall.forEach(({ node }) => show(node, `${across.get(node)}align-self: start; margin-bottom: -100000px !important; `));
  showWhatChanged();

  const boxes = rows.map((row) => placeNow(row.outerElement!) ?? { top: 0, height: 0 });
  /** What each row needs beside its own height. */
  const more = rows.map(() => 0);
  const lastOf = (cell: PlacedCell) => Math.min(cell.row + cell.rows, rows.length) - 1;
  const heightOver = (cell: PlacedCell) => {
    const [top, bottom] = [boxes[cell.row]!, boxes[lastOf(cell)]!];
    return bottom.top + bottom.height - top.top + sumOf(more.slice(cell.row, lastOf(cell) + 1));
  };
  for (const cell of [...tall].sort((one, other) => lastOf(one) - lastOf(other))) {
    const missing = (placeNow(cell.node.outerElement!)?.height ?? 0) - heightOver(cell);
    if (missing > 0) {
      // Each of its rows takes a part of it, a taller one more.
      const own = boxes.slice(cell.row, lastOf(cell) + 1).map(({ height }, index) => height + more[cell.row + index]!);
      own.forEach((height, index) => { more[cell.row + index]! += missing * (height / (sumOf(own) || 1)); });
    }
  }
  const holding = new Set(tall.map(({ row }) => row));
  rows.forEach((row, index) => {
    // What comes later is drawn later, and its background would be over the cell.
    const over = holding.has(index) ? 'position: relative; z-index: 1; ' : '';
    show(row, `${over}${more[index]! > 0 ? `min-height: ${rounded(boxes[index]!.height + more[index]!)}px; ` : ''}`);
  });
  for (const cell of tall) {
    const height = heightOver(cell);
    const own = boxes[cell.row]!.height + more[cell.row]!;
    show(cell.node, `${across.get(cell.node)}align-self: start; box-sizing: border-box; height: ${rounded(height)}px; margin-bottom: ${rounded(own - height)}px !important; `);
  }
  showWhatChanged();
}

// ---- Which rows and cells there are ---------------------------------------------------------------

const isShown = (node: NativeNode) => node.nodeType === ELEMENT && !node.isUnshown;

/** The rows of a table, from top to bottom, without those that the app lays out in a way of its own. */
function rowsOf(table: NativeNode): NativeNode[] {
  return table.childNodes.filter(isShown)
    .flatMap((part) => (SECTIONS.has(part.localName) ? part.childNodes.filter(isShown) : [part]))
    .filter((part) => part.localName === 'tr' && hintsOf(part).asPart !== false);
}

/** The width that each `<col>` gives its columns, empty for one that says none. */
function colsOf(table: NativeNode): string[] {
  return table.childNodes
    .flatMap((part) => (part.localName !== 'colgroup' ? [part] : part.childNodes.some(({ localName }) => localName === 'col') ? part.childNodes : [part]))
    .filter(({ localName }) => localName === 'col' || localName === 'colgroup')
    .flatMap((col) => new Array<string>(numberIn(col, 'span')).fill(saidOf(col).cellWidth ?? ''));
}

function numberIn(node: NativeNode, name: string): number {
  return Math.max(1, Math.min(1000, Number.parseInt(node.getAttribute(name) ?? '', 10) || 1));
}

/** Which columns each cell stands in, with those left out that one from a row above goes into. */
function placesOf(rows: readonly NativeNode[]): PlacedCell[] {
  const placed: PlacedCell[] = [];
  /** For each column, down to which row a cell from above has it. */
  const taken: number[] = [];
  rows.forEach((row, index) => {
    let column = 0;
    for (const node of row.childNodes) {
      if ((node.localName !== 'td' && node.localName !== 'th') || !isShown(node)) {
        continue;
      }
      while ((taken[column] ?? 0) > index) {
        column++;
      }
      const cell = { node, row: index, column, span: numberIn(node, 'colspan'), rows: numberIn(node, 'rowspan') };
      placed.push(cell);
      for (let at = column; at < column + cell.span; at++) {
        taken[at] = index + cell.rows;
      }
      column += cell.span;
    }
  });
  return placed;
}

// ---- How wide things are --------------------------------------------------------------------------

const sumOf = (sizes: readonly number[]) => sizes.reduce((whole, one) => whole + one, 0);
const mostOf = (sizes: readonly number[]) => Math.max(0, ...sizes);

/** How wide it was laid out. Undefined for what is not on the page, or not shown. */
function widthOf({ outerElement }: NativeNode): number | undefined {
  const place = outerElement === undefined ? undefined : placeNow(outerElement);
  return place === undefined || (place.width === 0 && place.height === 0) ? undefined : place.width;
}

/** What `table` can be scrolled across in, `overflow-x: auto`, or itself. Undefined where what is between the two has a width of its own. */
function scrollerAround(table: NativeNode): NativeNode | undefined {
  for (let around: NativeNode | null = table; around !== null; around = around.parentNode) {
    if (around.flow?.scrolls === 'x') {
      return around;
    }
    if (around !== table) {
      const { cellWidth = '', display } = hintsOf(around);
      if ((cellWidth !== '' && cellWidth !== '100%') || display?.endsWith('flex') === true) {
        return undefined;
      }
    }
  }
  return undefined;
}

/** How wide `table` can be for all of it to be seen in `scroller`. */
function roomIn(scroller: NativeNode, table: NativeNode): number {
  const [inner, own] = [scroller.flow?.inner, table.outerElement].map((element) => (element === undefined ? undefined : placeNow(element)?.left));
  // The space that is on its left is there on its right too.
  return Math.max(0, (widthOf(scroller) ?? 0) - 2 * Math.max(0, (own ?? 0) - (inner ?? 0)));
}

/** Whether the words of a cell stay on one line, by itself or by what it is in. */
function staysOnLine(cell: NativeNode, table: NativeNode): boolean {
  for (let around: NativeNode | null = cell; around !== null; around = around === table ? null : around.parentNode) {
    const { noWrap } = hintsOf(around);
    if (noWrap !== undefined) {
      return noWrap;
    }
  }
  return false;
}

/** How narrow `node` can be, as it is laid out now with all its words on one line. */
function leastOf(node: NativeNode): number {
  const width = widthOf(node) ?? 0;
  const { flow } = node;
  const { noWrap, cellWidth, wraps } = hintsOf(node);
  if (flow === undefined || noWrap === true || cellWidth?.endsWith('px') === true) {
    // A picture, a field.
    return width;
  }
  if (flow.isWords) {
    return width * longestWord(node.textContent);
  }

  const lines = flow.linesIn().map(({ element, nodes }) => {
    const isWide = placeNow(element)?.width ?? 0;
    const hasWords = nodes.some(({ nodeType }) => nodeType === TEXT);
    return { most: isWide, least: hasWords ? isWide * longestWord(nodes.map((one) => one.textContent).join('')) : mostOf(nodes.map(leastOf)) };
  });
  const isRow = flow.hasColumns && wraps !== true;
  const together = isRow ? sumOf : mostOf;
  // Its padding, its edges and what is between the pieces stay as they are.
  const beside = flow.hasColumns && !isRow ? 0 : Math.max(0, width - together(lines.map(({ most }) => most)));
  return Math.min(width, together(lines.map(({ least }) => least)) + beside);
}

/** The pictures whose loading is heard of. */
const heardPictures = new WeakSet<object>();

/** Look at the row of a cell again as a picture in it has loaded, and has its size. */
function hearPictures(node: NativeNode): void {
  for (const child of node.childNodes) {
    if (child.localName === 'img' && child.element !== undefined && !heardPictures.has(child.element)) {
      heardPictures.add(child.element);
      listen(child.element, 'load', () => changed(child));
    }
    hearPictures(child);
  }
}

// ---- The tags --------------------------------------------------------------------------------------

/** The attributes of a cell or a `<col>` that count for the columns. */
const COUNTS: ReadonlySet<string> = new Set(['colspan', 'rowspan', 'span', 'style', 'width']);

const part: NativeKind = {
  ...htmlBox,
  attributeStyle(attribute, element) {
    const node = element as NativeNode;
    const own = styles.get(node) ?? '';
    if (node.localName === 'tr') {
      return own;
    }
    const width = widthSaid(attribute('width'));
    return `${width === undefined ? '' : `width: ${width}; `}${shares.has(node) ? 'width: auto !important; ' : ''}${own}`;
  },
  attributeChanged(node, name) {
    if (COUNTS.has(name)) {
      changed(node);
    }
  },
};
for (const tag of ['table', 'tr', 'td', 'th', 'col', 'colgroup']) {
  addKind(tag, part, true);
}
layTablesBy(changed);
