import { afterEach, describe, expect, it } from 'bun:test';
import { setStorageBackend, storage, WEB_KEY_PREFIX, type StorageBackend } from '../src/storage';

/** A backend over a plain map, standing in for a desktop host's file. */
function mapBackend(): { readonly backend: StorageBackend; readonly saved: Map<string, string> } {
  const saved = new Map<string, string>();
  const backend: StorageBackend = {
    read: (key) => saved.get(key) ?? null,
    write: (key, text) => {
      saved.set(key, text);
    },
    remove: (key) => {
      saved.delete(key);
    },
  };

  return { backend, saved };
}

/** The part of the browser's `localStorage` the web backend uses, over a plain map. */
function fakeLocalStorage(): { readonly saved: Map<string, string>; readonly api: Partial<Storage> } {
  const saved = new Map<string, string>();
  const api: Partial<Storage> = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => {
      saved.set(key, value);
    },
    removeItem: (key) => {
      saved.delete(key);
    },
  };

  return { saved, api };
}

afterEach(() => {
  setStorageBackend(null);
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('with an installed backend', () => {
  it('gives back what was saved, and the fallback for a key never saved', () => {
    const { backend, saved } = mapBackend();
    setStorageBackend(backend);

    expect(storage.get('todos', [])).toEqual([]);
    expect(storage.has('todos')).toBe(false);

    const todos = [{ id: 1, title: 'Buy milk', done: false, note: null }];
    storage.set('todos', todos);

    // The backend holds JSON text, and `get` parses it into an equal, separate value.
    expect(saved.get('todos')).toBe(JSON.stringify(todos));
    expect(storage.get('todos', [])).toEqual(todos);
    expect(storage.get('todos', [])).not.toBe(todos);
    expect(storage.has('todos')).toBe(true);
  });

  it('forgets a removed key', () => {
    const { backend } = mapBackend();
    setStorageBackend(backend);

    storage.set('theme', 'dark');
    storage.remove('theme');

    expect(storage.has('theme')).toBe(false);
    expect(storage.get('theme', 'light')).toBe('light');
  });

  it('saves falsy values as values, not as missing keys', () => {
    const { backend } = mapBackend();
    setStorageBackend(backend);

    storage.set('count', 0);
    storage.set('enabled', false);
    storage.set('name', '');
    storage.set('nothing', null);

    expect(storage.get('count', 5)).toBe(0);
    expect(storage.get('enabled', true)).toBe(false);
    expect(storage.get('name', 'guest')).toBe('');
    expect(storage.get<string | null>('nothing', 'x')).toBeNull();
  });

  it('leaves out an optional property set to undefined', () => {
    const { backend } = mapBackend();
    setStorageBackend(backend);

    storage.set('todo', { title: 'Buy milk', due: undefined });

    expect(storage.get('todo', {})).toEqual({ title: 'Buy milk' });
  });

  it('refuses values JSON would change, naming where they are, and saves nothing', () => {
    const { backend, saved } = mapBackend();
    setStorageBackend(backend);

    const refusals: [unknown, string][] = [
      [undefined, 'value: undefined'],
      [Number.NaN, 'value: NaN is not a finite number'],
      [() => {}, 'value: a function'],
      [10n, 'value: a bigint'],
      [new Date(0), 'value: a Date'],
      [new Map(), 'value: a Map'],
      [[1, undefined], 'value[1]: undefined in an array'],
      [{ todos: [{ due: new Date(0) }] }, 'value.todos[0].due: a Date'],
    ];

    for (const [value, message] of refusals) {
      expect(() => storage.set('value', value)).toThrow(`storage: can't save ${message}`);
    }

    expect(saved.size).toBe(0);
  });

  it('refuses a value that contains itself, but allows the same value twice side by side', () => {
    const { backend } = mapBackend();
    setStorageBackend(backend);

    const looped: { self?: unknown } = {};
    looped.self = looped;
    expect(() => storage.set('looped', looped)).toThrow("storage: can't save looped.self: it contains itself");

    const shared = { title: 'Buy milk' };
    storage.set('pair', [shared, shared]);
    expect(storage.get('pair', [])).toEqual([shared, shared]);
  });

  it('says which key holds text that is not JSON', () => {
    const { backend, saved } = mapBackend();
    setStorageBackend(backend);
    saved.set('broken', '{not json');

    expect(() => storage.get('broken', null)).toThrow('storage: the text saved under "broken" is not JSON');
  });
});

describe('without an installed backend', () => {
  it("uses the browser's localStorage, under prefixed keys", () => {
    const browser = fakeLocalStorage();
    (globalThis as { localStorage?: unknown }).localStorage = browser.api;

    storage.set('todos', ['Buy milk']);

    expect(browser.saved.get(`${WEB_KEY_PREFIX}todos`)).toBe('["Buy milk"]');
    expect(browser.saved.has('todos')).toBe(false);
    expect(storage.get('todos', [])).toEqual(['Buy milk']);

    storage.remove('todos');
    expect(browser.saved.size).toBe(0);
  });

  it('says there is nothing to save to when there is no localStorage either', () => {
    expect(() => storage.get('todos', [])).toThrow('storage: nothing to save to here');
  });
});
