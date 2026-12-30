/**
 * `items.map(callback)` that reuses each item's previous result while nothing
 * it depends on changed. Used only for callbacks the compiler proved
 * (`compiler/src/optimize/row-reuse.ts`). Such a callback:
 *
 * - makes no explicit call, store, deletion or suspension (`effects.ts`);
 * - returns JSX, a compiler-owned value no authored code mutates;
 * - is an arrow with at most two parameters, and reads nothing reactive except
 *   through tracked readers, besides its first argument and, when `usesIndex`,
 *   its second.
 *
 * So an item's result can change only if the item is another value, was edited
 * since (`mutatedSince`), sits at another index the callback reads, or a tracked
 * read changed (its row computation). Otherwise the previous result is the value
 * the callback would rebuild, and it is returned without calling the callback.
 * Each row's tracked reads are shared with the computation around the call, so
 * the site that called `map` still re-runs when any of them changes.
 *
 * The result array has native `map`'s shape: the same length, holes where the
 * source has them, and the callback runs with `(value, index, array)`.
 */
import { createComputation } from './computation';
import { mutationTime, rowNeedsEvaluation } from './mutation-clock';
import { iteratedItems, readListLength } from './list-values';
import { RenderValue } from './render-capture';

interface Row {
  readonly item: unknown;
  readonly index: number;
  readonly result: unknown;
  time: number;
  readonly computation: ReturnType<typeof createComputation> | null;
}

/** Only non-JSX results need an external record. Never modify authored objects. */
const verified = new WeakMap<object, number>();

/**
 * Whether `value` is currently verified unchanged without consuming the mark.
 * Used by fast paths that may bail out before committing.
 */
export function peekVerified(value: object, capture = RenderValue.read(value)): boolean {
  const time = capture !== undefined ? capture.verifiedAt : verified.get(value);
  return time === mutationTime();
}

/**
 * Whether a row cache just returned `value` unchanged, with every input
 * verified, and nothing at all was edited since. A value slot writing the same
 * value again may then skip re-checking it; once only.
 */
export function takeVerified(value: object, capture = RenderValue.read(value)): boolean {
  if (capture !== undefined) {
    const time = capture.verifiedAt;
    capture.verifiedAt = undefined;
    return time === mutationTime();
  }
  const time = verified.get(value);
  verified.delete(value);
  return time === mutationTime();
}

export interface RowCache {
  /**
   * `dense`: a hole is an `undefined` item, as `Array.from` gives one, instead of
   * a hole in the result, as native `map` leaves one.
   */
  map(array: readonly unknown[], callback: Function, dense?: boolean): unknown[];
}

/** `receiver.map(callback)`, through the cache when the receiver is an array. */
export function mapRows(receiver: any, cache: RowCache, callback: Function): unknown {
  return Array.isArray(receiver) ? cache.map(receiver, callback) : receiver.map(callback);
}

/**
 * `Array.from(items, callback)`, through the cache. The compiler emits it only
 * for the intrinsic `Array.from` (`compiler/src/optimize/mapping-calls.ts`),
 * and only with a callback of at most `(item, index)`, so passing the array as
 * the third argument shows nothing.
 */
export function fromRows(items: unknown, cache: RowCache, callback: Function): unknown[] {
  return cache.map(iteratedItems(items), callback, true);
}

/**
 * General first-unused matching after the ordered prefix changes. A duplicate
 * consumes the next occurrence, even when its callback has to run again.
 */
class Rows {
  private readonly first = new Map<unknown, Row>();
  private more: Map<unknown, { rows: Row[]; next: number }> | null = null;

  take(item: unknown): Row | undefined {
    const row = this.first.get(item);
    if (row === undefined) return undefined;
    const queue = this.more?.get(item);
    if (queue === undefined) this.first.delete(item);
    else {
      this.first.set(item, queue.rows[queue.next++]!);
      if (queue.next === queue.rows.length) this.more!.delete(item);
    }
    return row;
  }

  put(row: Row): void {
    if (!this.first.has(row.item)) {
      this.first.set(row.item, row);
      return;
    }
    const more = this.more ??= new Map();
    const queue = more.get(row.item);
    if (queue === undefined) {
      more.set(row.item, { rows: [row], next: 0 });
    } else {
      queue.rows.push(row);
    }
  }
}

/**
 * Consume the first unused occurrence in input order. A filter keeps taking
 * the next row after a gap. Index just the skipped rows, in case a later
 * item needs them. Every old row enters the index at most once.
 *
 * Pure front insertions and move-from-end-to-start keep `offset` intact
 * without flushing the entire remaining array into a Map.
 */
class RowMatcher {
  private offset = 0;
  private end: number;
  private misses = 0;
  private skippedOne: Row | null = null;
  private skipped: Rows | null = null;

  constructor(private readonly previous: readonly Row[] | null) {
    this.end = previous === null ? 0 : previous.length;
  }

  private putSkipped(row: Row): void {
    if (this.skipped === null && this.skippedOne === null) {
      this.skippedOne = row;
      return;
    }
    if (this.skipped === null) {
      this.skipped = new Rows();
      this.skipped.put(this.skippedOne!);
      this.skippedOne = null;
    }
    this.skipped.put(row);
  }

  private flushRemaining(): void {
    const previous = this.previous!;
    for (let i = this.offset; i < this.end; i++) {
      this.putSkipped(previous[i]!);
    }
    this.offset = this.end;
  }

  take(item: unknown): Row | undefined {
    if (this.skippedOne !== null && (this.skippedOne.item === item || Object.is(this.skippedOne.item, item))) {
      const hit = this.skippedOne;
      this.skippedOne = null;
      return hit;
    }
    const earlier = this.skipped?.take(item);
    if (earlier !== undefined) return earlier;
    if (this.previous === null || this.offset >= this.end) return undefined;

    const first = this.previous[this.offset]!;
    if (first.item === item || Object.is(first.item, item)) {
      this.offset++;
      return first;
    }

    if (this.offset + 1 < this.end) {
      const second = this.previous[this.offset + 1]!;
      if (second.item === item || Object.is(second.item, item)) {
        this.putSkipped(first);
        this.offset += 2;
        return second;
      }
    }

    // Allow one non-local scan so single front insertion (`insertFirst`) or
    // tail-to-front move skips building a Map; on repeated misses, reversals, or
    // shuffles, index the remaining rows once so matching stays strictly O(N).
    if (this.misses > 0) {
      this.flushRemaining();
      return this.skipped?.take(item);
    }
    this.misses++;

    let hit = -1;
    for (let i = this.offset + 2; i < this.end; i++) {
      const row = this.previous[i]!;
      if (row.item === item || Object.is(row.item, item)) {
        hit = i;
        break;
      }
    }
    if (hit < 0) return undefined;
    if (hit === this.end - 1) {
      this.end--;
      return this.previous[hit]!;
    }
    for (let i = this.offset; i < hit; i++) {
      this.putSkipped(this.previous[i]!);
    }
    this.offset = hit + 1;
    return this.previous[hit]!;
  }
}

/** One per call site and owner instance. `usesIndex`: the callback reads its second argument. */
export function createRowCache(usesIndex: boolean): RowCache {
  let rows: readonly Row[] | null = null;
  return {
    map(array, callback, dense = false) {
      const cached = rows;
      // Reading an array element can run a getter, reenter or throw. Detach
      // before that work: reentry gets its own lookup, and a failed pass never
      // exposes the partially consumed matching state to a later mapping.
      rows = null;
      const length = readListLength(array);
      const result = new Array<unknown>(length);
      if (length === 0) {
        // Release the complete lookup at once, including after reentry from
        // the length read. Empty lists need no replacement matching table.
        rows = null;
        return result;
      }
      const previous = new RowMatcher(cached);
      const next: Row[] = [];
      // Local to this pass. A getter can recursively enter this cache.
      let available: Row['computation'] = null;
      for (let index = 0; index < length; index++) {
        if (!dense && !(index in array)) continue;
        const item = array[index];
        let row = previous.take(item);
        if (row !== undefined) {
          // Map groups +0 and -0 together, but authored arithmetic can tell
          // them apart. The lookup finds a candidate; Object.is proves reuse.
          const sameItem = Object.is(row.item, item);
          const moved = usesIndex && row.index !== index;
          // Inspectors and tracked reads can run authored code. An edit during
          // the check can affect a part of the graph already visited.
          const checking = mutationTime();
          if (!sameItem || moved || rowNeedsEvaluation(item, row.time)
            || row.computation?.changed() || checking !== mutationTime()) {
            row = undefined;
          } else {
            row.time = checking;
          }
        }
        if (row === undefined) {
          const computation: ReturnType<typeof createComputation> = available ?? createComputation();
          const time = mutationTime();
          computation.begin();
          const value = callback(item, index, array);
          computation.end();
          available = computation.reusableForRow() ? computation : null;
          row = { item, index, result: value, time, computation: available === null ? computation : null };
        } else if (typeof row.result === 'object' && row.result !== null) {
          const capture = RenderValue.read(row.result);
          if (capture === undefined) verified.set(row.result, mutationTime());
          else capture.verifiedAt = mutationTime();
        }
        row.computation?.share();
        result[index] = row.result;
        next.push(row);
      }
      rows = next;
      return result;
    },
  };
}
