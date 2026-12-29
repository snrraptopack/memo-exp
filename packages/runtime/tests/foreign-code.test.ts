/**
 * Objects foreign code can touch (`runtime/src/mutation.ts`, `makeTouchable`, `checkTouchable`):
 * what crosses between the program and foreign code is kept, and compared at each boundary of the
 * app's own code. Boundaries here are the real ones a callback has (`enterCallback`,
 * `leaveCallback`).
 */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { calleeOf, callHanded, constructedProxy, constructHanded, methodOf, mutatedSince, mutationTarget, mutationTime, observeMutation, observeOptional, touchedByForeign, watchForeign, watchMutationRoots, watchShown } from '../src/mutation';
import { enterCallback, leaveCallback } from '../src/write-batch';

const runtimes: ApplicationRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

function newRuntime(): ApplicationRuntime {
  const runtime = createApplicationRuntime();
  runtimes.push(runtime);
  return runtime;
}

function application(callback: () => void): void {
  runWithApplicationRuntime(newRuntime(), callback);
}

/** A mounted root reading `read`, counting its notifications. */
function owner(id: string, read: () => unknown) {
  const counter = { notices: 0, entity: { id, parent: null, render() {} } };
  registerEntity(counter.entity);
  watchMutationRoots(counter.entity, [{ read, notify: () => counter.notices++ }]);
  return counter;
}

/** One stretch of the app's code: a callback that runs `body`, then returns. */
function boundary(body: () => void): void {
  enterCallback();
  body();
  leaveCallback(undefined);
}

/** `lib.keep(value)`: a foreign call handed `value`, which it keeps. */
function handOver(value: object): void {
  observeMutation([() => value], [() => {}], [], 2).finish(undefined);
}

it('reports a change foreign code makes later to data it kept', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    boundary(() => handOver(state));
    const before = row.notices;

    // `lib.tick()` or a getter of something it made: foreign code runs, through no name of ours.
    boundary(() => { state.count++; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('reports nothing when touchable data stayed as it was', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    boundary(() => handOver(state));
    const before = row.notices;

    boundary(() => {});
    expect(row.notices).toBe(before);
  });
});

it('keeps a child touchable after its container lets it go', () => {
  application(() => {
    const item = { count: 0 };
    const wrapper = { item };
    const row = owner('row', () => item);
    boundary(() => handOver(wrapper));

    // The program replaces the child; foreign code kept the original and changes it.
    boundary(() => { mutationTarget(wrapper, 'item', () => {}).value = { count: 9 }; });
    const before = row.notices;
    boundary(() => { item.count++; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('reports once for an edit the program makes through a barrier', () => {
  application(() => {
    const state = { count: 0 };
    let barrierNotices = 0;
    boundary(() => handOver(state));
    const row = owner('row', () => state);
    const before = row.notices;

    boundary(() => { mutationTarget(state, 'count', () => { barrierNotices++; }).value = 1; });
    // The barrier's own report; the check finds the snapshot already current.
    expect(barrierNotices).toBe(1);
    expect(row.notices - before).toBe(1);
  });
});

it('tells the runtime holding the data, when another runtime\'s code passes the boundary', () => {
  const first = newRuntime();
  const second = newRuntime();
  const state = { count: 0 };
  let row!: ReturnType<typeof owner>;
  runWithApplicationRuntime(first, () => {
    row = owner('row', () => state);
    boundary(() => handOver(state));
  });
  const before = row.notices;

  // A getter run in the first app synchronously clicks a button of the second.
  runWithApplicationRuntime(second, () => boundary(() => { state.count++; }));
  expect(row.notices).toBeGreaterThan(before);
});

it('makes what a promise from foreign code resolves to touchable where the program awaits it', async () => {
  // The compiler wraps the `await` (`foreign-crossings.ts`): `touchedByForeign(await lib.load())`.
  // Following the promise itself would attach a `then`, which marks a rejection handled.
  const runtime = newRuntime();
  const made = { count: 0 };
  let row!: ReturnType<typeof owner>;
  await runWithApplicationRuntime(runtime, async () => {
    row = owner('row', () => made);
    const result = observeMutation([], [], [], 2).finish(Promise.resolve(made));
    touchedByForeign(await result);
  });
  const before = row.notices;
  runWithApplicationRuntime(runtime, () => boundary(() => { made.count++; }));
  expect(row.notices).toBeGreaterThan(before);
});

it('watches a global a script defines after the module loaded', () => {
  application(() => {
    const host = globalThis as { lateSdk?: { state: { count: number } } };
    watchForeign(() => [host.lateSdk]);
    const sdk = { state: { count: 0 } };
    host.lateSdk = sdk;
    const row = owner('row', () => sdk.state);

    // The first check finds it; a later change to it is reported.
    boundary(() => {});
    const before = row.notices;
    boundary(() => { sdk.state.count++; });
    expect(row.notices).toBeGreaterThan(before);
    delete host.lateSdk;
  });
});

it('a check that runs a callback of the app while it reads begins no further check', async () => {
  // A proxy whose trap is the app's own callback (`new Proxy(data, { ownKeys() { … } })` handed
  // to foreign code): reading it for the check runs the callback, whose boundary scheduled the
  // next check, which read it again, forever (found by the compiler cases, 2026-12-05).
  let reads = 0;
  const data = new Proxy({ count: 0 }, {
    ownKeys(target) {
      enterCallback();
      reads++;
      return leaveCallback(Reflect.ownKeys(target));
    },
  });
  application(() => boundary(() => handOver(data)));
  const settled = reads;
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads - settled).toBeLessThan(5);
});

it('a change to a child the app stored into touchable data, outside any barrier, is reported', () => {
  // The walk stops at an object already touchable: what such an object holds is found again when
  // the object changes, so a child added without a barrier still becomes touchable.
  application(() => {
    const list: { count: number }[] = [];
    boundary(() => handOver(list));
    const child = { count: 0 };
    boundary(() => { list.push(child); });
    const row = owner('row', () => child);
    const before = row.notices;
    boundary(() => { child.count++; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('a stretch of app code that throws before its end still has its check, at the recovery', async () => {
  // The end of a callback checks; one that throws never reaches it. The write batch's recovery
  // microtask, which its entry queued, runs the check it left due (`checkForeignIfDue`).
  const runtime = newRuntime();
  const state = { count: 0 };
  let row!: { notices: number };
  runWithApplicationRuntime(runtime, () => {
    row = owner('throws', () => state);
    boundary(() => handOver(state));
  });
  // Let the recoveries the handing queued run first, so only the stretch's own one is left.
  for (let turn = 0; turn < 3; turn++) await Promise.resolve();
  const before = row.notices;
  runWithApplicationRuntime(runtime, () => {
    enterCallback();
    state.count++; // foreign code's edit, during a stretch that then throws
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(row.notices).toBeGreaterThan(before);
});

it('the page itself is never touchable: the global object and DOM nodes', () => {
  // Handing `window['sdk'](item)` once handed the global object as the call's receiver, and the
  // registry then snapshotted the whole page at every boundary (the case suite went from 60 s to
  // 950 s). Data foreign code keeps on them reaches the program through marked reads instead.
  const host = globalThis as { Node?: unknown };
  const original = host.Node;
  class FakeNode { expando = 0; }
  host.Node = FakeNode;
  application(() => {
    const element = new FakeNode();
    const holder = { page: globalThis, element };
    boundary(() => handOver(holder));
    const row = owner('page', () => holder);
    const before = row.notices;
    boundary(() => {
      (globalThis as { touchedProbe?: number }).touchedProbe = ((globalThis as { touchedProbe?: number }).touchedProbe ?? 0) + 1;
      element.expando = 1;
    });
    expect(row.notices).toBe(before);
  });
  host.Node = original;
});

it('registering a value runs none of its code: no getter, no then', () => {
  let reads = 0;
  const thenable = { get then() { reads++; return undefined; }, get value() { reads++; return 1; } };
  touchedByForeign(thenable);
  touchedByForeign({ inner: thenable });
  expect(reads).toBe(0);
});

it('a proxy the program made, whose target reaches it again, is walked once', () => {
  // A sixth review, 2026-12-05: following a proxy's target began a walk of its own, which forgot
  // what it had seen, so a target reaching its proxy was walked until the stack ran out.
  let traps = 0;
  const underlying: Record<string, unknown> = {};
  const target = new Proxy(underlying, { ownKeys(object) { traps++; return Reflect.ownKeys(object); } });
  const proxy = constructedProxy(Proxy, target, {});
  underlying.self = proxy;
  application(() => {
    touchedByForeign(proxy);
  });
  expect(traps).toBeLessThanOrEqual(2);
});

/** `collection.method(...args)` as compiled where the callee may be foreign code: handed, observed. */
function handedCall(collection: object, method: string, args: unknown[]): unknown {
  return callHanded(methodOf(collection, method), args, true, true, () => observeMutation([() => collection, ...args.map((arg) => () => arg)], [() => {}, ...args.map(() => () => {})], [], 2));
}

it('hands nothing over through the language\'s own Map method on a map foreign code cannot reach', () => {
  application(() => {
    // The devtools' recorder put a few thousand notes into such maps; treated as foreign code,
    // each call compared every touchable object first (2026-12-06).
    const state = { count: 0 };
    const row = owner('row', () => state);
    const map = new Map<string, object>();
    boundary(() => { handedCall(map, 'set', ['state', state]); });
    const before = row.notices;
    // Nothing foreign holds `state` now, so a later change is not compared at a boundary: only
    // the program can make one, and compiled code reports its own edits.
    boundary(() => { state.count++; });
    expect(row.notices).toBe(before);
  });
});

it('still hands over what a touchable map stores', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    const map = new Map<string, object>();
    boundary(() => handOver(map));
    boundary(() => { handedCall(map, 'set', ['state', state]); });
    const before = row.notices;
    boundary(() => { state.count++; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('reports an observed call\'s edit of a touchable set once', () => {
  application(() => {
    // An effect adding a new listener to a module's set ran again forever: the add was reported
    // by the call and again by the next check, from outside the effect (2026-12-06).
    const listeners = new Set<() => void>();
    const reader = owner('reader', () => listeners);
    boundary(() => handOver(listeners));
    const before = reader.notices;
    boundary(() => { handedCall(listeners, 'add', [() => {}]); });
    expect(reader.notices).toBe(before + 1);
    boundary(() => {});
    expect(reader.notices).toBe(before + 1);
  });
});

/** A list of 10,000 rows that counts each time the runtime inspects one of them. */
function countedRows() {
  const inspected = { count: 0 };
  const rows = Array.from({ length: 10_000 }, (_, id) => new Proxy({ id, count: 0 }, {
    ownKeys(target) {
      inspected.count++;
      return Reflect.ownKeys(target);
    },
  }));
  return { rows, inspected };
}

/** `foreign(...args)` as compiled where the arguments name `root`: `log(rows[5].id)` names `rows`. */
function foreignCall(foreign: (...args: never[]) => unknown, args: unknown[], root: () => unknown, notify = () => {}): unknown {
  return callHanded(calleeOf(foreign), args, true, false, () => observeMutation([root], [notify], [], 2));
}

it('a call handed a primitive inspects none of the list it came from, then or at later boundaries', () => {
  application(() => {
    // `log(rows[5].id)` registered all of `rows`, so each later click compared 10,000 objects.
    const { rows, inspected } = countedRows();
    boundary(() => { foreignCall(() => {}, [rows[5]!.id], () => rows); });
    expect(inspected.count).toBe(0);

    boundary(() => {});
    expect(inspected.count).toBe(0);
  });
});

it('`new` handed a primitive inspects none of the list it came from', () => {
  application(() => {
    const { rows, inspected } = countedRows();
    class Tracker {}
    boundary(() => { constructHanded(Tracker, [rows[5]!.id], true, () => observeMutation([() => rows], [() => {}], [], 2)); });
    boundary(() => {});
    expect(inspected.count).toBe(0);
  });
});

it('an optional call handed a primitive inspects none of the list it came from', () => {
  application(() => {
    // `sdk?.log(rows[5].id)`: the program makes the call, and the arguments start the observation.
    const { rows, inspected } = countedRows();
    const calls: unknown[] = [];
    const sdk = { log: (...args: unknown[]) => { calls.push(...args); } } as { log(...args: unknown[]): void } | undefined;
    boundary(() => {
      const observed = observeOptional(() => observeMutation([() => rows], [() => {}], [], 2));
      observed.finish(sdk?.log(...observed.args([rows[5]!.id], [0])));
    });
    boundary(() => {});
    expect(calls).toEqual([5]);
    expect(inspected.count).toBe(0);
  });
});

it('a call on a package\'s value reads that value, and still none of the list', () => {
  application(() => {
    // `sdk.log(rows[5].id)`: `sdk` is a hidden read, whose own fields the page may show.
    const { rows, inspected } = countedRows();
    const sdk = { sent: 0, log(_id: number) { this.sent++; } };
    let notices = 0;
    boundary(() => {
      callHanded(methodOf(sdk, 'log'), [rows[5]!.id], [0], false,
        () => observeMutation([() => rows, () => sdk], [() => {}, () => { notices++; }], [1], 2));
    });
    boundary(() => {});
    expect(notices).toBe(1);
    expect(inspected.count).toBe(0);
  });
});

it('an optional call that is skipped still reports what looking for its method edited', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    boundary(() => handOver(state));
    const sdk = { get log(): undefined | ((id: number) => void) { state.count++; return undefined; } };
    const before = row.notices;
    boundary(() => {
      const observed = observeOptional(() => observeMutation([() => state], [() => {}], [], 2));
      observed.finish(sdk.log?.(...(observed.args([1], [0]) as Iterable<number> as [number])));
    });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('a call handed one row leaves the others out of later boundaries', () => {
  application(() => {
    const { rows, inspected } = countedRows();
    boundary(() => { foreignCall(() => {}, [rows[5]], () => rows); });
    inspected.count = 0;

    boundary(() => {});
    expect(inspected.count).toBe(1);
  });
});

it('a call handed a primitive reports, as it returns, its edit of data kept from an earlier call', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    let kept: { count: number } | null = null;
    boundary(() => { foreignCall((value: { count: number }) => { kept = value; }, [state], () => state); });
    const before = row.notices;

    boundary(() => {
      foreignCall((by: number) => { kept!.count += by; }, [1], () => state);
      // Before the boundary ends, as the snapshot of the call's reads reported it.
      expect(row.notices).toBeGreaterThan(before);
    });
  });
});

it('an async call handed a primitive reports, when it settles, its edit of data kept earlier', async () => {
  const state = { count: 0 };
  let row!: ReturnType<typeof owner>;
  let settled!: Promise<unknown>;
  let before = 0;
  application(() => {
    row = owner('row', () => state);
    boundary(() => handOver(state));
    boundary(() => {
      settled = foreignCall(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        state.count++;
      }, [1], () => state) as Promise<unknown>;
    });
    before = row.notices;
  });
  await settled;
  await Promise.resolve();
  expect(row.notices).toBeGreaterThan(before);
});

it('a foreign call made while reading for another keeps each call\'s own registration', () => {
  application(() => {
    // `rows` is read through a getter that makes a foreign call handed an object. The outer call
    // is handed an object too, so it is observed by its reads.
    const inner = { count: 0 };
    const outer = { count: 0 };
    const row = owner('row', () => inner);
    const root = () => {
      foreignCall(() => {}, [inner], () => inner);
      return outer;
    };
    boundary(() => { foreignCall(() => {}, [outer], root); });
    const before = row.notices;
    boundary(() => { inner.count++; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('does not scan retained unmounted touchable data on unrelated boundaries', () => {
  application(() => {
    let treeInspections = 0;
    const retainedTree = Array.from({ length: 200 }, (_, id) => new Proxy({ id, count: 0 }, {
      ownKeys(target) {
        treeInspections++;
        return Reflect.ownKeys(target);
      },
    }));
    const activeTable = { id: 1, label: 'a' };
    let current: unknown = retainedTree;
    const app = owner('app', () => current);

    // Hand over the large tree while mounted, then switch to the small table while retaining the tree.
    boundary(() => {
      touchedByForeign(retainedTree);
      touchedByForeign(activeTable);
    });
    current = activeTable;
    treeInspections = 0;

    // Unrelated boundary checks active data only, leaving retained unmounted tree objects untouched.
    boundary(() => {});
    expect(treeInspections).toBe(0);

    // Edits to active data are still detected.
    const before = app.notices;
    boundary(() => { activeTable.label = 'b'; });
    expect(app.notices).toBeGreaterThan(before);
    expect(treeInspections).toBe(0);
    expect(retainedTree.length).toBe(200);
  });
});

it('detects touchable children inside local wrappers and descriptor changes when registry is large', () => {
  application(() => {
    const bulk = Array.from({ length: 100 }, (_, id) => ({ id }));
    const foreignItem: { count: number } = { count: 0 };
    const localWrapper = { nested: foreignItem };
    const row = owner('row', () => localWrapper);

    boundary(() => {
      touchedByForeign(bulk);
      touchedByForeign(foreignItem);
    });

    const beforeValue = row.notices;
    boundary(() => { foreignItem.count = 1; });
    expect(row.notices).toBeGreaterThan(beforeValue);

    const beforeDesc = row.notices;
    boundary(() => {
      Object.defineProperty(foreignItem, 'count', { enumerable: false });
    });
    expect(row.notices).toBeGreaterThan(beforeDesc);
    expect(bulk.length).toBe(100);
  });
});

it('detects mutations across consecutive boundaries and getters while caching plain graphs within one epoch', () => {
  application(() => {
    const items = Array.from({ length: 20 }, (_, id) => ({ id, active: false }));
    const row = owner('row', () => items);

    // Register items in one epoch and re-register in the same epoch.
    boundary(() => {
      touchedByForeign(items);
      touchedByForeign(items);
    });

    // Mutate inside a subsequent foreign boundary (must still be detected).
    const before1 = row.notices;
    boundary(() => { items[7]!.active = true; });
    expect(row.notices).toBeGreaterThan(before1);

    // Mutate via a foreign call on a previously verified plain object.
    const before2 = row.notices;
    boundary(() => {
      foreignCall((target: { active: boolean }) => { target.active = false; }, [items[7]], () => items);
    });
    expect(row.notices).toBeGreaterThan(before2);

    // Non-plain getter objects must remain conservatively checked without skipping.
    let backing = 1;
    const withGetter = {
      get count() { return backing; },
      set count(v: number) { backing = v; },
      tag: 'a',
    };
    const getterRow = owner('getterRow', () => withGetter);
    boundary(() => { touchedByForeign(withGetter); });
    const before3 = getterRow.notices;
    boundary(() => { withGetter.tag = 'b'; });
    expect(getterRow.notices).toBeGreaterThan(before3);
  });
});

it('skips unmounted watchForeign snapshots on large registries while tracking symbols and newly-defined globals', () => {
  application(() => {
    let detachedInspections = 0;
    const detachedSnapshot = Array.from({ length: 120 }, (_, id) => new Proxy({ id }, {
      ownKeys(target) {
        detachedInspections++;
        return Reflect.ownKeys(target);
      },
    }));
    const sym = Symbol('flag');
    const liveItem: Record<PropertyKey, unknown> = { label: 'init', [sym]: 1 };
    let lateGlobal: { ready: boolean } | undefined;
    const liveRow = owner('liveRow', () => liveItem);

    watchForeign(() => [detachedSnapshot, lateGlobal]);
    boundary(() => { touchedByForeign(liveItem); });
    detachedInspections = 0;

    // Unrelated boundary must not re-scan unmounted watchForeign snapshots.
    boundary(() => {});
    expect(detachedInspections).toBe(0);

    // Symbol property mutations on live-rooted objects are still detected.
    const beforeSym = liveRow.notices;
    boundary(() => { liveItem[sym] = 2; });
    expect(liveRow.notices).toBeGreaterThan(beforeSym);
    expect(detachedInspections).toBe(0);

    // A foreign global defined later is still registered and tracked.
    lateGlobal = { ready: false };
    const globalRow = owner('globalRow', () => lateGlobal);
    boundary(() => {});
    const beforeLate = globalRow.notices;
    boundary(() => { lateGlobal!.ready = true; });
    expect(globalRow.notices).toBeGreaterThan(beforeLate);
    expect(detachedInspections).toBe(0);
  });
});

it('stamps mutated watchForeign sources when watchShown is active on a large registry', () => {
  application(() => {
    const bulk = Array.from({ length: 100 }, (_, id) => ({ id }));
    const unrelatedRoot = { x: 1 };
    const foreignSource = { count: 0 };
    owner('unrelated', () => unrelatedRoot);
    const unwatch = watchShown(() => {});
    try {
      watchForeign(() => [foreignSource]);
      boundary(() => { touchedByForeign(bulk); });

      const before = mutationTime();
      boundary(() => { foreignSource.count = 1; });
      expect(mutatedSince(foreignSource, before)).toBe(true);
    } finally {
      unwatch();
    }
  });
});

it('keeps tracking touchable objects registered during large-registry mode after app disposal', () => {
  const shared = { count: 0 };
  const bulk = Array.from({ length: 100 }, (_, id) => ({ id }));

  const first = createApplicationRuntime();
  runWithApplicationRuntime(first, () => {
    const local = { a: 1 };
    owner('first-root', () => local);
    boundary(() => {
      touchedByForeign(bulk);
      touchedByForeign(shared);
    });
  });
  first.dispose();

  const second = newRuntime();
  let before = 0;
  runWithApplicationRuntime(second, () => {
    before = mutationTime();
    boundary(() => { shared.count = 1; });
  });
  expect(mutatedSince(shared, before)).toBe(true);
  expect(bulk.length).toBe(100);
});

it('detects mutations when a foreign-source getter disposes the only live application during boundary check', () => {
  const shared = { count: 0 };
  const bulk = Array.from({ length: 100 }, (_, id) => ({ id }));
  const first = createApplicationRuntime();
  let shouldDispose = false;

  watchForeign(() => {
    if (shouldDispose) {
      shouldDispose = false;
      first.dispose();
    }
    return [];
  });

  let before = 0;
  runWithApplicationRuntime(first, () => {
    const local = { a: 1 };
    owner('only-root', () => local);
    boundary(() => {
      touchedByForeign(bulk);
      touchedByForeign(shared);
    });
    before = mutationTime();
    shouldDispose = true;
    boundary(() => { shared.count = 1; });
  });
  expect(mutatedSince(shared, before)).toBe(true);
  expect(bulk.length).toBe(100);
});
