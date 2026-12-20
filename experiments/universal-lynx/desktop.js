/**
 * The desktop host: one Lynxtron window showing one of the shared apps.
 *
 *     npm run start                        the todo app
 *     npm run start -- --app counter       the counter
 *     npm run smoke                        both apps' checks, in windowless windows
 *
 * The page's main thread runs the app. Its background thread forwards two kinds of message here
 * through Lynxtron's bridge (`src/page.ts`):
 *
 * - `window-title`: the title the app's `<head>` sets. The window shows it, or its default title
 *   when no `<head>` sets one.
 * - `<app>-probe`: the results of the app's checks, in `--probe` mode.
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */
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

app.whenReady().then(() => {
  const window = new LynxWindow({
    width: settings.width,
    height: settings.height,
    title: DEFAULT_TITLE,
    show: false,
    windowless: probe,
  });

  // Every title the app sets, in order, for the checks. The bridge delivers a null title as
  // undefined: both mean no <head> sets one, and the window shows its default.
  const titles = [];
  lynxBridge.on('window-title', ({ title }) => {
    titles.push(title ?? null);
    window.setTitle(title ?? DEFAULT_TITLE);
  });

  if (probe) {
    watchProbe(window, titles);
  }

  window.once('--lynx-error', (...details) => {
    fail(`Lynx failed to load the ${appName} app.`, ...details);
  });

  window.once('ready-to-show', () => {
    if (!probe) {
      window.show();
    } else if (!window.updateMetaData({ updateData: { exercise: true } })) {
      fail(`Lynx rejected the ${appName} checks.`);
    }
  });

  const bundle = fileURLToPath(new URL(`./dist/${appName}.bundle`, import.meta.url));
  if (!window.loadFile(bundle)) {
    fail(`Lynx rejected the ${appName} bundle.`);
  }
});

/** Compare the app's check results and window titles with what they must be, then exit. */
function watchProbe(window, titles) {
  const timeout = setTimeout(() => {
    fail(`Timed out waiting for the ${appName} results.`);
  }, 10_000);

  lynxBridge.once(`${appName}-probe`, (results) => {
    clearTimeout(timeout);
    const { expected } = settings;
    const shownTitle = window.getTitle();
    const lastTitle = expected.titles.at(-1) ?? DEFAULT_TITLE;

    if (!isDeepStrictEqual(results, expected.results)) {
      fail(`Unexpected ${appName} results.`, JSON.stringify(results, null, 2));
      return;
    }
    if (!isDeepStrictEqual(titles, expected.titles) || shownTitle !== lastTitle) {
      fail(`Unexpected ${appName} window titles.`, { titles, shownTitle });
      return;
    }

    console.log(`The ${appName} checks passed.`, { titles, shownTitle });
    app.quit();
  });
}
