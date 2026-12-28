/**
 * `<ScrollView virtualize>`: Lynx's own `<list>`, which draws only the rows near the screen.
 *
 * Auwla makes the rows as it makes any others, so each has its state and its handlers whether it is seen or
 * not. What it costs a phone to show a row, its views, their styles and their layout, waits until the list
 * asks for the row, by its number, just before it comes on the screen:
 *
 *     Auwla's rows          this file                       Lynx's list
 *     [ a b c d … ]  ──▶  "there are 500 rows"  ──────▶
 *                         ◀──────  "row 12, please" (`componentAtIndex`)
 *                         puts row 12 in the list  ───▶   lays it out and shows it
 *
 * A row the list has let go of again (`enqueueComponent`) stays made, and is there at once when the
 * person scrolls back. A row that Auwla takes away leaves the list for good.
 *
 * What changes about the rows while the app updates is told to the list once, just before the page is next
 * shown (`beforeFlush`). The list wants to know which rows went and which came; the others stay as they
 * are, wherever the person has scrolled to.
 *
 * https://lynxjs.org/api/elements/built-in/list
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { afterFlush, beforeFlush } from '../tree/flush';

/** One direct child of the scroll view: something with a Lynx element of its own. */
export interface Row {
  readonly outerElement?: ElementRef;
  /** Settle this row's Lynx subtree just before the list attaches it (`componentAtIndex`). */
  prepareForList?(): void;
}

/** What a row holds a place with until it has been laid out, in CSS pixels: a guess at its height. */
const GUESSED_SIZE = 90;

/** How many rows are made ready past each end of the screen, so a quick scroll finds them there. */
const READY_ROWS = 6;

/** What the list tells of a flush that shows one of its rows (`__FlushElementTree`). */
interface RowFlush {
  readonly triggerLayout: true;
  readonly listID: number;
  readonly operationID?: number;
  readonly elementID?: number;
  readonly operationIDs?: readonly number[];
  readonly elementIDs?: readonly number[];
}
const flushRow = (element: ElementRef, options: RowFlush) => {
  (__FlushElementTree as (element: ElementRef, options: RowFlush) => void)(element, options);
};

let lastKey = 0;

export class RowList {
  readonly element: ElementRef;

  /** The rows as the list knows them, in order. */
  private shown: readonly Row[] = [];
  /** Each row's name in the list, which stays its own wherever it moves. */
  private readonly keys = new Map<Row, string>();
  /** The list item around each row the list has asked for. */
  private readonly items = new Map<Row, ElementRef>();
  /**
   * The items of rows that have left for good, kept as long as the list is. Lynx's list goes on pointing at an item it
   * has shown. Once nothing here holds the item, the engine frees it, and the next thing the list does with it ends
   * the app.
   */
  private readonly left: ElementRef[] = [];
  /** Whether the rows may have changed since the list was last told. */
  private changed = false;
  /** Whether the list has told Lynx about its rows at least once. */
  private flushed = false;
  /** Whether the list is on the page. One that has left it asks for nothing. */
  private open = true;

  /** The list's callbacks. It holds them weakly, so they are kept here. */
  private readonly rowAt = (_list: ElementRef, listID: number, index: number, operationID: number): number => {
    const item = this.itemFor(index);
    if (item === undefined) {
      return -1;
    }
    const elementID = __GetElementUniqueID(item);
    flushRow(item, { triggerLayout: true, operationID, elementID, listID });
    return elementID;
  };

  private readonly rowsAt = (_list: ElementRef, listID: number, indexes: readonly number[], operationIDs: readonly number[]): void => {
    const elementIDs = indexes.map((index) => {
      const item = this.itemFor(index);
      return item === undefined ? -1 : __GetElementUniqueID(item);
    });
    flushRow(this.element, { triggerLayout: true, operationIDs, elementIDs, listID });
  };

  /** A row has left the screen. It stays made, so there is nothing to do. */
  private readonly rowLeft = (): void => {};

  /** `rows` gives the scroll view's children that have an element, in order. */
  constructor(private readonly pageId: number, private readonly rows: () => readonly Row[]) {
    this.element = __CreateList(pageId, this.rowAt, this.rowLeft, {}, this.rowsAt as never);
    for (const [name, value] of Object.entries({
      // Lynx's newer list, the same on every host: the older one is each phone's own.
      'custom-list-name': 'list-container',
      'list-type': 'single',
      'span-count': 1,
      'scroll-orientation': 'vertical',
      'preload-buffer-count': READY_ROWS,
      // Each `scroll` says which rows show (`Scrolling.place`).
      'need-visible-item-info': true,
    })) {
      __SetAttribute(this.element, name, value);
    }
  }

  /** The rows have changed, or may have: tell the list with the next flush. */
  update(_child?: unknown): void {
    if (!this.changed) {
      this.changed = true;
      beforeFlush(() => this.tell());
    }
  }

  /** The list leaves the page, and may come back (`NativeNode.putAway`). */
  close(): void {
    this.open = false;
  }

  reopen(): void {
    this.open = true;
    this.update();
  }

  /** Whether `row` has already been materialized into a Lynx `list-item`. */
  hasItem(row: Row): boolean {
    return this.items.has(row);
  }

  /** How many rows the list currently holds (including rows queued before the first flush). */
  get count(): number {
    return this.shown.length > 0 ? this.shown.length : this.rows().length;
  }

  /** Whether the list has sent its initial `update-list-info` to Lynx. */
  get hasFlushed(): boolean {
    return this.flushed;
  }

  /** Estimated total height in CSS pixels before Lynx reports a measured `scrollHeight`. */
  get estimatedHeight(): number {
    return this.count * GUESSED_SIZE;
  }

  /** Show row `index` first, instead of the top. Only before the list is first shown. */
  startAt(index: number): void {
    __SetAttribute(this.element, 'initial-scroll-index', index);
  }

  /** The number of `row` in the list, or -1. */
  indexOf(row: Row): number {
    return this.shown.indexOf(row);
  }

  /** Tell the list which rows went and which came. */
  private tell(): void {
    this.changed = false;
    if (!this.open || isDestroyed()) {
      return;
    }

    const before = this.shown;
    const now = this.rows();
    const { removed, inserted } = difference(before, now);
    if (removed.length === 0 && inserted.length === 0) {
      return;
    }

    this.shown = now;
    this.flushed = true;
    __SetAttribute(this.element, 'update-list-info', {
      // By their places before the change.
      removeAction: removed,
      // By their places after it.
      insertAction: inserted.map((position) => ({
        position,
        type: 'row',
        'item-key': this.keyOf(now[position]!),
        'estimated-main-axis-size-px': GUESSED_SIZE,
      })),
      updateAction: [],
    });

    const staying = new Set(now);
    const gone = before.filter((row) => !staying.has(row));
    if (gone.length > 0) {
      // Once the list no longer shows them.
      afterFlush(() => this.forget(gone));
    }
  }

  /** Take rows that have left for good out of the list's element. */
  private forget(rows: readonly Row[]): void {
    const staying = new Set(this.rows());
    for (const row of rows) {
      const item = this.items.get(row);
      // One may have come back meanwhile.
      if (staying.has(row)) {
        continue;
      }
      this.keys.delete(row);
      if (item !== undefined) {
        this.items.delete(row);
        this.left.push(item);
        __RemoveElement(this.element, item);
      }
    }
  }

  private keyOf(row: Row): string {
    let key = this.keys.get(row);
    if (key === undefined) {
      key = `row-${++lastKey}`;
      this.keys.set(row, key);
    }
    return key;
  }

  /** The list item with row `index` in it, in the list. */
  private itemFor(index: number): ElementRef | undefined {
    const row = this.shown[index];
    if (row === undefined || !this.open) {
      return undefined;
    }

    let item = this.items.get(row);
    if (item === undefined) {
      row.prepareForList?.();
      if (row.outerElement === undefined) {
        return undefined;
      }
      item = __CreateElement('list-item', this.pageId);
      __SetAttribute(item, 'item-key', this.keyOf(row));
      __AppendElement(item, row.outerElement);
      __AppendElement(this.element, item);
      this.items.set(row, item);
    }
    return item;
  }
}

/**
 * What to take out of `before` and put in to get `now`: places in `before`, and places in `now`. As many
 * rows as can keep their order stay where they are, so moving one row moves only that one.
 */
export function difference<Item>(before: readonly Item[], now: readonly Item[]): { removed: number[]; inserted: number[] } {
  const places = new Map(before.map((item, place) => [item, place]));
  const kept = longestRising(now.map((item) => places.get(item) ?? -1));

  const staying = new Set(kept.map((place) => now[place] as Item));
  const keptPlaces = new Set(kept);
  return {
    removed: before.flatMap((item, place) => (staying.has(item) ? [] : [place])),
    inserted: now.flatMap((_item, place) => (keptPlaces.has(place) ? [] : [place])),
  };
}

/** The places of a longest run of `values` that rises, leaving out the negative ones. */
function longestRising(values: readonly number[]): number[] {
  /** For each length, the place of the smallest value such a run can end with. */
  const ends: number[] = [];
  /** The place before each in its run. */
  const previous: number[] = [];

  for (const [place, value] of values.entries()) {
    if (value < 0) {
      continue;
    }
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[ends[middle]!]! < value) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    previous[place] = low === 0 ? -1 : ends[low - 1]!;
    ends[low] = place;
  }

  const run: number[] = [];
  for (let place = ends[ends.length - 1] ?? -1; place !== -1; place = previous[place]!) {
    run.unshift(place);
  }
  return run;
}
