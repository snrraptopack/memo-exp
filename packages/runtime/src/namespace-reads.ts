/**
 * Module namespaces reached by `import()`, and how to observe each.
 * Kept separate from `computation.ts` so apps without dynamic-import namespace tracking tree-shake it.
 */
const namespaces = new WeakMap<object, () => void>();

export function observeNamespace(namespace: object, observe: () => void): void {
  namespaces.set(namespace, observe);
}

/** Returns `value`. A `WeakMap` gives nothing for a key that is not an object. */
export function readNamespace<T>(value: T): T {
  namespaces.get(value as object)?.();
  return value;
}
