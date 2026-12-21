/**
 * The desktop host: one Lynxtron window showing one of the shared apps.
 *
 *     npm run start                        the todo app
 *     npm run start -- --app counter       the counter
 *     npm run start -- --app places        the travel list
 *     npm run start -- --app huddle        the chat app, on its server at http://localhost:3000
 *                                          (`bun run huddle:build` and `bun run huddle:start`
 *                                          at the repository root first)
 *     npm run start -- --data-dir <folder> keep saved values in <folder>
 *     npm run start -- --server <url>      the app's server, for its requests and data
 *     npm run smoke                        both apps' checks, in windowless windows
 *
 * The page's main thread runs the app. Its background thread forwards four kinds of message here
 * through Lynxtron's bridge (`src/page.ts`):
 *
 * - `window-title`: the title the app's `<head>` sets. The window shows it, or its default title
 *   when no `<head>` sets one.
 * - `window-menu`: the window menus the app's `<head>` blocks declare (`<Menu>`, `<MenuItem>`).
 *   The host builds the menu bar from them; a click goes back to the page, which runs the item's
 *   `onSelect`. With no menus, the menu bar is the host's default again.
 * - `storage-change`: a value the app saved or removed with `storage`. The host writes it to the
 *   app's file, `<app>.storage.json` in the app's data folder.
 * - `<app>-probe`: the results of the app's checks, in `--probe` mode.
 *
 * The host reaches the page's main thread through the page's data (`window.updateMetaData`): a
 * menu click as `menuSelect`, and a check to run as `check`.
 *
 * The host reads the app's file before it loads the page and passes the saved values in the
 * page's startup data, so the page reads them without waiting (`src/host-storage.ts`).
 *
 * The host also makes the page's network requests: Lynxtron's own `fetch` is not implemented
 * yet, so the page sends them here, and Node makes them (`host-network.js`). The startup data says
 * so (`network: 'host'`), and names the app's server when `--server` gives one: relative URLs and
 * Auwla's data layer resolve against it (`src/web-platform/location.ts`).
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { app, lynxBridge, LynxWindow, Menu } from '@lynx-js/lynxtron';
import { serveNetwork } from './host-network.js';

const probe = process.argv.includes('--probe');
const appName = argumentAfter('--app') ?? 'todo';
/** Where Huddle's server listens when started as it is by default (`bun run huddle:start`). */
const HUDDLE_SERVER = 'http://localhost:3000';

/**
 * The app's server (`--server`), or undefined when the app has none. Huddle always has one, so
 * without `--server` it uses its server's default address.
 */
const server = argumentAfter('--server') ?? (appName === 'huddle' ? HUDDLE_SERVER : undefined);

/** Each app's window, and what its checks must report. */
const APPS = {
  counter: {
    width: 420,
    height: 460,
    expected: {
      results: {
        initial: [['Count 0', 'Double 0'], ['Count 0', 'Double 0']],
        afterFirst: ['Count 1', 'Double 2'],
        disabled: ['Count 3', 'Double 6'],
        disabledClasses: true,
        textRetained: true,
        firstRemoved: true,
        freshView: true,
        remounted: ['Count 0', 'Double 0'],
        afterRemountPress: ['Count 1', 'Double 2'],
        second: ['Count 1', 'Double 2'],
        mountedInOrder: true,
      },
      // The counter has no <head>: the window keeps its default title.
      titles: [],
    },
  },
  todo: {
    width: 460,
    height: 600,
    expected: {
      results: {
        initial: {
          titles: ['Style the todo app', 'Try it on Android', 'Render Auwla on the desktop'],
          count: '2 left',
          addDisabled: true,
          clear: 'Clear finished (1)',
        },
        typed: { addDisabled: false },
        added: {
          titles: ['Style the todo app', 'Try it on Android', 'Buy milk', 'Render Auwla on the desktop'],
          count: '3 left',
          inputText: '',
          nativeOrder: true,
        },
        finished: {
          titles: ['Try it on Android', 'Buy milk', 'Render Auwla on the desktop', 'Style the todo app'],
          count: '2 left',
          clear: 'Clear finished (2)',
          sameView: true,
          classes: ['row', 'done'],
          scoped: true,
          nativeOrder: true,
        },
        doneOnly: { titles: ['Render Auwla on the desktop', 'Style the todo app'], selected: true },
        activeOnly: { titles: ['Try it on Android', 'Buy milk'], nativeOrder: true },
        cleared: { titles: [], message: ['Nothing here.'], count: '2 left', clearDisabled: true },
        allAgain: { titles: ['Try it on Android', 'Buy milk'], message: [], nativeOrder: true },
        deleted: { titles: ['Buy milk'], count: '1 left', nativeOrder: true },
      },
      // The title follows the open tasks: 2, then 3 after adding, 2 after finishing one,
      // 1 after deleting an open one. Clearing finished tasks leaves it as it is.
      titles: ['2 left · Todos', '3 left · Todos', '2 left · Todos', '1 left · Todos'],
      // What the app's file holds after the checks: the one task left, with its id.
      saved: { todos: [{ id: 4, title: 'Buy milk', done: false }] },
      // A second start, in a new window, reads the file again.
      reopened: {
        results: {
          // The saved task, not the first-start ones.
          shown: { titles: ['Buy milk'], count: '1 left' },
          added: { titles: ['Buy milk', 'Walk the dog'], count: '2 left' },
        },
        titles: ['1 left · Todos', '2 left · Todos'],
        // The new task's id follows the saved one's.
        saved: {
          todos: [
            { id: 4, title: 'Buy milk', done: false },
            { id: 5, title: 'Walk the dog', done: false },
          ],
        },
      },
    },
  },
  // Huddle's checks need its server and two windows, so they have a script of their own
  // (`huddle-smoke.js`, `npm run smoke:huddle`); this entry only opens its window.
  huddle: {
    width: 440,
    height: 640,
    expected: undefined,
  },
  places: {
    width: 440,
    height: 760,
    expected: {
      results: {
        // The first start: six places, two of them visited. The bar is 2 of 6, 33%.
        initial: {
          names: ['Kyoto', 'Santorini', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          summary: '4 to go · 2 visited',
          progress: 'width: 33%;',
          counts: ['6', '4', '2'],
          selected: ['All'],
          pictures: true,
        },
        // Lisbon joins the top with its country; 2 of 7 visited is 29%.
        added: {
          names: ['Lisbon', 'Kyoto', 'Santorini', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          country: 'Portugal',
          summary: '5 to go · 2 visited',
          progress: 'width: 29%;',
          counts: ['7', '5', '2'],
          pictures: true,
        },
        visited: {
          classes: ['card', 'visited'],
          badge: ['✓ Been there'],
          button: 'Visited',
          summary: '4 to go · 3 visited',
          progress: 'width: 43%;',
        },
        visitedOnly: { names: ['Kyoto', 'Santorini', 'Reykjavík'], selected: ['Visited'] },
        removed: {
          names: ['Kyoto', 'Reykjavík'],
          summary: '4 to go · 2 visited',
          progress: 'width: 33%;',
          counts: ['6', '4', '2'],
        },
        allAgain: {
          names: ['Lisbon', 'Kyoto', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          selected: ['All'],
        },
      },
      // 4 to go, 5 after adding Lisbon, 4 after visiting Kyoto. Removing a visited place leaves it.
      titles: ['4 to go · Wanderlist', '5 to go · Wanderlist', '4 to go · Wanderlist'],
      // The menu bar the host built from the app's <head>: each item's label, shortcut and
      // whether it is enabled.
      menus: [
        {
          label: 'View',
          items: [
            ['All places', 'CmdOrCtrl+1', true],
            ['To visit', 'CmdOrCtrl+2', true],
            ['Visited', 'CmdOrCtrl+3', true],
          ],
        },
        {
          label: 'Places',
          items: [
            ['Mark all visited', null, true],
            ['Remove visited', null, true],
            ['Start over', null, true],
          ],
        },
      ],
      saved: {
        places: [
          { id: 7, name: 'Lisbon', country: 'Portugal', picture: 'horizon', visited: false },
          { id: 1, name: 'Kyoto', country: 'Japan', picture: 'kyoto', visited: true },
          { id: 3, name: 'Banff', country: 'Canada', picture: 'banff', visited: false },
          { id: 4, name: 'Marrakech', country: 'Morocco', picture: 'marrakech', visited: false },
          { id: 5, name: 'Reykjavík', country: 'Iceland', picture: 'reykjavik', visited: true },
          { id: 6, name: 'Patagonia', country: 'Argentina', picture: 'patagonia', visited: false },
        ],
      },
      // Then the host clicks items in the menu bar, as a person would, and reads the app after
      // each click (`read` in `src/places-probe.ts`).
      menuClicks: [
        {
          click: ['View', 'Visited'],
          read: { names: ['Kyoto', 'Reykjavík'], selected: ['Visited'], summary: '4 to go · 2 visited', empty: [] },
        },
        {
          // Nothing is visited afterwards, so the item greys out in the menu bar.
          click: ['Places', 'Remove visited'],
          read: { names: [], selected: ['Visited'], summary: '4 to go · 0 visited', empty: ['Nowhere visited yet'] },
          enabled: { 'Places/Remove visited': false, 'Places/Mark all visited': true },
        },
        {
          click: ['View', 'All places'],
          read: {
            names: ['Lisbon', 'Banff', 'Marrakech', 'Patagonia'],
            selected: ['All'],
            summary: '4 to go · 0 visited',
            empty: [],
          },
        },
      ],
      // Where Lynx lays the app out, `[left, width]` (`layout` in `src/places-probe.ts`), with the
      // window at its own width and then widened, as when it is maximized: the app fills the
      // narrow window, and stays a 560-pixel column in the middle of the wide one. Each figure
      // may be a pixel off, where a host rounds to its screen's pixels (`sameLayout`).
      layouts: [
        {
          width: 440,
          boxes: {
            app: [0, 440],
            track: [22, 396],
            segments: [[24, 130.5], [154.5, 131], [285.5, 130.5]],
            card: [20, 400],
            picture: [20, 400],
            composer: [0, 440],
          },
        },
        {
          width: 1400,
          boxes: {
            app: [420, 560],
            track: [442, 516],
            segments: [[444, 170.5], [614.5, 171], [785.5, 170.5]],
            card: [440, 520],
            picture: [440, 520],
            composer: [420, 560],
          },
        },
      ],
      reopened: {
        results: {
          shown: { names: ['Lisbon', 'Banff', 'Marrakech', 'Patagonia'], summary: '4 to go · 0 visited', counts: ['4', '4', '0'] },
          // A place with no country says so; its id follows the saved ones (the file below).
          added: { names: ['Oslo', 'Lisbon', 'Banff', 'Marrakech', 'Patagonia'], country: 'Somewhere new', summary: '5 to go · 0 visited' },
        },
        titles: ['4 to go · Wanderlist', '5 to go · Wanderlist'],
        saved: {
          places: [
            { id: 8, name: 'Oslo', country: '', picture: 'horizon', visited: false },
            { id: 7, name: 'Lisbon', country: 'Portugal', picture: 'horizon', visited: false },
            { id: 3, name: 'Banff', country: 'Canada', picture: 'banff', visited: false },
            { id: 4, name: 'Marrakech', country: 'Morocco', picture: 'marrakech', visited: false },
            { id: 6, name: 'Patagonia', country: 'Argentina', picture: 'patagonia', visited: false },
          ],
        },
      },
    },
  },
};

const DEFAULT_TITLE = 'Auwla';

function argumentAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function fail(...message) {
  console.error(...message);
  app.exit(1);
}

const settings = APPS[appName];
if (settings === undefined) {
  console.error(`Unknown app "${appName}". Choose one of: ${Object.keys(APPS).join(', ')}.`);
  process.exit(1);
}
if (probe && settings.expected === undefined) {
  console.error(`The ${appName} app's checks are not run here. Run \`npm run smoke:${appName}\` instead.`);
  process.exit(1);
}

app.on('window-all-closed', () => {
  app.quit();
});

/**
 * The folder holding the app's saved values, and whether it is a temporary one of the checks.
 * The checks start from an empty folder of their own, so they never see, or change, what a real
 * run saved.
 */
function dataFolder() {
  const chosen = argumentAfter('--data-dir');
  if (chosen !== undefined) {
    return { folder: chosen, temporary: false };
  }

  if (probe) {
    return { folder: mkdtempSync(join(tmpdir(), 'auwla-lynx-')), temporary: true };
  }

  return { folder: app.getPath('userData'), temporary: false };
}

/**
 * The app's saved values: a JSON object of each key's JSON text, as `storage` saved it. No file
 * yet means nothing is saved.
 */
function readSavedValues(file) {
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

/** The saved values with each key's JSON text parsed, for the checks to compare. */
function parsedValues(values) {
  return Object.fromEntries(Object.entries(values).map(([key, text]) => [key, JSON.parse(text)]));
}

app.whenReady().then(() => {
  const { folder, temporary } = dataFolder();
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${appName}.storage.json`);
  const values = readSavedValues(file);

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

  // The window showing the app. The checks open a second one; titles and menu clicks go to
  // whichever shows.
  let showing;

  // Every title the app sets, in order, for the checks. The bridge delivers a null title as
  // undefined: both mean no <head> sets one, and the window shows its default.
  const titles = [];
  lynxBridge.on('window-title', ({ title }) => {
    titles.push(title ?? null);
    showing.setTitle(title ?? DEFAULT_TITLE);
  });

  // The app's window menus, built into the menu bar. A click runs the item in the showing window.
  const menuBar = createMenuBar((id) => {
    send(showing, { menuSelect: { id } });
  });
  lynxBridge.on('window-menu', ({ menus }) => {
    menuBar.show(menus ?? []);
  });

  showing = openWindow(values, probe ? { check: 'exercise' } : undefined);

  if (probe) {
    runChecks({
      file,
      titles,
      shownTitle: () => showing.getTitle(),
      ask: (check) => {
        const results = nextResults();
        send(showing, { check });
        return results;
      },
      resize: (width) => {
        showing.setSize(width, settings.height);
        // A resize sends no event to wait for. Lynx lays the page out within a frame or two.
        return new Promise((resolve) => {
          setTimeout(resolve, 500);
        });
      },
      // The second start reads the file again, as a real restart would, rather than reusing the
      // values this host holds.
      reopen: () => {
        showing = openWindow(readSavedValues(file), { check: 'reopened' });
        return nextResults();
      },
    }).then(() => {
      // Passing checks leave nothing behind. A failing run keeps the file to look at.
      if (temporary) {
        rmSync(folder, { recursive: true, force: true });
      }
      app.quit();
    }, (error) => {
      fail(error.message, ...(error.details ?? []));
    });
  }
});

/**
 * Hand the page's main thread `data` (`src/page.ts`, `HostRequest`). Each request carries a new
 * number, so two alike, such as two clicks on one item, are still two changes of the page's data.
 */
let requests = 0;
function send(window, data) {
  if (!window.updateMetaData({ updateData: { ...data, request: ++requests } })) {
    fail(`Lynx rejected a request to the ${appName} app.`, data);
  }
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

/**
 * Open a window on the app, with `values` as its saved values. In `--probe` mode `request` names
 * the check the page runs once it shows.
 */
function openWindow(values, request) {
  const window = new LynxWindow({
    width: settings.width,
    height: settings.height,
    title: DEFAULT_TITLE,
    show: false,
    windowless: probe,
  });

  window.once('--lynx-error', (...details) => {
    fail(`Lynx failed to load the ${appName} app.`, ...details);
  });

  window.once('ready-to-show', () => {
    if (request === undefined) {
      window.show();
    } else {
      send(window, request);
    }
  });

  serveNetwork(window);

  // The page's startup data (`src/page.ts`, `StartData`).
  const data = {
    storage: values,
    network: 'host',
    ...(server === undefined ? {} : { server }),
  };

  const bundle = fileURLToPath(new URL(`./dist/${appName}.bundle`, import.meta.url));
  // `npm run start` only opens the window; the bundles come from `npm run build`. Say so, rather
  // than leave Lynx's "File not found" as the only clue.
  if (!existsSync(bundle)) {
    fail(`The ${appName} app is not built (no dist/${appName}.bundle). Run \`npm --prefix experiments/universal-lynx run build\` first.`);
    return window;
  }
  if (!window.loadFile(bundle, { data })) {
    fail(`Lynx rejected the ${appName} bundle.`);
  }

  return window;
}

/** The next results the page sends (`<app>-probe`). */
function nextResults() {
  return new Promise((resolve) => {
    lynxBridge.once(`${appName}-probe`, resolve);
  });
}

/** A failed check: `details` are printed after the message, to see what was there instead. */
function mismatch(message, ...details) {
  return Object.assign(new Error(message), { details });
}

/** The menu bar as the checks compare it: each menu's label, and each item's label, shortcut and state. */
function menuBarNow() {
  return (Menu.getApplicationMenu()?.items ?? []).map((menu) => ({
    label: menu.label,
    items: (menu.submenu?.items ?? []).map((entry) => [entry.label, entry.accelerator ?? null, entry.enabled]),
  }));
}

/** The menu bar's item at `path`, menu labels then the item's: `['View', 'Visited']`. */
function menuItemAt(path) {
  let items = Menu.getApplicationMenu()?.items ?? [];
  let found;
  for (const label of path) {
    found = items.find((entry) => entry.label === label);
    if (found === undefined) {
      throw mismatch(`The ${appName} menu bar has no "${path.join(' > ')}".`, menuBarNow());
    }
    items = found.submenu?.items ?? [];
  }
  return found;
}

/**
 * Compare one start's results, window titles, menu bar and saved values with what they must be.
 * `stage` names the start in a failure's message.
 */
/**
 * Whether the boxes Lynx laid out match the expected ones to within a pixel. Lynx lays out in
 * fractions of a pixel, and a host may round them to its screen's pixels: on Windows a 130.5-pixel
 * segment comes back as 131. A box off by more than that is a different layout.
 */
function sameLayout(actual, expected) {
  if (typeof expected === 'number') {
    return typeof actual === 'number' && Math.abs(actual - expected) <= 1;
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && expected.every((item, index) => sameLayout(actual[index], item));
  }
  if (expected !== null && typeof expected === 'object') {
    const keys = Object.keys(expected);
    return actual !== null
      && typeof actual === 'object'
      && Object.keys(actual).length === keys.length
      && keys.every((key) => sameLayout(actual[key], expected[key]));
  }
  return actual === expected;
}

function compareStart(stage, expected, { results, titles, shownTitle, file }) {
  const lastTitle = expected.titles.at(-1) ?? DEFAULT_TITLE;
  const values = readSavedValues(file);

  if (!isDeepStrictEqual(results, expected.results)) {
    throw mismatch(`Unexpected ${appName} results${stage}.`, JSON.stringify(results, null, 2));
  }
  if (!isDeepStrictEqual(titles, expected.titles) || shownTitle !== lastTitle) {
    throw mismatch(`Unexpected ${appName} window titles${stage}.`, { titles, shownTitle });
  }
  if (expected.menus !== undefined && !isDeepStrictEqual(menuBarNow(), expected.menus)) {
    throw mismatch(`Unexpected ${appName} menu bar${stage}.`, JSON.stringify(menuBarNow(), null, 2));
  }
  if (expected.saved !== undefined && !isDeepStrictEqual(parsedValues(values), expected.saved)) {
    throw mismatch(`Unexpected ${appName} saved values${stage}.`, JSON.stringify(parsedValues(values), null, 2), `(in ${file})`);
  }
}

/**
 * The app's checks, in order. Each step waits for the page's results, then compares them.
 *
 * 1. The first start's `exercise` check: results, titles, menu bar and saved values.
 * 2. For an app with menus, clicks on items in the menu bar, each followed by the `read` check,
 *    and the items' states afterwards.
 * 3. For an app with layouts to check, the window at each width, and the `layout` check.
 * 4. For an app that saves values, a second start in a new window, from the saved file.
 *
 * - `titles`: every title the app has set, which this empties for the second start.
 * - `shownTitle`: the title of the window showing the app.
 * - `ask`: runs a check in the showing window, and gives its results.
 * - `resize`: gives the showing window a new width, and waits for Lynx to lay the page out again.
 * - `reopen`: opens the second window, and gives its `reopened` results.
 */
async function runChecks({ file, titles, shownTitle, ask, resize, reopen }) {
  const timeout = setTimeout(() => {
    fail(`Timed out waiting for the ${appName} results.`);
  }, 30_000);

  const { expected } = settings;

  const results = await nextResults();
  compareStart('', expected, { results, titles: [...titles], shownTitle: shownTitle(), file });
  const firstTitles = [...titles];

  for (const step of expected.menuClicks ?? []) {
    const label = step.click.join(' > ');
    menuItemAt(step.click).click();
    const read = await ask('read');
    if (!isDeepStrictEqual(read, step.read)) {
      throw mismatch(`Unexpected ${appName} app after clicking ${label}.`, JSON.stringify(read, null, 2));
    }
    for (const [path, enabled] of Object.entries(step.enabled ?? {})) {
      if (menuItemAt(path.split('/')).enabled !== enabled) {
        throw mismatch(`After clicking ${label}, ${path} should be ${enabled ? 'enabled' : 'disabled'}.`, menuBarNow());
      }
    }
  }

  for (const layout of expected.layouts ?? []) {
    await resize(layout.width);
    const boxes = await ask('layout');
    if (!sameLayout(boxes, layout.boxes)) {
      throw mismatch(`Unexpected ${appName} layout in a ${layout.width}-pixel window.`, JSON.stringify(boxes));
    }
  }

  if (expected.reopened !== undefined) {
    // The second start's titles are its own.
    titles.length = 0;
    const reopened = await reopen();

    compareStart(' after reopening', expected.reopened, { results: reopened, titles: [...titles], shownTitle: shownTitle(), file });
  }

  clearTimeout(timeout);
  console.log(`The ${appName} checks passed.`, { titles: firstTitles });
}
