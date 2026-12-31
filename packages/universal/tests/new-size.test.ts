/** A window with a title bar of the page's own isn't seen while it jumps to another size (`desktop/new-size.js`). */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, jest, mock } from 'bun:test';

const lynxBridge = new EventEmitter();
mock.module('@lynx-js/lynxtron', () => ({ lynxBridge }));
const { hideAtNewSize } = await import('../desktop/new-size.js') as {
  hideAtNewSize(window: FakeWindow, send: (request: unknown) => void, platform?: string): void;
};

class FakeWindow extends EventEmitter {
  readonly done: string[] = [];
  state = 'normal';
  size = [700, 460];
  private readonly hooks = new Map<number, () => void>();
  isMaximized() { return this.state === 'maximized'; }
  isFullScreen() { return this.state === 'fullscreen'; }
  isMinimized() { return this.state === 'minimized'; }
  getContentSize() { return this.size; }
  setOpacity(opacity: number) { this.done.push(`opacity ${opacity}`); }
  hookWindowMessage(message: number, heard: () => void) { this.hooks.set(message, heard); }

  /** As Windows does it: the window counts as large, then it hears that it will move, and then it has its size. */
  jump(state: string, size: number[]) {
    this.state = state;
    this.hooks.get(0x46)?.();
    this.done.push('moved');
    this.size = size;
    this.emit('resize');
  }
}

function follow(platform = 'win32') {
  const window = new FakeWindow();
  const asked: unknown[] = [];
  hideAtNewSize(window, (request) => asked.push(request), platform);
  return { window, asked };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  jest.useRealTimers();
  lynxBridge.removeAllListeners();
});

it('hides the window before it moves, and shows it once the page is drawn at the new size', () => {
  const { window, asked } = follow();
  window.jump('maximized', [1920, 1008]);
  expect(window.done).toEqual(['opacity 0', 'moved']);
  expect(asked).toEqual([{ newSize: { before: { width: 700, height: 460 }, turn: 1 } }]);
  lynxBridge.emit('page-drawn', { turn: 1 });
  jest.advanceTimersByTime(20);
  expect(window.done).toEqual(['opacity 0', 'moved', 'opacity 1']);
  jest.advanceTimersByTime(5000);
  expect(window.done).toHaveLength(3);

  window.jump('normal', [700, 460]);
  expect(asked[1]).toEqual({ newSize: { before: { width: 1920, height: 1008 }, turn: 2 } });
});

it('waits for the last size of a person who presses twice, and for no page forever', () => {
  const { window } = follow();
  window.jump('maximized', [1920, 1008]);
  window.jump('normal', [700, 460]);
  lynxBridge.emit('page-drawn', { turn: 1 });
  jest.advanceTimersByTime(100);
  expect(window.done).not.toContain('opacity 1');
  jest.advanceTimersByTime(400);
  expect(window.done.filter((done) => done === 'opacity 1')).toHaveLength(1);
});

it('leaves a window alone whose edge is dragged, that is put away, or that is closed', () => {
  const { window, asked } = follow();
  window.jump('normal', [720, 470]);
  window.jump('minimized', [0, 0]);
  window.jump('normal', [720, 470]);
  expect(window.done).toEqual(['moved', 'moved', 'moved']);
  window.jump('maximized', [1920, 1008]);
  // Not the size of a window that is put away.
  expect(asked).toEqual([{ newSize: { before: { width: 720, height: 470 }, turn: 1 } }]);
  window.emit('closed');
  jest.advanceTimersByTime(5000);
  expect(window.done).not.toContain('opacity 1');
  expect(lynxBridge.listenerCount('page-drawn')).toBe(0);
});

it('leaves a Mac and Linux to do it their way', () => {
  const { window, asked } = follow('darwin');
  window.jump('maximized', [1920, 1008]);
  expect([window.done, asked]).toEqual([['moved'], []]);
});
