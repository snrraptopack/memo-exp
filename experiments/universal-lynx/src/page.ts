/**
 * One app's Lynx page, shared by every entry (`counter-page.ts`, `todo-page.ts`).
 *
 * Lynx runs a page's script on two threads, and builds each entry once for each of them:
 *
 * - The main thread owns the element tree, so Auwla runs there (`renderPage`).
 * - The background thread can reach the desktop host's bridge, so it forwards what the main
 *   thread sends: the window title, `storage`'s changes, and the smoke test's results
 *   (`forwardMessages`).
 *
 * An entry calls each half inside its own thread's branch:
 *
 *     if (__MAIN_THREAD__) {
 *       renderPage({ name: 'todo', App, probe: exerciseTodos });
 *     }
 *     if (__BACKGROUND__) {
 *       forwardMessages('todo');
 *     }
 *
 * The plugin replaces the two flags with `true` or `false` in each build, so the background build
 * never reaches the app, and the bundler leaves the app and Auwla's runtime out of it. Passing the
 * app to one function that checks the flags itself would keep a second copy of both in the
 * background build, which only forwards messages.
 *
 * https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
import { isDestroyed, onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import { setStorageBackend } from '@auwla/universal/storage';
import { hostStorage, savedValuesIn } from './host-storage';
import { mountApp, type CompiledApp } from './mount-app';
import type { NativeNode } from './native-tree';
// The initial values a browser falls back to when a rule stops matching.
import './initial-values.css';

/** The message carrying the window title to the host (`desktop.js`). */
const WINDOW_TITLE = 'window-title';

/** The message carrying one of `storage`'s changes to the host, which writes its file. */
const STORAGE_CHANGE = 'storage-change';

export interface NativeApp {
  /** The app's name. The smoke test's results go to the host as `<name>-probe`. */
  readonly name: string;
  readonly App: CompiledApp;
  /** The smoke test's checks, run on the main thread when the host asks (`desktop.js --probe`). */
  readonly probe: (root: NativeNode) => unknown;
  /**
   * Checks for a second start of the app, after `probe` changed what it saved. The host asks for
   * them in a new window, which gets the saved values from its file again.
   */
  readonly reopened?: (root: NativeNode) => unknown;
}

/** What the host's smoke test asks the page to do, through the page's data. */
interface ProbeRequest {
  /** Run `probe`. */
  readonly exercise?: boolean;
  /** Run `reopened`. */
  readonly reopened?: boolean;
}

/** Main thread: mount the app, send its title, and run the checks when asked. */
export function renderPage(app: NativeApp): void {
  provideQueueMicrotask();
  const page = __CreatePage('0', 0);

  // The startup data carries the saved values the host read from its file.
  onRenderPage((data) => {
    // Installed before the app mounts, so its first `storage.get` already sees them.
    setStorageBackend(
      hostStorage(savedValuesIn(data), (change) => {
        sendMessage(STORAGE_CHANGE, change);
      }),
    );

    const mounted = mountApp(page, app.App, (title) => {
      // Unmounting while the host closes takes the <head> away too; there is no window to tell.
      if (!isDestroyed()) {
        sendMessage(WINDOW_TITLE, { title });
      }
    });

    const stopProbe = onUpdateData<ProbeRequest>((request) => {
      if (request.exercise === true) {
        sendMessage(`${app.name}-probe`, app.probe(mounted.root));
      } else if (request.reopened === true && app.reopened !== undefined) {
        sendMessage(`${app.name}-probe`, app.reopened(mounted.root));
      }
    });

    onDestroy(() => {
      stopProbe();
      mounted.dispose();
      // The host has gone; a later save would have nowhere to go.
      setStorageBackend(null);
    });
  });
}

/**
 * Background thread: pass the main thread's messages to the desktop host's bridge.
 *
 * Another Lynx host, such as Lynx Explorer on a phone, has no such bridge: the messages are then
 * dropped, so the app runs without a window title and keeps its saved values only in memory.
 */
export function forwardMessages(name: string): void {
  const page = bindPage();
  const bridge = typeof NativeModules === 'undefined' ? undefined : NativeModules.bridge;

  for (const channel of [WINDOW_TITLE, STORAGE_CHANGE, `${name}-probe`]) {
    page.onMessage(channel, (message) => {
      bridge?.send(channel, message);
    });
  }
}

/**
 * PrimJS supplies Promise jobs without the browser's `queueMicrotask`. Auwla uses it to recover
 * abandoned component build scopes.
 */
function provideQueueMicrotask(): void {
  if (typeof globalThis.queueMicrotask === 'function') {
    return;
  }

  globalThis.queueMicrotask = (run) => {
    void Promise.resolve().then(run);
  };
}
