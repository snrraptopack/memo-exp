/**
 * One app's Lynx page, shared by every entry (`counter-page.ts`, `todo-page.ts`).
 *
 * Lynx runs a page's script on two threads. The main thread owns the element tree, so Auwla runs
 * there. The background thread can reach the desktop host's bridge, so it forwards what the main
 * thread sends: the window title, and the smoke test's results.
 *
 * https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
import { isDestroyed, onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import { mountApp, type CompiledApp } from './mount-app';
import type { NativeNode } from './native-tree';
// The initial values a browser falls back to when a rule stops matching.
import './initial-values.css';

/** The message carrying the window title to the host (`desktop.js`). */
const WINDOW_TITLE = 'window-title';

export interface NativeApp {
  /** The app's name. The smoke test's results go to the host as `<name>-probe`. */
  readonly name: string;
  readonly App: CompiledApp;
  /** The smoke test's checks, run on the main thread when the host asks (`desktop.js --probe`). */
  readonly probe: (root: NativeNode) => unknown;
}

export function startPage(app: NativeApp): void {
  if (__MAIN_THREAD__) {
    provideQueueMicrotask();
    renderApp(app);
  } else if (__BACKGROUND__) {
    forwardToHost(app);
  }
}

/** Main thread: mount the app, send its title, and run the checks when asked. */
function renderApp(app: NativeApp): void {
  const page = __CreatePage('0', 0);

  onRenderPage(() => {
    const mounted = mountApp(page, app.App, (title) => {
      // Unmounting while the host closes takes the <head> away too; there is no window to tell.
      if (!isDestroyed()) {
        sendMessage(WINDOW_TITLE, { title });
      }
    });

    const stopProbe = onUpdateData<{ exercise?: boolean }>((data) => {
      if (data.exercise === true) {
        sendMessage(`${app.name}-probe`, app.probe(mounted.root));
      }
    });

    onDestroy(() => {
      stopProbe();
      mounted.dispose();
    });
  });
}

/** Background thread: pass the main thread's messages to the desktop host's bridge. */
function forwardToHost(app: NativeApp): void {
  const page = bindPage();

  for (const channel of [WINDOW_TITLE, `${app.name}-probe`]) {
    page.onMessage(channel, (message) => {
      NativeModules.bridge?.send(channel, message);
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
