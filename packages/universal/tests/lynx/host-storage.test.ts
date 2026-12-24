import { afterEach, expect, it } from 'bun:test';
import { setStorageBackend, storage } from '@auwla/universal/storage';
import { hostStorage, savedValuesIn, type StorageChange } from '../../lynx/saved/host-storage';

afterEach(() => {
  setStorageBackend(null);
});

it('reads the values the host gave at startup, without asking the host', () => {
  const changes: StorageChange[] = [];
  setStorageBackend(hostStorage({ todos: '["Buy milk"]' }, (change) => changes.push(change)));

  expect(storage.get<string[]>('todos', [])).toEqual(['Buy milk']);
  expect(storage.get('theme', 'light')).toBe('light');
  expect(changes).toEqual([]);
});

it('reports each save and removal to the host, and reads its own writes at once', () => {
  const changes: StorageChange[] = [];
  setStorageBackend(hostStorage({}, (change) => changes.push(change)));

  storage.set('todos', ['Buy milk']);
  expect(storage.get<string[]>('todos', [])).toEqual(['Buy milk']);

  storage.remove('todos');
  expect(storage.has('todos')).toBe(false);

  expect(changes).toEqual([
    { key: 'todos', text: '["Buy milk"]' },
    { key: 'todos', text: null },
  ]);
});

it('reports nothing when a save changes nothing', () => {
  const changes: StorageChange[] = [];
  setStorageBackend(hostStorage({ todos: '["Buy milk"]' }, (change) => changes.push(change)));

  // An effect saving the list it just read, and removing a key never saved.
  storage.set('todos', ['Buy milk']);
  storage.remove('theme');

  expect(changes).toEqual([]);
});

it('copies the startup values, so a save leaves them as Lynx gave them', () => {
  const startup = Object.freeze({ todos: '[]' });
  setStorageBackend(hostStorage(startup, () => {}));

  storage.set('todos', ['Buy milk']);

  expect(startup).toEqual({ todos: '[]' });
});

it('finds the saved values in the startup data, and refuses ones that are not text', () => {
  expect(savedValuesIn({ storage: { todos: '[]' } })).toEqual({ todos: '[]' });
  // A host that saves nothing sends no storage.
  expect(savedValuesIn({})).toEqual({});

  expect(() => savedValuesIn({ storage: ['[]'] })).toThrow('not an object of saved values');
  expect(() => savedValuesIn({ storage: { todos: [] } })).toThrow('saved value for "todos" that is not text');
});
