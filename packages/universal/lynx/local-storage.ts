/**
 * `localStorage` on a native page, for an app that uses the browser's own: over the same saved values as `storage`
 * (`src/storage.ts`), which outlive the app. What `storage` saves is under `auwla:` there, as in a browser.
 */
import type { StorageBackend } from '@auwla/universal/storage';
import { WEB_KEY_PREFIX } from '@auwla/universal/storage';
import { savedValues } from './host-storage';
import { SAVED_DATA_KEY } from './saved-data';

/** A key of `localStorage` that is not one of `storage`'s is kept under this, so the two never meet. */
const OWN_PREFIX = 'localStorage:';

/** Where the value of a browser's key is among the saved ones. */
function placeOf(key: string): string {
  return key.startsWith(WEB_KEY_PREFIX) ? key.slice(WEB_KEY_PREFIX.length) : OWN_PREFIX + key;
}

function keyAt(place: string): string {
  return place.startsWith(OWN_PREFIX) ? place.slice(OWN_PREFIX.length) : WEB_KEY_PREFIX + place;
}

/** The keys of the app's own values. */
function ownKeys(): string[] {
  return values().keys().filter((place) => place !== SAVED_DATA_KEY);
}

function values(): StorageBackend & { keys(): string[] } {
  const saved = savedValues();
  if (saved === undefined) {
    throw new Error('auwla: `localStorage` was used as a module loads, and a native app has its saved values a little later. Read it in a component or an $effect.');
  }
  return saved;
}

function install(): void {
  const localStorage = {
    get length() {
      return ownKeys().length;
    },
    key: (index: number) => ownKeys().map(keyAt)[index] ?? null,
    getItem: (key: string) => values().read(placeOf(String(key))),
    setItem: (key: string, text: string) => values().write(placeOf(String(key)), String(text)),
    removeItem: (key: string) => values().remove(placeOf(String(key))),
    clear: () => ownKeys().forEach((place) => values().remove(place)),
  };
  Object.assign(globalThis, { localStorage });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread runs none.
if (__MAIN_THREAD__) {
  install();
}
