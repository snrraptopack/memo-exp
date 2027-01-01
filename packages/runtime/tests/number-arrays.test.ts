/** Arrays of numbers around a library's call: one copy is compared, never a field for each number (`runtime/src/mutation.ts`, `BYTES`). */
import { afterEach, expect, it } from 'bun:test';
import { createApplicationRuntime, registerEntity, runWithApplicationRuntime, type ApplicationRuntime } from '../src/kernel';
import { callHanded, calleeOf } from '../src/foreign';
import { watchMutationRoots } from '../src/mutation';
import { enterCallback, leaveCallback } from '../src/write-batch';

const runtimes: ApplicationRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

/** How often a page that shows `value` is told of a change while `library` is handed it. */
function told(value: object, library: (handed: never) => void): number {
  const runtime = createApplicationRuntime();
  runtimes.push(runtime);
  let notices = 0;
  runWithApplicationRuntime(runtime, () => {
    const entity = { id: 'view', parent: null, render() {} };
    registerEntity(entity);
    watchMutationRoots(entity, [{ read: () => value, notify: () => { notices++; } }]);
    enterCallback();
    callHanded(calleeOf(library), [value], [0], false);
    leaveCallback(undefined);
  });
  return notices;
}

const CASES: Record<string, [() => object, (handed: any) => void]> = {
  'a number of a Float32Array': [() => new Float32Array(5), (list) => { list[4] = 1; }],
  'the last bytes, past the last whole word': [() => new Uint8Array(7), (list) => { list[6] = 1; }],
  'a view that begins inside its memory': [() => new Uint8Array(new ArrayBuffer(9), 3, 5), (list) => { list[4] = 1; }],
  'the memory itself': [() => new ArrayBuffer(6), (memory) => { new Uint8Array(memory)[5] = 1; }],
  'the memory, by another view of it': [() => new Uint16Array(4), (list) => { new Uint8Array(list.buffer)[7] = 1; }],
  'an array inside an object': [() => ({ points: new Float64Array(3) }), (held) => { held.points[2] = 1; }],
  'zero turned into minus zero': [() => new Float32Array(2), (list) => { list[1] = -0; }],
};

for (const [what, [make, change]] of Object.entries(CASES)) {
  it(`sees a change of ${what}`, () => {
    expect(told(make(), change)).toBeGreaterThan(0);
  });
  it(`tells of none where the library only looks at ${what}`, () => {
    expect(told(make(), () => {})).toBe(0);
  });
}

it('does not take a field at a time of an array of a million numbers', () => {
  const describe = Object.getOwnPropertyDescriptor;
  const numbers = new Float32Array(1_000_000);
  let fields = 0;
  Object.getOwnPropertyDescriptor = (object: object, key: PropertyKey) => {
    if (object === numbers) fields++;
    return describe(object, key);
  };
  try {
    expect(told(numbers, (list: Float32Array) => { list[999_999] = 1; })).toBeGreaterThan(0);
  } finally {
    Object.getOwnPropertyDescriptor = describe;
  }
  expect(fields).toBe(0);
});
