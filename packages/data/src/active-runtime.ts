/**
 * Ambient data-runtime selection (SSR request isolation).
 *
 * The default `$fetch`/`$read` exports are singleton-backed. Server
 * rendering activates a request-local data runtime for the duration of its
 * synchronous work; with no override active every export behaves exactly as
 * before.
 */

import { createStorage, currentBuildFrame, getActiveApplicationRuntime } from '@auwla/runtime';
import { sourceOrigins } from './global-controllers';
import {
  createCoreDataRuntime,
  type CoreDataRuntime,
} from './runtime-core';

export interface LazyDataRuntime {
  get(): CoreDataRuntime;
}

const asyncLocalStorage = createStorage<CoreDataRuntime | LazyDataRuntime>('data');
let activeOverride: CoreDataRuntime | null = null;
let syncDataSlot: CoreDataRuntime | LazyDataRuntime | null = null;
let defaultDataRuntime: CoreDataRuntime | undefined;
let initializeRuntime: ((runtime: CoreDataRuntime) => void) | undefined;
/** True once any source provider was registered outside a server-request data runtime, or such a form made (`noteForm`). */
let externalSourceRegistered = false;
let creatingRequestDataRuntime = 0;
const REQUEST_DATA = Symbol('auwla:request-data');

/** Mark a per-request data runtime whose existence is tracked on `KernelState.hasRequestData`. */
export function markRequestDataRuntime(runtime: object): void {
  (runtime as { [REQUEST_DATA]?: boolean })[REQUEST_DATA] = true;
}

/** Construct a per-request data runtime without flipping `externalSourceRegistered`. */
export function createRequestScopedDataRuntime<T extends object>(create: () => T): T {
  creatingRequestDataRuntime++;
  try {
    const runtime = create();
    markRequestDataRuntime(runtime);
    return runtime;
  } finally {
    creatingRequestDataRuntime--;
  }
}

/** Record a provider registered on `runtime`; non-request runtimes disable the zero-source fast path. */
export function noteProviderRegistration(runtime: object): void {
  if (creatingRequestDataRuntime === 0 && (runtime as { [REQUEST_DATA]?: boolean })[REQUEST_DATA] !== true) {
    externalSourceRegistered = true;
    noteOrigins();
  }
}

/**
 * Record a form, which no data runtime makes. One that a component makes while a server renders it is over with that
 * request. Any other may outlive the pages that read it, such as a module's, and they have to let go of it.
 */
export function noteForm(): void {
  if (currentBuildFrame() !== null && getActiveApplicationRuntime().state.environment.mode.startsWith('server')) return;
  externalSourceRegistered = true;
  noteOrigins();
}

/** A source may exist outside a request: in the browser's own data runtime, an override's or a standalone one's. */
function noteOrigins(): void {
  sourceOrigins.external = externalSourceRegistered || defaultDataRuntime !== undefined || activeOverride !== null;
}

/** Optional delivery capability; does not eagerly construct the singleton. */
export function installActiveRuntimeInitializer(initialize: (runtime: CoreDataRuntime) => void): void {
  initializeRuntime = initialize;
}

function defaultRuntime(): CoreDataRuntime {
  if (defaultDataRuntime === undefined) {
    defaultDataRuntime = createCoreDataRuntime();
    noteOrigins();
  }
  return defaultDataRuntime;
}

export function getActiveDataRuntime(): CoreDataRuntime {
  const slot = syncDataSlot ?? asyncLocalStorage.getStore();
  const runtime = (slot !== undefined ? ('get' in slot ? slot.get() : slot) : undefined)
    ?? activeOverride ?? defaultRuntime();
  initializeRuntime?.(runtime);
  return runtime;
}

export function runWithDataRuntime<T>(runtime: CoreDataRuntime, fn: () => T): T {
  const previous = syncDataSlot;
  syncDataSlot = null;
  try {
    return asyncLocalStorage.run(runtime, fn);
  } finally {
    syncDataSlot = previous;
  }
}

export function runWithLazyDataRuntime<T>(lazy: LazyDataRuntime, fn: () => T): T {
  const previous = syncDataSlot;
  syncDataSlot = null;
  try {
    return asyncLocalStorage.run(lazy, fn);
  } finally {
    syncDataSlot = previous;
  }
}

/**
 * Synchronous pin for a request's lazy data runtime during non-awaiting work.
 * Avoids `AsyncLocalStorage.getStore()` on every `$read`/`$fetch` call while
 * `runWithDataRuntime` / `runWithLazyDataRuntime` still supersede it when nested.
 */
export function runSyncWithLazyDataRuntime<T>(lazy: LazyDataRuntime, fn: () => T): T {
  const previous = syncDataSlot;
  syncDataSlot = lazy;
  try {
    return fn();
  } finally {
    syncDataSlot = previous;
  }
}

/** Activate a runtime; returns the previous active runtime for restoration. */
export function setActiveDataRuntime(
  runtime: CoreDataRuntime | null,
): CoreDataRuntime {
  const previous = getActiveDataRuntime();
  activeOverride = runtime;
  noteOrigins();
  return previous;
}
