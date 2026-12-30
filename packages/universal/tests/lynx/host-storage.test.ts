import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { hostStorage, savedValuesIn, type StorageChange } from '../../lynx/saved/host-storage';

/** The page's `localStorage` over what the host has saved, and what the host was told since. */
function savedBefore(values: Readonly<Record<string, string>>): StorageChange[] {
  const changes: StorageChange[] = [];
  hostStorage(values, (change) => changes.push(change));
  return changes;
}

let before: PropertyDescriptor | undefined;
beforeEach(async () => {
  before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  stubGlobal('__MAIN_THREAD__', true);
  const fresh = `../../lynx/saved/local-storage.ts?${Math.random()}`;
  await import(fresh);
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  if (before !== undefined) {
    Object.defineProperty(globalThis, 'localStorage', before);
  }
  unstubAllGlobals();
});

it('reads the values the host gave at startup, without asking the host', () => {
  const changes = savedBefore({ 'localStorage:todos': '["Buy milk"]' });
  expect([localStorage.getItem('todos'), localStorage.getItem('theme')]).toEqual(['["Buy milk"]', null]);
  expect([localStorage.length, localStorage.key(0), localStorage.key(1)]).toEqual([1, 'todos', null]);
  expect(changes).toEqual([]);
});

it('reports each save and removal to the host, and reads its own writes at once', () => {
  const changes = savedBefore({});
  localStorage.setItem('count', 2 as never);
  expect(localStorage.getItem('count')).toBe('2');
  localStorage.removeItem('count');
  expect(localStorage.getItem('count')).toBeNull();
  expect(changes).toEqual([{ key: 'localStorage:count', text: '2' }, { key: 'localStorage:count', text: null }]);
});

it('reports nothing when a save changes nothing', () => {
  const changes = savedBefore({ 'localStorage:todos': '[]' });
  // An effect saving the list it just read, and removing a key never saved.
  localStorage.setItem('todos', '[]');
  localStorage.removeItem('theme');
  expect(changes).toEqual([]);
});

it('copies the startup values, so a save leaves them as Lynx gave them', () => {
  const startup = Object.freeze({ 'localStorage:todos': '[]' });
  savedBefore(startup);
  localStorage.setItem('todos', '["Buy milk"]');
  expect(startup).toEqual({ 'localStorage:todos': '[]' });
});

it('leaves what Auwla saves itself alone, also as all is cleared', () => {
  const changes = savedBefore({ 'auwla:saved-data': '{}', 'localStorage:a': '1', 'localStorage:auwla:saved-data': '2' });
  expect(localStorage.length).toBe(2);
  localStorage.clear();
  expect(localStorage.length).toBe(0);
  expect(changes.map(({ key }) => key)).toEqual(['localStorage:a', 'localStorage:auwla:saved-data']);
});

it('takes over what was saved without a prefix, but for a key that has a value', () => {
  const changes = savedBefore({ todos: '["Buy milk"]', theme: '"dark"', 'localStorage:theme': 'light', 'auwla:saved-data': '{}' });
  expect([localStorage.getItem('todos'), localStorage.getItem('theme'), localStorage.length]).toEqual(['["Buy milk"]', 'light', 2]);
  expect(changes).toEqual([
    { key: 'localStorage:todos', text: '["Buy milk"]' }, { key: 'todos', text: null }, { key: 'theme', text: null },
  ]);
});

it('finds the saved values in the startup data, and refuses ones that are not text', () => {
  expect(savedValuesIn({ storage: { todos: '[]' } })).toEqual({ todos: '[]' });
  // A host that saves nothing sends no storage.
  expect(savedValuesIn({})).toEqual({});

  expect(() => savedValuesIn({ storage: ['[]'] })).toThrow('not an object of saved values');
  expect(() => savedValuesIn({ storage: { todos: [] } })).toThrow('saved value for "todos" that is not text');
});
