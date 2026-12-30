/**
 * The small maps a node keeps, such as its attributes and its listeners.
 *
 * Most nodes have nothing in most of them, and a page has thousands of nodes. So one empty map stands in all of those,
 * and a node gets a map of its own with the first entry.
 */

/** The map of a node that has no entries, for all such nodes. Nothing is ever put in. */
export const NONE: ReadonlyMap<never, never> = new Map<never, never>();

/** `map` with this entry too, for the node to keep: a map of its own from its first entry on. */
export function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> {
  const own = map === NONE ? new Map<K, V>() : map as Map<K, V>;
  own.set(key, value);
  return own;
}

/** Take an entry out of a node's map. `NONE` has none to take. */
export function dropEntry<K, V>(map: ReadonlyMap<K, V>, key: K): void {
  (map as Map<K, V>).delete(key);
}
