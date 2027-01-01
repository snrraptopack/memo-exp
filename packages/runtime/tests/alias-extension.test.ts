/**
 * A root whose value changes within a turn is extended from its new value rather than walked
 * again (`wiki/compiler/handlers.md`). The set may then hold objects the root dropped, so a hit is
 * checked along the links the set recorded, and walked again when a link no longer holds.
 * These tests pin the answers: every write the root reaches notifies, and no other write does.
 */
import { afterEach, expect, it } from 'bun:test';
import {
  createApplicationRuntime,
  getExtensionStore,
  registerEntity,
  runWithApplicationRuntime,
  type ApplicationRuntime,
} from '../src/kernel';
import { checkMutationRoots, editArray, mutationTarget, watchMutationRoots } from '../src/mutation';

const runtimes: ApplicationRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) {
    runtime.dispose();
  }
});

function application(callback: () => void): void {
  const runtime = createApplicationRuntime();
  runtimes.push(runtime);
  runWithApplicationRuntime(runtime, callback);
}

/** A mounted root reading `read`, counting its notifications. */
function owner(id: string, read: () => unknown) {
  const counter = { notices: 0, entity: { id, parent: null, render() {} } };
  registerEntity(counter.entity);
  watchMutationRoots(counter.entity, [{ read, notify: () => counter.notices++ }]);
  return counter;
}

function store(object: object, key: PropertyKey, value: unknown): void {
  mutationTarget(object, key, () => {}).value = value;
}

function holders(object: object): number {
  const index = getExtensionStore<{ holders: WeakMap<object, Set<unknown>> }>(
    'aw:mutation-roots',
    () => { throw new Error('The fixture must register its mutation roots first.'); },
  );
  return index.holders.get(object)?.size ?? 0;
}

function indexPendingRoots(): void {
  store({}, 'tick', 1);
}

it('notifies a write to an item that a new list still holds', () => {
  application(() => {
    const kept = { count: 0 };
    const added = { count: 0 };
    let value: object = [kept];
    const row = owner('row', () => value);
    indexPendingRoots();

    value = [kept, added];
    store(kept, 'count', 1);
    expect(row.notices).toBe(1);
    // Found while extending, so a later write to it notifies too.
    store(added, 'count', 1);
    expect(row.notices).toBe(2);
  });
});

it('does not notify a write to an item the new list dropped', () => {
  application(() => {
    const kept = { count: 0 };
    const dropped = { count: 0 };
    let value: object = [kept, dropped];
    const row = owner('row', () => value);
    indexPendingRoots();

    value = [kept];
    store(kept, 'count', 1);
    expect(row.notices).toBe(1);
    store(dropped, 'count', 1);
    expect(row.notices).toBe(1);
    // The miss walked the root again and released the dropped item.
    expect(holders(dropped)).toBe(0);
  });
});

it('follows an item that moved to another key of a new value', () => {
  application(() => {
    const item = { count: 0 };
    let value: object = { first: item };
    const row = owner('row', () => value);
    indexPendingRoots();

    value = { nested: { second: item } };
    store(item, 'count', 1);
    expect(row.notices).toBe(1);
    store(item, 'count', 2);
    expect(row.notices).toBe(2);
  });
});

it('walks again when a later store breaks a recorded link', () => {
  application(() => {
    const leaf = { count: 0 };
    const branch = { leaf };
    let value: { branch?: object; old?: object } = { old: branch };
    const row = owner('row', () => value);
    indexPendingRoots();

    value = { branch };
    store(leaf, 'count', 1);
    expect(row.notices).toBe(1);
    // The branch is replaced: the leaf's link still holds, its branch's does not.
    store(value, 'branch', { leaf: { count: 0 } });
    expect(row.notices).toBe(2);
    store(leaf, 'count', 2);
    expect(row.notices).toBe(2);
  });
});

it('links what a push appended to the slot it now sits in', () => {
  application(() => {
    const pushed = { count: 0 };
    let list: object[] = [];
    let value: object = { list };
    const row = owner('row', () => value);
    indexPendingRoots();

    value = { list };
    editArray(list, 'push', [pushed], () => {});
    expect(row.notices).toBe(1);
    store(pushed, 'count', 1);
    expect(row.notices).toBe(2);
    // Dropping the list from the root: the pushed item is no longer reached.
    list = [];
    value = { list };
    store({}, 'tick', 2);
    store(pushed, 'count', 2);
    expect(row.notices).toBe(2);
  });
});

it('checks a Map entry by walking, since no key names it', () => {
  application(() => {
    const item = { count: 0 };
    const map = new Map([['a', item]]);
    let value: object = { map };
    const row = owner('row', () => value);
    indexPendingRoots();

    value = { other: map };
    store(item, 'count', 1);
    expect(row.notices).toBe(1);
    map.delete('a');
    value = { other: map };
    store(item, 'count', 2);
    expect(row.notices).toBe(1);
  });
});

it('answers the same after more extensions than it keeps', () => {
  application(() => {
    const items = Array.from({ length: 42 }, (_, index) => ({ index, count: 0 }));
    let value: object = items.slice(0, 3);
    const row = owner('row', () => value);
    indexPendingRoots();

    // A window of three items slides along. Each write hits an item the last window held, so
    // the set is extended every turn (a miss would walk it again and reset the count).
    for (let turn = 1; turn < 40; turn++) {
      value = items.slice(turn, turn + 3);
      store(items[turn]!, 'count', turn);
      expect(row.notices).toBe(turn);
    }
    // Items the window passed long ago, and just now.
    store(items[0]!, 'count', 1);
    store(items[38]!, 'count', 1);
    expect(row.notices).toBe(39);
    store(items[41]!, 'count', 1);
    expect(row.notices).toBe(40);
  });
});

it('releases what an extended set dropped when the update completes', () => {
  application(() => {
    const kept = { count: 0 };
    const dropped = { count: 0 };
    let value: object = [kept, dropped];
    const row = owner('row', () => value);
    indexPendingRoots();

    value = [kept];
    store(kept, 'count', 1);
    expect(holders(dropped)).toBe(1);
    checkMutationRoots(row.entity);
    expect(holders(dropped)).toBe(0);
    store(kept, 'count', 2);
    expect(row.notices).toBe(2);
  });
});
