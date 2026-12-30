import { getGlobalControllers, markKnownSourceObject } from './global-controllers';
import { isEffectInvocation } from '@auwla/runtime';
import { isSourceComputation } from './source-scope';
import { askedOf, type AskedStore } from './asking';
import {
  isAbortError,
  rejectedTransport,
  toRequestError,
} from './errors';
import { SnapshotNotifier } from './notifications';
import { dispatchResourceWrite } from './resource-write-capability';
import { LiveProtection, updateStamps, type LiveStamp } from './live-protocol';
import { liveDiagnosticName, liveDiagnosticId, withServerDiagnostics } from './live-diagnostics';
import {
  disposeFormSource,
  formSourceOperationId,
  formSourceSnapshot,
  formSourceVersion,
  isFormSource,
  subscribeFormSource,
  type FormSource,
} from './forms';
import {
  adoptReadResource,
  disposeReadResource,
  isReadResource,
  readResourceIsLive,
  readResourceOperationId,
  readResourceSnapshot,
  readResourceWritten,
  subscribeReadResource,
  tryReadResourcePayloadSnapshot,
} from './read-resource';
import { isSameObject, keepEqual } from './same-data';
import {
  abortable,
  abortReason,
  Cancellation,
  decodeResponse,
  fetchIdentity,
  normalizeFetchMethod,
  normalizedHeaders,
  type PreparedRequestBody,
  resolveRequestURL,
} from './request';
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

const FETCH_INIT = Symbol.for('auwla:fetch-init');

interface FetchInitMeta {
  readonly headers: HeadersInit | undefined;
  readonly cancellation: Cancellation;
}

class FetchEntry {
  // Computed lazily: only live/streaming diagnostics ever read a source's diagnostic id, so ordinary
  // `$fetch` calls avoid `process.env.NODE_ENV` lookups on Node.
  private _diagnosticId: string | null | undefined = undefined;
  private get diagnosticId(): string | undefined {
    if (this._diagnosticId === undefined) this._diagnosticId = liveDiagnosticId('source') ?? null;
    return this._diagnosticId ?? undefined;
  }
  updates: LiveStamp[] = [];
  private liveProtection: LiveProtection | undefined;
  get protection(): LiveProtection {
    return this.liveProtection ??= new LiveProtection(value => {
      this.snapshot.data = this.taken(value);
      this.snapshot.pending = false;
      this.snapshot.refreshing = false;
      this.snapshot.status = 'success';
      this.snapshot.error = null;
      this.hasData = true;
      this.emit();
    }, {
      source: liveDiagnosticName(this.descriptor.url),
      method: this.descriptor.method, sourceId: this.diagnosticId ?? this.operationId,
    });
  }
  readonly consumers = new Set<ResourceController<unknown>>();
  snapshot: MutableSnapshot<unknown> = initialSnapshot();
  hasData = false;
  /** Another object after each write in place, which leaves the data the same object (`fetchResourceWritten`). */
  written: object = {};
  cache: Exclude<FetchCache, false>;
  private asked: Promise<unknown> | null = null;
  controller: Cancellation | null = null;
  operationId = createRequestId();
  private pendingOperationId: string | null = null;
  private generation = 0;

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
  restoreValidated(data:PromiseLike<unknown>,revalidate:boolean,streaming?:boolean):Promise<unknown> {
    this.cancelRequest();
    const generation=++this.generation;
    // `pending` means no data yet; with data on screen a request is a refresh.
    this.snapshot.pending=!this.hasData;this.snapshot.refreshing=this.hasData;
    this.snapshot.status=this.hasData?'success':'pending';
    const request=Promise.resolve(data).then(value=>{
      if(generation !== this.generation)return;
      this.snapshot={data:value,error:null,status:'success',pending:false,refreshing:revalidate,...(streaming?{streaming:true}:{})};
      this.hasData=true;this.emit();return value;
    },error=>{
      if(generation !== this.generation)return;
      this.snapshot.error=toRequestError(error);this.snapshot.status=this.hasData?'success':'error';
      this.snapshot.pending=false;this.snapshot.refreshing=false;this.emit();throw this.snapshot.error;
    }).finally(()=>{if(generation===this.generation)this.request=null;});
    this.request=request;request.catch(()=>{});return request;
  }

  cancelDeferredStart(): void {
    this.store.restoration?.release(this);
    this.pendingOperationId = null;
  }

  /** Asks for the data. What the request is made with is read by whoever makes a real one of it. */
  private transport(cancellation: Cancellation): Promise<Response> {
    const { url, method, headers, body } = this.descriptor;
    let given = headers;
    const init: RequestInit & { readonly [FETCH_INIT]: FetchInitMeta } = {
      method,
      get headers() { return given ??= new Headers(); },
      body,
      get signal() { return cancellation.signal; },
      [FETCH_INIT]: { headers, cancellation },
    };
    return this.store.environment.fetch()(url, init);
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
    const controller = new Cancellation();
    this.controller = controller;
    this.snapshot.error = null;
    // `pending` means no data yet; with data on screen a request is a refresh.
    this.snapshot.pending = !this.hasData;
    this.snapshot.refreshing = this.hasData;
    this.snapshot.status = this.hasData ? 'success' : 'pending';
    this.emit();

    const streaming = this.descriptor.stream !== undefined;
    const streamRequest = streaming ? this.store.environment.stream?.(this.descriptor, controller.signal, {
      ...(this.diagnosticId ? { diagnosticSourceId: this.diagnosticId } : {}),
      value: (data, stamp) => {
        if (generation !== this.generation || controller.aborted) return;
        if (stamp !== undefined) this.protection.receive(data, stamp);
        else {
          this.snapshot.data = this.taken(data);
          this.snapshot.status = 'success';
          this.snapshot.pending = false;
          this.snapshot.refreshing = false;
          this.hasData = true;
          this.emit();
        }
      },
      state: (open, error) => {
        if (generation !== this.generation || controller.aborted) return;
        this.snapshot.streaming = open;
        if (error !== undefined) {
          this.snapshot.error = toRequestError(error);
          this.snapshot.status = this.hasData ? 'success' : 'error';
          this.snapshot.pending = false;
          this.snapshot.refreshing = false;
        }
        this.emit();
      },
      updates: stamps => { if (generation === this.generation) this.updates = stamps; },
    }) : undefined;
    const request = (streaming ? streamRequest ?? Promise.reject(new Error('Streaming transport is not installed')) : controller.race(
      () => this.transport(controller).then(response => {
        if (controller.aborted) throw abortReason(controller.signal);
        this.updates = updateStamps(response.headers.get('x-aw-updates'));
        return decodeResponse(response, this.descriptor.schema, this.store.environment.readJson);
      }, rejectedTransport),
    ))
      .then(
        answer => {
          if (generation !== this.generation) return answer;
          if (streaming) {
            this.request = null;
            return answer;
          }
          const data = this.taken(answer);
          this.snapshot = {
            data,
            error: null,
            status: 'success',
            pending: false,
            refreshing: false,
          };
          this.hasData = true;
          try {
            this.emit();
          } finally {
            if (generation === this.generation) {
              this.request = null;
              this.controller = null;
            }
          }
          return data;
        },
        error => {
          if (generation !== this.generation) throw error;
          try {
            if (controller.aborted || isAbortError(error)) {
              this.snapshot.pending = false;
              this.snapshot.refreshing = false;
              this.snapshot.status = this.hasData ? 'success' : 'idle';
              this.emit();
              throw error;
            }
            this.snapshot.error = toRequestError(error);
            this.snapshot.pending = false;
            this.snapshot.refreshing = false;
            this.snapshot.status = this.hasData ? 'success' : 'error';
            this.emit();
            throw this.snapshot.error;
          } finally {
            if (generation === this.generation) {
              this.request = null;
              if (!streaming) this.controller = null;
            }
          }
        },
      );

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
  operationId = createRequestId();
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
      const abort = () => this.abort(abortReason(signal));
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
    this.operationId = entry.operationId;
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
      this.snapshot = { ...snapshot } as MutableSnapshot<T>;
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
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    if (this.entry === null) {
      this.operationId = createRequestId();
      this.attach(true);
    } else if (this.entry.request === null) {
      this.operationId = createRequestId();
    }
    const request = this.entry!.start(true) as Promise<T>;
    return signal === undefined
      ? request
      : abortable(() => request, signal);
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
  const preparedBody = body === undefined ? {body:undefined,identity:'none'}
    : environment.prepareBody!(body, headers as Headers);
  const key = options.key;
  const schema = options.validate;
  // Snapshot URL objects even when transfer support is installed later.
  const transferTarget = target instanceof URL ? url : target;
  let transferIdentity: string | null | undefined;
  const descriptor: FetchDescriptor = {
    url,
    method,
    headers,
    body: preparedBody.body,
    bodyIdentity: preparedBody.identity,
    identity: paused?'paused':fetchIdentity(
      url,
      method,
      headers,
      preparedBody.identity,
      key,
      schema,
    ) + (options.stream === undefined ? '' : `|stream:${options.stream}`),
    get transferIdentity() {
      if (transferTarget === null || environment.transferIdentity === undefined) return null;
      if (transferIdentity === undefined) {
        const identity = environment.transferIdentity(transferTarget, url, method,
          headers as Headers | undefined, preparedBody.identity, key, schema);
        transferIdentity = options.stream === undefined ? identity : `${identity}|stream:${options.stream}`;
      }
      return transferIdentity;
    },
    cache: normalizedCache(options.cache, method),
    schema,
    stream: options.stream,
    signal: options.signal,
  };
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
    ((hasFetchControllers && controllers.has(value)) || isReadResource(value) || isFormSource(value));
}

export function fetchResourceIsLive(resource: FetchResource<unknown>): boolean {
  if (isReadResource(resource)) return readResourceIsLive(resource);
  if (isFormSource(resource)) return true;

  return !resourceController(resource).disposed;
}

export function subscribeFetchResource<T>(
  resource: FetchResource<T>,
  listener: ResourceListener<T>,
): () => void {
  if (isFormSource(resource)) {
    return subscribeFormSource(resource, listener as unknown as ResourceListener<FormSource<unknown>>);
  }
  if (isReadResource(resource)) return subscribeReadResource(resource, listener);
  const controller = resourceController(resource);
  if (controller.disposed) {
    throw new Error('Cannot subscribe to a disposed fetch resource');
  }
  return controller.subscribe(listener);
}

export function disposeFetchResource<T>(resource: FetchResource<T>): void {
  if (isFormSource(resource)) return disposeFormSource(resource);
  if (isReadResource(resource)) return disposeReadResource(resource);
  resourceController(resource).dispose();
}

/** @internal Owned holders retire with their staged component; borrowed
 * holders survive and need an explicit retry before a fresh render generation. */
export function retryFetchResourceIfLive<T>(resource: FetchResource<T>): Promise<unknown> {
  if (isFormSource(resource)) return Promise.resolve();
  if (isReadResource(resource)) {
    return readResourceIsLive(resource) ? resource.refresh() : Promise.resolve();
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
  if (isReadResource(resource) && isReadResource(candidate)) {
    adoptReadResource(resource, candidate);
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
  if (isFormSource(resource)) return formSourceSnapshot(resource) as ResourceSnapshot<T>;
  if (isReadResource(resource)) return readResourceSnapshot(resource);
  return publicSnapshot(resourceController(resource).snapshot);
}

/** Whether a `$fetch` resource currently has a `null` target. */
export function fetchResourceIsPaused<T>(resource: FetchResource<T>): boolean {
  return !isFormSource(resource) && !isReadResource(resource) && resourceController(resource).paused;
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
  const read = tryReadResourcePayloadSnapshot(resource);
  if (read !== undefined) return read as ResourceSnapshot<T>;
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
  const read = tryReadResourcePayloadSnapshot(value);
  if (read !== undefined) return read;
  if (isFormSource(value)) return formSourceSnapshot(value) as ResourceSnapshot<unknown>;
  return undefined;
}

/**
 * Another value after each write to the data in place. The data is the same object then, so this is how a
 * notification of such a write is told from one that changed nothing (`statusOnly` in `transparent.ts`).
 */
export function fetchResourceWritten(resource: FetchResource<unknown>): unknown {
  if (isFormSource(resource)) return formSourceVersion(resource);
  if (isReadResource(resource)) return readResourceWritten(resource);
  return resourceController(resource).written;
}

/** Identity of the current execution behind one hidden fetch resource. */
export function fetchResourceOperationId<T>(
  resource: FetchResource<T>,
): string {
  if (isFormSource(resource)) return formSourceOperationId(resource);
  if (isReadResource(resource)) return readResourceOperationId(resource);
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

export function createFetchEnvironment(
  fetcher: import('./types').DataRuntimeOptions['fetch'],
  baseURL: string | URL | null | undefined,
  webSocket?: typeof WebSocket,
): FetchEnvironment {
  const resolvedBaseURL = resolveBaseURL(baseURL);
  return {
    baseURL: resolvedBaseURL,
    nativeFetch: fetcher === undefined,
    ...(webSocket === undefined ? {} : { webSocket }),
    fetch() {
      const implementation = fetcher ?? globalThis.fetch;
      if (implementation === undefined) {
        throw new Error('No fetch implementation is available');
      }
      // The browser sends the server's own endpoints below the application's base (`server-base.ts`).
      // In development, the devtools see each request (`live-diagnostics.ts`).
      return withServerDiagnostics(fetchBelowBase(implementation));
    },
  };
}
