/**
 * An app that people install: the `main` of what `auwla desktop --release` packs (`src/desktop/desktop-project.ts`). It is
 * `desktop.js` without a command line. What it has to know is in `app.json` beside this folder, and the page is in `page/`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { app, dialog } from '@lynx-js/lynxtron';
import { loadPlugins } from '../apis/plugins/desktop.js';
import { hostApp } from './app-host.js';

/** The app's `title`, `name`, `server`, colors, and the size of its window. */
const settings = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
const bundle = fileURLToPath(new URL('../page/app.bundle', import.meta.url));

/** Nobody sees what an installed app prints. */
function fail(...message) {
  console.error(...message);
  dialog.showErrorBox(settings.title, message.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  app.exit(1);
}

app.on('window-all-closed', () => {
  app.quit();
});

let host;

// Opened a second time, it shows the window there is: two of them would write over each other's saved values.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const window = host?.showing();
    if (window !== undefined && !window.isDestroyed()) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.focus();
    }
  });
  app.whenReady().then(async () => {
    try {
      await loadPlugins(bundle);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      return;
    }
    host = hostApp({ ...settings, bundle, dataFolder: app.getPath('userData'), fail });
    host.open();
  });
} else {
  app.quit();
}
