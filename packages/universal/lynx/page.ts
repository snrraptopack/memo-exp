/**
 * One app's Lynx page. The native build writes each app's entry, which calls this module
 * (`pageEntry`, `src/build/native-build.ts`).
 *
 * Lynx runs a page's script on two threads, and builds each entry once for each of them:
 *
 * - The main thread owns the element tree, so Auwla runs there (`renderPage`).
 * - The background thread can reach the host's bridge (`bridge.ts`), so it forwards what the main
 *   thread sends: the window title and menus, the saved values that changed, a link to open, a request to
 *   leave the app, and the smoke test's results. For an app with a network, it also makes the main thread's requests
 *   and sockets (`runBackground`, `network/`).
 *
 * The host talks to the main thread through the page's data (`window.updateMetaData` on the
 * desktop, `LynxView.updateData` in the Android app): a click in the window's menu bar, the
 * system's back button, and the smoke test's requests.
 *
 * The main thread lacks much of the web platform that Auwla and an app's code use: `URL`,
 * `AbortController` and more. Importing this module installs them (`web-platform/builtins.ts`),
 * and `renderPage` sets `location` before the app mounts: the app's server, which the host names
 * in the page's start data (`server`) or the bundle was built with (`AUWLA_SERVER`).
 *
 * An app with a server, or with routes, also needs the network: `fetch`, `WebSocket` and what
 * they carry. Its entry passes the two halves of it, so an app without one bundles neither. For an
 * app with routes `renderPage` also starts the router, which keeps the page's address and history
 * in memory (`router.ts`).
 *
 * The entry calls each half inside its own thread's branch:
 *
 *     if (__MAIN_THREAD__) {
 *       renderPage({ name: 'todo', App: () => require('./App').App, checks: { exercise: exerciseTodos } });
 *     }
 *     if (__BACKGROUND__) {
 *       runBackground('todo');
 *     }
 *
 * and an app with a server and routes:
 *
 *     if (__MAIN_THREAD__) {
 *       renderPage({ name: 'huddle', App: () => require('./App').App, checks, router: startRouter, network: pageNetwork });
 *     }
 *     if (__BACKGROUND__) {
 *       runBackground('huddle', { network: serveNetwork });
 *     }
 *
 * The plugin replaces the two flags with `true` or `false` in each build, so the background build
 * never reaches the app, and the bundler leaves the app, Auwla's runtime and the main thread's
 * web platform out of it. Passing the app to one function that checks the flags itself would keep
 * a second copy of all three in the background build, which needs none of them.
 *
 * The app's own modules are loaded by the page (`App: () => …`), once it has the saved values and the phone's state: an
 * app may read either as its modules run, as it may in a browser. The entry imports this module first, so the web
 * platform's built-ins (`URL` and the rest) are in place before Auwla's modules run: the router makes a `URL` as it loads.
 *
 * https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
// First of all: the web platform's built-ins must be in place before any module below runs, and
// Auwla's router makes a `URL` as it loads. Imports run in the order they are written.
import { installNetworkStubs, setServer } from './web-platform';
import {
  deviceNow, isTyping, noteTitle, onDocumentTitle, pageSize, setPageSize, startDevice, updateDevice, watchScheme, type DeviceState,
} from './window';
import { isDestroyed, onDestroy, onMessage, onRenderPage, onUpdateData, sendMessage } from '@lynx-js/lynx-runtime/mts';
import type { HeadMenu } from '@auwla/runtime/client';
import { bindPage } from '@lynx-js/lynx-runtime/bts';
import { hostBridgeSend } from './host/bridge';
import { hostStorage, savedValuesIn } from './saved/host-storage';
import type { OwnApis, serveHostCalls } from './host/background';
import type { connectHostCalls, HostAnswer, HostEvent } from './host/host-calls';
import type { serveNetwork } from './network/background';
import type { pageNetwork } from './network/main-thread';
import { COOKIES, COOKIE_WRITE, type CookiesNow, type passCookies, type startCookies } from './saved/document-cookie';
import type { keepData, KeptApp } from './saved/keep-data';
import type { NativeRouter, PageHistory, startRouter } from './pages/router';
import { framesPainted, onFirstFrame, onOtherSize } from './pages/first-drawing';
import type { prepareFirstPage } from './pages/first-page';
import { ResizeObserver } from './window/observers/resize-observer';
import { defineMissing } from './web-platform/define';
import { closeLastDialog } from '../elements/dialog/modal';
import { closeLayer } from '../elements/dialog/layer';
import { installFormGlobals } from '../elements/form/forms';
// `document` gets what it has of the page's elements as this loads.
import './window/document-elements';
import { isPhone } from './platform';
import { afterLayout, flushPage } from './tree/flush';
import { prepareApp, type CompiledApp, type MountedApp } from './mount-app';
import type { NativeNode } from './tree/native-tree';
import { setLinkOpener } from './pages/open-link';
import { setMediaBase } from './tree/media-address';
import { documentElement } from './window/html-element';
import { openPage } from './window/location';
import { liveStyles } from './styles/live-hook';
import { setStyleNotes, stylesDiffer, type StyleNotes } from './styles/style-notes';
import { setOfWindow, setSafeArea, type SafeArea } from './layout/safe-area';
import { recheckSticky } from './layout/sticky';
import { windowStylesChanged } from './styles/surroundings';
import { startTouchNotes } from './tree/touch-notes';
// The initial values a browser falls back to when a rule stops matching.
import './styles/initial-values.css';

/** The message carrying the window title to the host (`desktop.js`). */
const WINDOW_TITLE = 'window-title';
const THEME_COLOR = 'theme-color';

/** The message carrying a saved value that changed to the host, which writes its file. */
const STORAGE_CHANGE = 'storage-change';

/** The message carrying the window menus to the host, which builds the menu bar from them. */
const WINDOW_MENU = 'window-menu';

/**
 * The message asking the host to leave the app: the system's back button was pressed on the first
 * page, where there is nothing to go back to (`HostRequest.back`).
 */
const LEAVE = 'leave';

/** The pages the person went through, for a host that starts the page again on them (`StartData.history`). */
const PAGE_HISTORY = 'page-history';

/** A note for whoever works on the app (`touch-notes.ts`). */
const PAGE_NOTE = 'page-note';

/** The channels of the app's calls to the host, of their answers, and of the host's own news (`apis/background.ts`). */
const HOST_CALL = 'host-call';
const HOST_ANSWER = 'host-answer';
const HOST_EVENT = 'host-event';

/** The message telling a desktop window that the app is on the screen (`desktop/first-look.js`), or is there at a new size (`turn`). */
const PAGE_DRAWN = 'page-drawn';

/** The message asking the host to open a link outside the app (`open-link.ts`). */
const OPEN_LINK = 'open-link';

/**
 * One of the smoke test's checks: it reads the app, or drives it, and returns what it saw. A check
 * that must wait for Lynx, such as one measuring the layout, returns a promise of it.
 */
export type Check = (root: NativeNode) => unknown;

export interface NativeApp {
  /** The app's name. The smoke test's results go to the host as `<name>-probe`. */
  readonly name: string;
  /** Loads the app's modules, and gives its component. Called once the page has the host's startup data. */
  readonly App: () => CompiledApp;
  /**
   * The smoke test's checks by name, run on the main thread when the host asks for one
   * (`tests/smoke/`). Each app has `exercise`, which drives the app the way a person would.
   */
  readonly checks: Readonly<Record<string, Check>>;
  /**
   * For an app with routes: `startRouter` (`router.ts`), which the page calls before the app
   * mounts. An app without routes leaves it out, and its bundle leaves out the router. An app with
   * routes needs `network` too: the router makes a `Request` for each page it prepares.
   */
  readonly router?: typeof startRouter;
  /**
   * For an app with a `$routed`: `prepareFirstPage` (`first-page.ts`), which the page waits for
   * before the app mounts. Every other app mounts at once.
   */
  readonly prepareFirstPage?: typeof prepareFirstPage;
  /**
   * For an app with a server or routes: `pageNetwork` (`network/main-thread.ts`), which adds
   * `fetch`, `WebSocket` and the rest of the network to the page. Its background half is
   * `runBackground`'s `network`. An app without it leaves the network out of its bundle.
   */
  readonly network?: typeof pageNetwork;
  /**
   * The web's APIs the app uses that need the host, by name, each with what adds it to `navigator`
   * (`apis/`). The build finds which those are (`src/build/native-apis.ts`), so a bundle has no others.
   */
  readonly apis?: Readonly<Record<string, (navigator: Record<string, unknown>, state: unknown) => void>>;
  /**
   * For an app that asks a server for data: `keepData` (`keep-data.ts`), which shows a page's last data until the new
   * is there, and Auwla's data runtime for it.
   */
  readonly keepData?: KeptApp & { readonly start: typeof keepData };
  /** Whether pages may rest behind the one shown (`kept-pages.ts`). Not with `keepData: false` in `native.config.ts`. */
  readonly keepsPages?: boolean;
  /** What the page has to know of the app's CSS (`style-notes.ts`). */
  readonly styles?: StyleNotes;
  /** For an app with any of them: `connectHostCalls` (`apis/host-calls.ts`), their way to the host. */
  readonly hostCalls?: typeof connectHostCalls;
  /** For an app that uses `document.cookie`: `startCookies` (`document-cookie.ts`). */
  readonly cookies?: typeof startCookies;
}

/** What the background thread does for an app, besides passing its messages to the host. */
export interface BackgroundOptions {
  /**
   * For an app with a network: `serveNetwork` (`network/background.ts`), which makes the main
   * thread's requests and sockets on the host's network.
   */
  readonly network?: typeof serveNetwork;
  /** For an app that uses the host's APIs: `serveHostCalls` (`apis/background.ts`). */
  readonly apis?: typeof serveHostCalls;
  /** What this thread answers of them itself (`OwnApis`): `takeShot` for an app with a `<canvas>`. */
  readonly ownApis?: OwnApis;
  /** For an app that uses `document.cookie`: `passCookies` (`document-cookie.ts`). */
  readonly cookies?: typeof passCookies;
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
  /**
   * The system's back button was pressed (the Android app). The page goes back a page while
   * there is one, and otherwise asks the host to leave the app.
   */
  readonly back?: boolean;
  /** The app was opened again at this page from outside. Empty for none: what a request leaves out stays as the last one had it. */
  readonly openAt?: string;
  /** What the phone draws over at each edge has changed, as when it is turned (`safe-area.ts`). */
  readonly safeArea?: SafeArea;
  /** The network, the look the person prefers, or the app's place in front, has changed. */
  readonly device?: DeviceState;
  /**
   * The window, whose page had the size `before`, has another one and isn't seen: say when the page is drawn for it
   * (`desktop/new-size.js`). The number goes with the answer.
   */
  readonly newSize?: { readonly before: { readonly width: number; readonly height: number }; readonly turn: number };
}

/** What the host puts in the page's start data (`loadFile`'s `data`, `desktop.js`). */
interface StartData {
  /** The app's server, for relative URLs and Auwla's data layer. */
  readonly server?: string;
  /** Desktop host loopback proxy base URL so Lynxtron media loaders include session cookies. */
  readonly mediaBase?: string;
  /** The page the app opens at, `/` when not given: `/notes/7`. */
  readonly path?: string;
  /** The page the app was opened for from outside, as by the press of a notification: `/alert/7`. Empty for none. */
  readonly openAt?: string;
  /**
   * For a host that starts the page again while the app is worked on (`auwla android --watch`): the
   * pages the last one said the person went through, to open on, as the text it was sent as. Empty
   * the first time. The page then sends them each time they change.
   */
  readonly history?: string;
  /** Tell the host of each click and each page at once, for the desktop's report (`desktop/report.js`). */
  readonly notes?: boolean;
  /** Tell the host when the app is drawn, for a window that is not to be seen before (`desktop/first-look.js`). */
  readonly tellsDrawn?: boolean;
  /** What the phone draws over at each edge of the page (`safe-area.ts`). None when not given. */
  readonly safeArea?: SafeArea;
  /** The app's `background`, for the light look and the dark one, from a host whose window doesn't show it under the page: the desktop's. */
  readonly ground?: { readonly light: string; readonly dark: string };
  /** The room of the window's own buttons over the page, where it draws the title bar itself: a Mac's. */
  readonly windowButtons?: { readonly width: number; readonly height: number };
  /** The window's size, in CSS pixels, for a host whose Lynx does not tell (`SystemInfo`): the desktop's. */
  readonly size?: { readonly width: number; readonly height: number };
  /** The names of the APIs the host has (`apis/`). */
  readonly apis?: readonly string[];
  /** What some of them must know before they can ask, by name: whether notifications are allowed. */
  readonly apiStates?: Readonly<Record<string, unknown>>;
  /** How things are with the device: its network, its languages and more (`window/host-news.ts`). */
  readonly device?: Partial<DeviceState>;
  /** The cookies that the page's scripts may read (`document-cookie.ts`), as JSON. */
  readonly cookies?: string;
  /**
   * Whether pages move into one another by themselves, as they do in a phone's apps (`page-motion.ts`). They do not for a
   * person who turned animations off (`DeviceState.reducedMotion`).
   */
  readonly pageMotion?: boolean;
}

/** Main thread: mount the app, send its title and menus, run menu clicks and checks. */
export function renderPage(app: NativeApp): void {
  if (app.router !== undefined && app.network === undefined) {
    throw new Error(`auwla: the ${app.name} app has routes, so its page needs the network too: pass \`network: pageNetwork\` to renderPage (the router makes a Request for each page).`);
  }

  app.network?.();
  installNetworkStubs();
  installFormGlobals();
  defineMissing('ResizeObserver', ResizeObserver);
  const page = __CreatePage('0', 0);

  // The startup data carries the app's server and the saved values the host read from its file.
  onRenderPage<StartData>((data) => {
    // The host's server wins over the one the bundle was built with; with neither, there is none.
    const server = data.server ?? (__AUWLA_SERVER__ === '' ? undefined : __AUWLA_SERVER__);
    setServer(server);
    setMediaBase(data.mediaBase);
    startDevice(data.device ?? {});

    // Only what this host can do is on `navigator`, so an app asks as it does in a browser:
    // `'share' in navigator`.
    const navigator = (globalThis as unknown as { navigator: Record<string, unknown> }).navigator;
    app.hostCalls?.({
      send(call) {
        sendMessage(HOST_CALL, call);
      },
      onAnswer(receive) {
        onMessage<HostAnswer>(HOST_ANSWER, receive);
      },
      onEvent(receive) {
        onMessage<HostEvent>(HOST_EVENT, receive);
      },
    });
    for (const [name, install] of Object.entries(app.apis ?? {})) {
      if (data.apis?.includes(name) === true) {
        install(navigator, data.apiStates?.[name]);
      }
    }
    app.cookies?.(data.cookies, {
      send(write) {
        if (!isDestroyed()) {
          sendMessage(COOKIE_WRITE, write);
        }
      },
      onChange(receive) {
        onMessage<CookiesNow>(COOKIES, receive);
      },
    });
    // There before the app's modules run, so its first `localStorage.getItem` already sees them.
    const saved = hostStorage(savedValuesIn(data), (change) => {
      // Once the host has gone, a save would have nowhere to go.
      if (!isDestroyed()) {
        sendMessage(STORAGE_CHANGE, change);
      }
    });
    // An app's modules may ask for data as they load, so the last is offered before.
    const kept = app.keepData?.start(app.keepData, saved);

    // Not before: an app's modules may read a saved value, or ask how things are, as they load. A browser has all of it
    // by then.
    // The bars follow the color the app names, or else its look, where that is not the phone's. The host has a
    // background for each (`background` in `native.config.ts`).
    const colors: { own?: string | null; scheme?: 'dark' | 'light' | undefined; told?: string | null } = {};
    const tellColor = () => {
      const color = colors.own ?? colors.scheme ?? null;
      if (color !== colors.told && !isDestroyed()) {
        colors.told = color;
        sendMessage(THEME_COLOR, { color });
      }
    };
    const showGround = () => {
      if (data.ground !== undefined) {
        setOfWindow(page, data.ground[colors.scheme ?? (deviceNow().dark ? 'dark' : 'light')], data.windowButtons);
      }
    };
    watchScheme((scheme) => {
      colors.scheme = scheme;
      tellColor();
      showGround();
    });
    const tellTitle = (title: string | null) => {
      // Unmounting while the host closes takes the <head> away too; there is no window to tell.
      if (!isDestroyed()) {
        sendMessage(WINDOW_TITLE, { title });
      }
    };
    onDocumentTitle(tellTitle);
    const prepared = prepareApp(page, {
      onTitle(title) {
        noteTitle(title);
        tellTitle(title);
      },
      onThemeColor(color) {
        colors.own = color;
        tellColor();
      },
      onMenus(menus: readonly HeadMenu[]) {
        if (!isDestroyed()) {
          sendMessage(WINDOW_MENU, { menus });
        }
      },
    });
    const App = prepared.load(app.App);

    // The router keeps the page's address and history in memory, and is the active one before
    // the app's routes are matched (`router.ts`).
    const router: NativeRouter | undefined = app.router?.({
      startPath: data.path ?? '/',
      origin: server === undefined ? undefined : new URL(server).origin,
      ...(data.history ? { history: JSON.parse(data.history) as PageHistory } : {}),
      ...(data.openAt ? { openAt: data.openAt } : {}),
    });
    if (data.history !== undefined) {
      startTouchNotes((text) => sendMessage(PAGE_NOTE, { text }));
      router?.onHistory((history) => {
        sendMessage(PAGE_HISTORY, { history: JSON.stringify(history) });
      });
    }

    if (data.notes === true) {
      const tell = (text: string) => sendMessage(PAGE_NOTE, { text });
      startTouchNotes(tell, true);
      router?.onHistory(({ entries, index }) => tell(`Page: ${entries[index]?.href}`));
    }

    setLinkOpener((url) => {
      sendMessage(OPEN_LINK, { url });
    });

    setStyleNotes(app.styles);
    liveStyles?.renew();
    // Before the app mounts too, or it would be built for a window of no width first, and then once more.
    if (data.size !== undefined) {
      setPageSize(data.size.width, data.size.height);
    }
    // The classes of the page itself are by those notes and by that size: `:root:not([data-theme="light"])`, `@media (hover: hover)`.
    documentElement.show();
    showGround();
    // Before the app mounts, so its first layout already keeps clear of the phone's bars.
    if (data.safeArea !== undefined) {
      setSafeArea(page, data.safeArea);
    }

    const mount = () => prepared.mount(App, (runtime) => {
      router?.startMotion(runtime, {
        moves: data.pageMotion === true,
        keepsPages: app.keepsPages === true,
        onKeep: (endAll) => {
          if (kept !== undefined) {
            kept.onForget = endAll;
          }
        },
        ...(kept === undefined ? {} : { leaves: () => kept.pageLeaves(), left: () => kept.pageLeft() }),
      });
    }, () => kept?.failed() === true);

    // The app, once it is on the page. With a first page to prepare, that is a little later.
    let mounted: MountedApp | undefined;
    const mounting = app.prepareFirstPage?.().then((prepared) => {
      if (prepared) {
        mounted = mount();
        flushPage();
      }
    });
    if (mounting === undefined) {
      mounted = mount();
    }
    if (data.tellsDrawn === true) {
      void Promise.resolve(mounting).then(() => onFirstFrame(page, () => sendMessage(PAGE_DRAWN, {})));
    }

    // A turned phone, a window made wider: the size the app asks for, and its `@media` styles.
    let shown = pageSize();
    let restyling: ReturnType<typeof setTimeout> | undefined;
    __AddEventListener(page, 'layoutchange', (event) => {
      const { width, height } = (event.detail ?? {}) as { readonly width?: number; readonly height?: number };
      if (width === undefined || height === undefined) {
        return;
      }
      setPageSize(width, height);
      if (isPhone() && shown?.width === width && isTyping()) {
        // The phone's keyboard, which takes its room from the page. In a browser that is no other size to a `@media`
        // either, and giving the page its styles anew takes the keyboard away from the field.
        return;
      }
      const before = shown;
      shown = { width, height };
      if (mounted !== undefined && stylesDiffer(before ?? { width: 0, height: 0 }, shown)) {
        // For the pages that rest, which are not in `mounted.root`.
        windowStylesChanged();
        // Not in the middle of Lynx's own layout, where it still has the old size.
        clearTimeout(restyling);
        restyling = setTimeout(() => {
          if (!isDestroyed()) {
            mounted?.root.restyle();
            flushPage();
            recheckSticky();
          }
        }, 0);
      } else if (before !== undefined && (before.width !== width || before.height !== height)) {
        // It may take a header off the window's edge, which is a change to the page.
        afterLayout(recheckSticky);
      }
    }, {});

    let sizeTurn = 0;
    const stopRequests = onUpdateData<HostRequest>((request) => {
      if (request.newSize !== undefined && request.newSize.turn !== sizeTurn) {
        const { before, turn } = request.newSize;
        sizeTurn = turn;
        onOtherSize(before, () => sendMessage(PAGE_DRAWN, { turn }));
      }

      if (request.menuSelect !== undefined) {
        mounted?.selectMenuItem(request.menuSelect.id);
      }

      if (request.safeArea !== undefined) {
        setSafeArea(page, request.safeArea);
        flushPage();
      }

      // Sent whole each time, and with later requests too: only what differs sends an event.
      if (request.device !== undefined) {
        updateDevice(request.device);
      }

      // Back before a check, so a check that came with it reads the page it went back to.
      if (request.back === true) {
        // A dialog over the page is what the person means to leave.
        const wentBack = closeLayer() || (mounted !== undefined && closeLastDialog(mounted.root)) || (router?.back() ?? false);
        if (!wentBack) {
          sendMessage(LEAVE, {});
        }
      }

      if (request.openAt) {
        openPage(request.openAt);
      }

      const check = request.check === undefined ? undefined : app.checks[request.check];
      if (check !== undefined) {
        void Promise.resolve(mounting).then(() => check(mounted!.root)).then((results) => {
          sendMessage(`${app.name}-probe`, results);
        });
      }
    });

    onDestroy(() => {
      stopRequests();
      kept?.close();
      mounted?.dispose();
      router?.dispose();
      setLinkOpener(null);
    });
  });
}

/**
 * Background thread: pass the main thread's messages to the host's bridge (`bridge.ts`), and, for
 * an app with a network, make the main thread's requests and sockets (`network/background.ts`).
 *
 * On a host without a bridge, such as Lynx Explorer on a phone, the messages are dropped, so the
 * app runs without a window title or menus and keeps its saved values only in memory. Its requests
 * go to Lynx's own network there, as they do in the Android app.
 */
export function runBackground(name: string, options: BackgroundOptions = {}): void {
  const page = bindPage();
  const send = hostBridgeSend();

  for (const channel of [WINDOW_TITLE, WINDOW_MENU, THEME_COLOR, STORAGE_CHANGE, OPEN_LINK, LEAVE, PAGE_HISTORY, PAGE_NOTE, `${name}-probe`]) {
    page.onMessage(channel, (message) => {
      send?.(channel, message);
    });
  }
  page.onMessage(PAGE_DRAWN, (message) => {
    void framesPainted().then(() => send?.(PAGE_DRAWN, message));
  });

  options.network?.(page);
  options.apis?.(page, options.ownApis);
  options.cookies?.(page);
}
