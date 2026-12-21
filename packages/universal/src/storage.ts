/**
 * `storage`: small saved values that outlive the app, read and written synchronously.
 *
 *     import { storage } from '@auwla/universal/storage';
 *
 *     let todos = storage.get<Todo[]>('todos', []);
 *
 *     $effect(() => {
 *       storage.set('todos', todos);
 *     });
 *
 * Values are saved as JSON text, so `get` gives back what `set` saved: objects, arrays, strings,
 * numbers, booleans and `null`. `set` refuses anything JSON would change or lose, such as a
 * `Date` or a `Map`, rather than saving something that comes back different.
 *
 * Where the text lives depends on the renderer, which installs a backend:
 *
 * - In a browser, the browser's `localStorage`, under keys starting with `auwla:`. This is the
 *   default, so a web app installs nothing.
 * - On a desktop host, a file the host keeps. The host reads the file before the page starts and
 *   gives the page its contents, so reads stay synchronous; writes go back to the host, which
 *   writes the file.
 *
 * Every read goes to the backend, so the whole store is meant for small data: settings, a list
 * of tasks. A browser limits `localStorage` to about 5 MB.
 */

/**
 * Where saved text lives. A renderer installs one with `setStorageBackend`; each method gets and
 * gives JSON text, never the value itself.
 */
export interface StorageBackend {
  /** The text saved under `key`, or `null` when nothing is. */
  read(key: string): string | null;
  /** Save `text` under `key`, replacing what was there. */
  write(key: string, text: string): void;
  /** Forget `key`. Removing a key that isn't saved does nothing. */
  remove(key: string): void;
}

/** The browser's keys start with this, so a page's other `localStorage` keys stay apart. */
export const WEB_KEY_PREFIX = 'auwla:';

/** The installed backend. `null` means the browser's `localStorage`, when there is one. */
let installed: StorageBackend | null = null;

/**
 * Install the renderer's backend. A desktop host calls this before the app mounts. `null` goes
 * back to the browser's `localStorage`.
 */
export function setStorageBackend(backend: StorageBackend | null): void {
  installed = backend;
}

export const storage = {
  /**
   * The value saved under `key`, or `fallback` when nothing is saved there.
   *
   * The type is the caller's claim: the saved text is parsed, not checked against `T`. A value
   * saved by an older version of the app comes back in its old shape.
   */
  get<T>(key: string, fallback: T): T {
    const text = currentBackend().read(key);
    if (text === null) {
      return fallback;
    }

    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new Error(`storage: the text saved under "${key}" is not JSON. Remove the key to start over.`, {
        cause: error,
      });
    }
  },

  /** Save `value` under `key`. Throws, saving nothing, for a value JSON can't keep as it is. */
  set(key: string, value: unknown): void {
    const problem = unsavable(value, key);
    if (problem !== null) {
      throw new TypeError(`storage: can't save ${problem}`);
    }

    currentBackend().write(key, JSON.stringify(value));
  },

  /** Forget `key`. Afterwards `get(key, fallback)` gives `fallback`. */
  remove(key: string): void {
    currentBackend().remove(key);
  },

  /** Whether something is saved under `key`. */
  has(key: string): boolean {
    return currentBackend().read(key) !== null;
  },
};

/** The installed backend, or the browser's `localStorage` when none is installed. */
function currentBackend(): StorageBackend {
  if (installed !== null) {
    return installed;
  }

  // A server render has no `localStorage`, and a native page has none until its host installs a
  // backend. Saying so here beats every read quietly giving the fallback.
  const browser = (globalThis as { localStorage?: Storage }).localStorage;
  if (browser === undefined) {
    throw new Error(
      'storage: nothing to save to here. A server render has no saved values, so read them in ' +
        'an $effect, which runs in the browser; a native page reads them once its host has ' +
        'installed a backend, inside a component.',
    );
  }

  return webBackend(browser);
}

/** The browser's `localStorage`, with every key prefixed by `WEB_KEY_PREFIX`. */
function webBackend(browser: Storage): StorageBackend {
  return {
    read(key) {
      return browser.getItem(WEB_KEY_PREFIX + key);
    },
    write(key, text) {
      browser.setItem(WEB_KEY_PREFIX + key, text);
    },
    remove(key) {
      browser.removeItem(WEB_KEY_PREFIX + key);
    },
  };
}

/**
 * Why `value` can't be saved as JSON, or `null` when it can. `path` names the value in the
 * message: `todos`, `todos[2]`, `todos[2].due`.
 *
 * JSON keeps `null`, booleans, finite numbers, strings, arrays and plain objects. Everything else
 * would come back different: a `Date` as a string, a `Map` as `{}`, `NaN` as `null`, a function
 * not at all.
 *
 * `inside` holds the arrays and objects that contain `value`. One that contains itself has no
 * JSON form.
 */
function unsavable(value: unknown, path: string, inside: Set<object> = new Set()): string | null {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return null;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : `${path}: ${value} is not a finite number`;
  }

  if (typeof value === 'object' && inside.has(value)) {
    return `${path}: it contains itself`;
  }

  if (Array.isArray(value)) {
    inside.add(value);
    for (let index = 0; index < value.length; index++) {
      // JSON writes a missing array item as `null`, so an `undefined` item would come back changed.
      if (value[index] === undefined) {
        return `${path}[${index}]: undefined in an array`;
      }

      const problem = unsavable(value[index], `${path}[${index}]`, inside);
      if (problem !== null) {
        return problem;
      }
    }

    // Done with this array: the same array may still appear again beside it, which JSON allows.
    inside.delete(value);
    return null;
  }

  if (typeof value === 'object' && isPlainObject(value)) {
    inside.add(value);
    for (const [name, property] of Object.entries(value)) {
      // JSON leaves out a property set to `undefined`. Reading it back gives `undefined` again,
      // so an optional field left unset is fine.
      if (property === undefined) {
        continue;
      }

      const problem = unsavable(property, `${path}.${name}`, inside);
      if (problem !== null) {
        return problem;
      }
    }

    inside.delete(value);
    return null;
  }

  return `${path}: ${describe(value)}`;
}

/** An object made by `{}` or `Object.create(null)`, not by a class. */
function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A short name for a value JSON can't keep, for the error message. */
function describe(value: unknown): string {
  if (value === undefined) {
    return 'undefined';
  }

  if (typeof value === 'object' && value !== null) {
    return `a ${value.constructor?.name ?? 'class instance'}`;
  }

  return `a ${typeof value}`;
}
