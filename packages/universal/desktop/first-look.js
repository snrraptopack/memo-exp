/**
 * Showing a window once its page is drawn.
 *
 * `ready-to-show` comes when Lynx has laid the page out, which is before anything of it is painted, and before the app is
 * there at all when its first page waits for data (`lynx/pages/first-page.ts`). A window shown then is an empty white one
 * first, for 150 ms or for as long as the server takes.
 *
 * Lynx paints nothing for a window that is hidden, so this one is shown right away but cannot be seen, and becomes visible
 * when the page says that it is drawn (`page-drawn`, `lynx/page.ts`). A phone keeps the app's icon until then in the same
 * way (`waitForPage`, `MainActivity.java`). Nothing stands on a PC's screen meanwhile, so the wait is short: after that the
 * window is there with the app's background.
 */
import { lynxBridge } from '@lynx-js/lynxtron';

/** How long, in milliseconds, the page may take before the window is seen without it. */
const PATIENCE = 1500;

/** Show `window`, which is ready to, so that it is seen with its page and not before. */
export function showOnceDrawn(window) {
  const appear = () => {
    clearTimeout(timer);
    lynxBridge.off('page-drawn', appear);
    window.off('closed', appear);
    if (!window.isDestroyed()) {
      window.setOpacity(1);
    }
  };
  const timer = setTimeout(appear, PATIENCE);
  lynxBridge.on('page-drawn', appear);
  window.once('closed', appear);
  window.setOpacity(0);
  window.show();
}
