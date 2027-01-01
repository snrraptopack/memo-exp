/**
 * A server's value slot (`wiki/compiler/server-html.md`): what a child site shows, held as a record in its
 * view's hole instead of as nodes between two anchors.
 *
 * A browser's slot (`render-value.ts`, `createSlot`) sits at a text node, its end anchor. Content
 * other than text goes between an opening comment (`aw:value`, `aw:list`, `aw:page`) and that text,
 * and a list's rows are slots at text nodes of their own, moved into order. On a server nothing
 * reads those nodes: they exist to be printed. A region holds the same content as fields (the
 * opening comment's label, the nodes a stored JSX value or a page shows, its rows, the end text),
 * and the server's view prints them where the nodes would have been (`packages/server/src/view.ts`).
 * Rows are kept in order, so nothing moves.
 *
 * The decisions are the browser's: what a value shows (`presentationOf`, `capturedRender`), when a
 * stored JSX value updates in place, row identity and matching (`rowIdentity`,
 * `createRetainedListIndex`), and numbering (`buildInScope`, a row's scope by the order it was
 * made). What differs is only where the content goes, and that removing it removes nothing visible.
 */
import { buildInScope, type CreationScope } from './creation-scope';
import type { MountedPage } from './content-region';
import { readListLength, type RowOperations } from './list-values';
import { createRetainedListIndex, type Identity, type RetainedListIndex } from './list-index';
import type { CapturedRender } from './render-capture';
import { takeVerified } from './list-map';
import { isRenderablePage, mountPage } from './page-bridge';
import {
  capturedRender,
  createKeyedRenderValue,
  createRenderValue,
  presentationOf,
  rowIdentity,
  type RenderEntry,
  type RenderOwner,
  type RenderProgram,
  type ValueSlot,
} from './render-value';
import { textValue } from './setters';
import { mountText } from './text-view';

const nativeArrayFrom = Array.from;
const nativeArrayMap = Array.prototype.map;
const nativeArrayIterator = Array.prototype[Symbol.iterator];
const EMPTY_FLAT_VALUES: readonly unknown[] = Object.freeze([]);

/**
 * A server list captured into a single flat buffer (`createPrintedList`): one allocation per
 * list instead of per-row `RenderValue` / `CapturedRender` / array triples. `ViewRegion` stores
 * this directly on first write, avoiding a second pass over the rows, and `flatRowsHtml` prints
 * each row directly from `values` at stride `stride`. On update or non-primitive bailout, the
 * rows materialize lazily into ordinary `RenderValue` objects.
 */
export class FlatRenderList {
  readonly #flat = true;

  constructor(
    readonly program: RenderProgram,
    readonly values: readonly unknown[],
    readonly stride: number,
    readonly count: number,
    readonly keyIndex: number | null,
    readonly indices: readonly number[] | null,
  ) {}

  static of(value: unknown): FlatRenderList | undefined {
    return typeof value === 'object' && value !== null && #flat in value
      ? value as FlatRenderList
      : undefined;
  }
}

function makeFlatRow(
  program: RenderProgram,
  values: readonly unknown[],
  keyIndex: number | null,
): object {
  return keyIndex === null
    ? createRenderValue(program, values)
    : createKeyedRenderValue(program, values, keyIndex);
}

function isFlatRowPrintable(
  buf: readonly unknown[],
  offset: number,
  keyIndex: number | null,
  check: readonly number[],
  checkLen: number,
): boolean {
  if (keyIndex !== null) {
    const key = buf[offset + keyIndex];
    if (key !== null && (typeof key === 'object' || typeof key === 'function')) return false;
  }
  for (let k = 0; k < checkLen; k++) {
    const entry = buf[offset + check[k]!];
    if (entry !== null && (typeof entry === 'object' || typeof entry === 'function')) return false;
  }
  return true;
}

/**
 * Captures `Array.from(items, ...)` or `items.map(...)` into a `FlatRenderList` when `items` is a
 * plain Array and every row produces primitive values and a primitive key. Falls back cleanly to
 * native `Array.from` / `.map` producing `RenderValue[]` without re-evaluating rows already read.
 */
export function createPrintedList<T>(
  items: unknown,
  isFrom: boolean,
  program: RenderProgram,
  stride: number,
  keyIndex: number | null,
  capture: (buf: unknown[], offset: number, item: T, index: number) => void,
): unknown {
  const print = program.print;
  const fallback = (): unknown => {
    const make = (item: T, index: number) => {
      const row = stride === 0 ? [] : new Array<unknown>(stride);
      capture(row, 0, item, index);
      return makeFlatRow(program, row, keyIndex);
    };
    return isFrom
      ? Array.from(items as Iterable<T> | ArrayLike<T>, make)
      : (items as T[]).map(make);
  };

  if (print === undefined || print.write === undefined) return fallback();

  if (isFrom) {
    if (
      Array.from !== nativeArrayFrom
      || !Array.isArray(items)
      || items[Symbol.iterator] !== nativeArrayIterator
    ) {
      return fallback();
    }
  } else {
    if (
      !Array.isArray(items)
      || items.map !== nativeArrayMap
      || items.constructor !== Array
      || (Array as { readonly [Symbol.species]?: unknown })[Symbol.species] !== Array
    ) {
      return fallback();
    }
  }

  const len = isFrom ? items.length : readListLength(items);
  if (len === 0) {
    return new FlatRenderList(program, EMPTY_FLAT_VALUES, stride, 0, keyIndex, null);
  }

  const buf = stride === 0 ? [] : (len <= 4096 ? new Array<unknown>(len * stride) : []);
  const check = print.values;
  const checkLen = check.length;
  let indices: number[] | null = null;
  let count = 0;
  let o = 0;

  if (isFrom) {
    for (let i = 0; i < items.length; i++) {
      capture(buf, o, items[i] as T, i);
      if (!isFlatRowPrintable(buf, o, keyIndex, check, checkLen)) {
        const out: unknown[] = [];
        for (let r = 0; r <= count; r++) {
          const start = r * stride;
          out.push(makeFlatRow(program, stride === 0 ? EMPTY_FLAT_VALUES : buf.slice(start, start + stride), keyIndex));
        }
        for (let j = i + 1; j < items.length; j++) {
          const row = stride === 0 ? [] : new Array<unknown>(stride);
          capture(row, 0, items[j] as T, j);
          out.push(makeFlatRow(program, row, keyIndex));
        }
        return out;
      }
      count++;
      o += stride;
    }
  } else {
    for (let i = 0; i < len; i++) {
      if (!(i in items)) {
        if (indices === null) {
          indices = new Array<number>(count);
          for (let at = 0; at < count; at++) indices[at] = at;
        }
        continue;
      }
      capture(buf, o, items[i] as T, i);
      if (!isFlatRowPrintable(buf, o, keyIndex, check, checkLen)) {
        const out = new Array<unknown>(len);
        for (let r = 0; r < count; r++) {
          const start = r * stride;
          const slotIndex = indices === null ? r : indices[r]!;
          out[slotIndex] = makeFlatRow(program, stride === 0 ? EMPTY_FLAT_VALUES : buf.slice(start, start + stride), keyIndex);
        }
        out[i] = makeFlatRow(program, stride === 0 ? EMPTY_FLAT_VALUES : buf.slice(o, o + stride), keyIndex);
        for (let j = i + 1; j < len; j++) {
          if (j in items) {
            const row = stride === 0 ? [] : new Array<unknown>(stride);
            capture(row, 0, items[j] as T, j);
            out[j] = makeFlatRow(program, row, keyIndex);
          }
        }
        return out;
      }
      indices?.push(i);
      count++;
      o += stride;
    }
  }

  return new FlatRenderList(program, buf, stride, count, keyIndex, indices);
}

function flatRowValues(flat: FlatRenderList): unknown[] {
  const { program, values, stride, count, keyIndex } = flat;
  const out = new Array<unknown>(count);
  for (let r = 0, start = 0; r < count; r++, start += stride) {
    out[r] = makeFlatRow(program, stride === 0 ? EMPTY_FLAT_VALUES : values.slice(start, start + stride), keyIndex);
  }
  return out;
}

function flatToSparseList(flat: FlatRenderList): unknown[] {
  const dense = flatRowValues(flat);
  const indices = flat.indices;
  if (indices === null) return dense;
  const len = indices.length === 0 ? 0 : indices[indices.length - 1]! + 1;
  const sparse = new Array<unknown>(len);
  for (let r = 0; r < indices.length; r++) {
    sparse[indices[r]!] = dense[r];
  }
  return sparse;
}

/**
 * Whether a stored JSX value prints from its values: its program can (`PrintedProgram`), and each
 * site it writes holds a primitive, as a slot writes one as text. An object, such as a stored JSX
 * value, a list or a page, needs a region, so the row mounts.
 */
export function printsFromValues(captured: CapturedRender): boolean {
  const print = captured.program.print;
  if (print === undefined) return false;
  const values = captured.values;
  const check = print.values;
  for (let i = 0; i < check.length; i++) {
    const value = values[check[i]!];
    if (value !== null && (typeof value === 'object' || typeof value === 'function')) return false;
  }
  return true;
}

export class ViewRegion implements ValueSlot {
  /** The end anchor's text: what the region shows while it holds text, `''` otherwise. */
  text: string;
  /** The opening comment's data while the region holds content other than text. */
  label: string | null = null;
  /** What a stored JSX value or a page shows, as it was mounted. */
  private shown: readonly Node[] | null = null;
  /** A list's rows, in order. */
  rows: ViewRegion[] | null = null;
  /** As a row: its identity among its list's rows (`rowIdentity`). */
  identity: Identity = '';

  /**
   * A stateless program's row, kept as its values (`PrintedProgram`): the server's view fills a view
   * with them when it prints the region (`server/src/view.ts`), under `printedId`, the number the
   * mount's clone would take.
   */
  printed: CapturedRender | null = null;
  printedId: string | undefined;

  /**
   * A list's rows as its first write left them while each prints from its values (`printedRow`):
   * the stored JSX values themselves, with no region made for each, nothing matched and nothing to
   * dispose. Each prints as a row region with `printed` would (`server/src/view.ts`), numbered by
   * `printedRowId`. The next write of a list makes their rows first (`rowsFromPrinted`), as the
   * first write would have made them, then matches as always.
   */
  printedRows: CapturedRender[] | null = null;
  /** A flat-buffered printable list (`FlatRenderList`) before any reconciliation. */
  flatRows: FlatRenderList | null = null;
  /** The values the printed rows came from, and their indices in the list when it had holes. */
  private printedValues: unknown[] | null = null;
  private printedIndices: number[] | null = null;
  /** The number the first printed row's scope takes (`rowsMade` when they were written). */
  private printedFirst = 0;

  private program: RenderProgram | null = null;
  private key: unknown;
  /** The stored JSX value last shown through `writeProgram`. */
  private current: unknown;
  private entry: RenderEntry | null = null;
  private page: MountedPage | null = null;
  private rowIndex: RetainedListIndex<ViewRegion> | null = null;
  private rowOperations: RowOperations<ViewRegion> | null = null;
  /** Rows made so far: each row is numbered under this region by the order it was made. */
  private rowsMade = 0;
  // An authored getter can write this slot again while its list is being read.
  private revision = 0;
  private disposed = false;
  private hasReadyValue = false;
  private lastReadyValue: unknown;

  constructor(
    /** The owner a stored JSX value mounts with, its namespace the region's. */
    private readonly owner: RenderOwner,
    private readonly indexed: boolean,
    private readonly scope: CreationScope | undefined,
    text: string,
  ) {
    this.text = text;
  }

  write(value: unknown): void {
    if (this.disposed) return;
    const writing = ++this.revision;
    const presentation = presentationOf(value);
    const next = presentation === undefined ? value
      : presentation.retain && this.hasReadyValue ? this.lastReadyValue
      : presentation.shown;

    this.show(next);

    if (writing !== this.revision) return;
    if (presentation === undefined) {
      this.lastReadyValue = next;
      this.hasReadyValue = true;
    }
  }

  /** What a stored JSX value or a page shows now. */
  get nodes(): readonly Node[] | null {
    return this.shown;
  }

  /** The namespace a printed row's view is filled in, as its mount would clone it. */
  get namespace(): 'html' | 'svg' {
    return this.owner.namespace ?? 'html';
  }

  /** Printed row `index`'s number, as its row's mount's clone would take it (`writeProgram`). */
  printedRowId(index: number): string | undefined {
    const parts = this.printedRowIds();
    return parts === undefined ? undefined : parts.before + (parts.first + index) + parts.after;
  }

  /**
   * The printed rows' numbers in parts, for a printer that writes them all: row `index`'s is
   * `before + (first + index) + after` (`printedRowId`). Undefined when the region is unnumbered.
   */
  printedRowIds(): { readonly before: string; readonly first: number; readonly after: string } | undefined {
    const scope = this.scope;
    return scope === undefined ? undefined : { before: `${scope.id}r`, first: this.printedFirst, after: 'v:0' };
  }

  first(): Node {
    throw new Error('auwla: a server region has no nodes to move');
  }

  moveBefore(): void {
    throw new Error('auwla: a server region has no nodes to move');
  }

  dispose(): void {
    this.revision++;
    this.clear();
    this.lastReadyValue = undefined;
    this.hasReadyValue = false;
    this.disposed = true;
  }

  remove(): void {
    this.dispose();
  }

  private show(value: unknown): void {
    const flat = FlatRenderList.of(value);
    if (flat !== undefined) {
      this.writeFlatList(flat);
      return;
    }

    if (Array.isArray(value)) {
      this.writeList(value);
      return;
    }

    if (isRenderablePage(value)) {
      this.writePage(value);
      this.current = undefined;
      return;
    }

    const captured = capturedRender(value);
    if (captured === undefined) {
      this.clear();
      this.text = textValue(value);
      this.current = undefined;
      return;
    }

    // A row cache reused this exact value, verified unchanged, with no edit since (`list-map.ts`).
    if (value === this.current && this.entry !== null && takeVerified(value as object, captured)) return;

    this.writeProgram(captured);
    this.current = value;
  }

  /** Opens the region for content other than text, as `open` writes the comment before the anchor. */
  private open(label: string): void {
    this.text = '';
    this.label = label;
  }

  private writeProgram(captured: CapturedRender): void {
    // The same JSX expression evaluated again changes its captures, not its identity; a new key
    // is a new identity, so it mounts again.
    const same = this.program === captured.program && Object.is(this.key, captured.key);
    if (same && this.entry !== null) {
      this.entry.update(captured.values);
      return;
    }
    const prints = printsFromValues(captured);
    if (same && prints && this.printed !== null) {
      this.printed = captured;
      return;
    }

    this.clear();
    this.open('aw:value');
    if (prints) {
      // The number the mount's clone takes first under `v` (`buildInScope`, `cloneView`), and the
      // mark a clone leaves that the HTML carries numbers.
      const scope = this.scope;
      if (scope !== undefined) scope.creations.cloned = true;
      this.printedId = scope === undefined ? undefined : `${scope.id}v:0`;
      this.printed = captured;
      this.program = captured.program;
      this.key = captured.key;
      return;
    }
    const owner = this.owner;
    // Unnumbered (no markers), the mount needs no scope and no closure for one.
    // A page written as text mounts what it can as text (`text-view.ts`).
    const mount = () => mountText(captured.program, captured.values, owner) ?? captured.program.mount(captured.values, owner);
    const entry = this.scope === undefined ? mount() : buildInScope(this.scope, 'v', mount);
    this.entry = entry;
    this.showNodes(entry.nodes);
    this.program = captured.program;
    this.key = captured.key;
  }

  private writeFlatList(flat: FlatRenderList): void {
    const writing = this.revision;
    if (this.rows === null && this.printedRows === null && this.flatRows === null) {
      this.clear();
      if (writing !== this.revision) return;
      this.open('aw:list');
      const scope = this.scope;
      if (scope !== undefined && flat.count > 0) scope.creations.cloned = true;
      this.printedFirst = this.rowsMade;
      this.rowsMade += flat.count;
      this.flatRows = flat;
      return;
    }
    this.writeList(flatToSparseList(flat));
  }

  private writeList(items: readonly unknown[]): void {
    const writing = this.revision;
    if (this.rows === null && this.printedRows === null && this.flatRows === null) {
      this.clear();
      if (writing !== this.revision) return;
      this.open('aw:list');
      this.writeFirstRows(items, writing);
      return;
    }
    if (this.printedRows !== null) this.rowsFromPrinted();
    else if (this.flatRows !== null) this.rowsFromFlat();

    const index = this.rowIndex ??= createRetainedListIndex<ViewRegion>();
    const next = index.reconcile(this.rows!, items, this.operations(), () => writing !== this.revision);
    if (writing !== this.revision) return;
    if (!this.indexed) index.clear();

    // In order already: a browser moves its rows to match, which a region need not.
    const rows = next.rows;
    this.rows = rows;
    for (let at = 0; at < rows.length && writing === this.revision; at++) {
      rows[at]!.write(next.values[at]);
    }
  }

  /** The list's row operations: they belong to the list, not to each update. */
  private operations(): RowOperations<ViewRegion> {
    return this.rowOperations ??= {
      identity: rowIdentity,
      create: (identity) => {
        const scope = this.scope;
        const rowScope = scope === undefined ? undefined : { creations: scope.creations, id: `${scope.id}r${this.rowsMade++}` };
        const row = new ViewRegion(this.owner, this.indexed, rowScope, '');
        row.identity = identity;
        return row;
      },
      remove(row) {
        row.remove();
      },
    };
  }

  /**
   * A list's first write. With no rows yet there is nothing to match: each item makes its row, in
   * order, and the row shows it (`readListValues`). While every item prints from
   * its values the items are kept instead (`printedRows`). At the first that does not, the rows
   * of those before it are made, which ran no authored code, so every item's key conversion,
   * getter and write runs as the general path runs it.
   */
  private writeFirstRows(items: readonly unknown[], writing: number): void {
    let operations: RowOperations<ViewRegion> | null = null;
    const length = readListLength(items);
    if (writing !== this.revision) return;
    const sized = length > 0 && length <= 4096;
    const printed: CapturedRender[] = sized ? new Array<CapturedRender>(length) : [];
    const values: unknown[] = sized ? new Array<unknown>(length) : [];
    let printedCount = 0;
    let indices: number[] | null = null;
    let rows: ViewRegion[] | null = null;
    let lastProgram: RenderProgram | null = null;
    let lastCheck: readonly number[] | undefined;
    let lastCheckLen = 0;
    for (let index = 0; index < length; index++) {
      const present = index in items;
      if (writing !== this.revision) return;
      if (!present) {
        // A hole: the rows after it take their identity from their index in the list.
        if (rows === null) {
          if (indices === null) {
            indices = new Array<number>(printedCount);
            for (let at = 0; at < printedCount; at++) indices[at] = at;
          }
        }
        continue;
      }
      const value = items[index];
      if (writing !== this.revision) return;
      if (rows === null) {
        const captured = capturedRender(value);
        if (captured !== undefined) {
          const key = captured.key;
          if (key === null || (typeof key !== 'object' && typeof key !== 'function')) {
            const program = captured.program;
            if (program !== lastProgram) {
              lastProgram = program;
              lastCheck = program.print?.values;
              lastCheckLen = lastCheck === undefined ? 0 : lastCheck.length;
            }
            if (lastCheck !== undefined) {
              const rowValues = captured.values;
              let printable = true;
              for (let i = 0; i < lastCheckLen; i++) {
                const entry = rowValues[lastCheck[i]!];
                if (entry !== null && (typeof entry === 'object' || typeof entry === 'function')) {
                  printable = false;
                  break;
                }
              }
              if (printable) {
                if (sized) {
                  printed[printedCount] = captured;
                  values[printedCount] = value;
                } else {
                  printed.push(captured);
                  values.push(value);
                }
                printedCount++;
                indices?.push(index);
                continue;
              }
            }
          }
        }
        if (sized) values.length = printedCount;
        rows = this.rowsFor(values, indices);
      }
      operations ??= this.operations();
      const identity = operations.identity(value, index);
      if (writing !== this.revision) return;
      rows.push(operations.create(identity, value));
      values.push(value);
    }

    if (rows === null) {
      if (sized && printedCount !== length) {
        printed.length = printedCount;
        values.length = printedCount;
      }
      // What each row's write would leave: its number taken, and a clone's mark on the HTML.
      const scope = this.scope;
      if (scope !== undefined && printedCount > 0) scope.creations.cloned = true;
      this.printedFirst = this.rowsMade;
      this.rowsMade += printedCount;
      this.printedRows = printed;
      this.printedValues = values;
      this.printedIndices = indices;
      return;
    }
    this.rows = rows;
    for (let index = 0; index < rows.length && writing === this.revision; index++) {
      rows[index]!.write(values[index]);
    }
  }

  /** A row for each of `values`, in order, its identity from its index in the list. */
  private rowsFor(values: readonly unknown[], indices: readonly number[] | null): ViewRegion[] {
    const operations = this.operations();
    const rows: ViewRegion[] = [];
    for (let at = 0; at < values.length; at++) {
      const value = values[at];
      const index = indices === null ? at : indices[at]!;
      rows.push(operations.create(operations.identity(value, index), value));
    }
    return rows;
  }

  /** The rows the printed items stand for, numbered and written as the first write would have. */
  private rowsFromPrinted(): void {
    const values = this.printedValues!;
    const indices = this.printedIndices;
    this.printedRows = null;
    this.printedValues = null;
    this.printedIndices = null;
    this.rowsMade = this.printedFirst;
    const rows = this.rowsFor(values, indices);
    this.rows = rows;
    for (let index = 0; index < rows.length; index++) rows[index]!.write(values[index]);
  }

  /** The rows the flat-buffered items stand for, materialized lazily for reconciliation. */
  private rowsFromFlat(): void {
    const flat = this.flatRows!;
    this.flatRows = null;
    const values = flatRowValues(flat);
    this.rowsMade = this.printedFirst;
    const rows = this.rowsFor(values, flat.indices);
    this.rows = rows;
    for (let index = 0; index < rows.length; index++) rows[index]!.write(values[index]);
  }

  /** A server page (`page(...)` returned by a server function), as the browser's slot shows one. */
  private writePage(value: Parameters<MountedPage['update']>[0]): void {
    const page = this.page;
    if (page !== null && page.accepts(value)) {
      page.update(value);
      return;
    }
    if (page !== null && page.holds(value)) return;
    this.clear();
    this.open('aw:page');
    const scope = this.scope;
    const mounted = buildInScope(scope, 'v', () => mountPage(value, scope?.creations));
    this.page = mounted;
    this.showNodes(mounted.nodes);
  }

  /**
   * A program's nodes are views and records, which change themselves later (a view's holes, a
   * prepared region's record), so what was mounted is what the region shows. Until 2026-12-12 it
   * read the fragment a browser's program left its nodes in.
   */
  private showNodes(nodes: readonly Node[]): void {
    this.shown = nodes;
  }

  /**
   * Drops the content and disposes what held it, as the browser's slot disposes before it removes
   * the range (`disposeBeforeRemoving`). Removing prints nothing on a server, so the content goes
   * first, and a disposal that throws still leaves none.
   */
  private clear(): void {
    // Content other than text opens with a label (`open`), so a region without one holds none:
    // every row's first write, and every text after text, ends here.
    if (this.label === null) return;
    this.rowIndex?.clear();
    this.rowIndex = null;
    this.rowOperations = null;
    const retired = this.entry;
    const retiredPage = this.page;
    const retiredRows = this.rows;
    this.entry = null;
    this.page = null;
    this.rows = null;
    this.shown = null;
    this.printed = null;
    // Printed rows hold nothing to dispose.
    this.printedRows = null;
    this.printedValues = null;
    this.printedIndices = null;
    this.flatRows = null;
    this.label = null;
    this.program = null;
    this.key = undefined;
    this.current = undefined;
    if (retired === null && retiredPage === null && retiredRows === null) return;
    retired?.dispose();
    retiredPage?.dispose();
    if (retiredRows !== null) for (const row of retiredRows) row.dispose();
  }
}
