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
  /** Return the already-materialized runtime without creating one, or null if untouched. */
  peek?(): CoreDataRuntime | null;
}

const asyncLocalStorage = createStorage<CoreDataRuntime | LazyDataRuntime>('data');
let activeOverride: CoreDataRuntime | null = null;
let defaultDataRuntime: CoreDataRuntime | undefined;
let initializeRuntime: ((runtime: CoreDataRuntime) => void) | undefined;
/** True once any source provider was registered outside a lazy SSR request scope. */
let externalSourceRegistered = false;
/** Count of live runtimes that currently have at least one registered data provider. */
let activeProviderRuntimes = 0;

/** Record a provider registered on a runtime outside a lazy request scope. */
export function noteProviderRegistration(): void {
  const slot = asyncLocalStorage.getStore();
  if (slot === undefined || !('peek' in slot)) {
    externalSourceRegistered = true;
  }
}

export function noteActiveProviderRuntime(): void {
  activeProviderRuntimes++;
}

export function releaseActiveProviderRuntime(): void {
  if (activeProviderRuntimes > 0) activeProviderRuntimes--;
}

/**
 * Whether any data source can possibly exist in the current execution scope.
 * False on SSR requests before the first `$fetch`/`$read`/`$live` touches `dataLazy`,
 * provided no module-level or external-runtime source has been registered.
 */
export function hasActiveDataSources(): boolean {
  if (externalSourceRegistered || defaultDataRuntime !== undefined || activeOverride !== null) {
    return true;
  }
  if (activeProviderRuntimes === 0) return false;
  const slot = asyncLocalStorage.getStore();
  if (slot === undefined) return false;
  if ('peek' in slot && slot.peek !== undefined) {
    return slot.peek() !== null;
  }
  return true;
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
