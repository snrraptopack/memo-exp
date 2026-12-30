import { RequestError } from './errors';
import { writeFetchResource } from './resource-writes';
import { formAdapter, moduleSourceAdapter, readAdapter } from './resource-adapters';
import {
  getActiveApplicationRuntime,
  getExtensionStore,
  mutatedSince,
  mutationTime,
  publishVersions,
  runSyncInApplicationRuntime,
  runWithApplicationRuntime,
  tracking,
  trackRead,
  type Fields,
} from '@auwla/runtime';
import { getActiveDataRuntime } from './active-runtime';
import { knownSourceObjects, sourceOrigins } from './global-controllers';
import { registerDataRuntimeDisposer } from './runtime-lifetime';
import {
  disposeFetchResource,
  fetchResourceOperationId,
  fetchResourceSnapshot,
  fetchResourcePayloadSnapshot,
  fetchResourceIsFiniteStream,
  fetchResourceIsLive,
  fetchResourceWritten,
  isExplicitResource,
  isFetchResource,
  retryFetchResourceIfLive,
  rebindFetchResourceFrom,
  subscribeFetchResource,
  tryFetchResourcePayloadSnapshot,
} from './resource';
import type {
  FetchResource,
  GroupProps,
  ResolvedValue,
  ResourceListener,
  ResourceSnapshot,
  TrackedValue,
} from './types';
import type { ModuleSourceRef } from './transparent-module';

/**
 * Raised when imperative code reads a transparent value before first commit. `sources` are the
 * values it read, so a computation that reached them by a path the compiler could not name waits
 * for them (`sourcesNotReady`, `whenSourceInputs`).
 */
export class UnresolvedDataReadError extends globalThis.Error {
  override readonly name = 'UnresolvedDataReadError';

  constructor(
    readonly binding?: string,
    readonly site?: string,
    readonly sources: readonly ResolvedValue<unknown>[] = [],
  ) {
    const location = binding === undefined
      ? ''
      : ` '${binding}'${site === undefined ? '' : ` at ${site}`}`;
    super(`Transparent data value${location} was read before it committed`);
  }
}

function compileOnly(name: string): never {
  throw new globalThis.Error(
    `[auwla/data] <${name}> is compile-time syntax and cannot execute without the Auwla compiler`,
  );
}

/** Compile-time local data presentation policy. */
export function Group(_props: GroupProps): never {
  return compileOnly('Group');
}

/**
 * The compiler keeps a FetchResource (or, for module sources, materializes a
 * per-runtime instance from the source's lazy description) behind authored
 * ResolvedValue<T> bindings. These casts are centralized here so no payload
 * object is decorated and no payload identity lookup is required.
 */
function resolveTarget<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
): FetchResource<T> {
  if (moduleSourceAdapter !== null && moduleSourceAdapter.isModuleSourceRef(value)) {
    return moduleSourceAdapter.resolveModuleSource(value) as unknown as FetchResource<T>;
  }
  return value as unknown as FetchResource<T>;
}

function source<T>(value: ResolvedValue<T> | ModuleSourceRef): FetchResource<T> {
  return resolveTarget(value);
}

/**
 * A component prop planned as a source can also receive plain data from
 * another caller (`<Author article={source} />` and `<Author article={row} />`).
 * Plain data is already committed: it reads as itself and never changes here.
 */
export function isResolvedSource(value: unknown): boolean {
  // Every read that may be a source is asked this, and most values are text and numbers.
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
  if (!knownSourceObjects.has(value)) return false;
  return (moduleSourceAdapter !== null && moduleSourceAdapter.isModuleSourceRef(value))
    || (isFetchResource(value) && !isExplicitResource(value));
}

const isSource = isResolvedSource;

interface SourceReadDependency {
  /** Any transition: what `$track(source)` readers see. */
  readonly status: SourceVersion;
  /** Other data, an error, or readiness: what a guard asks about. A write inside the data is none of those. */
  readonly ready: SourceVersion;
  /** A transition payload readers can see: data, error, readiness or a write. */
  readonly payload: SourceVersion;
  /** The same for readers that name the fields they read. Each set of fields is one constant of the compiled code. */
  readonly byFields: Map<Fields, FieldsVersion>;
  disconnect(): void;
}

/** What a computation that read the source follows. */
interface SourceVersion {
  count: number;
  readonly key: object;
  readonly current: () => number;
}

interface FieldsVersion extends SourceVersion {
  /** Until when the edits below these fields are counted (`mutationTime`). */
  time: number;
}

function sourceVersion(): SourceVersion {
  const version: SourceVersion = { count: 0, key: {}, current: () => version.count };
  return version;
}

/**
 * `$track` getters read the status, and a guard whether the data is there; everything else reads the payload, or only
 * some fields of it (`compiler/src/optimize/read-fields.ts`).
 */
type SourceRead = 'status' | 'ready' | 'payload' | Fields;

interface SourceView {
  readonly data: unknown;
  readonly error: unknown;
  readonly status: string;
  /** Another value after a write to the data in place (`fetchResourceWritten`). */
  readonly written: unknown;
  /** Whether the request is still to give its value, or another one. */
  readonly waits: boolean;
}

function viewFromSnapshot(resource: FetchResource<unknown>, snapshot: ResourceSnapshot<unknown>): SourceView {
  return {
    data: snapshot.data,
    error: snapshot.error,
    status: snapshot.status,
    written: fetchResourceWritten(resource),
    waits: snapshotWaits(snapshot),
  };
}

function sourceView(resource: FetchResource<unknown>): SourceView {
  return viewFromSnapshot(resource, fetchResourcePayloadSnapshot(resource));
}

/**
 * A status-only transition changes the request's progress (a refresh starting, a stream opening) or nothing at all (a
 * stream that says again that it is open), and nothing a payload reader sees. A write to the payload in place leaves
 * the same object, and says so itself (`written`).
 */
function statusOnly(before: SourceView, after: SourceView): boolean {
  return sameAnswer(before, after) && before.written === after.written;
}

/** Whether the data is the same object, which may have been written to, and is as ready as it was. */
function sameAnswer(before: SourceView, after: SourceView): boolean {
  return Object.is(before.data, after.data) && before.error === after.error
    && (before.status === 'success') === (after.status === 'success');
}

/**
 * Set while a source is told of an edit the program made (`notifyResolvedValueMutation`): the runtime noted which object
 * it changed, and which field. Of any other write only the source knows.
 */
let tellingOfEdit = false;

/** Whether a reader of `fields` alone sees this transition. */
function seenInFields(before: SourceView, after: SourceView, fields: Fields, time: number): boolean {
  // With no edit noted since, this one is not known either.
  if (!tellingOfEdit || !sameAnswer(before, after) || mutationTime() === time) return true;
  return mutatedSince(after.data, time, fields);
}

/** Whether a request is still to give its value, or another one. */
function snapshotWaits(snapshot: ResourceSnapshot<unknown>): boolean {
  return snapshot.pending || snapshot.refreshing || snapshot.streaming === true || snapshot.status === 'idle';
}

/** Whether a request still moves, asked without following it. */
export function sourceWaits(value: ResolvedValue<unknown>): boolean {
  return snapshotWaits(fetchResourcePayloadSnapshot(source(value)));
}

/** Source transitions participate in the existing computation collector. */
function trackSourceRead(value: unknown, read: SourceRead): void {
  if (!isSource(value)) {
    return;
  }

  trackResourceRead(source(value as ResolvedValue<unknown>), read);
}

/**
 * A resource the author holds (`runtime.$fetch(url)`, `markExplicitResource`) is read as itself:
 * `.data`, `.status` and `.pending` are its own getters. A computation reading through it follows
 * its status, which every transition moves, so a later `.data` or `.status` read is current
 * (`wiki/compiler/sources.md`, "A resource the author holds").
 */
export function trackExplicitResourceRead(value: unknown): void {
  if (isExplicitResource(value) && isFetchResource(value)) {
    trackResourceRead(value, 'status');
  }
}

function trackResourceRead(resource: FetchResource<unknown>, read: SourceRead): void {
  trackResourceReadWithSnapshot(resource, fetchResourcePayloadSnapshot(resource), read);
}

function trackResourceReadWithSnapshot(
  resource: FetchResource<unknown>,
  snapshot: ResourceSnapshot<unknown>,
  read: SourceRead,
): void {
  // On a page written as text, a view that reads a request that has not settled is evaluated again
  // once data came (`runtime/src/text-view.ts`). Only a derivation or a guarded site in it, which is
  // not evaluated again otherwise, has to follow the request itself.
  const { text } = getActiveApplicationRuntime().state;
  if (text !== undefined && snapshotWaits(snapshot)) {
    text.opened++;
    if (text.waitReceiver !== null) {
      text.waitReceiver.addWait(() => snapshotWaits(fetchResourcePayloadSnapshot(resource)));
    }
  }
  if (!tracking()) return;

  const reads = getExtensionStore('aw:source-read-dependencies', () => new WeakMap<object, SourceReadDependency>());
  let dependency = reads.get(resource);

  if (dependency === undefined) {
    const runtime = getActiveApplicationRuntime();
    const created: SourceReadDependency = {
      status: sourceVersion(),
      ready: sourceVersion(),
      payload: sourceVersion(),
      byFields: new Map(),
      disconnect: () => {},
    };
    let seen = viewFromSnapshot(resource, snapshot);

    reads.set(resource, created);

    // The resource itself, so an explicit one, which is not a source, is followed too.
    created.disconnect = observeResource(resource, () => {
      const notify = () => {
        const next = sourceView(resource as FetchResource<unknown>);
        const keys: object[] = [];
        const move = (version: SourceVersion): void => {
          version.count++;
          keys.push(version.key);
        };

        move(created.status);
        if (!sameAnswer(seen, next)) move(created.ready);

        // `const view = { name: user.name }` must not be derived again
        // because a refresh started.
        if (!statusOnly(seen, next)) {
          move(created.payload);
          for (const [fields, version] of created.byFields) {
            if (seenInFields(seen, next, fields, version.time)) move(version);
            version.time = mutationTime();
          }
        }

        const settling = seen.waits;
        seen = next;
        publishVersions(keys);
        // A page written as text evaluates what read this again anyway (above).
        const { text } = runtime.state;
        if (settling && text !== undefined) text.clock--;
      };
      // Text SSR uses NOOP_SCHEDULER and advances synchronously, so no microtask
      // needs AsyncLocalStorage propagation; view/streaming/browser modes still do.
      if (runtime.state.text !== undefined) runSyncInApplicationRuntime(runtime, notify);
      else runWithApplicationRuntime(runtime, notify);
    });

    // Runtime disposal releases subscriptions, while an unreachable local source
    // and its dependency can be collected before the application itself leaves.
    // On a request-scoped text render with no module/external sources, the resource
    // belongs to this request's DataRuntime and dies with the render.
    if (text === undefined || sourceOrigins.module || sourceOrigins.external) {
      const reference = new WeakRef(created);
      registerDataRuntimeDisposer(getActiveDataRuntime(), () => reference.deref()?.disconnect());
    }
    dependency = created;
  }

  const version = typeof read === 'string' ? dependency[read] : fieldsVersion(dependency, read);
  trackRead(version.current, undefined, version.key);
}

function fieldsVersion(dependency: SourceReadDependency, fields: Fields): FieldsVersion {
  let version = dependency.byFields.get(fields);
  if (version === undefined) {
    version = Object.assign(sourceVersion(), { time: mutationTime() });
    dependency.byFields.set(fields, version);
  }
  return version;
}

function snapshotOf<T>(value: ResolvedValue<T> | ModuleSourceRef): ResourceSnapshot<T> {
  if (isSource(value)) return fetchResourcePayloadSnapshot(source(value));
  return { data: value as T, error: null, status: 'success', pending: false, refreshing: false } as ResourceSnapshot<T>;
}

/** Render-only bridge. Declaration, derivation and imperative status reads do
 * not join a staged subtree's wait set. No resource ownership is transferred. */
function consumeRenderSource<T>(value: ResolvedValue<T>): FetchResource<T> {
  const resource = source(value);
  const preparation = getActiveApplicationRuntime().state.preparation;
  if (preparation === undefined) return resource;
  preparation.consume({
    key: resource,
    isLive: () => fetchResourceIsLive(resource),
    snapshot() {
      const snapshot = fetchResourcePayloadSnapshot(resource);
      if (snapshot.error !== null) return { status: 'error', error: snapshot.error };
      return { status: snapshot.status === 'success' ? 'ready' : 'pending' };
    },
    subscribe: invalidate => observeResolvedValue(value, invalidate),
    retry: () => retryFetchResourceIfLive(resource),
  });
  return resource;
}

function consumeRenderSources(values: readonly (ResolvedValue<unknown> | null | undefined)[]): void {
  // Preserve ordinary helpers' short-circuit/lazy module-source behavior when
  // no detached generation is collecting render prerequisites.
  if (getActiveApplicationRuntime().state.preparation === undefined) return;
  for (const value of values) {
    if (value !== null && value !== undefined && isSource(value)) consumeRenderSource(value);
  }
}

const trackedValues = new WeakMap<object, TrackedValue<unknown>>();
function observeTrackedOutcome<T>(
  resource: FetchResource<T>,
  outcome: 'success' | 'error',
  callback: (value: T | RequestError, requestId: string) => void,
): () => void {
  const requestId = fetchResourceOperationId(resource);
  let active = true;
  let unsubscribe: () => void = () => {};
  const stop = (): void => {
    if (!active) return;
    active = false;
    unsubscribe();
  };
  const listener = (snapshot: ResourceSnapshot<T>): void => {
    if (!active) return;
    if (fetchResourceOperationId(resource) !== requestId) {
      stop();
      return;
    }
    if (
      outcome === 'success' &&
      snapshot.status === 'success' &&
      !snapshot.pending &&
      !snapshot.refreshing &&
      snapshot.error === null
      && (snapshot.streaming !== true || !fetchResourceIsFiniteStream(resource))
    ) {
      active = false;
      callback(snapshot.data as T, requestId);
      unsubscribe();
      return;
    }
    if (
      outcome === 'error' &&
      !snapshot.pending &&
      !snapshot.refreshing &&
      snapshot.error !== null
    ) {
      active = false;
      callback(snapshot.error, requestId);
      unsubscribe();
    }
  };
  unsubscribe = subscribeFetchResource(resource, listener);
  if (!active) unsubscribe();
  return stop;
}

export function trackResolvedValue<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
): TrackedValue<T>;
export function trackResolvedValue<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
): TrackedValue<T> {
  const resource = source(value);
  const existing = trackedValues.get(resource);
  if (existing !== undefined) return existing as TrackedValue<T>;
  const tracked: TrackedValue<T> = Object.freeze({
    get id() {
      trackSourceRead(value, 'status');
      return fetchResourceOperationId(resource);
    },
    get status() {
      trackSourceRead(value, 'status');
      return resource.status;
    },
    get pending() {
      trackSourceRead(value, 'status');
      return resource.pending;
    },
    get refreshing() {
      trackSourceRead(value, 'status');
      return resource.refreshing;
    },
    get streaming() {
      trackSourceRead(value, 'status');
      return fetchResourceSnapshot(resource).streaming === true;
    },
    get error() {
      trackSourceRead(value, 'status');
      return resource.error;
    },
    onSuccess(callback: (data: T, requestId: string) => void) {
      return observeTrackedOutcome(
        resource,
        'success',
        (value, requestId) => callback(value as T, requestId),
      );
    },
    onError(callback: (error: RequestError, requestId: string) => void) {
      return observeTrackedOutcome(
        resource,
        'error',
        (value, requestId) => callback(value as RequestError, requestId),
      );
    },
    refresh: () => resource.refresh(),
    abort: () => resource.abort(),
  });
  trackedValues.set(resource, tracked as TrackedValue<unknown>);
  return tracked;
}

/**
 * Compiler hook for imported colorless factories. The factory remains the
 * authority on how authored arguments become a request; its newly-created
 * source is transferred into the stable binding used by rendered sites.
 */
export function rebindResolvedValueFromFactory<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
  factory: () => ResolvedValue<T>,
): void {
  if (moduleSourceAdapter !== null && moduleSourceAdapter.isModuleSourceRef(value)) {
    throw new TypeError('Module source references cannot adopt a local source');
  }
  rebindFetchResourceFrom(source(value), source(factory()));
}

function unwrapSnapshot<T>(
  value: ResolvedValue<T>,
  snapshot: ResourceSnapshot<unknown>,
  binding?: string,
  site?: string,
): T {
  if (snapshot.status === 'success') return snapshot.data as T;
  // `T` may itself be nullable; the handle is a source either way.
  const handle = value as unknown as ResolvedValue<unknown>;
  if (snapshot.status === 'error' && snapshot.error !== null) {
    if (typeof snapshot.error === 'object' || typeof snapshot.error === 'function') failedSources.set(snapshot.error, handle);
    throw snapshot.error;
  }
  throw new UnresolvedDataReadError(binding, site, [handle]);
}

/**
 * Single-pass WeakMap lookup for readiness checks: tracks the read and returns the snapshot when
 * `value` is a resolved source, or `undefined` for ordinary data and explicit resources.
 */
export function tryResolvedValueSnapshot(
  value: unknown,
  read: SourceRead = 'payload',
): ResourceSnapshot<unknown> | undefined {
  if (typeof value !== 'object' || value === null || !knownSourceObjects.has(value)) return undefined;
  if (moduleSourceAdapter !== null && moduleSourceAdapter.isModuleSourceRef(value)) {
    const resource = moduleSourceAdapter.resolveModuleSource(value) as unknown as FetchResource<unknown>;
    const snapshot = fetchResourcePayloadSnapshot(resource);
    trackResourceReadWithSnapshot(resource, snapshot, read);
    return snapshot;
  }
  const snapshot = tryFetchResourcePayloadSnapshot(value);
  if (snapshot === undefined || isExplicitResource(value)) return undefined;
  trackResourceReadWithSnapshot(value as FetchResource<unknown>, snapshot, read);
  return snapshot;
}

/**
 * Single-pass lookup for `readSourceValue`: unwraps resolved sources and tracks explicit resources. `fields`: those the
 * component around the read reads of the data, where that is not all of it.
 */
export function readOrTrackSourceValue<T>(value: T, fields?: Fields): T {
  if (typeof value !== 'object' || value === null) return value;
  if (moduleSourceAdapter !== null && moduleSourceAdapter.isModuleSourceRef(value)) {
    const resource = moduleSourceAdapter.resolveModuleSource(value) as unknown as FetchResource<unknown>;
    const snapshot = fetchResourcePayloadSnapshot(resource);
    trackResourceReadWithSnapshot(resource, snapshot, fields ?? 'payload');
    return unwrapSnapshot(value as unknown as ResolvedValue<T>, snapshot);
  }
  const snapshot = tryFetchResourcePayloadSnapshot(value);
  if (snapshot === undefined) return value;
  const resource = value as unknown as FetchResource<unknown>;
  if (isExplicitResource(value)) {
    trackResourceReadWithSnapshot(resource, snapshot, 'status');
    return value;
  }
  trackResourceReadWithSnapshot(resource, snapshot, fields ?? 'payload');
  return unwrapSnapshot(value as unknown as ResolvedValue<T>, snapshot);
}

/** Resolve an honest payload for an imperative/derived read. */
export function readResolvedValue<T>(
  value: ResolvedValue<T>,
  binding?: string,
  site?: string,
): T {
  const snapshot = tryResolvedValueSnapshot(value, 'payload');
  if (snapshot === undefined) return value as unknown as T;
  return unwrapSnapshot(value, snapshot, binding, site);
}

/** The source whose failure each thrown error is, so a read of it waits as for a failed input. */
const failedSources = new WeakMap<object, ResolvedValue<unknown>>();

/**
 * The sources an error thrown by a read is about: one with no payload yet, or one that failed.
 * Undefined for any other error, which is the program's own.
 */
export function sourcesNotReady(error: unknown): readonly ResolvedValue<unknown>[] | undefined {
  if (error instanceof UnresolvedDataReadError) return error.sources.length > 0 ? error.sources : undefined;
  if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
    const failed = failedSources.get(error);
    return failed === undefined ? undefined : [failed];
  }
  return undefined;
}

/** The first failure among the sources a render read. Each joins the wait set of a page being prepared. */
export function resolvedValuesError(
  values: readonly ResolvedValue<unknown>[],
): RequestError | null {
  consumeRenderSources(values);
  for (const value of values) {
    const error = snapshotOf(value).error;
    if (error !== null) return error;
  }
  return null;
}

/** Retry every failed prerequisite represented by one local error site. */
export function retryResolvedValues(
  values: readonly ResolvedValue<unknown>[],
): Promise<unknown> {
  const retries: Promise<unknown>[] = [];
  for (const value of values) {
    const snapshot = snapshotOf(value);
    if (snapshot.error !== null) retries.push(source(value).refresh());
  }
  if (retries.length === 0) return Promise.resolve();
  return Promise.all(retries);
}

/** Settle a compiler-recognized colorless value for route preparation. */
export function settleRoutedValue(
  value: unknown,
  signal: AbortSignal,
): Promise<unknown> | undefined {
  if (!isFetchResource(value)) return undefined;
  const snapshot = fetchResourcePayloadSnapshot(value);
  if (snapshot.status === 'success' && !snapshot.pending && !snapshot.refreshing) {
    return Promise.resolve(snapshot.data);
  }
  if (snapshot.status === 'error' && snapshot.error !== null) {
    return Promise.reject(snapshot.error);
  }
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    const onAbort = (): void => {
      unsubscribe();
      reject(signal.reason ?? new DOMException('Route preparation aborted', 'AbortError'));
    };
    unsubscribe = subscribeFetchResource(value, () => {
      // A rebind to `null` settles the payload as `null` while staying `idle`.
      const next = fetchResourcePayloadSnapshot(value);
      if (next.status === 'success' && !next.pending && !next.refreshing) {
        signal.removeEventListener('abort', onAbort);
        unsubscribe();
        resolve(next.data);
      } else if (next.status === 'error' && next.error !== null) {
        signal.removeEventListener('abort', onAbort);
        unsubscribe();
        reject(next.error);
      }
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Compiler-owned scope: preparation-local sources settle to payloads and retire together. */
export function withRoutedSources<TContext extends { readonly signal: AbortSignal }, TResult>(
  prepare: (context: TContext, read: (value: unknown) => Promise<unknown>) => TResult | Promise<TResult>,
): (context: TContext) => Promise<TResult> {
  return async context => {
    const sources = new Set<FetchResource<unknown>>();
    let closed = false;
    const dispose = () => {
      if (closed) return;
      closed = true;
      for (const source of sources) disposeFetchResource(source);
      sources.clear();
    };
    const read = async (value: unknown): Promise<unknown> => {
      if (isFetchResource(value)) {
        // A late continuation must not create a request after cancellation.
        if (closed || context.signal.aborted) {
          disposeFetchResource(value);
          context.signal.throwIfAborted();
          throw new Error('auwla: routed preparation source scope is closed');
        }
        sources.add(value);
      }
      context.signal.throwIfAborted();
      return await (settleRoutedValue(value, context.signal) ?? value);
    };
    context.signal.addEventListener('abort', dispose, { once: true });
    try {
      context.signal.throwIfAborted();
      const result = await prepare(context, read);
      context.signal.throwIfAborted();
      return result;
    } finally {
      context.signal.removeEventListener('abort', dispose);
      dispose();
    }
  };
}

/** Readiness checks read the payload; `sourceStatusInput` reads only the status. */
export function resolvedValueSnapshot<T>(
  value: ResolvedValue<T>,
  read: 'status' | 'payload' = 'payload',
): ResourceSnapshot<T> {
  const snapshot = tryResolvedValueSnapshot(value, read);
  if (snapshot !== undefined) return snapshot as ResourceSnapshot<T>;
  return { data: value as T, error: null, status: 'success', pending: false, refreshing: false } as ResourceSnapshot<T>;
}

/**
 * Compiler hook: publish an authored in-place payload mutation to every
 * structural consumer of this source. The mutation itself has already run;
 * The shared resource writer supplies the ordering/notification boundary and
 * prevents an older in-flight read from overwriting the local write.
 */
export function notifyResolvedValueMutation<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
): void {
  // Plain data from another caller has no source to notify.
  if (!isSource(value)) return;
  const target = source(value);
  const before = tellingOfEdit;
  tellingOfEdit = true;
  try {
    if (formAdapter !== null && formAdapter.isFormSource(target)) formAdapter.notifyFormSource(target);
    else if (readAdapter !== null && readAdapter.isReadResource(target)) target.mutate(() => {});
    else writeFetchResource(target, () => {}, true);
  } finally {
    tellingOfEdit = before;
  }
}

/** Subscribe to transitions without delivering the notifier's initial value. */
function observeResolvedValue<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
  listener: ResourceListener<T>,
): () => void {
  if (!isSource(value)) return () => {};
  return observeResource(source(value), listener);
}

/** A resource's later transitions; subscribing reports its current snapshot, which is skipped. */
function observeResource<T>(resource: FetchResource<T>, listener: ResourceListener<T>): () => void {
  let initial = true;
  return subscribeFetchResource(resource, snapshot => {
    if (initial) {
      initial = false;
      return;
    }
    listener(snapshot);
  });
}

/** Give one creating component sole disposal authority over a local source. */
export function ownResolvedValue<T>(
  value: ResolvedValue<T> | ModuleSourceRef,
): () => void {
  // Module sources are disposed with their ApplicationRuntime.
  if (!isFetchResource(value)) return () => {};
  return () => disposeFetchResource(value as unknown as FetchResource<unknown>);
}

