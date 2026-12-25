/** Native first-unused behavior and retained-index work, without timing claims. */
import { afterEach, expect, it } from 'bun:test';
import { createRetainedListIndex, identityOf, ListPass, type Identity } from '../src/list-index';
import type { RowOperations } from '../src/list-values';
import { reconcileList } from './reference-list';

interface Row {
  readonly identity: string;
  readonly instance: number;
}

function operations() {
  let next = 0;
  const removed: Row[] = [];
  const actions: RowOperations<Row> = {
    identity: (value) => String(value),
    create: (identity) => ({ identity, instance: next++ }),
    remove: (row) => removed.push(row),
  };
  return { actions, removed };
}

it('matches the general path through duplicate keys, reorder, insertion and removal', () => {
  const indexed = createRetainedListIndex<Row>();
  const fast = operations();
  const general = operations();
  let fastRows: Row[] = [];
  let generalRows: Row[] = [];
  const inputs = [
    ['a', 'b', 'b', 'c'],
    ['b', 'a', 'b', 'd'],
    ['b', 'b', 'a', 'd'],
    ['d', 'a'],
    [],
    ['a', 'a', 'b'],
  ];
  for (const values of inputs) {
    fastRows = indexed.reconcile(fastRows, values, fast.actions).rows;
    generalRows = reconcileList(generalRows, values, general.actions).rows;
    expect(fastRows).toEqual(generalRows);
    expect(fast.removed).toEqual(general.removed);
  }
});

it('matches every three-step sequence of binary-key lists up to length three', () => {
  const inputs: string[][] = [[]];
  for (let length = 1; length <= 3; length++) {
    for (let pattern = 0; pattern < 2 ** length; pattern++) {
      inputs.push(Array.from({ length }, (_, index) => (pattern & (1 << index)) === 0 ? 'a' : 'b'));
    }
  }
  for (const first of inputs) {
    for (const second of inputs) {
      for (const third of inputs) {
        const indexed = createRetainedListIndex<Row>();
        const fast = operations();
        const general = operations();
        let fastRows: Row[] = [];
        let generalRows: Row[] = [];
        const sequence = [first, second, third];
        for (const values of sequence) {
          fastRows = indexed.reconcile(fastRows, values, fast.actions).rows;
          generalRows = reconcileList(generalRows, values, general.actions).rows;
          expect({ sequence, rows: fastRows, removed: fast.removed }).toEqual({
            sequence,
            rows: generalRows,
            removed: general.removed,
          });
        }
      }
    }
  }
});

it('keeps dense previous positions across sparse edits', () => {
  const indexed = createRetainedListIndex<Row>();
  const { actions } = operations();
  const first = indexed.reconcile([], ['a', 'b', 'c'], actions);
  const next = indexed.reconcile(first.rows, ['new', , 'a', 'c'], actions);
  expect(next.entries.map(entry => entry.position)).toEqual([-1, 0, 2]);
  const reordered = indexed.reconcile(next.rows, ['c', 'new', 'a'], actions);
  expect(reordered.entries.map(entry => entry.position)).toEqual([2, 0, 1]);
  expect(reordered.ordered).toBe(false);
});

it('recovers from a throwing key conversion without keeping a partial index', () => {
  const indexed = createRetainedListIndex<Row>();
  const { actions, removed } = operations();
  const previous = indexed.reconcile([], ['a', 'b'], actions).rows;
  const throwing = {
    toString() {
      throw new Error('native key failure');
    },
  };
  expect(() => indexed.reconcile(previous, ['new', throwing], actions)).toThrow('native key failure');
  const next = indexed.reconcile(previous, ['b', 'a', 'new'], actions).rows;
  expect(next[0]).toBe(previous[1]);
  expect(next[1]).toBe(previous[0]);
  // The abandoned 'new' row is not reused by a later reconciliation.
  expect(next[2]?.instance).toBe(3);
  expect(removed).toEqual([]);
});

it('keeps nested reconciliations independent when a key conversion reenters', () => {
  const indexed = createRetainedListIndex<Row>();
  const { actions } = operations();
  const previous = indexed.reconcile([], ['a', 'b'], actions).rows;
  let nested: Row[] = [];
  const reentrant = {
    toString() {
      nested = indexed.reconcile(previous, ['b', 'a'], actions).rows;
      return 'b';
    },
  };
  const next = indexed.reconcile(previous, ['a', reentrant], actions).rows;
  expect(next).toEqual(previous);
  expect(nested).toEqual([previous[1]!, previous[0]!]);
  expect(indexed.reconcile(nested, ['a', 'b'], actions).rows).toEqual(previous);
});

it('preserves inherited children, getter order and native proxy length conversion', () => {
  const indexed = createRetainedListIndex<Row>();
  const { actions } = operations();
  const reads: string[] = [];
  const source = new Array(4);
  const prototype = Object.create(Array.prototype);
  Object.defineProperty(prototype, 1, {
    get() {
      reads.push('inherited');
      return 'a';
    },
  });
  Object.setPrototypeOf(source, prototype);
  Object.defineProperty(source, 3, {
    get() {
      reads.push('own');
      return 'b';
    },
  });
  const values = new Proxy(source, {
    get(target, key, receiver) {
      if (key === 'length') {
        return 3.9;
      }
      return Reflect.get(target, key, receiver);
    },
  });
  const next = indexed.reconcile([], values, actions);
  expect(next.values).toEqual(['a']);
  expect(reads).toEqual(['inherited']);
});

const NativeMap = globalThis.Map;
afterEach(() => {
  globalThis.Map = NativeMap;
});

it('never probes inherited properties beyond the internal row array', () => {
  const rows = [{ position: 0, identity: 1, taken: 0, duplicate: false }];
  const prototype = Object.create(Array.prototype);
  for (const key of ['-2', '-1', '1', '2']) {
    Object.defineProperty(prototype, key, { get() { throw Error('outside rows ' + key); } });
  }
  Object.setPrototypeOf(rows, prototype);
  const pass = new ListPass(rows, 1, null, 1);
  expect(pass.take(3)).toBeUndefined();
  pass.keep(pass.take(1)!);
  expect(pass.take(0)).toBeUndefined();
  expect(pass.removed()).toEqual([]);
});

it('filters isolated gaps without indexing every survivor and still finds earlier keys', () => {
  const rows = Array.from({ length: 100 }, (_, position) => ({
    position, identity: position, taken: 0, duplicate: false,
  }));
  const pass = new ListPass(rows, 1, null, 99);
  for (let i = 1; i < rows.length; i += 2) {
    const row = pass.take(i)!;
    expect(row).toBe(rows[i]!);
    pass.keep(row);
  }
  expect(pass.identities).toBeNull();
  pass.keep(pass.take(0)!);
  expect(pass.ordered).toBe(false);
  expect(pass.take(1)).toBeUndefined();
  expect(pass.duplicate).toBe(true);
  expect(pass.removed()).toEqual(rows.filter(row => row.position > 0 && row.position % 2 === 0));
});

it('does not scan the previous rows for removals after retaining all of them', () => {
  let reads = 0;
  const rows = Array.from({ length: 100 }, (_, position) => ({
    position, identity: position, taken: 0,
    get duplicate() { reads++; return false; },
  }));
  const pass = new ListPass(rows, 1, null, 99);
  for (const row of rows) pass.keep(row);
  expect(pass.removed()).toEqual([]);
  expect(reads).toBe(0);
});

it('builds one matching map for repeated 1000-row work instead of one per update', () => {
  let builds = 0;
  globalThis.Map = class CountedMap<Key, Value> extends NativeMap<Key, Value> {
    constructor(entries?: Iterable<readonly [Key, Value]> | null) {
      super(entries);
      builds++;
    }
  };
  const values = Array.from({ length: 1000 }, (_, index) => String(index));
  const fast = operations();
  const general = operations();
  const indexed = createRetainedListIndex<Row>();
  let fastRows: Row[] = [];
  for (let update = 0; update < 30; update++) {
    fastRows = indexed.reconcile(fastRows, values, fast.actions).rows;
    values.reverse();
  }
  const retainedBuilds = builds;
  builds = 0;
  let generalRows: Row[] = [];
  for (let update = 0; update < 30; update++) {
    generalRows = reconcileList(generalRows, values, general.actions).rows;
    values.reverse();
  }
  const generalBuilds = builds;
  indexed.clear();
  indexed.reconcile(fastRows, values, fast.actions);
  const afterClear = builds - generalBuilds;
  globalThis.Map = NativeMap;
  expect(retainedBuilds).toBe(1);
  expect(generalBuilds).toBe(30);
  expect(afterClear).toBe(1);
});

function numericOperations() {
  let next = 0;
  type NumericRow = { readonly identity: Identity; readonly instance: number };
  const actions: RowOperations<NumericRow> = {
    identity: identityOf,
    create: (identity) => ({ identity, instance: next++ }),
    remove() {},
  };
  return { actions, rows: [] as NumericRow[] };
}

it('matches 2-row swaps on sequential numeric identities without allocating a lookup map', () => {
  let builds = 0;
  globalThis.Map = class CountedMap<Key, Value> extends NativeMap<Key, Value> {
    constructor(entries?: Iterable<readonly [Key, Value]> | null) {
      super(entries);
      builds++;
    }
  };
  const { actions } = numericOperations();
  const indexed = createRetainedListIndex<{ readonly identity: Identity; readonly instance: number }>();
  const items = Array.from({ length: 100 }, (_, i) => i + 1);
  let rows = indexed.reconcile([], items, actions).rows;
  const swapped = items.slice();
  swapped[1] = items[98]!;
  swapped[98] = items[1]!;
  rows = indexed.reconcile(rows, swapped, actions).rows;
  const swapBuilds = builds;
  expect(rows.map((r) => r.identity)).toEqual(swapped);
  // Swap again (previous list is non-sequential now -> builds one map lazily).
  const swappedBack = swapped.slice();
  swappedBack[1] = items[1]!;
  swappedBack[98] = items[98]!;
  rows = indexed.reconcile(rows, swappedBack, actions).rows;
  globalThis.Map = NativeMap;
  expect(swapBuilds).toBe(0);
  expect(builds).toBe(1);
  expect(rows.map((r) => r.identity)).toEqual(items);
});

it('handles duplicates, floats, and key-type changes safely when sequential base is active', () => {
  const { actions } = numericOperations();
  const indexed = createRetainedListIndex<{ readonly identity: Identity; readonly instance: number }>();
  let rows = indexed.reconcile([], [1, 2, 3, 4], actions).rows;
  // Duplicate identity 2 triggers duplicate handling even though identityBase === 1.
  rows = indexed.reconcile(rows, [1, 2, 2, 4], actions).rows;
  expect(rows.map((r) => r.identity)).toEqual([1, 2, 2, 4]);
  // Float identity and string identity fallback.
  rows = indexed.reconcile(rows, [1, 2.5, '4', 4], actions).rows;
  expect(rows.map((r) => r.identity)).toEqual([1, 2.5, 4, 4]);
});
