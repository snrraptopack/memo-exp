import { expect, it } from 'bun:test';
import {
  captureMutationScope, deleteMutation, mutatedSince, mutationTarget, mutationTime, observeAliases, observeMutation,
  ownedTarget, registerSharedMutationRoots, watchSharedRoots, watchShown,
} from '../src/mutation';
import { markHandle } from '../src/handles';
import { sameProps } from '../src/components';
import { createSharedWrites } from '../src/shared-writes';
import { createComputation, noteOwnOutput, trackRead } from '../src/computation';

/** A root that holds `value` and counts its notifications. */
function root(initial: unknown) {
  const watched = { value: initial, notified: 0 };
  const entry = { read: () => watched.value, notify: () => { watched.notified++; } };
  registerSharedMutationRoots({}, [entry]);
  return watched;
}

/** `object[key] = value` as compiled code writes it, for a root it is not read through. */
function store(object: object, key: PropertyKey, value: unknown): void {
  mutationTarget(object, key, () => {}).value = value;
}

it('publishes private receiver writes without marking shared data as edited', () => {
  const leaf = { value: 0 };
  const receiver = { state: { leaf } };
  let notifications = 0;
  const notify = () => { notifications++; };
  registerSharedMutationRoots({}, [{ read: () => receiver, notify }]);
  const before = mutationTime();
  ownedTarget(receiver, 'state', notify, true).value = { leaf };
  expect(notifications).toBe(1);
  expect(mutationTime()).toBe(before);
  store(leaf, 'value', 1);
  expect(notifications).toBe(2);
  expect(mutatedSince(receiver.state, before)).toBe(true);
  // Other owned targets still stamp their edits.
  const plain = { value: 0 };
  const time = mutationTime();
  ownedTarget(plain, 'value', () => {}).value = 1;
  expect(mutatedSince(plain, time)).toBe(true);
});

/** A store whose state lives in a closure, as an uncompiled package's (zustand's) does. */
function closureStore() {
  let state = { count: 0 };
  return {
    getState: () => state,
    setState: (next: (current: { count: number }) => { count: number }) => { state = next(state); },
  };
}

it("updates the views of a package's value after a call on it, though no snapshot sees its state change", () => {
  // Views read such a value again; the value is not reported as changed, so a derivation of it
  // keeps what it computed, as setup code would (compiler `handlers.foreign-values` cases,
  // "a view reads closure state again"). This test said both were notified until 2026-12-05.
  const packaged = closureStore();
  let direct = 0;
  let shown = 0;
  const unwatch = watchShown(() => { shown++; });
  const holder = root(packaged);
  observeMutation([() => packaged], [() => { direct++; }], [0]).finish(packaged.setState((s) => ({ count: s.count + 1 })));
  expect(packaged.getState().count).toBe(1);
  expect([direct, holder.notified, shown]).toEqual([0, 0, 1]);

  // Without the mark, the snapshot decides, and it saw nothing.
  observeMutation([() => packaged], [() => { direct++; }]).finish(packaged.setState((s) => ({ count: s.count + 1 })));
  expect([direct, holder.notified, shown]).toEqual([0, 0, 1]);
  unwatch();
});

it("does not notify a package's value from a call made while a computation runs", () => {
  const packaged = closureStore();
  let direct = 0;
  let shown = 0;
  const unwatch = watchShown(() => { shown++; });
  const computation = createComputation(() => {});
  computation.begin();
  observeMutation([() => packaged], [() => { direct++; }], [0]).finish(packaged.getState());
  computation.end();
  expect([direct, shown]).toEqual([0, 0]);
  unwatch();
});

it('notifies only the roots whose data includes the edited object', () => {
  const shared = { done: false };
  const list = root([shared, { done: false }]);
  const copy = root({ item: shared });
  const other = root({ item: { done: false } });
  store(shared, 'done', true);
  expect([list.notified, copy.notified, other.notified]).toEqual([1, 1, 0]);
  store(list.value as object, 'length', 1);
  expect([list.notified, copy.notified, other.notified]).toEqual([2, 1, 0]);
});

it('follows objects that compiled stores add, and forgets the ones they remove', () => {
  const added = { n: 0 };
  const removed = { n: 0 };
  const holder = root({ slot: removed });
  store(holder.value as object, 'slot', added);
  expect(holder.notified).toBe(1);
  store(added, 'n', 1);
  expect(holder.notified).toBe(2);
  store(removed, 'n', 1);
  expect(holder.notified).toBe(2);
  deleteMutation(holder.value, 'slot', () => {});
  expect(holder.notified).toBe(3);
  store(added, 'n', 2);
  expect(holder.notified).toBe(3);
});

it('walks a root again when its binding holds a new value or an opaque call reshaped it', () => {
  const first = { n: 0 };
  const second = { n: 0 };
  const holder = { value: [first], notified: 0 };
  const writes = createSharedWrites();
  watchSharedRoots(writes, [{ read: () => holder.value, notify: () => { holder.notified++; } }]);
  store(first, 'n', 1);
  holder.value = [second];
  // Compiled code reports each write of a binding.
  writes.mark();
  store(second, 'n', 1);
  expect(holder.notified).toBe(2);
  const pushed = { n: 0 };
  const list = holder.value as object[];
  observeMutation([() => list], [() => {}]).finish(list.push(pushed));
  expect(holder.notified).toBe(3);
  store(pushed, 'n', 1);
  expect(holder.notified).toBe(4);
});

it('finds a shared root whose binding was written while its state was being built', () => {
  const first = { n: 0 };
  const second = { n: 0 };
  let value = first;
  let notified = 0;
  watchSharedRoots(createSharedWrites(), [{ read: () => value, notify: () => { notified++; } }]);
  store(first, 'n', 1);
  expect(notified).toBe(1);
  // Such a write publishes nothing: `_write_value` calls only this (`compiler/src/core/emit/shared.ts`).
  value = second;
  noteOwnOutput({});
  store(second, 'n', 1);
  expect(notified).toBe(2);
  store(first, 'n', 2);
  expect(notified).toBe(2);
});

it('looks at no shared root that does not hold the edited object', () => {
  // A function each row of a list calls keeps a few `let`s, and each is a root (Kasa: 1,250 for 120 messages).
  let reads = 0;
  const owners = Array.from({ length: 500 }, () => {
    const writes = createSharedWrites();
    const own = { n: 0 };
    watchSharedRoots(writes, [{ read: () => { reads++; return own; }, notify() {} }]);
    return writes;
  });
  const edited = { n: 0 };
  const holder = root(edited);
  store(edited, 'n', 1);
  expect(holder.notified).toBe(1);
  expect(reads).toBe(500);
  for (let n = 2; n < 100; n++) store(edited, 'n', n);
  expect(holder.notified).toBe(99);
  expect(reads).toBe(500);
  expect(owners.length).toBe(500);
});

it('observes cyclic data, symbols, hidden fields and native collections without invoking getters', () => {
  const key = Symbol();
  let getterCalls = 0, notifications = 0;
  const value: any = { map: new Map([[1, { n: 1 }]]), set: new Set([1]), get unused() { getterCalls++; return 0; } };
  value.self = value;
  Object.defineProperty(value, key, { value: 1, writable: true });
  const observe = () => observeMutation([() => value], [() => notifications++]);
  observe().finish(undefined);
  expect(notifications).toBe(0);
  const first = observe();
  value.map.get(1).n++;
  first.finish('native result');
  const second = observe();
  value[key]++;
  value.set.add(2);
  expect(second.finish(9)).toBe(9);
  expect(notifications).toBe(2);
  expect(getterCalls).toBe(0);
});

it('recovers partial mutations synchronously at a catch boundary and only reports once', async () => {
  const item = { count: 0 };
  let notifications = 0;
  const restore = captureMutationScope();
  const observation = observeMutation([() => item], [() => notifications++]);
  item.count++;
  restore();
  expect(notifications).toBe(1);
  observation.finish(undefined);
  await Promise.resolve();
  expect(notifications).toBe(1);
});

it('retains key coercion and reports only completed native stores', () => {
  const log: unknown[] = [];
  const item = { count: 1 };
  const key = { [Symbol.toPrimitive]() { log.push('key'); return 'count'; } };
  const target = mutationTarget(item, key, () => log.push('write'));
  log.push('rhs');
  target.value = 4;
  expect(log).toEqual(['key', 'rhs', 'write']);
  expect(item.count).toBe(4);
});

it('tells whether a value or the data below it was edited since a time', () => {
  const nested = { label: 'a' };
  const item = { id: 1, nested };
  const other = { id: 2 };
  const before = mutationTime();
  expect(mutatedSince(item, before)).toBe(false);
  mutationTarget(nested, 'label', () => {}).value = 'b';
  expect(mutatedSince(item, before)).toBe(true);
  expect(mutatedSince(other, before)).toBe(false);
  const after = mutationTime();
  expect(mutatedSince(item, after)).toBe(false);
  // Edits inside an opaque call are found by its snapshots.
  observeMutation([() => other], [() => {}]).finish(Object.assign(other, { id: 3 }));
  expect(mutatedSince(other, after)).toBe(true);
  expect(mutatedSince(item, after)).toBe(false);
});

it('stamps an edit before notifying, so a synchronous reader sees it', () => {
  const item = { label: 'a' };
  const before = mutationTime();
  let seen = false;
  mutationTarget(item, 'label', () => { seen = mutatedSince(item, before); }).value = 'b';
  expect(seen).toBe(true);
});

it('compares props objects by their fields', () => {
  const item = {};
  expect(sameProps({ item, n: 1 }, { item, n: 1 })).toBe(true);
  expect(sameProps({ item, n: 1 }, { item, n: 2 })).toBe(false);
  expect(sameProps({ item }, { item, n: undefined })).toBe(false);
  expect(sameProps({ a: 1 }, { b: 1 })).toBe(false);
  expect(sameProps([1, item], [1, item])).toBe(true);
  expect(sameProps([1], { 0: 1 })).toBe(false);
});

it('wakes readers of the written binding and of derived bindings only', () => {
  const data = {}, selected = {}, total = {};
  const writes = createSharedWrites([data, selected, total], [total]);
  const woken: string[] = [];
  for (const [name, key] of [['data', data], ['selected', selected], ['total', total]] as const) {
    const computation = createComputation(() => woken.push(name));
    computation.begin();
    trackRead(() => 0, null, key);
    computation.end();
  }
  writes.mark(data);
  expect(woken.sort()).toEqual(['data', 'total']);
});

it('skips walking a shared root its own edit notified, and finds it from an alias edit', () => {
  let walks = 0;
  const item = { label: 'a' };
  const data = new Proxy([item], {
    ownKeys(target) {
      walks++;
      return Reflect.ownKeys(target);
    },
  });
  const writes = createSharedWrites([{}], []);
  let notified = 0;
  const notify = () => { notified++; };
  watchSharedRoots(writes, [{ read: () => data, notify }]);
  // `data[0].label = …`: the compiled edit passes `data`'s own notifier.
  mutationTarget(item, 'label', notify).value = 'b';
  expect([walks, notified]).toEqual([0, 1]);
  // The same object edited through another binding still reaches `data`.
  mutationTarget(item, 'label', () => {}).value = 'c';
  expect(walks).toBeGreaterThan(0);
  expect(notified).toBe(2);
});

it('marks a shared owner stale after any write and fresh once its refresh begins', () => {
  const key = {};
  const writes = createSharedWrites([key], []);
  expect(writes.stale()).toBe(true);
  writes.refreshing();
  expect(writes.stale()).toBe(false);
  writes.mark(key);
  expect(writes.stale()).toBe(true);
  writes.refreshing();
  mutationTarget({}, 'x', () => {}).value = 1;
  expect(writes.stale()).toBe(true);
  writes.refreshing();
  // Another owner's write can change a derivation that reads it.
  createSharedWrites([{}], []).mark();
  expect(writes.stale()).toBe(true);
});

it('keeps one dependency per key and version reader, holding the latest version seen', () => {
  let version = 0;
  const read = () => version;
  const key = {};
  const computation = createComputation();
  computation.begin();
  trackRead(read, null, key);
  version++;
  trackRead(read, null, key);
  computation.end();
  expect(computation.changed()).toBe(false);
  version++;
  expect(computation.changed()).toBe(true);
});

it('checks shared binding identities without reflecting over their unchanged data', () => {
  let walks = 0;
  let getters = 0;
  const value = new Proxy({ count: 0, get unused() { getters++; return 0; } }, {
    ownKeys(target) {
      walks++;
      return Reflect.ownKeys(target);
    },
  });
  const key = {};
  const writes = createSharedWrites([key], []);
  watchSharedRoots(writes, [{ read: () => value, notify() {} }]);
  store(value, 'count', 1);
  expect(walks).toBeGreaterThan(0);
  walks = 0;
  const mark = writes.mark;
  mark(key);
  writes.check();
  expect(walks).toBe(0);
  expect(getters).toBe(0);
});

it('converts a store key as a computed member does: once, before the value', () => {
  const symbol = Symbol('s');
  const object: Record<PropertyKey, unknown> = {};
  store(object, -0, 'zero');
  store(object, 1e21, 'big');
  store(object, 1.5, 'fraction');
  store(object, symbol, 'symbol');
  store(object, 'name', 'string');
  expect(Reflect.ownKeys(object)).toEqual(['0', '1e+21', '1.5', 'name', symbol]);
  const log: string[] = [];
  const key = { toString() { log.push('key'); return 'k'; } };
  const target = mutationTarget(object, key, () => {});
  log.push('value');
  target.value = 1;
  target.value = 2;
  expect(log).toEqual(['key', 'value']);
  expect(object.k).toBe(2);
});

it('keeps watching an async call until it settles, and hands back its own promise', async () => {
  const row = { status: 'pending' };
  let notified = 0;
  let decide!: (value: string) => void;
  const decided = new Promise<string>((resolve) => { decide = resolve; });
  async function call(target: typeof row) {
    target.status = await decided;
  }

  const promise = call(row);
  const returned = observeMutation([() => row], [() => { notified++; }]).finish(promise);
  expect(returned).toBe(promise);
  expect(notified).toBe(0);

  decide('approved');
  await returned;
  await Promise.resolve();
  expect(row.status).toBe('approved');
  expect(notified).toBe(1);
});

it('lets an awaiting caller catch a failed async call it watches', async () => {
  const row = { status: 'pending' };
  async function call(target: typeof row) {
    target.status = 'checking';
    await Promise.resolve();
    throw new Error('refused');
  }

  const returned = observeMutation([() => row], [() => {}]).finish(call(row));
  await expect(returned).rejects.toThrow('refused');
});

it('keeps no snapshot for a call that is handed only numbers, texts and handles', () => {
  // As `pen.fillRect(x, y, 20, 20)` is, which an app that draws makes thousands of in one go.
  const pen = markHandle({ drawn: [] as number[] });
  const made = globalThis.WeakRef;
  let kept = 0;
  globalThis.WeakRef = class extends made<object> {
    constructor(object: object) {
      super(object);
      kept++;
    }
  } as never;
  let notified = 0;
  const notify = () => { notified++; };
  try {
    const result = observeMutation([() => pen, () => 20], [notify, notify]).finish(pen.drawn.push(20));
    expect(result).toBe(1);
    expect({ notified, kept }).toEqual({ notified: 0, kept: 0 });
    // One that is handed data still has it.
    observeMutation([() => pen, () => [20]], [notify, notify]).finish(undefined);
    expect(kept).toBe(1);
  } finally {
    globalThis.WeakRef = made;
  }
});

it('still tells of a number or a handle that such a call replaced, also when it throws or its arguments were awaited', async () => {
  const seen: string[] = [];
  const state = { size: 1, pen: markHandle({}) };
  const observe = () => observeMutation([() => state.size, () => state.pen], [() => seen.push('size'), () => seen.push('pen')]);

  const first = observe();
  state.size = 2;
  first.finish(undefined);
  expect(seen).toEqual(['size']);

  observe();
  state.pen = markHandle({});
  // Never finished, as a call that throws is not.
  await Promise.resolve();
  expect(seen).toEqual(['size', 'pen']);

  const awaited = observe();
  await Promise.resolve();
  state.size = 3;
  awaited.finish(undefined);
  expect(seen).toEqual(['size', 'pen', 'size']);

  // What another edits while the call's promise is open is not the call's.
  let done = () => {};
  const open = new Promise<void>((resolve) => { done = resolve; });
  observe().finish(open);
  state.size = 4;
  done();
  await open;
  expect(seen).toHaveLength(3);
});

it('observes a call that is handed only names nobody has a clock for, if one of them is data', async () => {
  const row = { done: false };
  const owner = root({ list: [row] });
  const pen = markHandle({ drawn: 0 });
  expect(observeAliases([pen, 20, 'left']).finish(pen.drawn = 3)).toBe(3);
  expect(observeAliases([]).finish('nothing')).toBe('nothing');
  expect(owner.notified).toBe(0);
  // The row is part of what another module shows.
  expect(observeAliases([pen, row]).finish(row.done = true)).toBe(true);
  expect(owner.notified).toBe(1);
  // Never finished, as a call that throws is not.
  observeAliases([row]);
  row.done = false;
  await Promise.resolve();
  expect(owner.notified).toBe(2);
});

it("tells the readers of a handle's field that is written, and looks for no others", () => {
  const pen = markHandle({ color: 'red' });
  const holder = root({ pen });
  let notified = 0;
  mutationTarget(pen, 'color', () => { notified++; }).value = 'blue';
  expect(pen.color).toBe('blue');
  expect({ notified, holder: holder.notified }).toEqual({ notified: 1, holder: 0 });
});
