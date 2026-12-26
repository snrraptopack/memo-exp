/**
 * `localStorage` on a native page: the browser's own, over the values that the host keeps in the app's file
 * (`host-storage.ts`), which outlive the app.
 */
import { savedValues, type HostStorage } from './host-storage';
import { SAVED_DATA_KEY } from './saved-data';

/** Each key is kept under this, so that none is ever one of Auwla's own. */
const PREFIX = 'localStorage:';

/** The store whose keys all have that. */
let moved: HostStorage | undefined;

function values(): HostStorage {
  const saved = savedValues();
  if (saved === undefined) {
    throw new Error('auwla: `localStorage` was used as a module loads, and a native app has its saved values a little later. Read it in a component or an $effect.');
  }
  if (saved !== moved) {
    moved = saved;
    moveOlder(saved);
  }
  return saved;
}

/** Take over what an app has saved with `@auwla/universal/storage`, which was here before and used no prefix. */
function moveOlder(saved: HostStorage): void {
  for (const key of saved.keys()) {
    if (!key.startsWith(PREFIX) && key !== SAVED_DATA_KEY) {
      if (saved.read(PREFIX + key) === null) {
        saved.write(PREFIX + key, saved.read(key)!);
      }
      saved.remove(key);
    }
  }
}

/** The app's keys. */
function keys(): string[] {
  return values().keys().flatMap((key) => (key.startsWith(PREFIX) ? [key.slice(PREFIX.length)] : []));
}

function install(): void {
  const localStorage = {
    get length() {
      return keys().length;
    },
    key: (index: number) => keys()[index] ?? null,
    getItem: (key: string) => values().read(PREFIX + String(key)),
    setItem: (key: string, text: string) => values().write(PREFIX + String(key), String(text)),
    removeItem: (key: string) => values().remove(PREFIX + String(key)),
    clear: () => keys().forEach((key) => values().remove(PREFIX + key)),
  };
  Object.assign(globalThis, { localStorage });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
