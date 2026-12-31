import { makeStore } from '@auwla/runtime';

const GLOBAL_CONTROLLER_KEY = '__AUWLA_DATA_CONTROLLERS__';
const GLOBAL_KNOWN_SOURCES_KEY = '__AUWLA_DATA_KNOWN_SOURCES__';

export function getGlobalControllers(): WeakMap<object, unknown> {
  const g = globalThis as unknown as Record<string, unknown>;
  return (g[GLOBAL_CONTROLLER_KEY] ??= makeStore(() => new WeakMap<object, unknown>())) as WeakMap<object, unknown>;
}

/**
 * Every resource handle, module source ref, form source and `WaitingSourceInputs` marker. What is not in it is plain data,
 * and asking runs no trap of a proxy. Each value that a guarded expression reads is asked for here, with no function of ours
 * around the question: an interpreter pays for each call (`whenSourceInputs`).
 */
export const knownSourceObjects: WeakSet<object> = (() => {
  const g = globalThis as unknown as Record<string, unknown>;
  return (g[GLOBAL_KNOWN_SOURCES_KEY] ??= new WeakSet<object>()) as WeakSet<object>;
})();

export function markKnownSourceObject(value: object): void {
  knownSourceObjects.add(value);
}

/**
 * Whether a value can be a request at all, as far as this process has seen. `module`: a module has one of its own
 * (`describeModuleSource`). `external`: one may exist outside a server request's data runtime (`active-runtime.ts`), whose
 * own are told by `KernelState.hasRequestData`.
 */
export const sourceOrigins = { module: false, external: false };
