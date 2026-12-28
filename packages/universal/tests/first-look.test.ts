/** A desktop window is seen with its page, and not white before that (`desktop/first-look.js`). */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, jest, mock } from 'bun:test';

const lynxBridge = new EventEmitter();
mock.module('@lynx-js/lynxtron', () => ({ lynxBridge }));
const { showOnceDrawn } = await import('../desktop/first-look.js') as { showOnceDrawn(window: FakeWindow): void };

class FakeWindow extends EventEmitter {
  readonly done: string[] = [];
  isGone = false;
  setOpacity(opacity: number) { this.done.push(`opacity ${opacity}`); }
  show() { this.done.push('show'); }
  isDestroyed() { return this.isGone; }
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it('shows a window that cannot be seen, until its page is drawn', () => {
  const window = new FakeWindow();
  showOnceDrawn(window);
  expect(window.done).toEqual(['opacity 0', 'show']);
  lynxBridge.emit('page-drawn', {});
  expect(window.done).toEqual(['opacity 0', 'show', 'opacity 1']);
  jest.advanceTimersByTime(5000);
  lynxBridge.emit('page-drawn', {});
  expect(window.done).toHaveLength(3);
  expect(lynxBridge.listenerCount('page-drawn')).toBe(0);
});

it('has the window seen all the same when the page takes long, as while a server is slow', () => {
  const window = new FakeWindow();
  showOnceDrawn(window);
  jest.advanceTimersByTime(1000);
  expect(window.done).not.toContain('opacity 1');
  jest.advanceTimersByTime(600);
  expect(window.done).toContain('opacity 1');
});

it('leaves a window alone that was closed before', () => {
  const window = new FakeWindow();
  showOnceDrawn(window);
  window.isGone = true;
  window.emit('closed');
  jest.advanceTimersByTime(5000);
  expect(window.done).toEqual(['opacity 0', 'show']);
  expect(lynxBridge.listenerCount('page-drawn')).toBe(0);
});
