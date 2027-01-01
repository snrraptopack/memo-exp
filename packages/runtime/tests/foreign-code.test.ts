/**
 * Objects foreign code can touch (`runtime/src/foreign.ts`, `makeTouchable`, `checkTouchable`):
 * what crosses between the program and foreign code is kept, and compared at each boundary of the
 * app's own code. Boundaries here are the real ones a callback has (`enterCallback`,
 * `leaveCallback`).
 */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { aroundHanded, calledOptional, calleeOf, callHanded, constructHanded, enterForeignCallback, handedArguments, touchedByForeign, watchForeign } from '../src/foreign';
import { constructedProxy, methodOf, mutatedSince, mutationTarget, mutationTime, watchMutationRoots, watchShown } from '../src/mutation';
import { createBuildScope } from '../src/build-scope';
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
  aroundHanded(value).finish(undefined);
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
    const result = aroundHanded().finish(Promise.resolve(made));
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

/** `collection.method(...args)` as compiled where the callee may be foreign code. */
function handedCall(collection: object, method: string, args: unknown[]): unknown {
  return callHanded(methodOf(collection, method), args, true, true);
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

/** `foreign(...args)` as compiled. */
function foreignCall(foreign: (...args: never[]) => unknown, args: unknown[]): unknown {
  return callHanded(calleeOf(foreign), args, true, false);
}

it('a call handed a primitive inspects none of the list it came from, then or at later boundaries', () => {
  application(() => {
    // `log(rows[5].id)` registered all of `rows`, so each later click compared 10,000 objects.
    const { rows, inspected } = countedRows();
    boundary(() => { foreignCall(() => {}, [rows[5]!.id]); });
    expect(inspected.count).toBe(0);

    boundary(() => {});
    expect(inspected.count).toBe(0);
  });
});

it('`new` handed a primitive inspects none of the list it came from', () => {
  application(() => {
    const { rows, inspected } = countedRows();
    class Tracker {}
    boundary(() => { constructHanded(Tracker, [rows[5]!.id], true); });
    boundary(() => {});
    expect(inspected.count).toBe(0);
  });
});

it('an optional call handed a primitive inspects none of the list it came from', () => {
  application(() => {
    // `sdk?.log(rows[5].id)`: the program makes the call.
    const { rows, inspected } = countedRows();
    const calls: unknown[] = [];
    const sdk = { log: (...args: unknown[]) => { calls.push(...args); } } as { log(...args: unknown[]): void } | undefined;
    boundary(() => {
      calledOptional(sdk?.log(...handedArguments([rows[5]!.id], [0], true)), true);
    });
    boundary(() => {});
    expect(calls).toEqual([5]);
    expect(inspected.count).toBe(0);
  });
});

it('views of what a package hides hear of its calls once a boundary, and none of the list is read', () => {
  application(() => {
    // `sdk.log(rows[5].id)`: the page may show what `sdk` counts, in a closure.
    const { rows, inspected } = countedRows();
    let sent = 0;
    const sdk = { log(_id: number) { sent++; } };
    let notices = 0;
    const stop = watchShown(() => { notices++; });
    boundary(() => {
      for (let call = 0; call < 3; call++) callHanded(methodOf(sdk, 'log', true), [rows[5]!.id], [0], false);
      expect(notices).toBe(0);
    });
    expect(notices).toBe(1);
    boundary(() => {});
    stop();
    expect(notices).toBe(1);
    expect(sent).toBe(3);
    expect(inspected.count).toBe(0);
  });
});

it('many calls in one stretch of the app compare once, at its end', () => {
  application(() => {
    // 400 shapes colored one by one compared all that was ever handed over 400 times (2026-12-31).
    const { objects, reads } = countedObjects(20);
    const paint = (object: { id: number }) => { object.id++; };
    boundary(() => { for (const object of objects) callHanded(calleeOf(paint, true), [object], [0], false); });
    const row = owner('row', () => objects);
    const before = reads();
    let during = 0;
    boundary(() => {
      for (let call = 0; call < 400; call++) callHanded(calleeOf(paint, true), [objects[call % 20]], [0], false);
      during = reads() - before;
    });
    expect(during).toBe(0);
    // A few looks at each that changed, and none more for each call.
    expect(reads() - before).toBeLessThanOrEqual(20 * 6);
    expect(row.notices).toBe(1);
  });
});

it('a function put in options that a package has already may be called by it from then on', () => {
  application(() => {
    const { objects, reads } = countedObjects(100);
    const options: { onMove?: () => void } = {};
    boundary(() => {
      callHanded(calleeOf(() => {}, true), [objects], [0], false);
      callHanded(calleeOf(() => {}, true), [options], [0], false);
    });
    boundary(() => { mutationTarget(options, 'onMove', () => {}).value = () => {}; });
    const before = reads();
    // The package calls it: that code ran, so all that it has is compared.
    enterForeignCallback();
    leaveCallback(undefined);
    expect(reads() - before).toBeGreaterThanOrEqual(100);
  });
});

it('a method of the language that a call could not be traced to reports what it changed', () => {
  application(() => {
    const rows = [3, 1, 2];
    const row = owner('row', () => rows);
    // `props.rows.sort()`, with nothing that says it is an array.
    boundary(() => { callHanded(methodOf(rows, 'sort'), [], [], true); });
    expect(row.notices).toBe(1);
  });
});

it('an async call that nobody awaits is looked at once it ended', async () => {
  const runtime = newRuntime();
  const state = { count: 0 };
  let row!: ReturnType<typeof owner>;
  let end!: () => void;
  const waits = new Promise<void>((resolve) => { end = resolve; });
  runWithApplicationRuntime(runtime, () => {
    row = owner('row', () => state);
    boundary(() => {
      callHanded(calleeOf(async (kept: typeof state) => {
        await waits;
        kept.count++;
      }, true), [state], [0], false);
    });
  });
  const before = row.notices;
  end();
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  expect(state.count).toBe(1);
  expect(row.notices).toBeGreaterThan(before);
});

it('an optional call that is skipped still reports what looking for its method edited', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    boundary(() => handOver(state));
    const sdk = { get log(): undefined | ((id: number) => void) { state.count++; return undefined; } };
    const before = row.notices;
    boundary(() => {
      calledOptional(sdk.log?.(...(handedArguments([1], [0], true) as Iterable<number> as [number])), true);
    });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('a call handed one row leaves the others out of later boundaries', () => {
  application(() => {
    const { rows, inspected } = countedRows();
    boundary(() => { foreignCall(() => {}, [rows[5]]); });
    inspected.count = 0;

    boundary(() => {});
    expect(inspected.count).toBe(1);
  });
});

it('a call handed a primitive reports its edit of data kept from an earlier call', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    let kept: { count: number } | null = null;
    boundary(() => { foreignCall((value: { count: number }) => { kept = value; }, [state]); });
    const before = row.notices;

    boundary(() => { foreignCall((by: number) => { kept!.count += by; }, [1]); });
    expect(row.notices).toBeGreaterThan(before);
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
      }, [1]) as Promise<unknown>;
    });
    before = row.notices;
  });
  await settled;
  await Promise.resolve();
  expect(row.notices).toBeGreaterThan(before);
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

it('a callback that a render runs costs no more afterwards than a boundary without foreign code', async () => {
  const { objects, reads } = countedObjects(1000);
  application(() => boundary(() => handOver(objects)));
  await settled(1500); // the later slices of the tests above and of this hand-over
  const runtime = newRuntime();
  const before = runWithApplicationRuntime(runtime, () => {
    boundary(() => {});
    const now = reads();
    const scope = createBuildScope();
    const frame = scope.enter();
    // `rows.map((row) => …)` in a view. It looked like a stretch that threw, after which everything is compared.
    boundary(() => {});
    scope.leave(frame);
    return now;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(reads() - before).toBeLessThanOrEqual(64);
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

it('a call handed a primitive compares neither the list it came from nor what packages hold', () => {
  const { objects, reads } = countedObjects(1000);
  watchForeign(() => [objects]);
  application(() => {
    const format = Object.assign(() => 'today', {});
    const { rows, inspected } = countedRows();
    boundary(() => {
      const [heldBefore, rowsBefore] = [reads(), inspected.count];
      // `format(rows[5].date)`: neither the list, nor what the package holds, before the boundary.
      callHanded(calleeOf(format, true), [rows[5]!.id], [0], false);
      expect(reads() - heldBefore).toBe(0);
      expect(inspected.count - rowsBefore).toBe(0);
    });
  });
});

it('a store in data a package made compares what the program handed over, and not what the package holds', () => {
  const { objects, reads } = countedObjects(1000);
  const rows = Array.from({ length: 80 }, () => ({ count: 0 }));
  const form = { name: 'a' };
  watchForeign(() => [objects, form]);
  application(() => {
    const row = owner('row', () => rows[3]);
    handOver(rows);
    boundary(() => {});
    boundary(() => {});
    const [heldBefore, noticesBefore] = [reads(), row.notices];
    // `form` could be a proxy, and this what its trap did.
    boundary(() => {
      mutationTarget(form, 'name', () => {}).value = 'b';
      rows[3]!.count++;
    });
    expect(row.notices).toBeGreaterThan(noticesBefore);
    expect(reads() - heldBefore).toBeLessThanOrEqual(64);
  });
});

it('a store that runs a package\'s setter compares everything it can touch', () => {
  const held = Array.from({ length: 1000 }, () => ({ count: 0 }));
  class Model { set value(next: number) { held[3]!.count = next; } }
  const model = new Model();
  watchForeign(() => [held, model]);
  application(() => {
    const row = owner('row', () => held[3]);
    boundary(() => {});
    const before = row.notices;
    boundary(() => { mutationTarget(model, 'value', () => {}).value = 2; });
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('a stretch that throws compares everything, at the recovery', async () => {
  const library = { rows: Array.from({ length: 1000 }, () => ({ count: 0 })) };
  watchForeign(() => [library]);
  const runtime = newRuntime();
  let row!: { notices: number };
  let before = 0;
  runWithApplicationRuntime(runtime, () => {
    row = owner('row', () => library.rows[3]);
    boundary(() => {});
    before = row.notices;
    // What a throwing getter of the package leaves: a stretch with no end, and nothing noted.
    enterCallback();
    library.rows[3]!.count++;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(row.notices).toBeGreaterThan(before);
});

it('looks at only a few of the retained unmounted objects on unrelated boundaries', () => {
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

    // What crossed most recently is compared, 32 objects at the most, however large the tree is.
    boundary(() => {});
    expect(treeInspections).toBeLessThanOrEqual(32);
    treeInspections = 0;

    // Edits to active data are still detected.
    const before = app.notices;
    boundary(() => { activeTable.label = 'b'; });
    expect(app.notices).toBeGreaterThan(before);
    expect(treeInspections).toBeLessThanOrEqual(32);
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
      foreignCall((target: { active: boolean }) => { target.active = false; }, [items[7]]);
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

    // An unrelated boundary compares what crossed most recently, 32 objects at the most, not the whole snapshot.
    boundary(() => {});
    expect(detachedInspections).toBeLessThanOrEqual(32);
    detachedInspections = 0;

    // Symbol property mutations on live-rooted objects are still detected.
    const beforeSym = liveRow.notices;
    boundary(() => { liveItem[sym] = 2; });
    expect(liveRow.notices).toBeGreaterThan(beforeSym);
    expect(detachedInspections).toBeLessThanOrEqual(32);

    // A foreign global defined later is still registered and tracked.
    lateGlobal = { ready: false };
    const globalRow = owner('globalRow', () => lateGlobal);
    boundary(() => {});
    const beforeLate = globalRow.notices;
    detachedInspections = 0;
    boundary(() => { lateGlobal!.ready = true; });
    expect(globalRow.notices).toBeGreaterThan(beforeLate);
    expect(detachedInspections).toBeLessThanOrEqual(32);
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
      // `lib.tick()`: a function of the package runs, which is handed nothing.
      const tick = () => { foreignSource.count = 1; };
      boundary(() => { callHanded(calleeOf(tick, true), [], [], false); });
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

/**
 * A library's large object (`followInstance`; `wiki/compiler/handlers.md`, "Large library objects"). A map from MapLibre,
 * kept in a component, was read through before and after each call of it, tiles and all: the page hung (2026-12-30).
 */
class Scene {
  zoom = 1;
  camera = { angle: 0 };
  added: object[] = [];
  tiles: object[];
  constructor(tiles: object[] = []) { this.tiles = tiles; }
  turn() { this.camera.angle++; }
  add(item: object) { this.added.push(item); }
  bump() { for (const item of this.added as { count: number }[]) item.count++; }
}

/** `new Constructor(...)` of a package, as compiled code makes it. */
function construct<T>(constructor: new (...args: never[]) => T, ...args: unknown[]): T {
  return constructHanded(constructor, args, []) as T;
}

/** `object.method(...args)` where `object` is a package's, and shown or kept by the app. */
function packageCall(object: object, method: string, ...args: unknown[]): unknown {
  return callHanded(methodOf(object, method, true), args, true, true);
}

it('a call of a library\'s large object reads a bounded part of it', () => {
  application(() => {
    const { objects, reads } = countedObjects(3000);
    // The library's own: made inside its constructor.
    class Large extends Scene { constructor() { super(objects); } }
    let scene!: Scene;
    boundary(() => { scene = construct(Large); });
    const row = owner('row', () => scene);
    const before = reads();
    for (let press = 0; press < 10; press++) boundary(() => { packageCall(scene, 'turn'); });
    expect(reads() - before).toBeLessThan(3000);
    // What is near is followed.
    expect(row.notices).toBeGreaterThan(0);
  });
});

it('a library\'s small object is followed as deep as it goes', () => {
  application(() => {
    let scene!: Scene;
    const leaf = { count: 0 };
    class Small extends Scene {
      constructor() { super([{ below: { deeper: { leaf } } }]); }
      grow() { leaf.count++; }
    }
    boundary(() => { scene = construct(Small); });
    const row = owner('row', () => leaf);
    boundary(() => { packageCall(scene, 'grow'); });
    expect(row.notices).toBeGreaterThan(0);
  });
});

it('the program\'s own data is followed in full, also where a library\'s large object holds it', () => {
  application(() => {
    class Large extends Scene { constructor() { super(Array.from({ length: 3000 }, (_, id) => ({ id }))); } }
    let scene!: Scene;
    boundary(() => { scene = construct(Large); });
    const rows = Array.from({ length: 1000 }, (_, id) => ({ id, count: 0 }));
    const last = owner('last', () => rows[999]);
    const list = owner('list', () => rows);
    boundary(() => { packageCall(scene, 'add', rows[999]); });
    const before = [last.notices, list.notices];
    boundary(() => { packageCall(scene, 'bump'); });
    expect(last.notices).toBeGreaterThan(before[0]!);
    expect(list.notices).toBeGreaterThan(before[1]!);
  });
});

it('an object of the program\'s own class is followed in full, however large', () => {
  application(() => {
    class Book { pages = Array.from({ length: 2000 }, () => ({ words: 0 })); }
    const book = new Book();
    const row = owner('row', () => book);
    const library = { mark(given: Book) { given.pages[1999]!.words++; } };
    boundary(() => { packageCall(library, 'mark', book); });
    expect(row.notices).toBeGreaterThan(0);
  });
});

it('a library\'s object that is let go of no longer tells who held it', () => {
  application(() => {
    class Holder {
      item: { count: number } | null = null;
      drop() { this.item = null; }
    }
    const item = { count: 0 };
    class Full extends Holder { constructor() { super(); this.item = item; } }
    let holder!: Holder;
    boundary(() => { holder = construct(Full); });
    const row = owner('row', () => holder);
    boundary(() => { packageCall(holder, 'drop'); });
    expect(row.notices).toBeGreaterThan(0);
    const before = row.notices;
    boundary(() => {
      const other = { touch() { item.count++; } };
      packageCall(other, 'touch');
    });
    expect(row.notices).toBe(before);
  });
});

it('a list that grows large inside a library\'s object is left out from there on', () => {
  application(() => {
    const { objects, reads } = countedObjects(3000);
    class Growing extends Scene { load() { this.tiles.push(...objects); } }
    let scene!: Scene;
    boundary(() => { scene = construct(Growing); });
    const row = owner('row', () => scene);
    boundary(() => { packageCall(scene, 'load'); });
    expect(row.notices).toBeGreaterThan(0);
    const before = reads();
    for (let press = 0; press < 10; press++) boundary(() => { packageCall(scene, 'turn'); });
    expect(reads() - before).toBeLessThan(3000);
  });
});

it('what cannot be read inside a library\'s object fails no code of the program, and the rest is followed', () => {
  application(() => {
    // Lynx's own table on a phone is one: `typeof` says object, and `Reflect.ownKeys` throws.
    const table = new Proxy({}, { ownKeys() { throw new TypeError('not an object'); } });
    class Library {
      table = table;
      state = { count: 0 };
      add() { this.state.count++; }
    }
    let library!: Library;
    boundary(() => { library = construct(Library); });
    const row = owner('row', () => library.state);
    boundary(() => { packageCall(library, 'add'); });
    expect(row.notices).toBeGreaterThan(0);
  });
});
