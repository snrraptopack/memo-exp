/**
 * Keyed equality tracking (`value === other`) for selecting one item out of large lists
 * without waking every row on change.
 *
 * Kept separate from `computation.ts` and registered lazily on first `trackEquals()` call
 * so apps without keyed equality comparisons never ship or check `keyedIndexes`.
 */
import {
  computationStore,
  dependFrame,
  installKeyedTrackHook,
  type Computation,
  type Dependency,
  type KeyedIndex,
  type Version,
} from './computation';

const keyedIndexes = new WeakMap<object, KeyedIndex>();
let installed = false;

function ensureInstalled(): void {
  if (installed) return;
  installed = true;
  installKeyedTrackHook({
    has(key) {
      return keyedIndexes.has(key);
    },
    collect(key, notifications) {
      const keyed = keyedIndexes.get(key);
      if (keyed === undefined) return;
      for (const computation of keyed.matched) notifications.add(computation);
      const matchedByValue = keyed.byValue.get(keyed.value());
      if (matchedByValue !== undefined) {
        for (const computation of matchedByValue) notifications.add(computation);
      }
    },
    subscribe(computation: Computation, key: object, dependency: Dependency) {
      const { value, equals } = dependency.keyed!;
      let index = keyedIndexes.get(key);
      if (index === undefined) keyedIndexes.set(key, index = { value, byValue: new Map(), matched: new Set() });
      let readers = index.byValue.get(equals);
      if (readers === undefined) index.byValue.set(equals, readers = new Set());
      readers.add(computation);
      if (dependency.seen === 1) index.matched.add(computation);
      return { index, equals };
    },
    unsubscribe(computation: Computation, entries) {
      for (const { index, equals } of entries) {
        const readers = index.byValue.get(equals);
        readers?.delete(computation);
        if (readers?.size === 0) index.byValue.delete(equals);
        index.matched.delete(computation);
      }
    },
  });
}

/**
 * `value === other`, where `value` was just read from `peek` (the binding behind
 * `key`). The running computation depends only on the result, so it is notified
 * only when the value becomes or stops being `other` (`KeyedIndex`). A second
 * comparison with another `other`, or a plain read, of the same key in one
 * computation falls back to a plain dependency on `version`.
 */
export function trackEquals(value: unknown, other: unknown, peek: () => unknown, version: Version, key: object): boolean {
  const result = value === other;
  const current = computationStore().current;
  if (current === null) return result;
  ensureInstalled();
  // A plain dependency on the key already covers this comparison (`dependFrame`),
  // so thousands of rows comparing one key allocate nothing after the merge.
  const existing = current.dependencies?.get(key);
  if (existing !== undefined && existing.keyed === undefined) return result;
  dependFrame(current, key, {
    read: () => (peek() === other ? 1 : 0),
    seen: result ? 1 : 0,
    keyed: { value: peek, equals: other, version },
  });
  return result;
}
