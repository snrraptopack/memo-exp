/** `requestAnimationFrame` over Lynx's (`lynx/web-platform/frames.ts`). */
import { afterEach, expect, it } from 'bun:test';
import { afterEachFrame, webFrames } from '../../lynx/web-platform/frames';

afterEach(() => afterEachFrame(() => {}));

it("gives a frame the time on `performance.now()`'s clock, and shows what it changed with that same frame", () => {
  const did: string[] = [];
  let draw: (time: number) => void = () => {};
  const frames = webFrames((callback) => {
    draw = callback;
    return 7;
  });
  afterEachFrame(() => did.push('shown'));

  let time = 0;
  const id = frames((now) => {
    time = now;
    did.push('changed');
  });
  expect([id, did]).toEqual([7, []]);
  // Lynx's own time, since the device started.
  draw(987_654_321);
  expect(did).toEqual(['changed', 'shown']);
  expect(Math.abs(time - performance.now())).toBeLessThan(1000);
});

it('shows it also where the callback fails', () => {
  let shown = 0;
  afterEachFrame(() => { shown += 1; });
  const frames = webFrames((callback) => {
    callback(0);
    return 1;
  });
  expect(() => frames(() => { throw new Error('no'); })).toThrow('no');
  expect(shown).toBe(1);
});
