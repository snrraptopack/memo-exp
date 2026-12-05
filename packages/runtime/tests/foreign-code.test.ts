/**
 * Data handed to foreign code counts as changed whenever foreign code may run
 * (`observeMutation`'s `foreign`; `compiler/src/features/handlers/foreign-values.ts`).
 */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { foreignMayRun, observeMutation, recoverMutations, watchMutationRoots } from '../src/mutation';

const runtimes: ApplicationRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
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

it('tells the readers of data a foreign call kept, when foreign code runs later', () => {
  application(() => {
    const state = { count: 0 };
    let kept: { count: number } | undefined;
    const row = owner('row', () => state);

    // `lib.track(state)`: a foreign call handed `state`, which it keeps.
    observeMutation([() => state], [() => {}], [], 2).finish((kept = state, undefined));
    const before = row.notices;
    // `lib.tick()`: foreign code runs again and changes what it kept, through no name of ours.
    observeMutation([], [], [], 1).finish((kept!.count++, undefined));
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('tells the readers of an object inside the handed data', () => {
  application(() => {
    const item = { count: 0 };
    const list = [item];
    const row = owner('row', () => item);

    observeMutation([() => list], [() => {}], [], 2).finish(undefined);
    const before = row.notices;
    observeMutation([], [], [], 1).finish((item.count++, undefined));
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('reports nothing for handed data foreign code left as it was', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);

    observeMutation([() => state], [() => {}], [], 2).finish(undefined);
    const before = row.notices;
    // Foreign code runs and changes nothing: values derived from `state` must not recompute.
    observeMutation([], [], [], 1).finish(undefined);
    expect(row.notices).toBe(before);
  });
});

it('compares after a read of a foreign value at the next recovery', () => {
  application(() => {
    const state = { count: 0 };
    const row = owner('row', () => state);
    observeMutation([() => state], [() => {}], [], 2).finish(undefined);
    const before = row.notices;

    // `box.value`, a foreign getter: snapshot before it runs, compare when the listener ends.
    foreignMayRun(undefined);
    state.count++;
    expect(row.notices).toBe(before);
    recoverMutations();
    expect(row.notices).toBeGreaterThan(before);
  });
});

it('tells no one when the call runs no foreign code', () => {
  application(() => {
    const state = { count: 0 };
    const other = { count: 0 };
    const row = owner('row', () => other);

    observeMutation([() => state], [() => {}], [], 2).finish(undefined);
    const before = row.notices;
    observeMutation([], []).finish(undefined);
    expect(row.notices).toBe(before);
  });
});
