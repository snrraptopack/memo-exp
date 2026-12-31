/** When a page is on the screen, for a desktop window that is not to be seen before (`lynx/pages/first-drawing.ts`). */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { onOtherSize } from '../../lynx/pages/first-drawing';
import { setPageSize } from '../../lynx/window/host-news';

let waiting: (() => void)[] = [];

function frames(count: number): void {
  for (let i = 0; i < count; i++) {
    const now = waiting;
    waiting = [];
    now.forEach((run) => run());
  }
}

beforeEach(() => {
  waiting = [];
  stubGlobal('requestAnimationFrame', (run: () => void) => waiting.push(run));
  setPageSize(700, 460);
});
afterEach(() => unstubAllGlobals());

it('says that the page is drawn for a new size, two frames after it has that', () => {
  let told = 0;
  // The host counts in whole pixels, and asks before Lynx has laid the page out.
  onOtherSize({ width: 699, height: 460 }, () => { told++; });
  frames(5);
  expect(told).toBe(0);
  setPageSize(1280, 672);
  frames(2);
  expect(told).toBe(0);
  frames(1);
  expect(told).toBe(1);

  // Lynx may have been quicker than the question.
  onOtherSize({ width: 700, height: 460 }, () => { told++; });
  frames(2);
  expect(told).toBe(2);
});

it('stops asking about a size that never changes', () => {
  onOtherSize({ width: 700, height: 460 }, () => { throw new Error('there is no other size'); });
  frames(100);
  expect(waiting).toHaveLength(0);
});
