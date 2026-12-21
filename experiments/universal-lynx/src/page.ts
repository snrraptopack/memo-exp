/**
 * One app's Lynx page, shared by every entry (`counter-page.ts`, `todo-page.ts`).
 *
 * Lynx runs a page's script on two threads, and builds each entry once for each of them:
 *
 * - The main thread owns the element tree, so Auwla runs there (`renderPage`).
 * - The background thread can reach the desktop host's bridge, so it forwards what the main
 *   thread sends: the window title and menus, `storage`'s changes, and the smoke test's results.
 *   It also makes the main thread's network requests (`runBackground`, `network/`).
 *
 * The host talks to the main thread through the page's data (`window.updateMetaData`): a click in
 * the window's menu bar, and the smoke test's requests.
 *
 * The main thread lacks much of the web platform that Auwla and an app's code use: `fetch`,
 * `URL`, `AbortController` and more. `renderPage` adds them before the app mounts
 * (`web-platform/`), and with them `location`: the app's server, which the host names in the
 * page's start data (`server`) or the bundle was built with (`AUWLA_SERVER`).
 *
 * An entry calls each half inside its own thread's branch:
 *
 *     if (__MAIN_THREAD__) {
 *       renderPage({ name: 'todo', App, checks: { exercise: exerciseTodos } });
 *     }
 *     if (__BACKGROUND__) {
 *       runBackground('todo');
 *     }
 *
 * The plugin replaces the two flags with `true` or `false` in each build, so the background build
 * never reaches the app, and the bundler leaves the app, Auwla's runtime and the main thread's
 * web platform out of it. Passing the app to one function that checks the flags itself would keep
 * a second copy of all three in the background build, which needs none of them.
 *
 * An entry imports this module before its app, so the web platform's built-ins (`URL` and the
 * rest) are in place before Auwla's modules run: the router makes a `URL` as it loads.
 *
 * https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
import { isDestroyed, onDestroy, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import type { HeadMenu } from '@auwla/runtime/client';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import { setStorageBackend } from '@auwla/universal/storage';
import { desktopBridgeSend } from './bridge';
import { hostStorage, savedValuesIn } from './host-storage';
import { serveNetwork } from './network/background';
import { backgroundChannel } from './network/main-thread';
import { installWebPlatform, setServer } from './web-platform';
import { mountApp, type CompiledApp } from './mount-app';
import type { NativeNode } from './native-tree';
// The initial values a browser falls back to when a rule stops matching.
import './initial-values.css';

/** The message carrying the window title to the host (`desktop.js`). */
const WINDOW_TITLE = 'window-title';

/** The message carrying one of `storage`'s changes to the host, which writes its file. */
const STORAGE_CHANGE = 'storage-change';

/** The message carrying the window menus to the host, which builds the menu bar from them. */
const WINDOW_MENU = 'window-menu';

/**
 * One of the smoke test's checks: it reads the app, or drives it, and returns what it saw. A check
 * that must wait for Lynx, such as one measuring the layout, returns a promise of it.
 */
export type Check = (root: NativeNode) => unknown;

export interface NativeApp {
  /** The app's name. The smoke test's results go to the host as `<name>-probe`. */
  readonly name: string;
  readonly App: CompiledApp;
  /**
   * The smoke test's checks by name, run on the main thread when the host asks for one
   * (`desktop.js --probe`). Each app has `exercise`, which drives the app the way a person would.
   */
  readonly checks: Readonly<Record<string, Check>>;
}

/**
 * What the host asks the main thread to do, through the page's data. Each request carries a new
 * `request` number, so two alike, such as two clicks on one item, are two changes of the data.
 */
interface HostRequest {
  readonly request?: number;
  /** Run the check of this name, and send its results. */
  readonly check?: string;
  /** A click in the menu bar on the item with this id (`HeadMenuItem.id`). */
  readonly menuSelect?: { readonly id: number };
}

/** What the host puts in the page's start data (`loadFile`'s `data`, `desktop.js`). */
interface StartData {
  /** The app's server, for relative URLs and Auwla's data layer. */
  readonly server?: string;
}

/** Main thread: mount the app, send its title and menus, run menu clicks and checks. */
export function renderPage(app: NativeApp): void {
  installWebPlatform(backgroundChannel);
  const page = __CreatePage('0', 0);

  // The startup data carries the app's server and the saved values the host read from its file.
  onRenderPage<StartData>((data) => {
    // The host's server wins over the one the bundle was built with; with neither, there is none.
    setServer(data.server ?? (__AUWLA_SERVER__ === '' ? undefined : __AUWLA_SERVER__));

    // Installed before the app mounts, so its first `storage.get` already sees them.
    setStorageBackend(
      hostStorage(savedValuesIn(data), (change) => {
        sendMessage(STORAGE_CHANGE, change);
      }),
    );

    const mounted = mountApp(page, app.App, {
      onTitle(title) {
        // Unmounting while the host closes takes the <head> away too; there is no window to tell.
        if (!isDestroyed()) {
          sendMessage(WINDOW_TITLE, { title });
        }
      },
      onMenus(menus: readonly HeadMenu[]) {
        if (!isDestroyed()) {
          sendMessage(WINDOW_MENU, { menus });
        }
      },
    });

    const stopRequests = onUpdateData<HostRequest>((request) => {
      if (request.menuSelect !== undefined) {
        mounted.selectMenuItem(request.menuSelect.id);
      }

      const check = request.check === undefined ? undefined : app.checks[request.check];
      if (check !== undefined) {
        void Promise.resolve(check(mounted.root)).then((results) => {
          sendMessage(`${app.name}-probe`, results);
        });
      }
    });

    onDestroy(() => {
      stopRequests();
      mounted.dispose();
      // The host has gone; a later save would have nowhere to go.
      setStorageBackend(null);
    });
  });
}

/**
 * Background thread: pass the main thread's messages to the desktop host's bridge, and make the
 * main thread's network requests (`network/background.ts`).
 *
 * On a host without Lynxtron's bridge, such as Lynx Explorer on a phone, the messages are dropped,
 * so the app runs without a window title or menus and keeps its saved values only in memory. Its
 * requests go to Lynx's own network there.
 */
export function runBackground(name: string): void {
  const page = bindPage();
  const send = desktopBridgeSend();

  for (const channel of [WINDOW_TITLE, WINDOW_MENU, STORAGE_CHANGE, `${name}-probe`]) {
    page.onMessage(channel, (message) => {
      send?.(channel, message);
    });
  }

  serveNetwork(page);
}
