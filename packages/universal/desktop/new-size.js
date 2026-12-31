/**
 * A window without the system's title bar, as it jumps to another size: when it is maximized, or gets its old size back.
 *
 * Windows gives a window its new size at once, and Lynx draws the page for it on a thread of its own, some frames later. Until
 * then the picture of the old size stands in a corner of the large window, or the small one has a piece of the large picture.
 * No kind of window that Lynxtron 0.0.34 can make is without that, and it has no way to give the page its new size first.
 *
 * So the window isn't seen until the page says that it is drawn at the new size, as when it opens (`first-look.js`). That is two
 * or three frames, in which what is behind the window shows.
 *
 * A window with the system's bar needs none of this: Windows blends the old picture into the new one as it grows. Nor does one
 * whose edge is dragged, which goes in small steps. A Mac moves a window to its new size itself, and on Linux a window can't be
 * made invisible.
 */
import { lynxBridge } from '@lynx-js/lynxtron';

/** How long, in milliseconds, a page may take before the window is seen without it. */
const PATIENCE = 400;

/** From the page's word to the screen: one of 20 jumps showed an empty window without it. */
const ONE_FRAME = 17;

/** https://learn.microsoft.com/windows/win32/winmsg/wm-windowposchanging */
const WM_WINDOWPOSCHANGING = 0x46;

/** Have `window` unseen while its page is drawn for another size. `send` gives the page a request (`HostRequest`, `lynx/page.ts`). */
export function hideAtNewSize(window, send, platform = process.platform) {
  if (platform !== 'win32') {
    return;
  }
  let size = window.getContentSize();
  let isLarge = fillsScreen(window);
  let turn = 0;
  let timer;

  const appearIn = (time) => {
    clearTimeout(timer);
    timer = setTimeout(() => window.setOpacity(1), time);
  };
  // One that comes late is of a size that the window has left already.
  const drawn = (message) => {
    if (message?.turn === turn) {
      appearIn(ONE_FRAME);
    }
  };
  lynxBridge.on('page-drawn', drawn);
  window.once('closed', () => {
    clearTimeout(timer);
    lynxBridge.off('page-drawn', drawn);
  });

  const look = () => {
    if (window.isMinimized() || fillsScreen(window) === isLarge) {
      return;
    }
    isLarge = !isLarge;
    window.setOpacity(0);
    appearIn(PATIENCE);
    const [width, height] = size;
    turn += 1;
    send({ newSize: { before: { width, height }, turn } });
  };
  // Windows says this before it moves the window, which counts as large then, or not any more. At `resize` one broken picture was
  // on the screen already.
  window.hookWindowMessage(WM_WINDOWPOSCHANGING, look);
  window.on('resize', () => {
    look();
    if (!window.isMinimized()) {
      size = window.getContentSize();
    }
  });
}

function fillsScreen(window) {
  return window.isMaximized() || window.isFullScreen();
}
