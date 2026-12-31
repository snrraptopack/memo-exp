/** `requestAnimationFrame` over Lynx's (`lynx/web-platform/frames.ts`). */
import { afterEach, expect, it } from 'bun:test';
import { afterEachFrame, holdFramesWhile, webFrames } from '../../lynx/web-platform/frames';

afterEach(() => {
  afterEachFrame(() => {});
  holdFramesWhile(() => false);
});

/** A Lynx whose screen ticks when it is told to. */
function lynx() {
  const asked = new Map<number, (time: number) => void>();
  let last = 0;
  const frames = webFrames((callback) => {
    asked.set(++last, callback);
    return last;
  }, (frame) => { asked.delete(frame); });
  const tick = (time = 0): void => {
    const now = [...asked.values()];
    asked.clear();
    now.forEach((callback) => callback(time));
  };
  return { ...frames, tick, asked };
}

it("gives a frame the time on `performance.now()`'s clock, and shows what it changed with that same frame", () => {
  const { requestAnimationFrame, tick } = lynx();
  const did: string[] = [];
  afterEachFrame(() => did.push('shown'));

  let time = 0;
  const id = requestAnimationFrame((now) => {
    time = now;
    did.push('changed');
  });
  expect([id, did]).toEqual([1, []]);
  // Lynx's own time, since the device started.
  tick(987_654_321);
  expect(did).toEqual(['changed', 'shown']);
  expect(Math.abs(time - performance.now())).toBeLessThan(1000);
});

it('shows it also where the callback fails', () => {
  const { requestAnimationFrame, tick } = lynx();
  let shown = 0;
  afterEachFrame(() => { shown += 1; });
  requestAnimationFrame(() => { throw new Error('no'); });
  expect(() => tick()).toThrow('no');
  expect(shown).toBe(1);
});

it('waits with a frame while the last one is still being drawn', () => {
  const { requestAnimationFrame, tick } = lynx();
  let isBehind = true;
  let drawn = 0;
  holdFramesWhile(() => isBehind);
  requestAnimationFrame(() => { drawn += 1; });
  tick();
  tick();
  expect(drawn).toBe(0);
  isBehind = false;
  tick();
  tick();
  expect(drawn).toBe(1);
});

it('cancels a frame by the number that the app was given, also one that waits', () => {
  const { requestAnimationFrame, cancelAnimationFrame, tick, asked } = lynx();
  const drawn: string[] = [];
  let isBehind = false;
  holdFramesWhile(() => isBehind);
  cancelAnimationFrame(requestAnimationFrame(() => drawn.push('first')));
  tick();

  const second = requestAnimationFrame(() => drawn.push('second'));
  requestAnimationFrame(() => drawn.push('third'));
  isBehind = true;
  tick();
  tick();
  cancelAnimationFrame(second);
  // As three.js does with a loop that never began.
  cancelAnimationFrame(null);
  isBehind = false;
  tick();
  expect([drawn, asked.size]).toEqual([['third'], 0]);
});
