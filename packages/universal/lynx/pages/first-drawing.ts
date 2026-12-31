/**
 * Knowing when the page is on the screen for the first time, for a desktop window that is not to be seen before
 * (`desktop/first-look.js`).
 *
 * A frame that has begun is not painted yet: Lynx paints on a thread of its own, and its first picture takes a tenth of a
 * second. Nor does Lynx tell when that is done. But it makes the picture of an element on that same thread, after the
 * frames that came before. So the page puts a dot on itself that nobody sees, and once a frame has begun with it, the
 * background thread asks for a picture of the dot. When that is there, so is the page.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { takeShot } from '../../elements/canvas/shots';
import { flushPage } from '../tree/flush';
import { pageSize } from '../window/host-news';

/** The page's own, over Lynx's (`web-platform/frames.ts`). */
declare function requestAnimationFrame(callback: (time: number) => void): number;

/** The dot, by its `id` for Lynx. */
const DOT = 'auwla-drawn';

/** Main thread: the app has been put on `page`. `tell` is called when a frame has begun with it. */
export function onFirstFrame(page: ElementRef, tell: () => void): void {
  if (isDestroyed()) {
    return;
  }
  const dot = __CreateView(__GetElementUniqueID(page));
  __SetID(dot, DOT);
  __SetInlineStyles(dot, 'position: absolute; left: 0px; top: 0px; width: 1px; height: 1px;');
  __AppendElement(page, dot);
  flushPage();
  onNextFrame(tell);
}

/** How many frames the page's size may take to change. After that the host has stopped waiting. */
const MOST_FRAMES = 60;

/**
 * Main thread: the window has another size than `before`, or is about to. `tell` is called when a frame has begun with the page at
 * that size, and with the styles for it.
 */
export function onOtherSize(before: { readonly width: number; readonly height: number }, tell: () => void, frames = MOST_FRAMES): void {
  const now = pageSize();
  // The host counts in whole pixels.
  if (now !== undefined && (Math.abs(now.width - before.width) > 2 || Math.abs(now.height - before.height) > 2)) {
    onNextFrame(tell);
  } else if (frames > 0 && !isDestroyed()) {
    requestAnimationFrame(() => onOtherSize(before, tell, frames - 1));
  }
}

/** Once a frame has begun with what the page has now. */
function onNextFrame(tell: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!isDestroyed()) {
      tell();
    }
  }));
}

/** Background thread: wait until the frames that have begun are painted. */
export async function framesPainted(): Promise<void> {
  await takeShot({ name: DOT });
}
