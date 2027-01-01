/**
 * What a library made is compared only where the page goes by it (`runtime/src/mutation.ts`, `unseen`;
 * `wiki/compiler/handlers.md`, "Large library objects"). A scene of three.js that no view shows cost 3.3 million compared
 * values a frame (2026-12-31).
 */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { createComputation, trackRead } from '../src/computation';
import { createPropsCell } from '../src/components';
import { callHanded, constructHanded } from '../src/foreign';
import { methodOf, mutatedSince, mutationTarget, mutationTime, watchMutationRoots } from '../src/mutation';
import { registerSharedMutationRoots } from '../src/mutation-roots';
import { enterCallback, leaveCallback } from '../src/write-batch';

const runtimes: ApplicationRuntime[] = [];
let reads = 0;
const describe = Object.getOwnPropertyDescriptor;

afterEach(() => {
  Object.getOwnPropertyDescriptor = describe;
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

function application(callback: () => void): void {
  const runtime = createApplicationRuntime();
  runtimes.push(runtime);
  runWithApplicationRuntime(runtime, callback);
}

function boundary(body: () => void): void {
  enterCallback();
  body();
  leaveCallback(undefined);
}

/** How many values of the scene and its parts `body` reads the descriptor of, which is what comparing does. */
function compared(scene: Scene, body: () => void): number {
  reads = 0;
  const its = new Set<object>([scene, scene.parts, ...scene.parts]);
  Object.getOwnPropertyDescriptor = (object: object, key: PropertyKey) => {
    if (its.has(object)) reads++;
    return describe(object, key);
  };
  body();
  Object.getOwnPropertyDescriptor = describe;
  return reads;
}

class Part { turn = 0; where = { x: 0, y: 0 }; held: unknown = null; }
class Scene {
  parts = Array.from({ length: 50 }, () => new Part());
  rows: { count: number }[] = [];
  spin() { for (const part of this.parts) part.turn++; }
  keep(row: { count: number }) { this.rows.push(row); }
  count() { for (const row of this.rows) row.count++; }
}

function makeScene(): Scene {
  let scene!: Scene;
  boundary(() => { scene = constructHanded(Scene, [], []) as Scene; });
  return scene;
}

function call(object: object, method: string, ...args: unknown[]): void {
  boundary(() => {
    callHanded(methodOf(object, method, true), args, true, true);
  });
}

function mounted(id: string, read: () => unknown, key?: object) {
  const counter = { notices: 0 };
  const entity = { id, parent: null, render() {} };
  registerEntity(entity);
  watchMutationRoots(entity, [{ read, notify: () => counter.notices++, ...(key === undefined ? {} : { key }) }]);
  return counter;
}

it('a scene that nothing shows is not compared', () => {
  application(() => {
    const row = { count: 0 };
    mounted('row', () => row);
    const scene = makeScene();
    call(scene, 'spin');
    expect(compared(scene, () => call(scene, 'spin'))).toBeLessThan(20);
  });
});

it('a row of the program that such a scene holds still tells of its changes', () => {
  application(() => {
    const row = { count: 0 };
    const counter = mounted('row', () => row);
    const scene = makeScene();
    call(scene, 'keep', row);
    const before = counter.notices;
    call(scene, 'count');
    expect(counter.notices).toBeGreaterThan(before);
  });
});

it('a scene that a mounted component holds is followed', () => {
  application(() => {
    const scene = makeScene();
    const counter = mounted('view', () => scene);
    call(scene, 'spin');
    expect(counter.notices).toBeGreaterThan(0);
  });
});

it('a scene stored in what the page shows is followed from then on', () => {
  application(() => {
    const row: { scene: unknown } = { scene: null };
    const counter = mounted('row', () => row);
    const scene = makeScene();
    boundary(() => { mutationTarget(row, 'scene', () => {}).value = scene; });
    const before = counter.notices;
    call(scene, 'spin');
    expect(counter.notices).toBeGreaterThan(before);
  });
});

it('a scene given as a prop is followed', () => {
  application(() => {
    const scene = makeScene();
    createPropsCell({ scene });
    const before = mutationTime();
    call(scene, 'spin');
    expect(mutatedSince(scene, before)).toBe(true);
  });
});

it('a reader that asks about a scene for the first time is told that it may have changed', () => {
  application(() => {
    const scene = makeScene();
    const before = mutationTime();
    call(scene, 'spin');
    expect(mutatedSince(scene, before)).toBe(true);
    // From here on it is known.
    expect(mutatedSince(scene, mutationTime())).toBe(false);
  });
});

it('a value that only callbacks read is neither walked nor compared until a computation reads it', () => {
  application(() => {
    const key = {};
    let version = 0;
    const scene = makeScene();
    const entity = { id: 'view', parent: null, render() {} };
    registerEntity(entity);
    watchMutationRoots(entity, [{ read: () => scene, notify: () => version++, key }]);
    call(scene, 'spin');
    expect(compared(scene, () => call(scene, 'spin'))).toBeLessThan(20);
    expect(version).toBe(0);

    const effect = createComputation(() => {});
    effect.begin();
    trackRead(() => version, scene, key);
    effect.end();
    call(scene, 'spin');
    expect(version).toBeGreaterThan(0);
  });
});

it('such a value counts as read where a computation that subscribes to nothing read it before it was watched', () => {
  application(() => {
    const key = {};
    let version = 0;
    const list = [{ count: 0 }];
    const quiet = createComputation();
    quiet.begin();
    trackRead(() => version, list, key);
    quiet.end();
    makeScene();
    const entity = { id: 'view', parent: null, render() {} };
    registerEntity(entity);
    watchMutationRoots(entity, [{ read: () => list, notify: () => version++, key }]);
    boundary(() => { mutationTarget(list[0]!, 'count', () => {}).value = 1; });
    expect(quiet.changed()).toBe(true);
  });
});

it('shared state is followed once a computation reads it', () => {
  application(() => {
    const key = {};
    let version = 0;
    const scene = makeScene();
    // The list is what keeps the state alive.
    const roots = [{ read: () => scene, notify: () => version++ }];
    registerSharedMutationRoots({ followers: () => [key] }, roots);
    call(scene, 'spin');
    expect(compared(scene, () => call(scene, 'spin'))).toBeLessThan(20);
    expect(version).toBe(0);

    const effect = createComputation(() => {});
    effect.begin();
    trackRead(() => version, scene, key);
    effect.end();
    call(scene, 'spin');
    expect(version).toBeGreaterThan(0);
    expect(roots.length).toBe(1);
  });
});
