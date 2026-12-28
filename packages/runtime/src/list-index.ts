/** Shared matching for compiled elements and variable-width value slots. */
import { readListValues, type ListValues, type RowOperations, type ValueRow } from './list-values';

export type Identity = number | string;

/**
 * A row's identity: the key as a string, by value (`1` and `'1'` are one identity),
 * or its position without a key. Building a string per row costs real time on a large
 * list, so a number stands for itself and a string spelling that number becomes it.
 */
export function identityOf(key: unknown, index: number): Identity {
  if (key === undefined || key === null) return `#${index}`;
  if (typeof key === 'number' && Number.isFinite(key)) return key;

  const text = String(key);
  const first = text.charCodeAt(0);

  // Only a digit or `-` can start a canonical finite number.
  if ((first >= 48 && first <= 57) || first === 45) {
    const value = +text;
    if (Number.isFinite(value) && String(value) === text) return value;
  }
  // `#<index>` is a position. Doubling a key's leading `#` keeps every key apart
  // from every position, and from every other key.
  return first === 35 ? `#${text}` : text;
}

/**
 * Whether making `key` an identity runs the program's own `toString`. Who skips making identities that nothing needs
 * still makes this one, and once: what the program does there happens as often as on any other page.
 */
export function convertsItself(key: unknown): boolean {
  return (typeof key === 'object' && key !== null) || typeof key === 'function';
}

export interface ListRow {
  readonly identity: Identity;
  /** Old list position, or -1 for a row first seen in this pass. */
  position: number;
  /** Only the first occurrence of each identity can ever be reused. */
  readonly duplicate: boolean;
  taken: number;
}

/**
 * A pass owns its tentative matches. Callers resolve a key once, in source order,
 * before calling take. Row creation and updating can then run authored code before
 * the next item is read. Only commit the resulting index after a successful pass.
 */
export class ListPass<Row extends ListRow> {
  readonly created: Row[] = [];
  private kept = 0;
  last = -1;
  ordered = true;
  duplicate = false;

  constructor(
    private readonly previous: readonly Row[],
    private readonly stamp: number,
    public identities: Map<Identity, Row> | null,
    public greatest: number,
    private readonly identityBase?: number,
  ) {}

  lookup(): Map<Identity, Row> {
    if (this.identities === null) {
      this.identities = new Map();
      for (const row of this.created) {
        if (!row.duplicate) this.identities.set(row.identity, row);
      }
      // A committed row replaced by a different raw key owns its identity until commit.
      for (const row of this.previous) {
        if (!row.duplicate) this.identities.set(row.identity, row);
      }
    }
    return this.identities;
  }

  /** Internal rows are dense. Never consult an inherited property outside
   * the committed list when probing for an adjacent run. */
  neighbor(offset: number): Row | undefined {
    const position = this.last + offset;
    if (position < 0 || position >= this.previous.length) return undefined;
    return this.previous[position];
  }

  private candidate(offset: number, identity: Identity): Row | undefined {
    const row = this.neighbor(offset);
    if (row?.identity === identity && !row.duplicate && row.taken !== this.stamp) return row;
    return undefined;
  }

  /** Try adjacent runs and sequential numeric positions before allocating a lookup. */
  take(identity: Identity): Row | undefined {
    this.duplicate = false;
    if (typeof identity === 'number' && identity > this.greatest) return undefined;
    let row = this.candidate(1, identity) ?? this.candidate(-1, identity);
    if (row === undefined) {
      // A filter often skips just one row. Look across that gap without
      // consuming it. A later move can still take the skipped occurrence.
      if (this.identities === null) row = this.candidate(2, identity);
      if (row === undefined && this.identityBase !== undefined && typeof identity === 'number') {
        const at = identity - this.identityBase;
        if (at >= 0 && at < this.previous.length) {
          const direct = this.previous[at];
          if (direct !== undefined && direct.identity === identity && !direct.duplicate) {
            if (direct.taken === this.stamp) {
              this.duplicate = true;
              return undefined;
            }
            row = direct;
          }
        }
      }
      if (row === undefined) {
        row = this.lookup().get(identity);
        if (row === undefined) return undefined;
        if (row.taken === this.stamp) {
          this.duplicate = true;
          return undefined;
        }
      }
    }
    row.taken = this.stamp;
    return row;
  }

  keep(row: Row): void {
    this.kept++;
    row.taken = this.stamp;
    if (row.position < this.last) this.ordered = false;
    this.last = row.position;
  }

  add(row: Row, replacing = false): void {
    this.created.push(row);
    if (typeof row.identity === 'number' && row.identity > this.greatest) {
      this.greatest = row.identity;
    }
    if (!row.duplicate && !replacing) this.identities?.set(row.identity, row);
  }

  /** Dispose unmatched first occurrences in old order, then the old duplicates. */
  removed(): Row[] {
    const removed: Row[] = [];
    // Only a distinct old first occurrence can be kept. Duplicates and
    // replacements always need the normal disposal pass.
    if (this.kept === this.previous.length) return removed;
    let duplicates = false;
    for (const row of this.previous) {
      if (row.duplicate) duplicates = true;
      else if (row.taken !== this.stamp) removed.push(row);
    }
    if (duplicates) {
      for (const row of this.previous) {
        if (row.duplicate) removed.push(row);
      }
    }
    if (removed.length > 0 && removed.length === this.previous.length) {
      this.identities = null;
    } else if (this.identities !== null) {
      for (const row of removed) {
        if (!row.duplicate) this.identities.delete(row.identity);
      }
    }
    return removed;
  }
}

interface IndexedRow<Row> extends ListRow {
  readonly row: Row;
}

interface CachedIndex<Row> {
  readonly greatest: number;
  readonly identityBase?: number;
  readonly rows: readonly Row[];
  readonly entries: IndexedRow<Row>[];
  readonly lookup: Map<Identity, IndexedRow<Row>> | null;
}

interface MatchedValues<Row extends ValueRow> extends ListValues<Row> {
  readonly entries: IndexedRow<Row>[];
  readonly ordered: boolean;
  readonly created: readonly IndexedRow<Row>[];
}

export interface RetainedListIndex<Row extends ValueRow> {
  reconcile(previous: readonly Row[], items: readonly unknown[], operations: RowOperations<Row>, superseded?: () => boolean): MatchedValues<Row>;
  clear(): void;
}

/** Rebuild only after a throw, reentry, fresh mount or a caller explicitly discarding its index. */
function restore<Row extends ValueRow>(rows: readonly Row[]): CachedIndex<Row> {
  if (rows.length === 0) return { rows, entries: [], lookup: null, greatest: -Infinity };
  let greatest = -Infinity;
  const firstIdentity = rows[0]!.identity;
  let identityBase: number | undefined = typeof firstIdentity === 'number' && Number.isSafeInteger(firstIdentity)
    ? firstIdentity
    : undefined;
  let lookup: Map<Identity, IndexedRow<Row>> | null = null;
  const entries = new Array<IndexedRow<Row>>(rows.length);
  for (let position = 0; position < rows.length; position++) {
    const row = rows[position]!;
    const identity = row.identity;
    let duplicate = false;
    if (typeof identity === 'number' && identity > greatest) {
      greatest = identity;
    } else {
      if (lookup === null) {
        lookup = new Map();
        for (let j = 0; j < position; j++) {
          const prev = entries[j]!;
          lookup.set(prev.identity, prev);
        }
      }
      duplicate = lookup.has(identity);
    }
    if (identityBase !== undefined && (typeof identity !== 'number' || !Number.isSafeInteger(identity) || identity !== identityBase + position)) {
      identityBase = undefined;
    }
    const entry: IndexedRow<Row> = { row, identity, position, duplicate, taken: 0 };
    if (lookup !== null && !duplicate) lookup.set(identity, entry);
    entries[position] = entry;
  }
  return { rows, entries, lookup, greatest, identityBase };
}

export function createRetainedListIndex<Row extends ValueRow>(): RetainedListIndex<Row> {
  let cached: CachedIndex<Row> | null = null;
  let stamp = 0;
  return {
    reconcile(previous, items, operations, superseded) {
      const prior = cached?.rows === previous ? cached : restore(previous);
      // Detach before getters, key conversions and cleanup. A nested pass has
      // independent marks even if its caller resumes after it returns.
      cached = null;
      const current = ++stamp;
      for (let i = 0; i < prior.entries.length; i++) prior.entries[i]!.position = i;
      const pass = new ListPass(prior.entries, current, prior.lookup, prior.greatest, prior.identityBase);
      const entries: IndexedRow<Row>[] = [];
      let nextBase: number | undefined;
      const next = readListValues(items, (value, index) => {
        const identity = operations.identity(value, index);
        let entry = pass.take(identity);
        if (entry === undefined) {
          const row = operations.create(identity, value);
          entry = { row, identity, position: -1, duplicate: pass.duplicate, taken: current };
          pass.add(entry);
        } else {
          pass.keep(entry);
        }
        const position = entries.length;
        if (position === 0) {
          if (typeof identity === 'number' && Number.isSafeInteger(identity)) nextBase = identity;
        } else if (nextBase !== undefined && (typeof identity !== 'number' || !Number.isSafeInteger(identity) || identity !== nextBase + position)) {
          nextBase = undefined;
        }
        entries.push(entry);
        return entry.row;
      }, superseded);
      const removed = pass.removed();
      if (removed.length > 0 && !superseded?.()) {
        if (entries.length === 0 && removed.length > 1 && operations.removeAll !== undefined) {
          operations.removeAll(removed.map((entry) => entry.row), superseded);
        } else {
          for (const entry of removed) {
            if (superseded?.()) break;
            operations.remove(entry.row);
          }
        }
      }
      if (!superseded?.()) {
        cached = {
          rows: next.rows,
          entries,
          lookup: pass.identities,
          greatest: entries.length ? pass.greatest : -Infinity,
          identityBase: entries.length ? nextBase : undefined,
        };
      }
      return { ...next, entries, ordered: pass.ordered, created: pass.created };
    },
    clear() {
      cached = null;
    },
  };
}
