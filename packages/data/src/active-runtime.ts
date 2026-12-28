/**
 * Ambient data-runtime selection (SSR request isolation).
 *
 * The default `$fetch`/`$read` exports are singleton-backed. Server
 * rendering activates a request-local data runtime for the duration of its
 * synchronous work; with no override active every export behaves exactly as
 * before.
 */

import { createStorage } from '@auwla/runtime';
import {
  createCoreDataRuntime,
  type CoreDataRuntime,
} from './runtime-core';

export interface LazyDataRuntime {
  get(): CoreDataRuntime;
}

const asyncLocalStorage = createStorage<CoreDataRuntime | LazyDataRuntime>('data');
let activeOverride: CoreDataRuntime | null = null;
let defaultDataRuntime: CoreDataRuntime | undefined;
let initializeRuntime: ((runtime: CoreDataRuntime) => void) | undefined;
/** True once any source provider was registered outside a server-request data runtime. */
let externalSourceRegistered = false;
const REQUEST_DATA = Symbol('auwla:request-data');

/** Mark a per-request data runtime whose existence is tracked on `KernelState.hasRequestData`. */
export function markRequestDataRuntime(runtime: object): void {
  (runtime as { [REQUEST_DATA]?: boolean })[REQUEST_DATA] = true;
}

/** Record a provider registered on `runtime`; non-request runtimes disable the zero-source fast path. */
export function noteProviderRegistration(runtime: object): void {
  if ((runtime as { [REQUEST_DATA]?: boolean })[REQUEST_DATA] !== true) {
    externalSourceRegistered = true;
  }
}

/**
 * O(1) zero-ALS check: whether any data source may exist outside the current request's
 * `KernelState.hasRequestData` flag (e.g. default browser runtime, override, or standalone runtime).
 */
export function hasExternalDataSources(): boolean {
  return externalSourceRegistered || defaultDataRuntime !== undefined || activeOverride !== null;
}

/** Optional delivery capability; does not eagerly construct the singleton. */
export function installActiveRuntimeInitializer(initialize: (runtime: CoreDataRuntime) => void): void {
  initializeRuntime = initialize;
}

function defaultRuntime(): CoreDataRuntime {
  defaultDataRuntime ??= createCoreDataRuntime();
  return defaultDataRuntime;
}

export function getActiveDataRuntime(): CoreDataRuntime {
  const slot = asyncLocalStorage.getStore();
  const runtime = (slot !== undefined ? ('get' in slot ? slot.get() : slot) : undefined)
    ?? activeOverride ?? defaultRuntime();
  initializeRuntime?.(runtime);
  return runtime;
}

export function runWithDataRuntime<T>(runtime: CoreDataRuntime, fn: () => T): T {
  return asyncLocalStorage.run(runtime, fn);
}

export function runWithLazyDataRuntime<T>(lazy: LazyDataRuntime, fn: () => T): T {
  return asyncLocalStorage.run(lazy, fn);
}

/** Activate a runtime; returns the previous active runtime for restoration. */
export function setActiveDataRuntime(
  runtime: CoreDataRuntime | null,
): CoreDataRuntime {
  const previous = getActiveDataRuntime();
  activeOverride = runtime;
  return previous;
}
