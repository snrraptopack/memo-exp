/**
 * What `localStorage` has on a native page: the saved values the host read from its file, kept in memory.
 *
 * The page can't read the file itself, and a question to the host would answer only later. So the
 * host reads the file before it loads the page and gives the page its contents with the page's
 * startup data (`desktop/app-host.js`). Reads come from memory, so `getItem` answers at once, as it
 * does in a browser. Each write changes memory at once and reports the change to the host, which
 * writes the file.
 *
 * https://lynxjs.org/lynxtron/learn/communication-between-node-and-lynx
 */

/** The saved values, as the host gives them to the page: each key's text. */
export type SavedValues = Readonly<Record<string, string>>;

/**
 * One change for the host to write: `text` saved under `key`, or `key` removed when `text` is
 * `null`.
 */
export interface StorageChange {
  readonly key: string;
  readonly text: string | null;
}

/** The saved values. */
export interface HostStorage {
  keys(): string[];
  /** The text saved under `key`, or `null` when nothing is. */
  read(key: string): string | null;
  /** Save `text` under `key`, replacing what was there. */
  write(key: string, text: string): void;
  /** Forget `key`. Removing a key that isn't saved does nothing. */
  remove(key: string): void;
}

let installed: HostStorage | undefined;

/** Keep `saved` for the page, and report each change through `report`. */
export function hostStorage(saved: SavedValues, report: (change: StorageChange) => void): HostStorage {
  // A copy: the startup data belongs to Lynx and is read-only.
  const values = new Map(Object.entries(saved));

  installed = {
    keys: () => [...values.keys()],

    read(key) {
      return values.get(key) ?? null;
    },

    write(key, text) {
      // An effect may save the same list again; there is nothing for the host to write.
      if (values.get(key) === text) {
        return;
      }

      values.set(key, text);
      report({ key, text });
    },

    remove(key) {
      if (!values.has(key)) {
        return;
      }

      values.delete(key);
      report({ key, text: null });
    },
  };
  return installed;
}

/** The page's saved values, once the page has started (`local-storage.ts`). */
export function savedValues(): HostStorage | undefined {
  return installed;
}

/**
 * The saved values in a page's startup data, checked: the host sends `{ storage: { key: text } }`.
 * Anything else means the host and page disagree, which is a bug to see rather than an empty
 * store.
 */
export function savedValuesIn(data: Readonly<Record<string, unknown>>): SavedValues {
  const storage = data.storage;
  if (storage === undefined) {
    // A host that saves nothing, such as a plain preview, starts every app empty.
    return {};
  }

  if (typeof storage !== 'object' || storage === null || Array.isArray(storage)) {
    throw new TypeError('The host sent storage that is not an object of saved values.');
  }

  for (const [key, text] of Object.entries(storage)) {
    if (typeof text !== 'string') {
      throw new TypeError(`The host sent a saved value for "${key}" that is not text.`);
    }
  }

  return storage as SavedValues;
}
