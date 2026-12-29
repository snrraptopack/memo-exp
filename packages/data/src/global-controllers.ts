const GLOBAL_CONTROLLER_KEY = '__AUWLA_DATA_CONTROLLERS__';
const GLOBAL_KNOWN_SOURCES_KEY = '__AUWLA_DATA_KNOWN_SOURCES__';

export function getGlobalControllers(): WeakMap<object, unknown> {
  const g = globalThis as unknown as Record<string, unknown>;
  return (g[GLOBAL_CONTROLLER_KEY] ??= new WeakMap<object, unknown>()) as WeakMap<object, unknown>;
}

const knownSourceObjects: WeakSet<object> = (() => {
  const g = globalThis as unknown as Record<string, unknown>;
  return (g[GLOBAL_KNOWN_SOURCES_KEY] ??= new WeakSet<object>()) as WeakSet<object>;
})();

/** Register a resource handle, module source ref, form source, or WaitingSourceInputs marker for O(1) plain-object filtering. */
export function markKnownSourceObject(value: object): void {
  knownSourceObjects.add(value);
}

/** O(1), Proxy-safe check: false guarantees `value` is neither a source handle nor a WaitingSourceInputs marker. */
export function isKnownSourceObject(value: object): boolean {
  return knownSourceObjects.has(value);
}
