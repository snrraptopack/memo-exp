/**
 * The desktop host's work for one app, in Lynxtron's main process: its windows, its saved values,
 * its window title and menus, and its network. `auwla desktop` opens a window with it
 * (`desktop.js`); the smoke checks drive the same host without a window (`tests/smoke/`).
 *
 * The page's main thread runs the app. Its background thread sends these kinds of message here
 * through Lynxtron's bridge (`lynx/page.ts`):
 *
 * - `window-title`: the title the app's `<head>` sets. The window shows it, or its default title
 *   when no `<head>` sets one.
 * - `window-menu`: the window menus the app's `<head>` blocks declare (`<menu>`, `<menuitem>`).
 *   The host builds the menu bar from them; a click goes back to the page, which runs the item's
 *   `onSelect`. With no menus, the menu bar is the host's default again.
 * - `storage-change`: a value the app saved in `localStorage` or removed. The host writes it to the
 *   app's file, `<name>.storage.json` in the app's data folder.
 * - `page-drawn`: the app is on the screen for the first time, so its window can be seen (`first-look.js`), or is there at its
 *   new size (`new-size.js`).
 * - `<name>-probe`: the results of the smoke checks.
 *
 * The host reaches the page's main thread through the page's data (`window.updateMetaData`): a
 * menu click as `menuSelect`, a check to run as `check`, and the network or the window coming and
 * going as `device` (`device.js`).
 *
 * The host reads the app's file before it loads the page and passes the saved values in the
 * page's startup data, so the page reads them without waiting (`lynx/saved/host-storage.ts`).
 *
 * The host also makes the page's network requests and opens its sockets: Lynxtron's own `fetch`
 * is not implemented yet, so the page sends them here, and Node makes them (`host-network.js`).
 * It keeps the app's cookies too, in `<name>.cookies.json`, and gives the page those that scripts may
 * read, for `document.cookie` (`cookies.js`).
 * The startup data says so (`network: 'host'`, `sockets: 'host'`), and names the app's server when there is one:
 * relative URLs and Auwla's data layer resolve against it (`lynx/web-platform/location.ts`).
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lynxBridge, LynxWindow, Menu } from '@lynx-js/lynxtron';
import { fontsBeside } from '../apis/letters/desktop.js';
import { cookiesForPage, openCookies, serveCookies } from './cookies.js';
import { followDevice } from './device.js';
import { showOnceDrawn } from './first-look.js';
import { hideAtNewSize } from './new-size.js';
import { HOST_APIS, hostApiStates, serveHostCalls } from './host-calls.js';
import { serveNetwork } from './host-network.js';
import { startMediaProxy } from './media-proxy.js';

/** The title a window shows until the app's `<head>` sets one, for an app that names none. */
export const DEFAULT_TITLE = 'Auwla';

/**
 * A window without the system's title bar, and what the page calls that in a query. A Mac's keeps its three buttons, which stand over
 * the page then: people look for them there.
 */
const WITHOUT_BAR = process.platform === 'darwin'
  ? { window: { titleBarStyle: 'hidden' }, displayMode: 'window-controls-overlay', buttons: { width: 78, height: 28 } }
  : { window: { frame: false }, displayMode: 'borderless' };

/**
 * Start hosting one app. Nothing shows until `open` opens a window.
 *
 * - `name`: the app's name; its saved values are `<name>.storage.json`, and its check results
 *   arrive as `<name>-probe`.
 * - `bundle`: the app's Lynx bundle (`dist/native/app.bundle`).
 * - `title`: the title a window shows until the app's `<head>` sets one.
 * - `server`: the app's server, when it has one: `http://localhost:3000`.
 * - `dataFolder`: where its saved values are kept.
 * - `width`, `height`: the size of the page in the window, and `minWidth`, `minHeight` the smallest it can be made.
 * - `titleBar`: `none` for a page that draws its own (`desktop.titleBar` in `native.config.ts`).
 * - `icon`: the window's icon, for a program that has another in it than the app's.
 * - `background`: the color under the page, and of the window before the page has drawn (`background` in `native.config.ts`), and
 *   `darkBackground` that while the PC is set to a dark look.
 * - `windowless`: open windows without showing them, as the smoke checks do.
 * - `startData`: more of the page's start data (`lynx/page.ts`, `StartData`), which the smoke checks
 *   give to play a phone.
 * - `report(text)`: gets a line for each click the page heard, and each page it went to.
 * - `fail(...message)`: called with what went wrong when the bundle cannot load.
 */
export function hostApp({ name, bundle, title: defaultTitle = DEFAULT_TITLE, server, dataFolder, width, height, minWidth, minHeight, titleBar = 'system', icon, background, darkBackground = background, windowless = false, startData = {}, report, fail }) {
  mkdirSync(dataFolder, { recursive: true });
  const file = join(dataFolder, `${name}.storage.json`);
  const values = readSavedValues(file);
  const cookies = openCookies(join(dataFolder, `${name}.cookies.json`));
  // The app's web fonts, which the build puts there. A canvas makes its letters from them.
  fontsBeside(join(dirname(bundle), 'fonts'));
  // Proxy same-origin media through loopback with `cookies`, since Lynxtron's image loader sends none.
  const mediaProxy = server === undefined ? Promise.resolve(undefined) : startMediaProxy(server, cookies).catch(() => undefined);

  // Each change the page saves, written at once. The bridge delivers a null as undefined, so a
  // removal arrives without text.
  lynxBridge.on('storage-change', ({ key, text }) => {
    if (typeof text === 'string') {
      values[key] = text;
    } else {
      delete values[key];
    }
    writeSavedValues(file, values);
  });

  // The window showing the app. A second one can open (`open` again); titles and menu clicks go
  // to whichever shows.
  let showing;

  // Every title the app sets, in order, for the checks. The bridge delivers a null title as
  // undefined: both mean no <head> sets one, and the window shows its default.
  const titles = [];
  lynxBridge.on('window-title', ({ title }) => {
    titles.push(title ?? null);
    showing?.setTitle(title ?? defaultTitle);
  });

  // The app's window menus, built into the menu bar. A click runs the item in the showing window.
  const menuBar = createMenuBar((id) => {
    send({ menuSelect: { id } });
  });
  lynxBridge.on('window-menu', ({ menus }) => {
    menuBar.show(menus ?? []);
  });

  if (report !== undefined) {
    lynxBridge.on('page-note', ({ text }) => {
      report(text);
    });
  }

  /**
   * Hand the page's main thread `data` (`lynx/page.ts`, `HostRequest`). Each request carries a
   * new number, so two alike, such as two clicks on one item, are still two changes of the data.
   */
  let requests = 0;
  function send(data) {
    if (!showing.updateMetaData({ updateData: { ...data, request: ++requests } })) {
      fail(`Lynx rejected a request to the ${name} app.`, data);
    }
  }

  /**
   * Open a window on the app with the saved values read from its file now, as a real start reads
   * them. `request`, when given, goes to the page once it is ready instead of the window showing:
   * a smoke check to run.
   */
  function open(request) {
    const window = new LynxWindow({
      width,
      height,
      ...(minWidth === undefined ? {} : { minWidth }),
      ...(minHeight === undefined ? {} : { minHeight }),
      title: defaultTitle,
      show: false,
      windowless,
      ...(icon === undefined ? {} : { icon }),
      ...(titleBar === 'none' ? WITHOUT_BAR.window : {}),
      ...(background === undefined ? {} : { backgroundColor: background }),
    });
    showing = window;

    window.once('--lynx-error', (...details) => {
      fail(`Lynx failed to load the ${name} app.`, ...details);
    });

    window.once('ready-to-show', () => {
      if (request === undefined) {
        showOnceDrawn(window);
        if (titleBar === 'none') {
          hideAtNewSize(window, send);
        }
      } else {
        send(request);
      }
    });

    serveNetwork(window, cookies);
    serveCookies(window, cookies);
    serveHostCalls(window, cookies);

    const showBackground = (dark) => {
      const color = dark ? darkBackground : background;
      if (color !== undefined && darkBackground !== background && !window.isDestroyed()) {
        window.setBackgroundColor(color);
      }
    };

    // The network's and the window's comings and goings, for the window the app shows in.
    let started = false;
    let deviceAtStart;
    window.once('ready-to-show', () => {
      started = true;
      // What has changed since the page got its startup data, when nothing could be sent yet.
      if (device.now() !== deviceAtStart && showing === window) {
        send({ device: device.now() });
      }
    });
    const device = followDevice(window, (state) => {
      showBackground(state.dark);
      if (started && showing === window) {
        send({ device: state });
      }
    }, titleBar === 'none' ? WITHOUT_BAR.displayMode : 'standalone');

    // The page's startup data (`lynx/page.ts`, `StartData`), but for what has to be waited for.
    const data = {
      storage: readSavedValues(file),
      cookies: cookiesForPage(cookies),
      size: contentSize(window),
      ...(background === undefined ? {} : { ground: { light: background, dark: darkBackground } }),
      ...(titleBar === 'none' ? { windowButtons: WITHOUT_BAR.buttons } : {}),
      ...(report === undefined ? {} : { notes: true }),
      ...(request === undefined ? { tellsDrawn: true } : {}),
      ...startData,
      network: 'host',
      sockets: 'host',
      apis: HOST_APIS,
      apiStates: hostApiStates(),
      ...(server === undefined ? {} : { server }),
    };

    if (!existsSync(bundle)) {
      fail(`There is no ${bundle}. Build the app first: \`auwla build\`, with \`universal: true\` in its Vite config.`);
      return window;
    }
    void Promise.all([mediaProxy, device.ready]).then(([proxy]) => {
      if (window.isDestroyed()) {
        return;
      }
      deviceAtStart = device.now();
      const start = { device: deviceAtStart, ...data, ...(proxy === undefined ? {} : { mediaBase: proxy.base }) };
      if (!window.loadFile(bundle, { data: start })) {
        fail(`Lynx rejected the ${name} bundle (${bundle}).`);
      }
    });
    return window;
  }

  return {
    /** The app's file of saved values. */
    file,
    /** Every title the app has set, in order. */
    titles,
    open,
    send,
    /** The window showing the app. */
    showing: () => showing,
    /** The next results the page's checks send (`<name>-probe`). */
    nextResults() {
      return new Promise((resolve) => {
        lynxBridge.once(`${name}-probe`, resolve);
      });
    },
    menuBarNow,
    readSavedValues: () => readSavedValues(file),
  };
}

/** The size of the page in `window`: the window without its frame. */
function contentSize(window) {
  const [width, height] = window.getContentSize();
  return { width, height };
}

/**
 * The app's saved values: a JSON object of each key's text, as `localStorage` saved it. No file
 * yet means nothing is saved.
 */
export function readSavedValues(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {};
    }
    throw error;
  }

  const values = JSON.parse(text);
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new Error(`${file} does not hold an object of saved values.`);
  }

  return values;
}

/**
 * Write the saved values to the app's file. The text goes to a temporary file first, which then
 * replaces the old one, so a crash mid-write leaves the old file whole rather than half written.
 */
function writeSavedValues(file, values) {
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(values, null, 2));
  renameSync(temporary, file);
}

/**
 * The menu bar, built from the app's window menus (`HeadMenu`, `runtime/src/head.ts`): each menu
 * and submenu by its label, each item with its shortcut as its accelerator and greyed out while
 * disabled. `select` receives the id of a clicked item. With no menus the host's own menu bar,
 * the one it started with, shows again.
 */
function createMenuBar(select) {
  const original = Menu.getApplicationMenu();

  function submenu(menu) {
    return {
      label: menu.label,
      submenu: menu.entries.map((entry) => (entry.kind === 'menu' ? submenu(entry) : item(entry))),
    };
  }

  function item(entry) {
    return {
      label: entry.label,
      // The bridge delivers a null as undefined: an item with no shortcut.
      accelerator: entry.shortcut ?? undefined,
      enabled: !entry.disabled,
      click: () => {
        select(entry.id);
      },
    };
  }

  return {
    show(menus) {
      Menu.setApplicationMenu(menus.length === 0 ? original : Menu.buildFromTemplate(menus.map(submenu)));
    },
  };
}

/** The menu bar as the checks compare it: each menu's label, and each item's label, shortcut and state. */
export function menuBarNow() {
  return (Menu.getApplicationMenu()?.items ?? []).map((menu) => ({
    label: menu.label,
    items: (menu.submenu?.items ?? []).map((entry) => [entry.label, entry.accelerator ?? null, entry.enabled]),
  }));
}
