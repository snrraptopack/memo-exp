/**
 * The desktop host: one Lynxtron window showing one of the shared apps.
 *
 *     npm run start                        the todo app
 *     npm run start -- --app counter       the counter
 *     npm run start -- --data-dir <folder> keep saved values in <folder>
 *     npm run smoke                        both apps' checks, in windowless windows
 *
 * The page's main thread runs the app. Its background thread forwards three kinds of message here
 * through Lynxtron's bridge (`src/page.ts`):
 *
 * - `window-title`: the title the app's `<head>` sets. The window shows it, or its default title
 *   when no `<head>` sets one.
 * - `storage-change`: a value the app saved or removed with `storage`. The host writes it to the
 *   app's file, `<app>.storage.json` in the app's data folder.
 * - `<app>-probe`: the results of the app's checks, in `--probe` mode.
 *
 * The host reads the app's file before it loads the page and passes the saved values in the
 * page's startup data, so the page reads them without waiting (`src/host-storage.ts`).
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { app, lynxBridge, LynxWindow } from '@lynx-js/lynxtron';

const probe = process.argv.includes('--probe');
const appName = argumentAfter('--app') ?? 'todo';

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

  // The window showing the app. The checks open a second one; the titles go to whichever shows.
  let showing;

  // Every title the app sets, in order, for the checks. The bridge delivers a null title as
  // undefined: both mean no <head> sets one, and the window shows its default.
  const titles = [];
  lynxBridge.on('window-title', ({ title }) => {
    titles.push(title ?? null);
    showing.setTitle(title ?? DEFAULT_TITLE);
  });

  showing = openWindow(values, probe ? { exercise: true } : undefined);

  if (probe) {
    watchProbe({
      file,
      // Passing checks leave nothing behind. A failing run keeps the file to look at.
      passed: () => {
        if (temporary) {
          rmSync(folder, { recursive: true, force: true });
        }
        app.quit();
      },
      titles,
      shownTitle: () => showing.getTitle(),
      // The second start reads the file again, as a real restart would, rather than reusing
      // the values this host holds.
      reopen: () => {
        showing = openWindow(readSavedValues(file), { reopened: true });
      },
    });
  }
});

/**
 * Open a window on the app, with `values` as its saved values. In `--probe` mode `request` names
 * the checks the page runs once it shows.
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
    } else if (!window.updateMetaData({ updateData: request })) {
      fail(`Lynx rejected the ${appName} checks.`);
    }
  });

  const bundle = fileURLToPath(new URL(`./dist/${appName}.bundle`, import.meta.url));
  if (!window.loadFile(bundle, { data: { storage: values } })) {
    fail(`Lynx rejected the ${appName} bundle.`);
  }

  return window;
}

/**
 * Compare one start's check results, window titles and saved values with what they must be.
 * Returns whether they match; on a mismatch the host has already failed.
 */
function matches(stage, expected, { results, titles, shownTitle, values, file }) {
  const lastTitle = expected.titles.at(-1) ?? DEFAULT_TITLE;

  if (!isDeepStrictEqual(results, expected.results)) {
    fail(`Unexpected ${appName} results${stage}.`, JSON.stringify(results, null, 2));
    return false;
  }
  if (!isDeepStrictEqual(titles, expected.titles) || shownTitle !== lastTitle) {
    fail(`Unexpected ${appName} window titles${stage}.`, { titles, shownTitle });
    return false;
  }
  if (expected.saved !== undefined && !isDeepStrictEqual(parsedValues(values), expected.saved)) {
    fail(`Unexpected ${appName} saved values${stage}.`, JSON.stringify(parsedValues(values), null, 2), `(in ${file})`);
    return false;
  }

  return true;
}

/**
 * Check the app's results, then, for an app that saves values, start it again in a new window and
 * check that second start too.
 *
 * - `passed`: called once every check has passed.
 * - `titles`: every title the app has set, which this empties for the second start.
 * - `shownTitle`: the title of the window showing the app.
 * - `reopen`: opens the second window.
 */
function watchProbe({ file, passed, titles, shownTitle, reopen }) {
  const timeout = setTimeout(() => {
    fail(`Timed out waiting for the ${appName} results.`);
  }, 20_000);

  const { expected } = settings;

  lynxBridge.once(`${appName}-probe`, (results) => {
    const first = { results, titles: [...titles], shownTitle: shownTitle(), values: readSavedValues(file), file };
    if (!matches('', expected, first)) {
      return;
    }

    if (expected.reopened === undefined) {
      clearTimeout(timeout);
      console.log(`The ${appName} checks passed.`, { titles: first.titles, shownTitle: first.shownTitle });
      passed();
      return;
    }

    // The second start's titles are its own.
    titles.length = 0;
    lynxBridge.once(`${appName}-probe`, (reopenedResults) => {
      clearTimeout(timeout);
      const second = {
        results: reopenedResults,
        titles: [...titles],
        shownTitle: shownTitle(),
        values: readSavedValues(file),
        file,
      };
      if (!matches(' after reopening', expected.reopened, second)) {
        return;
      }

      console.log(`The ${appName} checks passed, before and after reopening.`, {
        titles: first.titles,
        reopenedTitles: second.titles,
      });
      passed();
    });

    reopen();
  });
}
