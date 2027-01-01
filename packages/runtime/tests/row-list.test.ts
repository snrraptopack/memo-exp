import { expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { createRowList, uneditedItems, type RowEntry } from '../src/row-list';
import { reconcileList } from './reference-list';
import { createComputation, publishVersions, trackRead } from '../src/computation';

const document = new Window().document as unknown as Document;

interface Item { readonly key: unknown; readonly label: string }

const owner = { id: 'rows', entity: undefined, batch: null };

/** Selection work as row updates and key evaluations, independently of the compiler. */
function routedHarness(keys: readonly unknown[]) {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let selected: unknown = undefined;
  let version = 0;
  let keyReads = 0;
  let updating: ((item: Item) => void) | undefined;
  const updated: unknown[] = [];
  const observedKeys = new WeakMap<Item, unknown>();
  const list = createRowList(anchor, owner, (item) => {
    keyReads++;
    const key = (item as Item).key;
    observedKeys.set(item as Item, key);
    return key;
  }, (item, index) => {
    const node = document.createElement('li');
    const show = (value: unknown, at: number) => {
      const row = value as Item;
      node.textContent = `${row.label}:${at}`;
      node.className = selected === row.key ? 'on' : '';
    };
    show(item, index);
    return {
      node, dispose() {},
      update(item, index) { updated.push(observedKeys.get(item as Item)); updating?.(item as Item); show(item, index); },
    };
  }, ['key']);
  list.route(() => selected, () => version);
  let items = keys.map((key) => ({ key, label: String(key) }));
  const map = (next: Item[] = items) => {
    items = next;
    list.map(items, () => {}, undefined);
  };
  map();
  return {
    parent, list, updated, map, items: () => items, keyReads: () => keyReads,
    select(value: unknown) { selected = value; version++; },
    update() { if (list.changed()) map(); list.refresh(); },
    onUpdate(callback: (item: Item) => void) { updating = callback; },
    reset() { updated.length = 0; keyReads = 0; },
  };
}

it('routes consecutive keys directly, then handles gaps, moves and key type changes', () => {
  const h = routedHarness([-4, -3, -2, -1]);
  const set = Map.prototype.set;
  let indexed = 0;
  try {
    Map.prototype.set = function (key, value) {
      if (value && typeof value === 'object' && 'identity' in value && 'taken' in value) indexed++;
      set.call(this, key, value);
      return this;
    };
    for (const key of [0, '-3', -3, -1, Infinity]) {
      h.select(key);
      h.update();
    }
  } finally {
    Map.prototype.set = set;
  }
  expect(indexed).toBe(0);
  expect(h.updated).toEqual([-3, -3, -1, -1]);
  h.map(h.items().filter(item => item.key !== -3));
  h.reset();
  h.select(-2);
  h.update();
  expect(h.updated).toEqual([-2]);
  h.map([...h.items()].reverse());
  h.reset();
  h.select(-4);
  h.update();
  expect(h.updated).toEqual([-2, -4]);
  h.map(h.items().map(item => ({ ...item, key: String(item.key) })));
  h.reset();
  h.select('-4');
  h.update();
  expect(h.updated).toEqual(['-4']);
  h.list.dispose();
});

it('routes a 10k-row selection to its old and new key without scanning or moving rows', () => {
  const h = routedHarness(Array.from({ length: 10000 }, (_, index) => index + 1));
  const first = h.parent.firstChild;
  h.reset();
  h.select(9000);
  h.update();
  expect(h.updated).toEqual([9000]);
  expect(h.keyReads()).toBe(0);
  h.reset();
  h.select(1);
  h.update();
  expect(h.updated).toEqual([1, 9000]);
  expect(h.keyReads()).toBe(0);
  expect(h.parent.firstChild).toBe(first);
  expect(h.parent.querySelectorAll('.on')).toHaveLength(1);
  h.reset();
  h.select(1);
  h.update();
  expect(h.updated).toEqual([]);
  h.map([...h.items()].reverse());
  h.reset();
  h.select(9000);
  h.update();
  expect(h.updated).toEqual([9000, 1]);
  expect(h.parent.querySelector('.on')?.textContent).toBe('9000:1000');
  h.map([]);
  h.reset();
  h.select(10000);
  h.update();
  expect(h.updated).toEqual([]);
  h.list.dispose();
});

it.each([[1, 1], [1, '1'], [null, 2], [undefined, 2], [{ id: 1 }, 2]])(
  'keeps full mapping for duplicate, absent or authored object keys: %p', (...keys) => {
    const h = routedHarness(keys);
    h.reset();
    h.select(keys[0]);
    expect(h.list.changed()).toBe(true);
    h.update();
    expect(h.keyReads()).toBe(keys.length);
    expect(h.parent.querySelectorAll('.on')).toHaveLength(keys.filter((key) => key === keys[0]).length);
    h.list.dispose();
  },
);

it('keeps routing recoverable after a throwing update and stops a superseded refresh', () => {
  const h = routedHarness([1, 2, 3]);
  h.select(1);
  h.update();
  h.onUpdate(() => { throw new Error('row update'); });
  h.select(2);
  expect(() => h.list.refresh()).toThrow('row update');
  h.onUpdate(() => {});
  h.update();
  expect(h.parent.querySelector('.on')?.textContent).toBe('2:1');
  let reenter = true;
  h.onUpdate(() => { if (reenter) { reenter = false; h.map([h.items()[2]!]); } });
  h.select(3);
  h.update();
  expect(h.parent.textContent).toBe('3:0');
  h.list.dispose();
  h.reset();
  h.select(1);
  h.update();
  expect(h.updated).toEqual([]);
});

it('uses strict comparison for signed zero, NaN, symbols and object selection values', () => {
  const symbol = Symbol('row');
  const h = routedHarness([0, NaN, symbol]);
  h.reset();
  h.select(-0); h.update();
  expect(h.updated).toEqual([0]);
  h.reset();
  h.select(0); h.update();
  expect(h.updated).toEqual([]);
  h.select(NaN); h.update();
  expect(h.updated).toEqual([0]);
  expect(h.parent.querySelectorAll('.on')).toHaveLength(0);
  h.reset();
  h.select(symbol); h.update();
  expect(h.updated).toEqual([symbol]);
  h.reset();
  h.select({ toString() { throw new Error('unexpected conversion'); } });
  h.update();
  expect(h.updated).toEqual([symbol]);
  h.list.dispose();
});

it('keeps accessor and inherited key reads on the full map path', () => {
  const h = routedHarness([1]);
  let getters = 0;
  h.map([{ get key() { getters++; return 1; }, label: 'getter' }]);
  h.reset(); getters = 0;
  h.select(1);
  expect(h.list.changed()).toBe(true);
  h.update();
  expect(h.keyReads()).toBe(1);
  expect(getters).toBe(2);
  h.map([Object.assign(Object.create({ key: 2 }), { label: 'inherited' })]);
  h.reset();
  h.select(2);
  expect(h.list.changed()).toBe(true);
  h.update();
  expect(h.keyReads()).toBe(1);
  expect(h.parent.querySelector('.on')?.textContent).toBe('inherited:0');
  h.list.dispose();
});

it('unsubscribes shared routes even when a row throws during disposal', () => {
  const anchor = document.createTextNode('');
  document.createElement('ul').append(anchor);
  const key = {};
  let version = 0, notifications = 0;
  const list = createRowList(anchor, { ...owner, batch: { mark: () => { notifications++; } } as never }, (item) => item, () => ({
    node: document.createElement('li'), update() {}, dispose() { throw new Error('dispose'); },
  }), []);
  list.route(() => 1, () => version, key);
  list.map([1], () => {}, undefined);
  expect(() => list.dispose()).toThrow('dispose');
  version++;
  publishVersions([key]);
  expect(notifications).toBe(0);
});

it('lets descriptor-guard reentry supersede the mapping pass it interrupted', () => {
  const h = routedHarness([1]);
  let reenter = true;
  const outer = new Proxy({ key: 2, label: 'outer' }, {
    getOwnPropertyDescriptor(target, member) {
      if (reenter && member === 'key') {
        reenter = false;
        h.map([{ key: 9, label: 'inner' }]);
      }
      return Reflect.getOwnPropertyDescriptor(target, member);
    },
  });
  h.map([outer]);
  expect(h.parent.textContent).toBe('inner:0');
  h.list.dispose();
});

it('collects reads newly reached during a targeted update and releases route subscriptions', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const selectedKey = {};
  const themeKey = {};
  let selected = 0, version = 0, themeVersion = 0;
  let notifications = 0;
  const list = createRowList(anchor, { ...owner, batch: { mark: () => { notifications++; } } as never },
    (item) => item, (item) => {
      const node = document.createElement('li');
      return { node, dispose() {}, update() { if (selected === item) trackRead(() => themeVersion, null, themeKey); } };
    }, []);
  list.route(() => selected, () => version, selectedKey);
  const site = createComputation();
  site.begin();
  list.map([1, 2], () => {}, undefined);
  site.end();
  selected = 1; version++;
  publishVersions([selectedKey]);
  expect(notifications).toBe(1);
  list.refresh(site);
  themeVersion++;
  expect(site.changed()).toBe(true);
  list.dispose();
  notifications = 0;
  selected = 2; version++;
  publishVersions([selectedKey]);
  expect(notifications).toBe(0);
  site.dispose();
});

/** A row list over a fresh parent, logging what it creates, updates and disposes. */
function harness(keyed = true) {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const log: string[] = [];
  let created = 0;
  const entries = new Map<Node, { id: number; item: Item; index: number }>();
  const list = createRowList(anchor, owner, keyed ? (item) => (item as Item).key : null, (item, index) => {
    const id = ++created;
    const node = document.createElement('li');
    const state = { id, item: item as Item, index };
    entries.set(node, state);
    node.textContent = (item as Item).label;
    log.push(`create ${id}`);
    const entry: RowEntry = {
      node,
      update(next, at) {
        state.item = next as Item;
        state.index = at;
        node.textContent = (next as Item).label;
      },
      dispose() {
        log.push(`dispose ${id}`);
      },
    };
    return entry;
  });
  const rows = () => [...parent.childNodes].filter((node) => node !== anchor).map((node) => entries.get(node)!);
  return { parent, anchor, list, log, rows };
}

/** The general path's matching (`list-values.ts`) as the model: which old row each item keeps, and the removal order. */
function model(before: readonly Item[], after: readonly Item[], keyed: boolean) {
  const identity = (value: unknown, index: number) => {
    const key = keyed ? (value as Item).key : undefined;
    return key === undefined || key === null ? `#${index}` : `key=${String(key)}`;
  };
  let created = 0;
  const removed: number[] = [];
  const operations = {
    identity,
    create: (name: string) => ({ identity: name, id: 0, key: undefined as unknown }),
    remove: (row: { id: number }) => { removed.push(row.id); },
  };
  type ModelRow = ReturnType<typeof operations.create>;
  // Each row slot then writes its value, in order: a new slot mounts, and a
  // new key value mounts the row again.
  const write = (rows: readonly ModelRow[], items: readonly Item[]) => rows.forEach((row, index) => {
    const key = keyed ? items[index]!.key : undefined;
    if (row.id !== 0 && !Object.is(row.key, key)) removed.push(row.id);
    if (row.id === 0 || !Object.is(row.key, key)) row.id = ++created;
    row.key = key;
  });
  const first = reconcileList<ModelRow>([], before, operations);
  write(first.rows, first.values as Item[]);
  const next = reconcileList(first.rows, after, operations);
  write(next.rows, next.values as Item[]);
  return { ids: next.rows.map((row) => row.id), removed };
}

const alphabet: readonly unknown[] = [1, '1', 2, null];
const lists: Item[][] = [[]];
for (let length = 1; length <= 3; length++) {
  for (const list of lists.filter((entry) => entry.length === length - 1)) {
    for (const key of alphabet) lists.push([...list, { key, label: `${String(key)}` }]);
  }
}

it.each([true, false])('reuses, creates and removes exactly as the general path for every two-step sequence (keyed: %p)', (keyed) => {
  for (const before of lists) {
    for (const after of lists) {
      const expected = model(before, after, keyed);
      const { list, log, rows } = harness(keyed);
      list.map(before, () => {}, undefined);
      log.length = 0;
      list.map(after, () => {}, undefined);
      const shown = rows();
      expect(shown.map((row) => row.id)).toEqual(expected.ids);
      expect(shown.map((row) => row.item)).toEqual(after);
      expect(shown.map((row) => row.index)).toEqual(after.map((_, index) => index));
      expect(log.filter((line) => line.startsWith('dispose')).map((line) => Number(line.slice(8)))).toEqual(expected.removed);
    }
  }
});

/** Compare 60 sequences of 20 steps on one list each with the model, with keys from `pick`. */
function followsModel(keyed: boolean, pick: (random: (limit: number) => number) => unknown) {
  let seed = 7;
  const random = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  for (let sequence = 0; sequence < 60; sequence++) {
    const { list, log, rows } = harness(keyed);
    // The model keeps its rows across steps, as one value slot does.
    let created = 0;
    const removed: number[] = [];
    type ModelRow = { identity: string; id: number; key: unknown };
    const operations = {
      identity: (value: unknown, index: number) => {
        const key = keyed ? (value as Item).key : undefined;
        return key === undefined || key === null ? `#${index}` : `key=${String(key)}`;
      },
      create: (name: string): ModelRow => ({ identity: name, id: 0, key: undefined }),
      remove: (row: ModelRow) => { removed.push(row.id); },
    };
    let model: ModelRow[] = [];
    for (let step = 0; step < 20; step++) {
      const after = Array.from({ length: random(7) }, () => {
        const key = pick(random);
        return { key, label: String(key) };
      });
      log.length = 0;
      removed.length = 0;
      const next = reconcileList(model, after, operations);
      next.rows.forEach((row, index) => {
        const key = keyed ? (next.values[index] as Item).key : undefined;
        if (row.id !== 0 && !Object.is(row.key, key)) removed.push(row.id);
        if (row.id === 0 || !Object.is(row.key, key)) row.id = ++created;
        row.key = key;
      });
      model = next.rows;
      list.map(after, () => {}, undefined);
      expect(rows().map((row) => row.id)).toEqual(model.map((row) => row.id));
      expect(log.filter((line) => line.startsWith('dispose')).map((line) => Number(line.slice(8)))).toEqual(removed);
    }
  }
}

it.each([true, false])('matches the model through long random sequences on one list (keyed: %p)', (keyed) => {
  followsModel(keyed, (random) => alphabet[random(alphabet.length)]);
});

// A new largest number takes no lookup, so these mix ids that keep growing with the
// numbers and spellings that must still meet them.
it('matches the model with keys that keep growing, and old keys among them', () => {
  let newest = 0;
  const others: unknown[] = ['3', 3, -0, 0, Infinity, -Infinity, NaN, null, '1e3', 1000];
  followsModel(true, (random) => {
    const choice = random(3);
    if (choice === 0) return ++newest;
    if (choice === 1) return random(newest + 1);
    return others[random(others.length)];
  });
});

it('keeps three-step sequences consistent with the model, including old duplicates', () => {
  const sample = lists.filter((_, index) => index % 7 === 0);
  for (const first of sample) {
    for (const second of sample) {
      for (const third of [[], lists[5]!, lists[40]!, lists.at(-1)!]) {
        const { list, rows } = harness();
        list.map(first, () => {}, undefined);
        list.map(second, () => {}, undefined);
        list.map(third, () => {}, undefined);
        expect(rows().map((row) => row.item)).toEqual(third);
      }
    }
  }
});

it('skips holes and keeps their indexes, as native map does', () => {
  const { list, rows } = harness(false);
  const items: Item[] = [];
  items[1] = { key: null, label: 'b' };
  items[3] = { key: null, label: 'd' };
  list.map(items, () => {}, undefined);
  expect(rows().map((row) => [row.item.label, row.index])).toEqual([['b', 1], ['d', 3]]);
});

it('preserves a preceding anchor, a row moved by cleanup and disposal order through a failure', () => {
  const parent = document.createElement('tr');
  const before = document.createTextNode('');
  const anchor = document.createTextNode('');
  parent.append(before, anchor);
  const other = document.createElement('tr');
  const log: string[] = [];
  const list = createRowList(anchor, owner, null, item => {
    const node = document.createElement('td');
    node.textContent = String(item);
    return {
      node,
      update() {},
      dispose() {
        log.push(parent.textContent!);
        if (item === 'b') other.append(node);
        if (item === 'c') throw Error('cleanup failed');
      },
    };
  });
  list.map(['a', 'b', 'c']);
  expect(() => list.dispose()).toThrow('cleanup failed');
  expect(log).toEqual(['abc', 'bc', 'c']);
  expect(other.textContent).toBe('b');
  expect([...parent.childNodes]).toEqual([before, anchor]);
  list.dispose();
  expect(log).toHaveLength(3);
});

it('moves rows to the new order and clears a list that is its whole parent at once', () => {
  const { parent, anchor, list, rows, log } = harness();
  const items = Array.from({ length: 6 }, (_, key) => ({ key, label: String(key) }));
  list.map(items, () => {}, undefined);
  const nodes = [...parent.childNodes];
  list.map([items[5]!, ...items.slice(1, 5), items[0]!], () => {}, undefined);
  expect(rows().map((row) => row.item.label)).toEqual(['5', '1', '2', '3', '4', '0']);
  expect(new Set(parent.childNodes)).toEqual(new Set(nodes));
  log.length = 0;
  list.map([], () => {}, undefined);
  expect([...parent.childNodes]).toEqual([anchor]);
  // In the committed order, as the general path removes unmatched rows.
  expect(log).toEqual(['dispose 6', 'dispose 2', 'dispose 3', 'dispose 4', 'dispose 5', 'dispose 1']);
});

it('converts an object key once even when it misses both neighboring rows', () => {
  const { list, rows } = harness();
  let reads = 0;
  const key = { toString() { return ++reads === 1 ? 'd' : 'a'; } };
  const items = [...'abcd'].map(key => ({ key, label: key }));
  list.map(items);
  const last = rows()[3]!;
  list.map([items[1]!, { key, label: 'new' }]);
  expect(reads).toBe(1);
  expect(rows()[1]!.id).not.toBe(last.id);
  expect(rows()[1]!.item.label).toBe('new');
  list.dispose();
});

it('recovers from a throwing key: new rows are disposed and the committed rows stay', () => {
  const { list, rows, log } = harness();
  const a = { key: 'a', label: 'a' };
  list.map([a], () => {}, undefined);
  const bad = { get key(): unknown { throw new Error('key'); }, label: 'bad' };
  expect(() => list.map([a, { key: 'b', label: 'b' }, bad as Item], () => {}, undefined)).toThrow('key');
  expect(rows().map((row) => row.item.label)).toEqual(['a']);
  log.length = 0;
  list.map([{ key: 'c', label: 'c' }], () => {}, undefined);
  // The row created for `b` by the failed pass, then `a`.
  expect(log).toEqual(['dispose 2', 'create 3', 'dispose 1']);
  expect(rows().map((row) => row.item.label)).toEqual(['c']);
});

it('stops before reading an index when a proxy presence check replaces the list', () => {
  const { list, rows } = harness();
  const outer = new Proxy(items('outer'), {
    has(target, key) {
      if (key === '0') list.map(items('inner'));
      return Reflect.has(target, key);
    },
    get(target, key) {
      if (key === '0') throw new Error('superseded read');
      return Reflect.get(target, key);
    },
  });
  list.map(outer);
  expect(rows().map(row => row.item.label)).toEqual(['inner']);
  list.dispose();
});

it('lets a reentrant pass replace the pass it interrupted', () => {
  const { list, rows } = harness();
  let reenter = true;
  const inner = [{ key: 'x', label: 'x' }];
  const outer = [
    { key: 'a', label: 'a' },
    { get key() {
      if (reenter) {
        reenter = false;
        list.map(inner, () => {}, undefined);
      }
      return 'b';
    }, label: 'b' },
  ];
  list.map(outer as Item[], () => {}, undefined);
  expect(rows().map((row) => row.item.label)).toEqual(['x']);
  list.map(outer as Item[], () => {}, undefined);
  expect(rows().map((row) => row.item.label)).toEqual(['a', 'b']);
});

it('gives a number and the string that spells it one identity, and no other key that one', () => {
  const sameIdentity = (first: unknown, second: unknown): boolean => {
    const { list, rows } = harness();
    list.map([{ key: first, label: 'a' }, { key: second, label: 'b' }]);
    // A later item with an earlier identity is a duplicate, never that row again.
    const twoRows = rows().length === 2;
    list.map([{ key: second, label: 'c' }]);
    const reused = rows()[0]!.id === 1;
    return twoRows && reused;
  };

  // `1` and `'1'` are one identity; a row with another key value mounts again.
  const { list, rows } = harness();
  list.map([{ key: 1, label: 'a' }]);
  const before = rows()[0]!.id;
  list.map([{ key: '1', label: 'b' }]);
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.id).not.toBe(before);
  list.map([{ key: '1', label: 'c' }]);
  expect(rows()[0]!.item.label).toBe('c');

  // Spellings that are not that number's own are different keys.
  expect(sameIdentity('1', '1.0')).toBe(false);
  expect(sameIdentity('1', '01')).toBe(false);
  expect(sameIdentity('1', '+1')).toBe(false);
  expect(sameIdentity(0, '-0')).toBe(false);
  // A key spelled like a position differs from a position.
  expect(sameIdentity('#0', 'key=#0')).toBe(false);
  expect(sameIdentity('#0', '##0')).toBe(false);
  expect(sameIdentity(1, true)).toBe(false);

  // The same key again is the same row.
  const again = harness();
  again.list.map([{ key: 7, label: 'a' }, { key: 8, label: 'b' }]);
  const ids = again.rows().map((row) => row.id);
  again.list.map([{ key: 8, label: 'c' }, { key: 7, label: 'd' }]);
  expect(again.rows().map((row) => row.id)).toEqual([ids[1]!, ids[0]!]);
});

it('keeps a position apart from a key spelled like one', () => {
  const unkeyed = harness();
  unkeyed.list.map([{ key: undefined, label: 'position' }, { key: '#0', label: 'spelled' }]);
  expect(unkeyed.rows().map((row) => row.item.label)).toEqual(['position', 'spelled']);
  unkeyed.list.map([{ key: '#0', label: 'moved' }, { key: undefined, label: 'other' }]);
  expect(unkeyed.parent.textContent).toBe('movedother');
});

it('shows the items of a receiver that has its own map', () => {
  const { parent, list, rows } = harness();
  const custom = { map(callback: (item: unknown) => void) { callback({ key: 1, label: 'one' }); callback({ key: 2, label: 'two' }); } };
  list.map(custom);
  expect(rows().map((row) => row.id)).toHaveLength(2);
  expect(parent.textContent).toBe('onetwo');
  list.dispose();
  expect(parent.textContent).toBe('');
});

/** A keyed list counting what it evaluates, for `map(items, unedited)`. */
function countingList(usesIndex = false) {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const counts = { keys: 0, updates: 0, created: 0 };
  let throwOn: Item | null = null;
  const show = (node: HTMLElement, item: Item, index: number) => {
    if (item === throwOn) throw new Error('row');
    node.textContent = usesIndex ? `${item.label}:${index}` : item.label;
  };
  const create = usesIndex
    ? (item: unknown, index: number): RowEntry => entry(item, index)
    : (item: unknown): RowEntry => entry(item, 0);
  function entry(item: unknown, index: number): RowEntry {
    counts.created++;
    const node = document.createElement('li');
    show(node, item as Item, index);
    return {
      node, dispose() {},
      update(next, at) { counts.updates++; show(node, next as Item, at); },
    };
  }
  const list = createRowList(anchor, owner, (item) => { counts.keys++; return (item as Item).key; }, create);
  const text = () => [...parent.querySelectorAll('li')].map((node) => node.textContent);
  const reset = () => { counts.keys = 0; counts.updates = 0; counts.created = 0; };
  return { list, counts, text, reset, failOn(item: Item | null) { throwOn = item; } };
}

const items = (...labels: string[]): Item[] => labels.map((label) => ({ key: label, label }));

it('keeps absent keys positional when unedited items move without reading the index', () => {
  for (const key of [null, undefined]) {
    const { list, counts, reset } = countingList();
    const row = { key, label: 'a' };
    list.map([row]);
    reset();
    list.map([...items('first'), row], true);
    expect(counts.created).toBe(2);
    list.dispose();
  }
});

it('converts an object key on every pass even if the item itself is unedited', () => {
  const { list, counts } = countingList();
  let conversions = 0;
  const row = { key: { toString: () => String(++conversions) }, label: 'a' };
  list.map([row]);
  list.map([row], true);
  expect(conversions).toBe(2);
  expect(counts.created).toBe(2);
  list.dispose();
});

it('sees a row edited while the key is being converted', () => {
  const { list, text } = countingList();
  let convert = false;
  let edited = false;
  const key = {
    toString() {
      if (convert) {
        row.label = 'b';
        edited = true;
      }
      return 'key';
    },
  };
  const row = { label: 'a', key };
  list.map([row]);
  convert = true;
  list.map([row], () => !edited);
  expect(text()).toEqual(['b']);
  list.dispose();
});

it('shows a change from positive to negative zero under a stable key', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const list = createRowList(anchor, owner, () => 'same', item => {
    const node = document.createElement('li');
    const update = (value: unknown) => { node.textContent = String(1 / Number(value)); };
    update(item);
    return { node, update, dispose() {} };
  });
  list.map([0]);
  list.map([-0], true);
  expect(parent.textContent).toBe('-Infinity');
  list.dispose();
});

it('evaluates no row and no key when unedited rows keep their items in order', () => {
  const { list, counts, text, reset } = countingList();
  const rows = items('a', 'b', 'c');
  list.map(rows);
  reset();
  list.map(rows.slice(), true);
  expect(counts).toEqual({ keys: 0, updates: 0, created: 0 });
  expect(text()).toEqual(['a', 'b', 'c']);
});

it('moves unedited rows without evaluating them, and creates only what is new', () => {
  const { list, counts, text, reset } = countingList();
  const [a, b, c] = items('a', 'b', 'c');
  list.map([a, b, c]);
  reset();
  list.map([c, b, a], true);
  expect(text()).toEqual(['c', 'b', 'a']);
  expect(counts.updates).toBe(0);
  reset();
  const d: Item = { key: 'd', label: 'd' };
  list.map([d, c, b, a], true);
  expect(text()).toEqual(['d', 'c', 'b', 'a']);
  expect(counts.updates).toBe(0);
  expect(counts.created).toBe(1);
});

it('evaluates a row that keeps its key but holds another item', () => {
  const { list, text } = countingList();
  list.map([{ key: 'a', label: 'old' }]);
  list.map([{ key: 'a', label: 'new' }], true);
  expect(text()).toEqual(['new']);
});

it('evaluates every row of a pass without the promise', () => {
  const { list, counts, text, reset } = countingList();
  const rows = items('a', 'b');
  list.map(rows);
  reset();
  (rows[0] as { label: string }).label = 'x';
  list.map(rows);
  expect(counts.updates).toBe(2);
  expect(text()).toEqual(['x', 'b']);
});

it('evaluates a row that reads its index when it moves, and only then', () => {
  const { list, counts, text, reset } = countingList(true);
  const [a, b, c] = items('a', 'b', 'c');
  list.map([a, b, c]);
  reset();
  list.map([b, c], true);
  expect(text()).toEqual(['b:0', 'c:1']);
  expect(counts.updates).toBe(2);
  reset();
  list.map([b, c], true);
  expect(counts.updates).toBe(0);
});

it('evaluates every row after a pass that threw, and after an invalidation', () => {
  const { list, counts, text, reset, failOn } = countingList();
  const [a, b] = items('a', 'b');
  list.map([a, b]);
  (b as { label: string }).label = 'x';
  failOn(b!);
  expect(() => list.map([a, b])).toThrow('row');
  failOn(null);
  reset();
  list.map([a, b], true);
  expect(counts.updates).toBe(2);
  expect(text()).toEqual(['a', 'x']);

  reset();
  list.invalidate();
  list.map([a, b], true);
  expect(counts.updates).toBe(2);
  reset();
  list.map([a, b], true);
  expect(counts.updates).toBe(0);
});

it('keeps the same item twice as two rows without evaluating them', () => {
  const { list, counts, text, reset } = countingList();
  const [a] = items('a');
  list.map([a, a]);
  reset();
  list.map([a, a], true);
  expect(text()).toEqual(['a', 'a']);
  expect(counts.created).toBeLessThanOrEqual(1);
});

/** A list of `li` rows whose cleanups call `onDispose`. */
function replaceHarness(onDispose: (parent: Element) => void) {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    node.textContent = (item as Item).key as string;
    return { node, dispose() { onDispose(parent); }, update() {} };
  }, []);
  const texts = () => [...parent.querySelectorAll('li')].map((node) => node.textContent);
  return { parent, anchor, list, texts };
}

it('replacing every row clears the parent in one call, then adds the new rows', () => {
  const { parent, list, texts } = replaceHarness(() => {});
  list.map(items('a', 'b', 'c'));
  let clears = 0;
  const replaceChildren = parent.replaceChildren.bind(parent);
  parent.replaceChildren = (...nodes) => { clears++; replaceChildren(...nodes); };

  list.map(items('x', 'y'));
  expect(texts()).toEqual(['x', 'y']);
  expect(clears).toBe(1);
});

it('a row\'s cleanup runs before the new rows arrive when every row is replaced', () => {
  const seen: number[] = [];
  const { list } = replaceHarness((parent) => { seen.push(parent.querySelectorAll('li').length); });
  list.map(items('a', 'b'));
  list.map(items('x'));
  expect(seen).toEqual([2, 2]);
});

it('a row\'s cleanup that throws while every row is replaced leaves the new rows in the page', () => {
  let failing = false;
  const { list, texts } = replaceHarness(() => { if (failing) throw new Error('cleanup'); });
  list.map(items('a', 'b'));
  failing = true;
  expect(() => list.map(items('x', 'y'))).toThrow('cleanup');
  failing = false;
  expect(texts()).toContain('x');
  expect(texts()).toContain('y');
});

it('replacing every row keeps what else the parent holds', () => {
  const { parent, anchor, list, texts } = replaceHarness(() => {});
  const other = document.createElement('i');
  parent.insertBefore(other, anchor);
  list.map(items('a', 'b'));
  list.map(items('x'));
  expect(texts()).toEqual(['x']);
  expect(other.parentNode).toBe(parent);
});

const numbered = (...keys: unknown[]): Item[] => keys.map((key) => ({ key, label: String(key) }));

it('finds an old row after creating new ones in the same pass', () => {
  const { list, rows } = harness();
  list.map(numbered(10, 20));
  const [ten, twenty] = rows();

  // 30 is new with no lookup, 10 then needs the index, which must also hold the new 30.
  list.map(numbered(30, 10, 30, 20));
  const after = rows();
  expect(after.map((row) => row.item.key)).toEqual([30, 10, 30, 20]);
  expect(after[1]!.id).toBe(ten!.id);
  expect(after[3]!.id).toBe(twenty!.id);
  expect(after[0]!.id).not.toBe(after[2]!.id);

  // The second 30 was a duplicate, so the first is the one that stays.
  const first = after[0]!.id;
  list.map(numbered(30));
  expect(rows().map((row) => row.id)).toEqual([first]);
});

it('counts a new number and the string spelling it as one identity in the same pass', () => {
  const { list, rows } = harness();
  list.map(numbered(5, '5', 6));
  const [number, spelled] = rows();
  expect(number!.id).not.toBe(spelled!.id);

  list.map(numbered(6, 5));
  expect(rows()[1]!.id).toBe(number!.id);
});

it('moves rows that were created without an index', () => {
  const { list, rows, parent } = harness();
  list.map(numbered(1, 2, 3));
  const nodes = [...parent.querySelectorAll('li')];
  const ids = rows().map((row) => row.id);

  list.map(numbered(3, 1, 2));
  expect(rows().map((row) => row.id)).toEqual([ids[2], ids[0], ids[1]]);
  expect([...parent.querySelectorAll('li')]).toEqual([nodes[2]!, nodes[0]!, nodes[1]!]);
});

it('takes the same ids again after the list was emptied', () => {
  const { list, rows } = harness();
  list.map(numbered(1, 2));
  const before = rows().map((row) => row.id);
  list.map([]);
  list.map(numbered(1, 2));
  const again = rows().map((row) => row.id);
  expect(again.some((id) => before.includes(id))).toBe(false);

  list.map(numbered(2, 1));
  expect(rows().map((row) => row.id)).toEqual([again[1], again[0]]);
});

it('drops new rows from a pass that threw, and creates them again', () => {
  const { list, text, failOn } = countingList();
  list.map(numbered(1, 2));
  const bad = { key: 4, label: 'bad' };
  failOn(bad);
  expect(() => list.map([...numbered(3), bad])).toThrow('row');
  expect(text()).toEqual(['1', '2']);

  failOn(null);
  // 3 is no longer above the largest number seen, and nothing holds it any more.
  list.map(numbered(3, 1));
  expect(text()).toEqual(['3', '1']);
});

it('records indexes when an array loses or gains its holes', () => {
  const { list, counts, text, reset } = countingList(true);
  const [a, b] = items('a', 'b');
  const holes: Item[] = [];
  holes[0] = a!;
  holes[2] = b!;
  list.map(holes);
  expect(text()).toEqual(['a:0', 'b:2']);

  // Same rows in the same order, but the second is at another index now.
  reset();
  list.map([a!, b!], true);
  expect(text()).toEqual(['a:0', 'b:1']);
  expect(counts.updates).toBe(1);

  reset();
  list.map([a!, b!], true);
  expect(counts.updates).toBe(0);

  reset();
  list.map(holes, true);
  expect(text()).toEqual(['a:0', 'b:2']);
  expect(counts.updates).toBe(1);
});

it('evaluates routed rows when the routed value changed before the pass', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let selected = 'a';
  let version = 0;
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    const show = (row: Item) => { node.className = selected === row.key ? 'on' : ''; };
    show(item as Item);
    return { node, dispose() {}, update(next) { show(next as Item); } };
  }, ['key']);
  list.route(() => selected, () => version);
  const rows = items('a', 'b');
  list.map(rows);
  selected = 'b';
  version++;
  list.map(rows.slice(), true);
  expect([...parent.querySelectorAll('li')].map((node) => node.className)).toEqual(['', 'on']);
});

it('places unmounted null-node runs alongside staying rows and exits early after all moves finish', () => {
  const { placeRows } = require('../src/list-order') as typeof import('../src/list-order');
  const parent = document.createElement('div');
  const anchor = document.createTextNode('end');
  parent.append(anchor);
  const a = document.createElement('span'); a.textContent = 'a';
  const b = document.createElement('span'); b.textContent = 'b';
  const c = document.createElement('span'); c.textContent = 'c';
  parent.insertBefore(a, anchor);
  parent.insertBefore(b, anchor);
  parent.insertBefore(c, anchor);

  let firstCalls = 0;
  const rows = [
    { position: 0, node: a },
    { position: -1, node: null as Node | null },
    { position: 2, node: c },
    { position: 1, node: b },
  ];
  placeRows(
    rows,
    false,
    anchor,
    (row) => { firstCalls++; return row.node; },
    (list, start, end, before) => {
      for (let i = start; i <= end; i++) {
        const node = list[i]!.node;
        if (node !== null) parent.insertBefore(node, before);
      }
    },
    1,
  );
  expect([...parent.childNodes].map((n) => n.textContent)).toEqual(['a', 'c', 'b', 'end']);
  expect(firstCalls).toBeLessThan(rows.length + 2);
});

it('fast-paths row-list swaps on sequential numeric keys and append early-exit', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let updates = 0;
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    node.textContent = (item as Item).label;
    return { node, dispose() {}, update(next) { updates++; node.textContent = (next as Item).label; } };
  });
  const src = Array.from({ length: 50 }, (_, i) => ({ key: i + 1, label: `r${i + 1}` }));
  list.map(src, true);

  // Swap 2 non-adjacent rows (index 1 and index 48), leaving everything else unedited.
  const next = src.slice();
  next[1] = src[48]!;
  next[48] = src[1]!;
  list.map(next, true);
  expect(updates).toBe(0);
  expect([...parent.querySelectorAll('li')].map((el) => el.textContent)).toEqual(next.map((x) => x.label));

  // Ordered append hits early exit after placing created rows.
  const appended = [...next, { key: 51, label: 'r51' }, { key: 52, label: 'r52' }];
  list.map(appended, true);
  expect([...parent.querySelectorAll('li')].map((el) => el.textContent)).toEqual(appended.map((x) => x.label));
});

it('fast-paths single-route refresh in DOM order including no-op flips, misses, and superseding', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let selected: number | null = null;
  let version = 0;
  const order: number[] = [];
  let supersedeOn: number | null = null;
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    const show = (row: Item) => { node.className = selected === row.key ? 'on' : ''; };
    show(item as Item);
    return {
      node,
      dispose() {},
      update(next) {
        const key = (next as Item).key as number;
        order.push(key);
        show(next as Item);
        if (supersedeOn === key) {
          supersedeOn = null;
          list.map([{ key: 1, label: 'a' }, { key: 2, label: 'b' }, { key: 3, label: 'c' }], false);
        }
      },
    };
  }, ['key']);
  list.route(() => selected, () => version);
  const src = [{ key: 1, label: 'a' }, { key: 2, label: 'b' }, { key: 3, label: 'c' }];
  list.map(src, true);

  // Unset -> key 3.
  selected = 3;
  version++;
  list.refresh();
  expect(order).toEqual([3]);
  expect([...parent.querySelectorAll('li')].map((n) => n.className)).toEqual(['', '', 'on']);

  // Reverse DOM order selection (3 -> 1) still updates in DOM order [1, 3].
  order.length = 0;
  selected = 1;
  version++;
  list.refresh();
  expect(order).toEqual([1, 3]);
  expect([...parent.querySelectorAll('li')].map((n) => n.className)).toEqual(['on', '', '']);

  // Transient flip returning to the same value updates no rows.
  order.length = 0;
  version += 2;
  list.refresh();
  expect(order).toEqual([]);

  // Selecting a missing key only clears the previous row.
  order.length = 0;
  selected = 999;
  version++;
  list.refresh();
  expect(order).toEqual([1]);
  expect([...parent.querySelectorAll('li')].map((n) => n.className)).toEqual(['', '', '']);

  // Superseding during the first row update stops before the second.
  selected = 1;
  version++;
  list.refresh();
  order.length = 0;
  supersedeOn = 1;
  selected = 3;
  version++;
  list.refresh();
  // First row triggered a full map (updating 1, 2, 3) and exited before the stale second refresh call.
  expect(order).toEqual([1, 1, 2, 3]);
  expect([...parent.querySelectorAll('li')].map((n) => n.className)).toEqual(['', '', 'on']);
});

it('updates edited closed-list items in place and falls back cleanly when keys change', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const editedAt = new WeakMap<object, number>();
  let edits = 0;
  let seen = 0;
  const updated: number[] = [];
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    const show = (row: Item) => { node.textContent = row.label; };
    show(item as Item);
    return {
      node,
      dispose() {},
      update(next) {
        const row = next as Item;
        updated.push(row.key as number);
        show(row);
      },
    };
  }, null);
  const rows = [
    { key: 1, label: 'a' },
    { key: 2, label: 'b' },
    { key: 3, label: 'c' },
    { key: 4, label: 'd' },
  ];
  list.map(rows, uneditedItems(editedAt, seen, seen = edits));
  const nodes = [...parent.querySelectorAll('li')];

  // No-op pass updates zero rows and retains all DOM nodes.
  list.map(rows, uneditedItems(editedAt, seen, seen = edits));
  expect(updated).toEqual([]);

  // In-place partial edit updates only the edited rows (keys 2 and 4).
  rows[1]!.label = 'B';
  editedAt.set(rows[1]!, ++edits);
  rows[3]!.label = 'D';
  editedAt.set(rows[3]!, ++edits);
  list.map(rows, uneditedItems(editedAt, seen, seen = edits));
  expect(updated).toEqual([2, 4]);
  expect([...parent.querySelectorAll('li')]).toEqual(nodes);
  expect(nodes.map((n) => n.textContent)).toEqual(['a', 'B', 'c', 'D']);

  // Editing an item's key falls back from in-place update and remounts that row.
  updated.length = 0;
  rows[0]!.key = 99;
  rows[0]!.label = 'A99';
  editedAt.set(rows[0]!, ++edits);
  list.map(rows, uneditedItems(editedAt, seen, seen = edits));
  const after = [...parent.querySelectorAll('li')];
  expect(after[0]).not.toBe(nodes[0]);
  expect(after.slice(1)).toEqual(nodes.slice(1));
  expect(after.map((n) => n.textContent)).toEqual(['A99', 'B', 'c', 'D']);
});

it('fast-paths immutable same-key replacements, pure removals, pure insertions, and key-collision fallbacks', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  const updated: number[] = [];
  const created: number[] = [];
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const row = item as Item;
    created.push(row.key as number);
    const node = document.createElement('li');
    node.textContent = row.label;
    return {
      node,
      dispose() {},
      update(next) {
        const nextRow = next as Item;
        updated.push(nextRow.key as number);
        node.textContent = nextRow.label;
      },
    };
  }, null);

  let src = [
    { key: 1, label: 'a' },
    { key: 2, label: 'b' },
    { key: 3, label: 'c' },
    { key: 4, label: 'd' },
    { key: 5, label: 'e' },
  ];
  list.map(src, true);
  const initialNodes = [...parent.querySelectorAll('li')];
  created.length = 0;

  // Immutable same-key object replacement (React/Octane updateRows pattern).
  src = src.slice();
  src[0] = { key: 1, label: 'A!' };
  src[3] = { key: 4, label: 'D!' };
  list.map(src, true);
  expect(created).toEqual([]);
  expect(updated).toEqual([1, 4]);
  expect([...parent.querySelectorAll('li')]).toEqual(initialNodes);
  expect(initialNodes.map((n) => n.textContent)).toEqual(['A!', 'b', 'c', 'D!', 'e']);

  // Pure middle removal (index 2).
  updated.length = 0;
  src = [...src.slice(0, 2), ...src.slice(3)];
  list.map(src, true);
  expect(updated).toEqual([]);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['A!', 'b', 'D!', 'e']);

  // Pure first removal (`removeFirst`).
  src = src.slice(1);
  list.map(src, true);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['b', 'D!', 'e']);

  // Pure append with fresh increasing keys.
  created.length = 0;
  src = [...src, { key: 6, label: 'f' }, { key: 7, label: 'g' }];
  list.map(src, true);
  expect(created).toEqual([6, 7]);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['b', 'D!', 'e', 'f', 'g']);

  // Pure prepend and middle insertion with fresh increasing keys.
  created.length = 0;
  src = [{ key: 8, label: 'h' }, ...src];
  list.map(src, true);
  expect(created).toEqual([8]);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['h', 'b', 'D!', 'e', 'f', 'g']);

  created.length = 0;
  src = [...src.slice(0, 3), { key: 9, label: 'i' }, { key: 10, label: 'j' }, ...src.slice(3)];
  list.map(src, true);
  expect(created).toEqual([9, 10]);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['h', 'b', 'D!', 'i', 'j', 'e', 'f', 'g']);

  // Duplicate key insertion falls back safely to general matching.
  src = [...src, { key: 2, label: 'dup' }];
  list.map(src, true);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['h', 'b', 'D!', 'i', 'j', 'e', 'f', 'g', 'dup']);

  // Fast clear empties DOM cleanly.
  list.map([], true);
  expect([...parent.querySelectorAll('li')]).toEqual([]);
});

it('goes through no item when a state that the rows read has changed, and through each when none has', () => {
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let selected = 1;
  let version = 0;
  const readVersion = () => version;
  let time = 0;
  const walked: unknown[] = [];
  const updated: unknown[] = [];
  const reuse = { time: () => time, needs: (item: unknown) => { walked.push((item as Item).key); return false; } };
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const node = document.createElement('li');
    const show = (row: Item) => { node.className = trackRead(readVersion, selected) === row.key ? 'on' : ''; };
    show(item as Item);
    return { node, update(next) { updated.push((next as Item).key); show(next as Item); } };
  });
  const site = createComputation();
  const map = (rows: Item[]) => {
    site.begin();
    list.map(rows, reuse);
    site.end();
  };
  const classes = () => [...parent.querySelectorAll('li')].map((node) => node.className);
  const rows: Item[] = [1, 2, 3].map((key) => ({ key, label: String(key) }));
  map(rows);

  // The rows all run again, so what their items say decides nothing.
  selected = 2;
  version++;
  time++;
  expect(site.changed()).toBe(true);
  map([...rows]);
  expect(classes()).toEqual(['', 'on', '']);
  expect(updated).toEqual([1, 2, 3]);
  expect(walked).toEqual([]);

  // The list follows what its rows read, which is one record for all of them.
  expect(site.dependencies?.size).toBe(1);
  expect(site.changed()).toBe(false);

  // An edit elsewhere: the items tell that no row has to run.
  updated.length = 0;
  time++;
  map([...rows]);
  expect(walked).toEqual([1, 2, 3]);
  expect(updated).toEqual([]);

  // Rows that did not run keep the list following what they read.
  selected = 3;
  version++;
  expect(site.changed()).toBe(true);
  map([...rows]);
  expect(classes()).toEqual(['', '', 'on']);
});

it('fast-paths pure non-closed (reuseRow) prefix/suffix append, removal, and routed refresh', () => {
  const { reuseRow, mutationTarget } = require('../src/mutation') as typeof import('../src/mutation');
  const parent = document.createElement('ul');
  const anchor = document.createTextNode('');
  parent.append(anchor);
  let selected = -1;
  let selectedVersion = 0;
  const updated: number[] = [];
  const created: number[] = [];
  const list = createRowList(anchor, owner, (item) => (item as Item).key, (item) => {
    const current = item as Item;
    created.push(current.key as number);
    const node = document.createElement('li');
    const apply = (row: Item) => {
      node.textContent = row.label;
      node.className = selected === row.key ? 'editing' : '';
    };
    apply(current);
    return {
      node,
      update(next) {
        const r = next as Item;
        updated.push(r.key as number);
        apply(r);
      },
    };
  }, ['key']);
  list.route(() => selected, () => selectedVersion);

  let src: Item[] = [
    { key: 1, label: 'one' },
    { key: 2, label: 'two' },
    { key: 3, label: 'three' },
  ];
  list.map(src, reuseRow);
  expect(created).toEqual([1, 2, 3]);
  const nodes1 = [...parent.querySelectorAll('li')];

  // Append fresh increasing key: surviving rows must not re-run update.
  created.length = 0;
  updated.length = 0;
  src = [...src, { key: 4, label: 'four' }];
  list.map(src, reuseRow);
  expect(created).toEqual([4]);
  expect(updated).toEqual([]);
  expect([...parent.querySelectorAll('li')].slice(0, 3)).toEqual(nodes1);

  // Routed refresh still targets newly appended row cleanly.
  selected = 4;
  selectedVersion++;
  list.refresh();
  expect([...parent.querySelectorAll('li')].map((n) => n.className)).toEqual(['', '', '', 'editing']);

  // Middle removal preserves surviving rows without updating them.
  updated.length = 0;
  src = [src[0]!, src[2]!, src[3]!];
  list.map(src, reuseRow);
  expect(updated).toEqual([]);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['one', 'three', 'four']);

  // In-place item mutation through a barrier is still detected on prefix/suffix passes.
  mutationTarget(src[0]!, 'label', () => {}).value = 'ONE!';
  src = [...src, { key: 5, label: 'five' }];
  list.map(src, reuseRow);
  expect([...parent.querySelectorAll('li')].map((n) => n.textContent)).toEqual(['ONE!', 'three', 'four', 'five']);
});
