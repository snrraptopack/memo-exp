/**
 * Objects foreign code can touch (`runtime/src/mutation.ts`, `makeTouchable`, `checkTouchable`):
 * what crosses between the program and foreign code is kept, and compared at each boundary of the
 * app's own code. Boundaries here are the real ones a callback has (`enterCallback`,
 * `leaveCallback`).
 */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { callHanded, constructedProxy, methodOf, mutationTarget, observeMutation, touchedByForeign, watchForeign, watchMutationRoots } from '../src/mutation';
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

it('registers only values inside temporary literal containers without watching the container itself', () => {
  application(() => {
    const inner = { count: 0 };
    const innerOwner = owner('inner', () => inner);
    const wrapper = { inner, label: 'ok' };
    const wrapperOwner = owner('wrapper', () => wrapper);
    const foreign = {
      keep: null as typeof wrapper | null,
      run(opts: typeof wrapper) {
        this.keep = opts;
      },
    };
    // Negative slot `-1` registers only own values of args[0] (`inner`), not `wrapper` itself.
    boundary(() => { callHanded(methodOf(foreign, 'run'), [wrapper], [-1], false); });
    const innerBefore = innerOwner.notices;
    const wrapperBefore = wrapperOwner.notices;
    // Mutating the outer temporary container is not tracked (no root holds a real temporary literal).
    boundary(() => { foreign.keep!.label = 'changed'; });
    expect(wrapperOwner.notices).toBe(wrapperBefore);
    // Mutating the inner object IS tracked and notifies its owner.
    boundary(() => { foreign.keep!.inner.count++; });
    expect(innerOwner.notices).toBeGreaterThan(innerBefore);
  });
});

/**
 * What a boundary costs. It used to compare every object foreign code can touch, whether or not
 * any ran: an app importing a schema library and an icon set re-read 940 objects at every click,
 * key press, timer and `await` (44 ms each on a phone's interpreter, found 2026-12-24). Each test
 * counts reads through a proxy's trap, never time.
 */
function countedObjects(count: number): { objects: object[]; reads: () => number } {
  let reads = 0;
  const objects = Array.from({ length: count }, (_, id) => new Proxy({ id }, {
    ownKeys(target) {
      reads++;
      return Reflect.ownKeys(target);
    },
  }));
  return { objects, reads: () => reads };
}

const settled = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

it('a boundary in which no foreign code ran costs the same however much a package holds', () => {
  const { objects, reads } = countedObjects(1000);
  watchForeign(() => [objects]);
  application(() => {
    boundary(() => {});
    const before = reads();
    boundary(() => {});
    expect(reads() - before).toBeLessThanOrEqual(32);
  });
});

it('a call of the program\'s own function, through a name the compiler cannot trace, is no foreign code', () => {
  const { objects, reads } = countedObjects(1000);
  watchForeign(() => [objects]);
  application(() => {
    const props = { onPick: (item: object) => item };
    boundary(() => {});
    const before = reads();
    boundary(() => { handedCall(props, 'onPick', [{ id: 1 }]); });
    expect(reads() - before).toBeLessThanOrEqual(64);
  });
});

it('after a foreign call, every object it can touch is compared at the boundary', () => {
  const library = { rows: Array.from({ length: 1000 }, () => ({ count: 0 })), bump() { this.rows[3]!.count++; } };
  watchForeign(() => [library]);
  application(() => {
    const row = owner('row', () => library.rows[3]);
    const props = { library };
    const before = row.notices;
    // The compiler knows neither name here: the runtime knows the object came from the package.
    boundary(() => { callHanded(methodOf(props.library, 'bump'), [], [], false); });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('a change foreign code makes on its own schedule still shows, soon after the next boundary', async () => {
  const library = { rows: Array.from({ length: 1000 }, () => ({ count: 0 })) };
  watchForeign(() => [library]);
  const runtime = newRuntime();
  let row!: { notices: number };
  runWithApplicationRuntime(runtime, () => {
    row = owner('row', () => library.rows[3]);
    boundary(() => {});
  });
  await settled(700);
  const before = row.notices;
  library.rows[3]!.count++; // the library's own timer: no code of the app runs
  runWithApplicationRuntime(runtime, () => boundary(() => {}));
  for (let turn = 0; turn < 40 && row.notices === before; turn++) await settled(50);
  expect(row.notices).toBeGreaterThan(before);
});

it('the later comparison is spread out: no turn reads more than a small part', async () => {
  // A slice grows with what is touchable, here everything the tests above registered as well.
  const { objects, reads } = countedObjects(500);
  watchForeign(() => [objects]);
  application(() => boundary(() => {}));
  let last = reads();
  let most = 0;
  for (let turn = 0; turn < 200; turn++) {
    await settled(1);
    most = Math.max(most, reads() - last);
    last = reads();
  }
  expect(most).toBeLessThanOrEqual(250);
});
