import { afterEach, expect, it, spyOn } from 'bun:test';
import {
  createApplicationRuntime,
  getActiveApplicationRuntime,
  getEntity,
  invalidateEntity,
  registerEntity,
  runWithApplicationRuntime,
  setScheduler,
  unregisterSubtree,
  type ApplicationRuntime,
} from '../src/kernel';
import { captureBuildScope, createBuildScope, tryBuildScope } from '../src/build-scope';
import { createComputation, trackRead } from '../src/computation';
import { mutationTarget, observeCompiled, observeMutation } from '../src/mutation';

const runtimes: ApplicationRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

function create() {
  const runtime = createApplicationRuntime();
  runtimes.push(runtime);
  return runtime;
}

it('releases only unfinished component setups and spares a replacement with the same id', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const current = { id: 'parent', parent: null, render() {} };
    const failed = { id: 'child', parent: 'parent', render() {} };
    const replacement = { id: 'child', parent: 'parent', render() {} };
    registerEntity(current);
    const scope = createBuildScope();
    const setup = scope.enterSetup(current);
    scope.leave(setup);
    const restore = captureBuildScope();
    scope.enter();
    registerEntity(failed);
    createBuildScope().enterSetup(failed);
    unregisterSubtree(failed.id);
    registerEntity(replacement);
    restore();
    expect(getEntity('parent')).toBe(current);
    expect(getEntity('child')).toBe(replacement);
    createBuildScope().enterSetup(replacement);
    restore();
    expect(getEntity('child')).toBeUndefined();
    expect(getEntity('parent')).toBe(current);
  });
});

it('disposes abandoned setup in its own application during queued recovery', () => {
  const first = create();
  const second = create();
  const queued: (() => void)[] = [];
  const scheduler = spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => queued.push(callback));
  runWithApplicationRuntime(first, () => {
    registerEntity({ id: 'setup', parent: null, render() {} });
    createBuildScope().enter(() => unregisterSubtree('setup'));
  });
  runWithApplicationRuntime(second, () => {
    registerEntity({ id: 'setup', parent: null, render() {} });
  });
  scheduler.mockRestore();
  runWithApplicationRuntime(second, () => {
    for (const recover of queued) {
      recover();
    }
    expect(getEntity('setup')).toBeDefined();
  });
  runWithApplicationRuntime(first, () => {
    expect(getEntity('setup')).toBeUndefined();
  });
});

// A queued microtask keeps the async context it was queued in, which holds the application's
// runtime: one per server render kept every disposed render alive until the caller's job ended.
it('queues one reset for every application a turn abandons setup in, past one disposed meanwhile', () => {
  const first = create();
  const second = createApplicationRuntime();
  const queued: (() => void)[] = [];
  const scheduler = spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => queued.push(callback));
  for (const runtime of [first, second]) {
    runWithApplicationRuntime(runtime, () => {
      registerEntity({ id: 'setup', parent: null, render() {} });
      createBuildScope().enter(() => unregisterSubtree('setup'));
    });
  }
  scheduler.mockRestore();
  expect(queued).toHaveLength(1);

  // The second is disposed before the reset runs: its frames left with it, and the first's still settle.
  second.dispose();
  for (const recover of queued) recover();
  runWithApplicationRuntime(first, () => {
    expect(getEntity('setup')).toBeUndefined();
  });
});

it('restores abandoned setup and partial edits in the captured application', () => {
  const first = create();
  const second = create();
  const item = { value: 0 };
  const notified: ApplicationRuntime[] = [];
  let restore = () => {};
  runWithApplicationRuntime(first, () => {
    restore = captureBuildScope();
    registerEntity({ id: 'setup', parent: null, render() {} });
    createBuildScope().enter(() => unregisterSubtree('setup'));
    observeMutation([() => item], [() => {
      notified.push(getActiveApplicationRuntime());
    }]);
    item.value++;
  });
  runWithApplicationRuntime(second, () => {
    registerEntity({ id: 'setup', parent: null, render() {} });
    restore();
    expect(getEntity('setup')).toBeDefined();
    expect(getActiveApplicationRuntime()).toBe(second);
  });
  runWithApplicationRuntime(first, () => {
    expect(getEntity('setup')).toBeUndefined();
  });
  expect(notified).toEqual([first]);
});

it('reports what a call edited whose throw a guard caught, and leaves the calls around the guard open', () => {
  for (const observe of [observeMutation, observeCompiled]) {
    runWithApplicationRuntime(create(), () => {
      const around = { value: 0 };
      const before = { value: 0 };
      const inside = { value: 0 };
      const told: string[] = [];
      const call = observe([() => around], [() => told.push('around')]);
      // One that has ended by the time the guard begins, and one that ends inside it.
      observe([() => before], [() => told.push('before')]).finish(undefined);
      const caught = tryBuildScope(() => {
        observe([() => before], [() => told.push('before')]).finish(undefined);
        observe([() => inside], [() => told.push('inside')]);
        mutationTarget(inside, 'value', () => {}).value = 1;
        throw new Error('refused');
      }, (error, restore) => {
        expect(told).toEqual([]);
        restore();
        return (error as Error).message;
      });
      expect(caught).toBe('refused');
      expect(told).toEqual(['inside']);
      mutationTarget(around, 'value', () => {}).value = 1;
      call.finish(undefined);
      expect(told).toEqual(['inside', 'around']);
    });
  }
});

it('goes back to the owner and the computation that ran before a guard that caught a throw', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    let outerVersion = 0;
    let innerVersion = 0;
    let abandoned = 0;
    const parent = createBuildScope();
    const child = createBuildScope();
    const outer = createComputation();
    const inner = createComputation();
    const frame = parent.enter();
    outer.begin();
    const value = tryBuildScope(() => {
      child.enter(() => { abandoned++; });
      inner.begin();
      trackRead(() => innerVersion, 0);
      throw new Error('refused');
    }, (_error, restore) => {
      expect([parent.building(), child.building(), abandoned]).toEqual([false, true, 0]);
      restore();
      return 'caught';
    });
    expect([value, parent.building(), child.building(), abandoned]).toEqual(['caught', true, false, 1]);
    trackRead(() => outerVersion, 0);
    outer.end();
    parent.leave(frame);
    innerVersion++;
    expect(outer.changed()).toBe(false);
    outerVersion++;
    expect(outer.changed()).toBe(true);
  });
});

it('leaves what runs as it is when a guard that caught a throw is restored after its turn', async () => {
  const runtime = create();
  const owner = runWithApplicationRuntime(runtime, createBuildScope);
  let restore = () => {};
  runWithApplicationRuntime(runtime, () => {
    owner.enter();
    tryBuildScope(() => { throw new Error('refused'); }, (_error, back) => { restore = back; });
  });
  await Promise.resolve();
  runWithApplicationRuntime(runtime, () => {
    restore();
    expect(owner.building()).toBe(false);
  });
});

it('shares the invocation owner with a lexical block while tracking its own active frame', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const parent = createBuildScope();
    const outer = parent.enter();
    const block = createBuildScope(true, true);
    expect(block.active()).toBe(false);
    const inner = block.enter();
    expect(parent.building()).toBe(true);
    expect(block.building()).toBe(true);
    expect(block.active()).toBe(true);
    block.leave(inner);
    expect(block.active()).toBe(false);
    expect(parent.building()).toBe(true);
    parent.leave(outer);
  });
});

it('settles escaped block storage once when an authored catch restores the parent', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const parent = createBuildScope();
    const outer = parent.enter();
    const restore = captureBuildScope();
    const block = createBuildScope(true, true);
    let completed = 0;
    const inner = block.enter(() => { completed++; block.leave(inner); });
    restore();
    expect(completed).toBe(1);
    expect(block.active()).toBe(false);
    expect(parent.building()).toBe(true);
    restore();
    expect(completed).toBe(1);
    parent.leave(outer);
  });
});

it('restores the captured owner after nested setup fails, including no owner', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const parent = createBuildScope();
    const child = createBuildScope();
    const outside = captureBuildScope();
    parent.enter();
    const restore = captureBuildScope();
    child.enter();
    restore();
    expect(parent.building()).toBe(true);
    expect(child.building()).toBe(false);
    outside();
    expect(parent.building()).toBe(false);
  });
});

it('does not restore a captured owner after its synchronous turn', async () => {
  const runtime = create();
  const scope = runWithApplicationRuntime(runtime, createBuildScope);
  const restore = runWithApplicationRuntime(runtime, () => {
    scope.enter();
    return captureBuildScope();
  });
  await Promise.resolve();
  runWithApplicationRuntime(runtime, () => {
    restore();
    expect(scope.building()).toBe(false);
  });
});

it('uses the currently executing owner and restores nested setup ownership', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const parent = createBuildScope();
    const child = createBuildScope();
    const outer = parent.enter();
    expect(parent.building()).toBe(true);
    const inner = child.enter();
    expect(parent.building()).toBe(false);
    expect(child.building()).toBe(true);
    child.leave(inner);
    expect(parent.building()).toBe(true);
    expect(child.building()).toBe(false);
    parent.leave(outer);
    expect(parent.building()).toBe(false);
  });
});

it('keeps application ownership separate', () => {
  const first = create();
  const second = create();
  runWithApplicationRuntime(first, () => {
    const owner = createBuildScope();
    const frame = owner.enter();
    runWithApplicationRuntime(second, () => {
      const other = createBuildScope();
      const nested = other.enter();
      expect(owner.building()).toBe(false);
      expect(other.building()).toBe(true);
      other.leave(nested);
    });
    expect(owner.building()).toBe(true);
    owner.leave(frame);
  });
});

it('uses the active application for a shared owner created outside either application', () => {
  const owner = createBuildScope(true);
  const first = create(), second = create();
  runWithApplicationRuntime(first, () => {
    const frame = owner.enter();
    const nested = createBuildScope();
    const inner = nested.enter();
    expect(owner.building()).toBe(false);
    expect(owner.active()).toBe(true);
    runWithApplicationRuntime(second, () => {
      expect(owner.active()).toBe(false);
      const other = owner.enter();
      expect(owner.building()).toBe(true);
      owner.leave(other);
    });
    nested.leave(inner);
    expect(owner.building()).toBe(true);
    owner.leave(frame);
  });
});

it('discards abandoned setup frames before a later continuation', async () => {
  const runtime = create();
  const scope = runWithApplicationRuntime(runtime, createBuildScope);
  let frame: ReturnType<typeof scope.enter>;
  expect(() => runWithApplicationRuntime(runtime, () => {
    frame = scope.enter();
    throw new Error('setup');
  })).toThrow('setup');
  await Promise.resolve();
  runWithApplicationRuntime(runtime, () => {
    expect(scope.building()).toBe(false);
    const current = scope.enter();
    scope.leave(frame!);
    expect(scope.building()).toBe(true);
    scope.leave(current);
    expect(scope.building()).toBe(false);
  });
});

it('clears ownership when a scheduled replay throws', () => {
  const runtime = create();
  runWithApplicationRuntime(runtime, () => {
    const scope = createBuildScope();
    registerEntity({ id: 'throwing', parent: null, render() {
      scope.enter();
      throw new Error('replay');
    } });
    setScheduler((run) => run());
    expect(() => invalidateEntity('throwing')).toThrow('replay');
    expect(scope.building()).toBe(false);
  });
});
