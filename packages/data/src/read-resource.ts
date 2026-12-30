import { HANDLE } from '@auwla/runtime';
import { askedOf, type AskedStore } from './asking';
import { RequestError } from './errors';
import { markKnownSourceObject } from './global-controllers';
import { SnapshotNotifier } from './notifications';
import { registerReadAdapter } from './resource-adapters';
import { registerDataRuntimeProvider } from './runtime-lifetime';
import { isSameObject, keepEqual } from './same-data';
import type { CoreDataRuntime } from './runtime-core';
import type { DataRuntime, FetchResource, ResourceListener, ResourceSnapshot } from './types';

let nextReadId = 1;

function readError(cause: unknown): RequestError {
  if (cause instanceof RequestError) return cause;
  return new RequestError(
    cause instanceof Error ? cause.message : String(cause),
    { kind: 'promise', cause },
  );
}

export class ReadStore implements AskedStore<PromiseLike<unknown>> {
  readonly controllers = new Set<ReadController<unknown>>();
  readonly active = new Set<Promise<unknown>>();
  /** By the promise that was given. */
  asked?: WeakMap<object, Map<PromiseLike<unknown>, FetchResource<unknown>>>;
  started?: (work: Promise<unknown>) => void;

  clear(): void {
    for (const controller of this.controllers) controller.dispose();
    this.active.clear();
  }

  reload(): void {
    for (const controller of [...this.controllers]) controller.reload();
  }

  readonly settleTimeoutMs = 30_000;

  pending(): Iterable<Promise<unknown>> {
    return this.active;
  }
}

const INITIAL_PENDING_SNAPSHOT: ResourceSnapshot<never> = Object.freeze({
  data: undefined,
  error: null,
  status: 'pending',
  pending: true,
  refreshing: false,
});

class ReadController<T> {
  // Created on first subscription: text SSR follows readiness via ReadStore, not per-source listeners.
  private _notifier: SnapshotNotifier<ResourceSnapshot<T>> | null = null;
  readonly store: ReadStore;
  private _operationId: string | undefined = undefined;
  disposed = false;
  status: ResourceSnapshot<T>['status'] = 'pending';
  data: T | undefined;
  /** Another object after each write in place, which leaves the data the same object. */
  written: object = {};
  error: RequestError | null = null;
  pending = true;
  refreshing = false;
  generation = 0;
  promise: PromiseLike<T>;
  replay: (() => PromiseLike<T>) | undefined;
  private cachedSnapshot: ResourceSnapshot<T> | null = null;
  boundRefresh: (() => Promise<T>) | undefined;
  boundAbort: (() => void) | undefined;
  boundUpdate: ((change: (current: T | undefined) => T) => void) | undefined;
  boundMutate: ((change: (current: T | undefined) => void) => void) | undefined;

  constructor(store: ReadStore, promise: PromiseLike<T>, replay?: () => PromiseLike<T>) {
    this.store = store;
    this.promise = promise;
    this.replay = replay;
    store.controllers.add(this as ReadController<unknown>);
    this.observe(promise, this.generation, true);
  }

  get operationId(): string {
    return (this._operationId ??= `read-${nextReadId++}`);
  }

  subscribe(listener: ResourceListener<T>): () => void {
    return (this._notifier ??= new SnapshotNotifier<ResourceSnapshot<T>>(() => this.snapshot())).subscribe(listener);
  }

  private notify(): void {
    if (this._notifier !== null) this._notifier.notify();
  }

  snapshot(): ResourceSnapshot<T> {
    if (this.cachedSnapshot !== null) return this.cachedSnapshot;
    if (this.status === 'pending' && this.data === undefined && this.error === null && this.pending && !this.refreshing) {
      return (this.cachedSnapshot = INITIAL_PENDING_SNAPSHOT as ResourceSnapshot<T>);
    }
    return (this.cachedSnapshot = Object.freeze({
      data: this.data,
      error: this.error,
      status: this.status,
      pending: this.pending,
      refreshing: this.refreshing,
    }));
  }

  private observe(promise: PromiseLike<T>, generation: number, swallowRejection = false): Promise<T> {
    const work = Promise.resolve(promise).then(
      result => {
        this.store.active.delete(work);
        if (this.disposed || generation !== this.generation) return result;

        if (this.refreshing) {
          // The same object may have been added to since. An equal one leaves what is there (`same-data.ts`).
          if (isSameObject(this.data, result)) this.written = {};
          result = keepEqual(this.data as Awaited<T>, result);
        }
        this.data = result;
        this.status = 'success';
        this.pending = false;
        this.refreshing = false;
        this.error = null;
        this.cachedSnapshot = null;
        this.notify();
        return result;
      },
      cause => {
        this.store.active.delete(work);
        const error = readError(cause);
        if (!this.disposed && generation === this.generation) {
          this.status = 'error';
          this.pending = false;
          this.refreshing = false;
          this.error = error;
          this.cachedSnapshot = null;
          this.notify();
        }
        if (!swallowRejection) throw error;
        return undefined as T;
      },
    );
    this.store.active.add(work);
    this.store.started?.(work);
    if (!swallowRejection) void work.catch(() => {});
    return work;
  }

  replace(promise: PromiseLike<T>, replay = this.replay): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('Cannot rebind a disposed read source'));
    this.generation++;
    this._operationId = undefined;
    this.promise = promise;
    this.replay = replay;
    this.refreshing = this.status === 'success';
    this.pending = !this.refreshing;
    if (!this.refreshing) this.status = 'pending';
    this.error = null;
    this.cachedSnapshot = null;
    this.notify();
    return this.observe(promise, this.generation);
  }

  refresh(): Promise<T> {
    if (this.replay === undefined) {
      return Promise.reject(new TypeError('This read source has no replay operation'));
    }
    try {
      return this.replace(this.replay());
    } catch (cause) {
      return this.replace(Promise.reject(cause));
    }
  }

  /**
   * Run its operation again from no data (`ReadStore.reload`), so the previous answer never
   * shows meanwhile. A read with no operation to run again keeps what it has.
   */
  reload(): void {
    if (this.disposed || this.replay === undefined) return;
    this.status = 'pending';
    this.data = undefined;
    this.cachedSnapshot = null;
    void this.refresh().catch(() => {});
  }

  abort(): void {
    // Observing a promise does not grant cancellation of its underlying work.
  }

  update(change: (current: T | undefined) => T): void {
    if (this.disposed) throw new Error('Cannot update a disposed read source');
    this.data = change(this.data);
    this.written = {};
    this.status = 'success';
    this.error = null;
    this.pending = false;
    this.cachedSnapshot = null;
    this.notify();
  }

  mutate(change: (current: T | undefined) => void): void {
    if (this.disposed) throw new Error('Cannot mutate a disposed read source');
    change(this.data);
    this.written = {};
    this.status = 'success';
    this.error = null;
    this.pending = false;
    this.cachedSnapshot = null;
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.store.controllers.delete(this as ReadController<unknown>);
    if (this._notifier !== null) this._notifier.clear();
  }
}

const controllers = new WeakMap<object, ReadController<unknown>>();
let hasReadResources = false;

/**
 * Class-backed handle so every `$read()` shares one hidden class and prototype accessors instead of
 * allocating 9 per-instance closures and freezing a fresh accessor object literal. Method getters
 * cache bound closures lazily on the controller so detached calls (`const { refresh } = res`) work
 * identically while read-only SSR paths allocate zero closures.
 */
class ReadResourceHandle<T> {
  readonly #controller: ReadController<T>;

  constructor(state: ReadController<T>) {
    this.#controller = state;
  }

  get [HANDLE](): true { return true; }
  get data(): T | undefined { return this.#controller.data; }
  get error(): RequestError | null { return this.#controller.error; }
  get status(): ResourceSnapshot<T>['status'] { return this.#controller.status; }
  get pending(): boolean { return this.#controller.pending; }
  get refreshing(): boolean { return this.#controller.refreshing; }
  get refresh(): () => Promise<T> {
    const state = this.#controller;
    return state.boundRefresh ??= () => state.refresh();
  }
  get abort(): () => void {
    const state = this.#controller;
    return state.boundAbort ??= () => state.abort();
  }
  get update(): (change: (current: T | undefined) => T) => void {
    const state = this.#controller;
    return state.boundUpdate ??= (change) => state.update(change);
  }
  get mutate(): (change: (current: T | undefined) => void) => void {
    const state = this.#controller;
    return state.boundMutate ??= (change) => state.mutate(change);
  }
  toJSON(): ResourceSnapshot<T> {
    return this.#controller.snapshot();
  }
}

function controller<T>(resource: FetchResource<T>): ReadController<T> {
  const found = controllers.get(resource);
  if (found === undefined) throw new TypeError('Not a read source');
  return found as ReadController<T>;
}

/** Uses WeakMap identity so checking an arbitrary value never invokes a Proxy's `getPrototypeOf` trap. */
export function isReadResource(value: unknown): boolean {
  return hasReadResources && typeof value === 'object' && value !== null && controllers.has(value);
}

/** `$read(promise)`. Whoever asks for the same promise again gets the read it has of it already (`askingFor`). */
export function askRead<T>(
  store: ReadStore,
  promise: PromiseLike<T>,
  replay?: () => PromiseLike<T>,
): FetchResource<T> {
  const asked = askedOf(store);
  const held = asked?.get(promise) as FetchResource<T> | undefined;
  if (held !== undefined && readResourceIsLive(held)) return held;

  const resource = createReadResource(store, promise, replay);
  asked?.set(promise, resource);
  return resource;
}

function createReadResource<T>(
  store: ReadStore,
  promise: PromiseLike<T>,
  replay?: () => PromiseLike<T>,
): FetchResource<T> {
  const state = new ReadController(store, promise, replay);
  const resource = new ReadResourceHandle(state) as unknown as FetchResource<T>;
  if (!hasReadResources) {
    hasReadResources = true;
    registerReadAdapter({
      isReadResource,
      readResourceIsLive,
      subscribeReadResource,
      disposeReadResource,
      adoptReadResource,
      readResourceSnapshot,
      tryReadResourcePayloadSnapshot,
      readResourceOperationId,
      readResourceWritten,
    });
  }
  controllers.set(resource, state as ReadController<unknown>);
  markKnownSourceObject(resource);
  return resource;
}

export function readResourceSnapshot<T>(resource: FetchResource<T>): ResourceSnapshot<T> {
  return controller(resource).snapshot();
}

/** Another object after each write in place (`fetchResourceWritten`). */
export function readResourceWritten(resource: FetchResource<unknown>): object {
  return controller(resource).written;
}

/** Live internal state without freezing a copy: read many times during render readiness checks. */
export function readResourcePayloadSnapshot<T>(resource: FetchResource<T>): ResourceSnapshot<T> {
  return controller(resource) as unknown as ResourceSnapshot<T>;
}

/** Single-WeakMap lookup returning the live payload snapshot when `value` is a `$read` handle. */
export function tryReadResourcePayloadSnapshot(value: object): ResourceSnapshot<unknown> | undefined {
  return hasReadResources ? (controllers.get(value) as unknown as ResourceSnapshot<unknown> | undefined) : undefined;
}

export function readResourceOperationId<T>(resource: FetchResource<T>): string {
  return controller(resource).operationId;
}

export function subscribeReadResource<T>(
  resource: FetchResource<T>,
  listener: ResourceListener<T>,
): () => void {
  return controller(resource).subscribe(listener);
}

export function disposeReadResource<T>(resource: FetchResource<T>): void {
  controller(resource).dispose();
}

export function readResourceIsLive<T>(resource: FetchResource<T>): boolean {
  return !controller(resource).disposed;
}

export function adoptReadResource<T>(
  resource: FetchResource<T>,
  candidate: FetchResource<T>,
): void {
  const source = controller(candidate);
  void controller(resource).replace(source.promise, source.replay).catch(() => {});
  source.dispose();
}

/** Install the promise capability only when exposed or used; its store stays lazy. */
export function enableDataReads<T extends CoreDataRuntime>(runtime: T): T & Pick<DataRuntime, '$read'> {
  if ('$read' in runtime) return runtime as T & Pick<DataRuntime, '$read'>;
  let store: ReadStore | undefined;
  return Object.assign(runtime, {
    $read<T>(promise: PromiseLike<T>, replay?: () => PromiseLike<T>): FetchResource<T> {
      if (store === undefined) {
        store = new ReadStore();
        registerDataRuntimeProvider(runtime, store);
      }
      return askRead(store, promise, replay);
    },
  });
}
