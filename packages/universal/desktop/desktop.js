/**
 * `auwla desktop`'s window, in Lynxtron's main process: one app's Lynx bundle in a desktop window.
 *
 *     lynxtron desktop/desktop.js --bundle dist/native/app.bundle --name my-app
 *                               [--server http://localhost:3000] [--data-dir <folder>]
 *                               [--window '{"title":"My App","width":480}'] [--report <file>]
 *
 * `--window` has what the app's `native.config.ts` says of its window (`src/desktop/window-settings.ts`), as JSON.
 *
 * The command line (`src/cli.ts`) builds the app and starts its server first, then runs this with
 * Lynxtron. The host's work, the window's title and menus, saved values and the network, is
 * `app-host.js`'s.
 */
import { app } from '@lynx-js/lynxtron';
import { loadPlugins } from '../apis/plugins/desktop.js';
import { hostApp } from './app-host.js';
import { openReport, reportMistakes, reportWindow } from './report.js';

/** The window's size when the command line gives none. */
const DEFAULT_SIZE = { width: 480, height: 720 };

function argumentAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** What happened in the window, for finding out why something went wrong (`report.js`). */
const report = openReport(argumentAfter('--report'));
reportMistakes(report);

function fail(...message) {
  console.error(...message);
  report(`Stopped: ${message.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`);
  app.exit(1);
}

const bundle = argumentAfter('--bundle');
if (bundle === undefined) {
  console.error('Usage: lynxtron desktop/desktop.js --bundle <file> [--name <name>] [--server <url>] [--data-dir <folder>]');
  process.exit(1);
}

app.on('window-all-closed', () => {
  app.quit();
});

app.whenReady().then(async () => {
  try {
    await loadPlugins(bundle);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  const host = hostApp({
    name: argumentAfter('--name') ?? 'app',
    bundle,
    server: argumentAfter('--server'),
    // Saved values stay with the app's own data, as a desktop app keeps them, unless given a folder.
    dataFolder: argumentAfter('--data-dir') ?? app.getPath('userData'),
    ...DEFAULT_SIZE,
    ...JSON.parse(argumentAfter('--window') ?? '{}'),
    fail,
    ...(argumentAfter('--report') === undefined ? {} : { report }),
  });
  reportWindow(host.open(), app, report);
});
