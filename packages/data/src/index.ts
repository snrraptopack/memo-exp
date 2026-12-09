import {
  getActiveDataRuntime as activeDataRuntime,
  setActiveDataRuntime as setActiveRuntime,
  runWithDataRuntime as withActiveRuntime,
} from './active-runtime';
import type {
  DataRuntime,
  FetchOptions,
  ResolvedValue,
  TransparentFetchFunction,
} from './types';
import {
  Group,
  trackResolvedValue,
} from './transparent';
import { $forms, isFormSource, trackForm } from './forms';
import { trackSocketConnection, type SocketConnection, type SocketTracker } from './socket-tracker';
import { enableDataReads } from './read-resource';
import { exposeDataRuntime } from './client';
import { enableRequestEncoding } from './request-encoding';
import { installActiveDataRestoration } from './active-restoration';
import { reloadDataRuntimeSources } from './runtime-lifetime';
import { transparentFetchResult } from './transparent-actions';

installActiveDataRestoration();

export { createDataRuntime } from './client';
export const runWithDataRuntime: <T>(runtime: DataRuntime, fn: () => T) => T = withActiveRuntime;
export function getActiveDataRuntime(): DataRuntime {
  return exposeDataRuntime(activeDataRuntime());
}
export function setActiveDataRuntime(runtime: DataRuntime | null): DataRuntime {
  return exposeDataRuntime(setActiveRuntime(runtime));
}
// Delegating facades: server rendering swaps the active runtime per request,
// so the public bindings must never capture the singleton implementation.
export const $fetch = ((
  target: string | URL | null,
  options?: FetchOptions,
) => transparentFetchResult(enableRequestEncoding(activeDataRuntime()).$fetch(target, options))) as unknown as TransparentFetchFunction;
export const $read = <T>(
  promise: PromiseLike<T>,
  replay?: () => PromiseLike<T>,
): ResolvedValue<Awaited<T>> =>
  enableDataReads(activeDataRuntime()).$read(promise, replay) as unknown as ResolvedValue<Awaited<T>>;
export { $forms };
export type { SocketConnection, SocketTracker } from './socket-tracker';
export function $track(value: SocketConnection<never, unknown, unknown>): SocketTracker;
export function $track<T>(value: import('./forms').FormSource<T>): import('./forms').FormTracker<T>;
export function $track<T>(value: import('./transparent-module').ModuleSourceRef): import('./types').TrackedValue<T>;
export function $track<T>(value: import('./types').FetchResource<T>): import('./types').TrackedValue<T>;
export function $track<T>(value: ResolvedValue<T>): import('./types').TrackedValue<T>;
export function $track<T>(value: ResolvedValue<T> | import('./types').FetchResource<T> | import('./transparent-module').ModuleSourceRef | import('./forms').FormSource<T> | SocketConnection<never, unknown, unknown>): import('./types').TrackedValue<T, import('./errors').RequestError> | import('./forms').FormTracker<T> | SocketTracker {
  return isFormSource(value)
    ? trackForm(value)
    : trackSocketConnection(value) ?? trackResolvedValue(value as ResolvedValue<T>);
}
export { Group };
export function clearDataRuntime(): void {
  activeDataRuntime().clear();
}
/**
 * What else starts over with the data, such as `@auwla/router`'s page (`reloadPage`). Process-wide,
 * as the browser's route runtime is; a package registers by this same symbol.
 */
const DATA_RELOAD = Symbol.for('auwla.data-reload');
function dataReloadListeners(): Set<() => void> {
  const holder = globalThis as { [DATA_RELOAD]?: Set<() => void> };
  return holder[DATA_RELOAD] ??= new Set();
}

/**
 * Load every read on the page again, and forget cached data, as after signing in or out:
 * what was loaded belongs to the person signed in before. Each read on screen shows its
 * loading state until the new answer arrives, and the router prepares the page's `$routed`
 * data again.
 */
export function reloadData(): void {
  const runtime = activeDataRuntime();
  reloadDataRuntimeSources(runtime);
  for (const reload of [...dataReloadListeners()]) reload();
}
export { RequestError } from './errors';
export { UnresolvedDataReadError } from './transparent';

export type {
  AppCacheOptions,
  AsyncStatus,
  DataRuntime,
  DataRuntimeOptions,
  FetchCache,
  FetchBody,
  FetchFunction,
  FetchMethod,
  FetchOptions,
  FetchResource,
  FetchResourceCore,
  GroupProps,
  InferSchemaOutput,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  ErrorPolicyComponentProps,
  Query,
  QueryPrimitive,
  QueryValue,
  RequestKey,
  RequestKeyPart,
  ResolvedValue,
  SerializedDataState,
  SerializedSourceError,
  SerializedSourceRecord,
  SerializedSourceSnapshot,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
  TrackedValue,
  TransparentFetchFunction,
  ValidatedFetchOptions,
} from './types';
export type { RequestErrorKind, RequestErrorOptions } from './errors';
export type { FormError, FormSource, FormTracker, SchemaFormOptions, ServerFormSource, ServerFunctionErrors } from './forms';
