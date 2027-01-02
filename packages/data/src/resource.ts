import { getGlobalControllers, markKnownSourceObject } from './global-controllers';
import { isEffectInvocation } from '@auwla/runtime';
import { isSourceComputation } from './source-scope';
import { askedOf, type AskedStore } from './asking';
import { toRequestError } from './errors';
import { SnapshotNotifier } from './notifications';
import { dispatchResourceWrite } from './resource-write-capability';
import type { LiveStamp } from './live-stamps';
import { withServerDiagnostics } from './live-diagnostics';
import { formAdapter, liveAdapter, readAdapter, type LiveProtectionLike } from './resource-adapters';
import { isSameObject, keepEqual } from './same-data';
import {
  fetchIdentity,
  normalizeFetchMethod,
  normalizedHeaders,
  type PreparedRequestBody,
  resolveRequestURL,
} from './request';
import type { CancellationLike } from './request-exec';
import { fetchBelowBase } from './server-base';
import type { fetchTransferIdentity } from './request-transfer';
import type {
  FetchCache,
  FetchMethod,
  FetchOptions,
  FetchResource,
  ResourceListener,
  ResourceSnapshot,
  StandardSchemaV1,
} from './types';

interface FetchDescriptor {
  readonly stream?: 'live' | 'generator' | 'page';
  readonly url: string;
  readonly method: FetchMethod;
  readonly headers: HeadersInit | undefined;
  readonly body: BodyInit | undefined;
  readonly bodyIdentity: string;
  readonly identity: string;
  readonly transferIdentity: string | null;
  readonly cache: FetchCache;
  readonly schema: StandardSchemaV1 | undefined;
  readonly signal: AbortSignal | undefined;
}

let nextRequestId = 1;

function createRequestId(): string {
  return `request-${nextRequestId++}`;
}

export interface FetchEnvironment {
  stream?: (descriptor: FetchDescriptor, signal: AbortSignal, delivery: StreamDelivery) => Promise<unknown>;
  readonly fetch: () => NonNullable<import('./types').DataRuntimeOptions['fetch']>;
  readonly directFetch?: unknown;
  readonly nativeFetch?: boolean;
  readonly webSocket?: typeof WebSocket;
  readonly baseURL: string | URL | undefined;
  prepareBody?: (input: unknown, headers: Headers) => PreparedRequestBody;
  transferIdentity?: typeof fetchTransferIdentity;
  readJson?: (response: Response) => unknown;
}

export interface StreamDelivery {
  /** @internal Development metadata only; never serialized onto the application wire. */
  readonly diagnosticSourceId?: string;
  value(data: unknown, stamp?: LiveStamp): void;
  state(streaming: boolean, error?: unknown): void;
  updates(stamps: LiveStamp[]): void;
}

interface MutableSnapshot<T> {
  streaming?: boolean;
  data: T | undefined;
  error: import('./errors').RequestError | null;
  status: ResourceSnapshot<T>['status'];
  pending: boolean;
  refreshing: boolean;
}

/**
 * A null target pauses the request: no request runs, so the status stays
 * `idle` (and no `onSuccess` fires), while the payload is cleared to `null`.
 * Payload readers see that `null` as committed (`fetchResourcePayloadSnapshot`).
 */
function initialSnapshot<T>(paused = false): MutableSnapshot<T> {
  return {
    data: paused ? (null as T) : undefined,
    error: null,
    status: 'idle',
    pending: false,
    refreshing: false,
  };
}

function publicSnapshot<T>(snapshot: MutableSnapshot<T>): ResourceSnapshot<T> {
  return Object.freeze({ ...snapshot });
}

function normalizedCache(
  cache: FetchCache | undefined,
  method: FetchMethod,
): FetchCache {
  if (cache !== undefined) return cache;
  return method === 'GET' ? 'active' : false;
}

function equalCache(left: FetchCache, right: FetchCache): boolean {
  if (left === right) return true;
  return typeof left === 'object' && typeof right === 'object' &&
    left.scope === right.scope;
}

function equalDescriptor(
  left: FetchDescriptor,
  right: FetchDescriptor,
): boolean {
  return left.identity === right.identity &&
    left.url === right.url &&
    left.method === right.method &&
    normalizedHeaders(left.headers) === normalizedHeaders(right.headers) &&
    left.bodyIdentity === right.bodyIdentity &&
    left.transferIdentity === right.transferIdentity &&
    equalCache(left.cache, right.cache) &&
    left.schema === right.schema &&
    left.signal === right.signal && left.stream === right.stream;
}

const NO_BODY: PreparedRequestBody = Object.freeze({ body: undefined, identity: 'none' });

/** Interface passed to `fetch-execution.ts` (sync on server/tests, lazy-loaded in browsers). */
export interface FetchEntryTransportTarget {
  readonly store: FetchStore;
  readonly descriptor: FetchDescriptor;
  readonly snapshot: MutableSnapshot<unknown>;
  readonly hasData: boolean;
  readonly protection: LiveProtectionLike;
  updates: LiveStamp[];
  controller: CancellationLike | null;
  request: Promise<unknown> | null;
  currentGeneration(): number;
  readDiagnosticId(): string | undefined;
  /** Gives the data it holds for the answer, which is what is there already if the answer says the same. */
  setSuccess(data: unknown, revalidate?: boolean, streaming?: boolean, directText?: string | null): unknown;
  setFailure(error: unknown): import('./errors').RequestError;
  emit(): void;
}

type FetchEntryExecutor = (entry: FetchEntryTransportTarget, generation: number) => Promise<unknown> | null;
let syncFetchExecutor: FetchEntryExecutor | null = null;

export function installSyncFetchExecutor(executor: FetchEntryExecutor): void {
  syncFetchExecutor = executor;
}

const loadTransport = () => import('./lazy-transport');

/**
 * The code that sends requests is not part of the first load, as the server's page brings its data along. It comes once the
 * page has loaded and the browser has nothing to do, so the first click that asks for data doesn't wait for code first.
 */
function loadTransportWhenIdle(): void {
  const load = (): void => {
    // A failure means nothing yet: the first request tries again, and reports its own.
    if (syncFetchExecutor === null) loadTransport().catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(load);
  else setTimeout(load, 200);
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'complete') loadTransportWhenIdle();
  else window.addEventListener('load', loadTransportWhenIdle, { once: true });
}

function signalAbortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

/** Monomorphic FetchDescriptor with lazy `transferIdentity` on the prototype. */
class FetchDescriptorImpl implements FetchDescriptor {
  private cachedTransferIdentity: string | null | undefined = undefined;

  constructor(
    readonly url: string,
    readonly method: FetchMethod,
    readonly headers: HeadersInit | undefined,
    readonly body: BodyInit | undefined,
    readonly bodyIdentity: string,
    readonly identity: string,
    readonly cache: FetchCache,
    readonly schema: StandardSchemaV1 | undefined,
    readonly stream: 'live' | 'generator' | 'page' | undefined,
    readonly signal: AbortSignal | undefined,
    private readonly transferTarget: string | null,
    private readonly environment: FetchEnvironment,
    private readonly key: import('./types').RequestKey | undefined,
  ) {}

  get transferIdentity(): string | null {
    if (this.transferTarget === null || this.environment.transferIdentity === undefined) return null;
    if (this.cachedTransferIdentity === undefined) {
      const identity = this.environment.transferIdentity(
        this.transferTarget,
        this.url,
        this.method,
        this.headers as Headers | undefined,
        this.bodyIdentity,
        this.key,
        this.schema,
      );
      this.cachedTransferIdentity = this.stream === undefined ? identity : `${identity}|stream:${this.stream}`;
    }
    return this.cachedTransferIdentity;
  }
}

class FetchEntry {
  // Computed lazily: only live/streaming diagnostics ever read a source's diagnostic id, so ordinary
  // `$fetch` calls avoid `process.env.NODE_ENV` lookups on Node.
  private _diagnosticId: string | null | undefined = undefined;
  readDiagnosticId(): string | undefined {
    if (this._diagnosticId === undefined) this._diagnosticId = liveAdapter?.createDiagnosticId() ?? null;
    return this._diagnosticId ?? undefined;
  }
  updates: LiveStamp[] = [];
  private liveProtection: LiveProtectionLike | undefined;
  get protection(): LiveProtectionLike {
    return this.liveProtection ??= liveAdapter!.createProtection(
      value => this.setSuccess(value),
      this.descriptor.url,
      this.descriptor.method,
      this.readDiagnosticId() ?? this.operationId,
    );
  }
  /** Direct in-process SSR wire JSON text, tied to `directAnswerData` identity to skip WeakMap + regex in serialization. */
  directAnswerData: object | null = null;
  directAnswerText: string | null = null;
  setSuccess(data: unknown, revalidate = false, streaming?: boolean, directText: string | null = null): unknown {
    const held = this.taken(data);
    // The text is the answer's own. Data that was there before may hold its fields in another order.
    const direct = directText !== null && held === data && held !== null && typeof held === 'object';
    this.directAnswerText = direct ? directText : null;
    this.directAnswerData = direct ? held as object : null;
    const s = this.snapshot;
    s.data = held;
    s.error = null;
    s.status = 'success';
    s.pending = false;
    s.refreshing = revalidate;
    if (streaming) s.streaming = true;
    this.hasData = true;
    this.emit();
    return held;
  }
  setFailure(error: unknown): import('./errors').RequestError {
    this.directAnswerData = null;
    this.directAnswerText = null;
    const err = toRequestError(error);
    const s = this.snapshot;
    s.error = err;
    s.status = this.hasData ? 'success' : 'error';
    s.pending = false;
    s.refreshing = false;
    this.emit();
    return err;
  }
  readonly consumers = new Set<ResourceController<unknown>>();
  snapshot: MutableSnapshot<unknown> = initialSnapshot();
  hasData = false;
  /** Another object after each write in place, which leaves the data the same object (`fetchResourceWritten`). */
  written: object = {};
  cache: Exclude<FetchCache, false>;
  private asked: Promise<unknown> | null = null;
  controller: CancellationLike | null = null;
  private _operationId = '';
  get operationId(): string {
    return this._operationId || (this._operationId = createRequestId());
  }
  set operationId(value: string) {
    this._operationId = value;
  }
  private pendingOperationId: string | null = null;
  private generation = 0;

  currentGeneration(): number {
    return this.generation;
  }

  constructor(
    readonly store: FetchStore,
    readonly descriptor: FetchDescriptor,
  ) {
    this.cache = descriptor.cache === false ? 'active' : descriptor.cache;
  }

  /** Its request under way. The store keeps those there are (`FetchStore.pending`). */
  get request(): Promise<unknown> | null {
    return this.asked;
  }

  set request(work: Promise<unknown> | null) {
    this.asked = work;
    if (work === null) {
      this.store.asking.delete(this);
    } else {
      this.store.asking.set(this, work);
      this.store.started?.(work);
    }
  }

  add(controller: ResourceController<unknown>): void {
    this.consumers.add(controller);
    controller.receive(this, this.snapshot);
  }

  remove(controller: ResourceController<unknown>, reason?: unknown): void {
    this.consumers.delete(controller);
    if (this.consumers.size !== 0) return;

    if (this.cache === 'active') {
      this.store.delete(this, reason);
    } else {
      this.cancelRequest(reason);
    }
  }

  cancelRequest(reason?: unknown): void {
    this.cancelDeferredStart();
    if (this.descriptor.stream !== undefined) {
      // A finite stream that already delivered its result is only closing;
      // aborting it would report a cancelled request for a completed one.
      const finished = this.descriptor.stream !== 'live' && this.hasData &&
        !this.snapshot.pending && !this.snapshot.refreshing;
      if (finished) this.generation++;
      else this.controller?.abort(reason);
      this.snapshot.streaming = false;
      this.liveProtection?.clear();
    }
    if (this.controller === null && this.request === null && !this.snapshot.pending && !this.snapshot.refreshing) return;
    // A response may notify consumers from its terminal `then` immediately
    // before the promise finalizer clears these handles. Releasing the final
    // consumer in that window must not turn a completed request into an
    // apparent browser-side cancellation.
    if (!this.snapshot.pending && !this.snapshot.refreshing) {
      this.controller = null;
      this.request = null;
      return;
    }
    this.generation++;
    this.controller?.abort(reason);
    this.controller = null;
    this.request = null;
    this.snapshot.error = null;
    this.snapshot.pending = false;
    this.snapshot.refreshing = false;
    this.snapshot.status = this.hasData ? 'success' : 'idle';
  }

  upgradeCache(cache: FetchCache): void {
    if (typeof cache === 'object') this.cache = cache;
  }

  /** The data to hold for an answer: what is there, if the answer says the same (`same-data.ts`). */
  private taken(answer: unknown): unknown {
    if (!this.hasData) return answer;
    // A stream may add to the object it gave and give it again.
    if (isSameObject(this.snapshot.data, answer)) this.written = {};
    return keepEqual(this.snapshot.data, answer);
  }

  emit(): void {
    for (const consumer of this.consumers) {
      consumer.receive(this, this.snapshot);
    }
  }

  deferStart(): void {
    if (this.pendingOperationId === null) {
      this.pendingOperationId = createRequestId();
      this.operationId = this.pendingOperationId;
      this.emit();
    }
  }

  /** Compiler protocol restoration may wait for its browser binding artifact. */
  restoreValidated(data: PromiseLike<unknown>, revalidate: boolean, streaming?: boolean): Promise<unknown> {
    this.cancelRequest();
    const generation = ++this.generation;
    const s = this.snapshot;
    s.pending = !this.hasData;
    s.refreshing = this.hasData;
    s.status = this.hasData ? 'success' : 'pending';
    const request = Promise.resolve(data).then(value => {
      if (generation !== this.generation) return;
      return this.setSuccess(value, revalidate, streaming);
    }, error => {
      if (generation !== this.generation) return;
      throw this.setFailure(error);
    }).finally(() => { if (generation === this.generation) this.request = null; });
    this.request = request;
    request.catch(() => {});
    return request;
  }

  cancelDeferredStart(): void {
    this.store.restoration?.release(this);
    this.pendingOperationId = null;
  }

  start(force = false): Promise<unknown> {
    if (this.request !== null) return this.request;
    if (!force && this.hasData) {
      return Promise.resolve(this.snapshot.data);
    }
    if (this.descriptor.stream !== undefined) this.controller?.abort();

    const generation = ++this.generation;
    this.store.restoration?.release(this);
    this.operationId = this.pendingOperationId ?? createRequestId();
    this.pendingOperationId = null;
    this.snapshot.error = null;
    // `pending` means no data yet; with data on screen a request is a refresh.
    this.snapshot.pending = !this.hasData;
    this.snapshot.refreshing = this.hasData;
    this.snapshot.status = this.hasData ? 'success' : 'pending';
    this.emit();

    const request = syncFetchExecutor !== null
      ? syncFetchExecutor(this, generation)
      : loadTransport().then(m => m.executeFetchEntry(this, generation));

    if (request === null) {
      // Completed synchronously on the direct in-process SSR fast path.
      if (this.snapshot.error !== null) {
        const failed = Promise.reject(this.snapshot.error);
        failed.catch(() => {});
        return failed;
      }
      return Promise.resolve(this.snapshot.data);
    }

    this.request = request;
    request.catch(() => {});
    return request;
  }

  dispose(resetConsumers = false, reason?: unknown): void {
    this.cancelRequest(reason);
    for (const consumer of [...this.consumers]) {
      consumer.detachFrom(this, resetConsumers);
    }
    this.consumers.clear();
  }
}

/** Optional ownership hook; request execution and caches stay in FetchStore. */
export interface FetchRestoration {
  deliverStreamedState(state: import('./types').SerializedDataState): void;
  endStream(): void;
  start(entry: FetchEntry, force: boolean): void;
  release(entry: FetchEntry): void;
  resumeHydration(): void;
  cancelHydration(): void;
  clear(): void;
}

export class FetchStore implements AskedStore<string> {
  readonly entries = new Map<string, FetchEntry>();
  readonly allEntries = new Set<FetchEntry>();
  /** The entries with a request under way, and it. */
  readonly asking = new Map<FetchEntry, Promise<unknown>>();
  /** By the request's identity. */
  asked?: WeakMap<object, Map<string, FetchResource<unknown>>>;
  /** Set by whoever follows the requests of the runtime (`DataRuntimeProvider`). */
  started?: (work: Promise<unknown>) => void;
  restoration?: FetchRestoration;

  constructor(readonly environment: FetchEnvironment) {}

  delete(entry: FetchEntry, reason?: unknown): void {
    if (this.entries.get(entry.descriptor.identity) === entry) {
      this.entries.delete(entry.descriptor.identity);
    }
    this.allEntries.delete(entry);
    entry.dispose(false, reason);
  }

  acquire(
    descriptor: FetchDescriptor,
    consumer: ResourceController<unknown>,
    force = false,
    replace = false,
  ): FetchEntry {
    let entry: FetchEntry;
    if (descriptor.cache === false) {
      entry = new FetchEntry(this, descriptor);
      this.allEntries.add(entry);
    } else {
      const existing = replace
        ? undefined
        : this.entries.get(descriptor.identity);
      if (existing === undefined) {
        entry = new FetchEntry(this, descriptor);
        this.allEntries.add(entry);
      } else {
        entry = existing;
      }
      this.entries.set(descriptor.identity, entry);
      entry.upgradeCache(descriptor.cache);
    }

    entry.add(consumer);
    if (this.restoration !== undefined) this.restoration.start(entry, force);
    else if (force || entry.snapshot.status === 'idle' || entry.snapshot.status === 'error') {
      entry.start(force);
    }
    return entry;
  }

  readonly settleTimeoutMs = 5000;

  pending(): Iterable<Promise<unknown>> {
    return this.asking.values();
  }

  clear(): void {
    for (const entry of [...this.allEntries]) entry.dispose(true);
    this.entries.clear();
    this.allEntries.clear();
    this.restoration?.clear();
  }

  /**
   * Start every request over (`reloadData`), as after signing in as someone else. Cached data,
   * including `{ scope: 'app' }` and restored page data, is dropped. Each reader still in use
   * loads again with no data, so nothing shows what the previous request answered meanwhile.
   * A reader that was never started or was disposed starts nothing.
   */
  reload(): void {
    const readers: ResourceController<unknown>[] = [];
    for (const entry of [...this.allEntries]) {
      readers.push(...entry.consumers);
      entry.dispose(false);
    }
    this.entries.clear();
    this.allEntries.clear();
    this.restoration?.clear();
    for (const reader of readers) reader.reload();
  }
}

class ResourceController<T> {
  updates: LiveStamp[] = [];
  /** Another object after each write in place to what it reads (`fetchResourceWritten`). */
  written: object = {};
  /** The entry it was last told by, and that entry's `written` then. */
  private told: { readonly entry: FetchEntry; readonly written: object } | undefined;
  snapshot: MutableSnapshot<T> = initialSnapshot();
  entry: FetchEntry | null = null;
  disposed = false;
  private removeSignalListener: (() => void) | null = null;
  private _notifier: SnapshotNotifier<ResourceSnapshot<T>> | null = null;
  private _operationId = '';
  get operationId(): string {
    return this._operationId || (this._operationId = createRequestId());
  }
  set operationId(value: string) {
    this._operationId = value;
  }
  boundRefresh: (() => Promise<T>) | undefined;
  boundAbort: (() => void) | undefined;
  boundUpdate: ((change: (current: T | undefined) => T) => void) | undefined;
  boundMutate: ((change: (current: T | undefined) => void) => void) | undefined;

  constructor(
    readonly store: FetchStore,
    descriptor: FetchDescriptor,
    paused = false,
  ) {
    this.descriptor = descriptor;
    this.paused = paused;
    this.snapshot = initialSnapshot<T>(paused);

    if (!this.bindSignal(descriptor.signal)) {
      return;
    }

    if (!paused) {
      this.attach(false);
    }
  }

  descriptor: FetchDescriptor;
  paused: boolean;

  /** Shared by initial construction and optional request replay. */
  bindSignal(signal: AbortSignal | undefined): boolean {
    this.removeSignalListener?.();
    this.removeSignalListener = null;
    if (signal !== undefined) {
      const abort = () => this.abort(signalAbortReason(signal));
      if (signal.aborted) return false;
      signal.addEventListener('abort', abort, { once: true });
      this.removeSignalListener = () =>
        signal.removeEventListener('abort', abort);
    }
    return true;
  }

  attach(force: boolean, replace = false): void {
    if (this.disposed) {
      throw new Error('Cannot refresh a disposed fetch resource');
    }
    this.entry = this.store.acquire(
      this.descriptor,
      this as ResourceController<unknown>,
      force,
      replace,
    );
  }

  /**
   * Payload kept from before a rebind (`/api/s/${id}` with a new id) until the
   * new request has data, so changing an input refreshes instead of blanking.
   */
  private previous: { data: T } | null = null;

  /**
   * Keep the current payload visible across a rebind to another request. A
   * paused (`null`) target clears it: there is no request to refresh.
   */
  /** Load again from nothing after its entry was dropped (`FetchStore.reload`). */
  reload(): void {
    if (this.disposed || this.paused || this.entry !== null) return;
    this.previous = null;
    this.snapshot = initialSnapshot<T>();
    this.operationId = createRequestId();
    this.attach(false);
  }

  retainForRebind(paused: boolean): void {
    this.previous = !paused && this.snapshot.status === 'success'
      ? { data: this.snapshot.data as T }
      : null;
  }

  receive(entry: FetchEntry, snapshot: MutableSnapshot<unknown>): void {
    if (this.entry !== null && this.entry !== entry) return;
    this._operationId = entry.operationId;
    this.updates = entry.updates;
    if (this.told?.entry !== entry) {
      // Another request, whose data is another object if it differs. That it was written to before is no news here.
      this.told = { entry, written: entry.written };
    } else if (this.told.written !== entry.written) {
      this.told = { entry, written: entry.written };
      this.written = {};
    }
    if (this.previous !== null && snapshot.status !== 'success') {
      // The new request has no data yet: it refreshes what is on screen. A
      // failure keeps that data visible with the error, as a refresh does.
      const inFlight = snapshot.pending || snapshot.refreshing;
      this.snapshot = {
        ...snapshot,
        data: this.previous.data,
        status: 'success',
        pending: false,
        refreshing: inFlight,
      } as MutableSnapshot<T>;
    } else {
      if (snapshot.status === 'success') this.previous = null;
      const own = this.snapshot;
      own.data = snapshot.data as T | undefined;
      own.error = snapshot.error;
      own.status = snapshot.status;
      own.pending = snapshot.pending;
      own.refreshing = snapshot.refreshing;
      if (snapshot.streaming !== undefined || own.streaming !== undefined) {
        own.streaming = snapshot.streaming;
      }
    }
    this.notify();
  }

  detachFrom(entry: FetchEntry, reset = false): void {
    if (this.entry !== entry) return;
    this.entry = null;
    if (reset) {
      this.snapshot = initialSnapshot();
      this.notify();
    }
  }

  subscribe(listener: ResourceListener<T>): () => void {
    return (this._notifier ??= new SnapshotNotifier(() => publicSnapshot(this.snapshot))).subscribe(listener);
  }

  notify(): void {
    if (this._notifier !== null) this._notifier.notify();
  }

  refresh(): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('Cannot refresh a disposed fetch resource'));
    }
    if (this.paused) {
      return Promise.reject(
        new TypeError('Cannot refresh a fetch resource with a null target'),
      );
    }
    const signal = this.descriptor.signal;
    if (signal?.aborted) return Promise.reject(signalAbortReason(signal));
    if (this.entry === null) {
      this.operationId = createRequestId();
      this.attach(true);
    } else if (this.entry.request === null) {
      this.operationId = createRequestId();
    }
    const request = this.entry!.start(true) as Promise<T>;
    return signal === undefined
      ? request
      : loadTransport().then(m => m.abortable(() => request, signal));
  }

  abort(reason?: unknown): void {
    if (this.disposed) throw new Error('Cannot abort a disposed fetch resource');
    this.detach(true, reason);
  }

  private detach(notify: boolean, reason?: unknown): void {
    const entry = this.entry;
    if (entry !== null) {
      this.entry = null;
      entry.remove(this as ResourceController<unknown>, reason);
    }
    this.snapshot.pending = false;
    this.snapshot.refreshing = false;
    if (this.descriptor.stream !== undefined) this.snapshot.streaming = false;
    this.snapshot.status =
      this.snapshot.status === 'success' ? 'success' : 'idle';
    this.snapshot.error = null;
    if (notify) this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.detach(false);
    this.disposed = true;
    this.removeSignalListener?.();
    this.removeSignalListener = null;
    if (this._notifier !== null) this._notifier.clear();
  }
}
const controllers = getGlobalControllers() as WeakMap<object, ResourceController<unknown>>;
let hasFetchControllers = false;

/**
 * Class-backed handle so every `$fetch()` shares one hidden class and prototype accessors instead of
 * allocating 9 per-instance closures and accessor descriptors. Method getters cache bound closures
 * lazily on the controller so detached calls (`const { refresh } = res`) work identically while
 * read-only SSR paths allocate zero closures.
 */
class FetchResourceHandle<T> {
  readonly #controller: ResourceController<T>;

  constructor(controller: ResourceController<T>) {
    this.#controller = controller;
  }

  get data(): T | undefined { return this.#controller.snapshot.data; }
  get error(): import('./errors').RequestError | null { return this.#controller.snapshot.error; }
  get status(): ResourceSnapshot<T>['status'] { return this.#controller.snapshot.status; }
  get pending(): boolean { return this.#controller.snapshot.pending; }
  get refreshing(): boolean { return this.#controller.snapshot.refreshing; }
  get refresh(): () => Promise<T> {
    const controller = this.#controller;
    return controller.boundRefresh ??= () => controller.refresh();
  }
  get abort(): () => void {
    const controller = this.#controller;
    return controller.boundAbort ??= () => controller.abort();
  }
  get update(): (change: (current: T | undefined) => T) => void {
    const controller = this.#controller;
    return controller.boundUpdate ??= (change) => dispatchResourceWrite(this, change, false);
  }
  get mutate(): (change: (current: T | undefined) => void) => void {
    const controller = this.#controller;
    return controller.boundMutate ??= (change) => dispatchResourceWrite(this, change, true);
  }
  toJSON(): ResourceSnapshot<T> {
    return publicSnapshot(this.#controller.snapshot);
  }
}

export function createFetchResource<T>(
  store: FetchStore,
  environment: FetchEnvironment,
  target: string | URL | null,
  options: FetchOptions & { readonly validate?: StandardSchemaV1 },
): FetchResource<T> {
  const { descriptor, paused } = fetchDescriptor(
    environment,
    target,
    options,
  );
  // An uncached request is another one each time it is asked for.
  const asked = descriptor.cache === false ? undefined : askedOf(store);
  const held = asked?.get(descriptor.identity) as FetchResource<T> | undefined;
  if (held !== undefined && stillAsks(held, descriptor, paused)) return held;

  const resource = resourceObject(new ResourceController<T>(store, descriptor, paused));
  asked?.set(descriptor.identity, resource);
  return resource;
}

/** Whether it still is that request: not aborted or disposed, nor moved to another one by a declaration. */
function stillAsks(resource: FetchResource<unknown>, descriptor: FetchDescriptor, paused: boolean): boolean {
  const controller = resourceController(resource);
  return !controller.disposed && controller.paused === paused && (paused || controller.entry !== null)
    && equalDescriptor(controller.descriptor, descriptor);
}

function fetchDescriptor(
  environment: FetchEnvironment,
  target: string | URL | null,
  options: FetchOptions & { readonly validate?: StandardSchemaV1 },
): { descriptor: FetchDescriptor; paused: boolean } {
  const method = normalizeFetchMethod(options.method);
  const paused=target===null;
  if (!paused && method !== 'GET' && isSourceComputation() && !isEffectInvocation()) {
    throw new TypeError(`[auwla] ${method} actions must run from an event handler, effect or deferred callback`);
  }
  if (!paused && (method === 'GET' || method === 'HEAD') && options.body !== undefined) {
    throw new TypeError(`$fetch ${method} requests cannot include a body`);
  }
  const url = paused?'':resolveRequestURL(target, options.query, environment.baseURL);
  const body = paused ? undefined : options.body;
  // A read that names none has none to make, compare or fingerprint.
  const headers = paused || (options.headers === undefined && body === undefined) ? options.headers : new Headers(options.headers);
  if (body !== undefined && environment.prepareBody === undefined) {
    throw new TypeError('Request body encoding is not installed');
  }
  const preparedBody = body === undefined ? NO_BODY
    : environment.prepareBody!(body, headers as Headers);
  const key = options.key;
  const schema = options.validate;
  // Snapshot URL objects even when transfer support is installed later.
  const transferTarget = target instanceof URL ? url : target;
  const identity = paused ? 'paused' : fetchIdentity(
    url,
    method,
    headers,
    preparedBody.identity,
    key,
    schema,
  ) + (options.stream === undefined ? '' : `|stream:${options.stream}`);
  const descriptor: FetchDescriptor = new FetchDescriptorImpl(
    url,
    method,
    headers,
    preparedBody.body,
    preparedBody.identity,
    identity,
    normalizedCache(options.cache, method),
    schema,
    options.stream,
    options.signal,
    transferTarget,
    environment,
    key,
  );
  return { descriptor, paused };
}

function resourceObject<T>(
  controller: ResourceController<T>,
): FetchResource<T> {
  const resource = new FetchResourceHandle(controller);
  hasFetchControllers = true;
  controllers.set(resource, controller as ResourceController<unknown>);
  markKnownSourceObject(resource);
  return resource as unknown as FetchResource<T>;
}

export function resourceController<T>(
  resource: FetchResource<T>,
): ResourceController<T> {
  const controller = controllers.get(resource);
  if (controller === undefined) {
    throw new TypeError('Value is not a fetch resource from @auwla/data');
  }
  return controller as ResourceController<T>;
}

/**
 * The keys a mutation's response said it changed (`x-aw-updates`), kept for the promise a non-GET
 * call returns (`transparent-actions.ts`). Its request is disposed once it settles, so this is
 * where a caller holding only the promise, such as `optimistic`, still finds its confirmation.
 */
const actionUpdates = new WeakMap<object, readonly LiveStamp[]>();

export function recordActionUpdates(result: object, updates: readonly LiveStamp[]): void {
  actionUpdates.set(result, updates);
}

/** A request's confirmed updates, or those recorded for an action's promise. */
export function fetchResourceUpdates(resource: unknown): readonly LiveStamp[] {
  if (typeof resource !== 'object' || resource === null) return [];
  return controllers.get(resource)?.updates ?? actionUpdates.get(resource) ?? [];
}

export function fetchResourceIsFiniteStream(resource: unknown): boolean {
  const mode = typeof resource === 'object' && resource !== null ? controllers.get(resource)?.descriptor.stream : undefined;
  return mode === 'generator' || mode === 'page';
}

/**
 * A resource from `runtime.$fetch`, whose author reads `.status` and `.data` on it directly. The
 * compiler cannot tell it from an ambient `$fetch` source by looking, since it may arrive through any
 * call, so this says it is a value like any other and is not waited on or read through.
 *
 * The compiler goes by the method's name. Another object's `$fetch` can give anything, which stays as it is.
 */
const explicitResources = new WeakSet<object>();
let hasExplicitResources = false;

export function markExplicitResource<T>(resource: T): T {
  if (isFetchResource(resource)) {
    hasExplicitResources = true;
    explicitResources.add(resource);
  }
  return resource;
}

export function isExplicitResource(value: unknown): boolean {
  return hasExplicitResources && typeof value === 'object' && value !== null && explicitResources.has(value);
}

/** Internal capability check used by cross-runtime availability adapters (WeakMap avoids Proxy traps). */
export function isFetchResource(value: unknown): value is FetchResource<unknown> {
  return typeof value === 'object' && value !== null &&
    ((hasFetchControllers && controllers.has(value))
      || (readAdapter !== null && readAdapter.isReadResource(value))
      || (formAdapter !== null && formAdapter.isFormSource(value)));
}

export function fetchResourceIsLive(resource: FetchResource<unknown>): boolean {
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.readResourceIsLive(resource);
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return true;

  return !resourceController(resource).disposed;
}

export function subscribeFetchResource<T>(
  resource: FetchResource<T>,
  listener: ResourceListener<T>,
): () => void {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) {
    return formAdapter.subscribeFormSource(resource, listener as unknown as ResourceListener<unknown>);
  }
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.subscribeReadResource(resource, listener);
  const controller = resourceController(resource);
  if (controller.disposed) {
    throw new Error('Cannot subscribe to a disposed fetch resource');
  }
  return controller.subscribe(listener);
}

export function disposeFetchResource<T>(resource: FetchResource<T>): void {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return formAdapter.disposeFormSource(resource);
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.disposeReadResource(resource);
  resourceController(resource).dispose();
}

/** @internal Owned holders retire with their staged component; borrowed
 * holders survive and need an explicit retry before a fresh render generation. */
export function retryFetchResourceIfLive<T>(resource: FetchResource<T>): Promise<unknown> {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return Promise.resolve();
  if (readAdapter !== null && readAdapter.isReadResource(resource)) {
    return readAdapter.readResourceIsLive(resource) ? resource.refresh() : Promise.resolve();
  }
  return resourceController(resource).disposed ? Promise.resolve() : resource.refresh();
}

/** Rebind one stable resource when compiler-tracked request inputs change. */
export function rebindFetchResource<T>(
  resource: FetchResource<T>,
  target: string | URL | null,
  options: FetchOptions & { readonly validate?: StandardSchemaV1 } = {},
): void {
  const controller = resourceController(resource);
  const { descriptor, paused } = fetchDescriptor(controller.store.environment, target, options);
  if (controller.disposed) {
    throw new Error('Cannot rebind a disposed fetch resource');
  }
  const unchanged =
    controller.paused === paused &&
    equalDescriptor(controller.descriptor, descriptor);
  if (unchanged) return;

  controller.operationId = createRequestId();

  const replaceSharedIdentity =
    !paused &&
    controller.descriptor.identity === descriptor.identity;
  const previous = controller.entry;
  if (previous !== null) {
    controller.entry = null;
    previous.remove(controller as ResourceController<unknown>);
  }
  controller.descriptor = descriptor;
  controller.paused = paused;
  controller.retainForRebind(paused);
  controller.snapshot = initialSnapshot(paused);

  if (!controller.bindSignal(descriptor.signal) || paused) {
    controller.notify();
    return;
  }
  controller.attach(false, replaceSharedIdentity);
}

/**
 * Move a freshly-created source behind this stable public resource. Imported
 * colorless factories own their argument-to-request mapping, so compiler
 * replay adopts their result instead of interpreting those arguments as a
 * raw fetch URL and options tuple.
 */
export function rebindFetchResourceFrom<T>(
  resource: FetchResource<T>,
  candidate: FetchResource<T>,
): void {
  if (readAdapter !== null && readAdapter.isReadResource(resource) && readAdapter.isReadResource(candidate)) {
    readAdapter.adoptReadResource(resource, candidate);
    return;
  }
  const controller = resourceController(resource);
  const incoming = resourceController(candidate);
  if (incoming === controller) return;
  if (controller.disposed || incoming.disposed) {
    throw new Error('Cannot rebind a disposed fetch resource');
  }
  if (incoming.store !== controller.store) {
    incoming.dispose();
    throw new TypeError('Cannot rebind fetch resources from different data runtimes');
  }

  const unchanged =
    controller.paused === incoming.paused &&
    equalDescriptor(controller.descriptor, incoming.descriptor);
  if (unchanged) {
    incoming.dispose();
    return;
  }

  controller.operationId = incoming.operationId;

  const previous = controller.entry;
  if (previous !== null) {
    controller.entry = null;
    previous.remove(controller as ResourceController<unknown>);
  }
  controller.descriptor = incoming.descriptor;
  controller.paused = incoming.paused;
  controller.retainForRebind(controller.paused);
  controller.snapshot = initialSnapshot(controller.paused);

  if (!controller.bindSignal(controller.descriptor.signal) || controller.paused) {
    incoming.dispose();
    controller.notify();
    return;
  }

  const next = incoming.entry;
  if (next === null) {
    incoming.dispose();
    controller.notify();
    return;
  }

  // Attach the stable consumer before removing the temporary one. This is
  // essential for cache:false requests: dropping the last consumer aborts
  // the in-flight request.
  controller.entry = next;
  next.add(controller as ResourceController<unknown>);
  next.remove(incoming as ResourceController<unknown>);
  incoming.entry = null;
  incoming.dispose();
}

export function fetchResourceSnapshot<T>(
  resource: FetchResource<T>,
): ResourceSnapshot<T> {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return formAdapter.formSourceSnapshot(resource) as ResourceSnapshot<T>;
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.readResourceSnapshot(resource);
  return publicSnapshot(resourceController(resource).snapshot);
}

/** Whether a `$fetch` resource currently has a `null` target. */
export function fetchResourceIsPaused<T>(resource: FetchResource<T>): boolean {
  return !(formAdapter !== null && formAdapter.isFormSource(resource))
    && !(readAdapter !== null && readAdapter.isReadResource(resource))
    && resourceController(resource).paused;
}

/**
 * The snapshot as payload readers (render sites, derivations, readiness) see
 * it. A paused resource reports `idle` publicly, but its payload is a known
 * `null`, so nothing that depends on the payload waits for it.
 */
export function fetchResourcePayloadSnapshot<T>(
  resource: FetchResource<T>,
): ResourceSnapshot<T> {
  // Its state itself, not a copy: a render asks many times, and reads the answer at once.
  if (hasFetchControllers) {
    const controller = controllers.get(resource);
    if (controller !== undefined) {
      const snapshot = controller.snapshot as ResourceSnapshot<T>;
      return controller.paused ? { ...snapshot, data: null as T, status: 'success' } as ResourceSnapshot<T> : snapshot;
    }
  }
  if (readAdapter !== null) {
    const read = readAdapter.tryReadResourcePayloadSnapshot(resource);
    if (read !== undefined) return read as ResourceSnapshot<T>;
  }
  return fetchResourceSnapshot(resource);
}

/**
 * Single-pass WeakMap check + payload snapshot lookup for any fetch, read, or form resource.
 * Returns `undefined` when `value` is not a resource (Proxy-safe: never reads properties on `value`).
 */
export function tryFetchResourcePayloadSnapshot(
  value: object,
): ResourceSnapshot<unknown> | undefined {
  if (hasFetchControllers) {
    const controller = controllers.get(value);
    if (controller !== undefined) {
      const snapshot = controller.snapshot as ResourceSnapshot<unknown>;
      return controller.paused ? { ...snapshot, data: null, status: 'success' } as ResourceSnapshot<unknown> : snapshot;
    }
  }
  if (readAdapter !== null) {
    const read = readAdapter.tryReadResourcePayloadSnapshot(value);
    if (read !== undefined) return read;
  }
  if (formAdapter !== null && formAdapter.isFormSource(value)) return formAdapter.formSourceSnapshot(value);
  return undefined;
}

/**
 * Another value after each write to the data in place. The data is the same object then, so this is how a
 * notification of such a write is told from one that changed nothing (`statusOnly` in `transparent.ts`).
 */
export function fetchResourceWritten(resource: FetchResource<unknown>): unknown {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return formAdapter.formSourceVersion(resource);
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.readResourceWritten(resource);
  return resourceController(resource).written;
}

/** Identity of the current execution behind one hidden fetch resource. */
export function fetchResourceOperationId<T>(
  resource: FetchResource<T>,
): string {
  if (formAdapter !== null && formAdapter.isFormSource(resource)) return formAdapter.formSourceOperationId(resource);
  if (readAdapter !== null && readAdapter.isReadResource(resource)) return readAdapter.readResourceOperationId(resource);
  return resourceController(resource).operationId;
}

/**
 * An explicit base wins. `null` means "no base", so a server render never picks
 * up a process-wide `location` that belongs to no request. Only an omitted base
 * falls back to the page's location.
 */
function resolveBaseURL(baseURL: string | URL | null | undefined): string | URL | undefined {
  if (baseURL === null) {
    return undefined;
  }

  if (baseURL !== undefined) {
    return baseURL;
  }

  return typeof location === 'undefined' ? undefined : location.href;
}

const DIRECT_FETCH_SYMBOL = Symbol.for('auwla:direct-fetch');

export function createFetchEnvironment(
  fetcher: import('./types').DataRuntimeOptions['fetch'],
  baseURL: string | URL | null | undefined,
  webSocket?: typeof WebSocket,
): FetchEnvironment {
  const resolvedBaseURL = resolveBaseURL(baseURL);
  const directFetch = fetcher === undefined ? undefined : (fetcher as { readonly [DIRECT_FETCH_SYMBOL]?: unknown })[DIRECT_FETCH_SYMBOL];
  return {
    baseURL: resolvedBaseURL,
    nativeFetch: fetcher === undefined,
    ...(directFetch === undefined ? {} : { directFetch }),
    ...(webSocket === undefined ? {} : { webSocket }),
    fetch() {
      const implementation = fetcher ?? globalThis.fetch;
      if (implementation === undefined) {
        throw new Error('No fetch implementation is available');
      }
      // The browser sends the server's own endpoints below the application's base (`server-base.ts`).
      // In development, the devtools see each request (`live-diagnostics.ts`).
      const base = fetchBelowBase(implementation);
      return (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined
        && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false
        ? base
        : withServerDiagnostics(base);
    },
  };
}
