/**
 * Preparing the page an app opens at, for an app whose pages load their data with `$routed`.
 *
 * In a browser the app's module waits for it before anything mounts, with an `await` at its top
 * level. Lynx's main thread runs no module that waits, so the build takes that line out
 * (`src/build/native-build.ts`) and `renderPage` calls this instead, then mounts the app.
 *
 * A browser that can't reach the server shows a page of its own, with a way to try again. An app has
 * none, and a phone is often opened without a network. So this tries again by itself: when the
 * network comes back, when the person returns to the app, and now and then in between.
 */
import { prepareInitialRoute } from '@auwla/router/internal';
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';

/** The wait before the second try, in milliseconds. Each later one is twice as long. */
const FIRST_WAIT = 2000;

/** The longest wait between two tries. */
const LONGEST_WAIT = 30_000;

/** Prepare the first page, however many tries that takes. False when the page was closed first. */
export async function prepareFirstPage(): Promise<boolean> {
  for (let wait = FIRST_WAIT; !isDestroyed(); wait = Math.min(wait * 2, LONGEST_WAIT)) {
    try {
      await prepareInitialRoute();
      return !isDestroyed();
    } catch (error) {
      if (isDestroyed()) {
        break;
      }
      console.error(`auwla: the first page could not be prepared, and is tried again: ${error instanceof Error ? error.message : String(error)}`);
      await nextChance(wait);
    }
  }
  return false;
}

/** What is used here of the page's stand-in for `document` (`web-platform/device.ts`). */
interface PageDocument extends EventTarget {
  readonly visibilityState: string;
}

/** After `wait` milliseconds; or sooner, once the network or the person is back. */
function nextChance(wait: number): Promise<void> {
  const page = (globalThis as unknown as { __auwlaDocument: PageDocument }).__auwlaDocument;
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      removeEventListener('online', done);
      page.removeEventListener('visibilitychange', shown);
      resolve();
    };
    const shown = () => {
      if (page.visibilityState === 'visible') {
        done();
      }
    };
    const timer = setTimeout(done, wait);
    addEventListener('online', done);
    page.addEventListener('visibilitychange', shown);
  });
}
