/**
 * A read of which only the object is an input, and state that a computation makes itself (`computation.ts`, `heldRead` and
 * `builds`): what compiled code emits for `new Mesh(paint)` (`wiki/compiler/state-and-derived.md`, "What a library made").
 */
import { expect, it } from 'bun:test';
import { createComputation, followedKeys, heldRead, publishVersions, trackRead } from '../src/computation';

/** State under a key, as compiled code has it for a module's variable. */
function state<T>(first: T) {
  const key = {};
  let version = 0;
  let value = first;
  return {
    key,
    read: () => trackRead(readVersion, value, key),
    edit: () => { version++; publishVersions([key]); },
    assign: (next: T) => { value = next; version++; publishVersions([key]); },
  };
  function readVersion() { return version; }
}

it('is changed by another object, and not by an edit of the same one', () => {
  const paint = state({ color: 1 });
  const mesh = createComputation(() => {});
  mesh.begin(); heldRead(paint.read); mesh.end();

  paint.edit();
  expect(mesh.changed()).toBe(false);
  paint.assign({ color: 2 });
  expect(mesh.changed()).toBe(true);
  mesh.dispose();
});

it('lets a full read of the same state count, whichever comes first', () => {
  const paint = state({ color: 1 });
  const held = () => heldRead(paint.read);
  for (const reads of [[held, paint.read], [paint.read, held]]) {
    const computation = createComputation(() => {});
    computation.begin(); for (const read of reads) read(); computation.end();
    paint.edit();
    expect(computation.changed()).toBe(true);
    computation.dispose();
  }
});

it('keeps what was read before it, and hands both to the computation around it', () => {
  const size = state(1), paint = state({ color: 1 });
  const outer = createComputation(() => {}), inner = createComputation(() => {});
  outer.begin();
  inner.begin(); size.read(); heldRead(paint.read); inner.end(); inner.share();
  outer.end();

  paint.edit();
  expect([inner.changed(), outer.changed()]).toEqual([false, false]);
  size.edit();
  expect([inner.changed(), outer.changed()]).toEqual([true, true]);
  inner.dispose(); outer.dispose();
});

it('gives the value back, and restores the reads after a throw', () => {
  const size = state(1);
  const computation = createComputation(() => {});
  expect(heldRead(() => 'outside')).toBe('outside');
  computation.begin();
  size.read();
  expect(() => heldRead(() => { throw new Error('no paint'); })).toThrow('no paint');
  computation.end();
  size.edit();
  expect(computation.changed()).toBe(true);
  computation.dispose();
});

it('does not count as going by what is inside the object, until something reads it in full', () => {
  const paint = state({ color: 1 });
  const mesh = createComputation(() => {}), view = createComputation(() => {});
  mesh.begin(); heldRead(paint.read); mesh.end();
  expect(followedKeys.has(paint.key)).toBe(false);
  view.begin(); paint.read(); view.end();
  expect(followedKeys.has(paint.key)).toBe(true);
  mesh.dispose(); view.dispose();
});

it('has no input in the state that the computation makes', () => {
  const box = state({ turn: 0 }), size = state(1);
  const computation = createComputation(() => {}).builds([box.key]);
  computation.begin(); box.read(); size.read(); computation.end();
  box.edit();
  expect(computation.changed()).toBe(false);
  expect(followedKeys.has(box.key)).toBe(false);
  size.edit();
  expect(computation.changed()).toBe(true);
  computation.dispose();
});
