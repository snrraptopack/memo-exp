/**
 * The request a page makes of its own server while it renders (`createServerFetch`,
 * `application-handler.ts`): it never leaves the process. On Node a `Request` costs more than the
 * server function it is for: a parsed URL, two `Headers`, and an abort signal that follows two others.
 * The route needs its address and its method, and most functions need nothing of it. So this keeps
 * what the page asked with, and makes the rest when something reads it.
 *
 * Only where `new Request(request)` and `fetch(request)` take it: the host a build writes for Node
 * (`@auwla/adapters`, `node-globals.ts`), whose own requests are made the same way. Everywhere else
 * a page's request is a real one.
 */

/** Where `node-globals.ts` finds the real request. */
const REAL_REQUEST = Symbol.for('auwla:real-request');
const ACCEPTED = Symbol.for('auwla:accepts-node-requests');
/** Attached by `@auwla/data` `FetchEntry.transport` so we can read raw headers/cancellation without invoking lazy getters. */
const FETCH_INIT = Symbol.for('auwla:fetch-init');

export interface FetchInitMeta {
  readonly headers: HeadersInit | undefined;
  readonly cancellation: { readonly aborted: boolean; readonly signal: AbortSignal };
}

export function fetchInitMeta(init: RequestInit | undefined): FetchInitMeta | undefined {
  return init === undefined ? undefined : Reflect.get(init, FETCH_INIT) as FetchInitMeta | undefined;
}

/** The requests pages make of their own server, whichever kind they are: their answers stay in the process. */
export const pageRequests = new WeakSet<Request>();

/** What a page's own request carries of the browser's: who asks, and in which language. */
const FORWARDED_REQUEST_HEADERS = ['cookie', 'authorization', 'accept-language', 'user-agent'];

/** Whether the parent request has any header that an in-memory request must forward. */
export function hasForwardedHeaders(parent: Request): boolean {
  const { headers } = parent;
  for (let i = 0; i < FORWARDED_REQUEST_HEADERS.length; i++) {
    if (headers.get(FORWARDED_REQUEST_HEADERS[i]!) !== null) return true;
  }
  return false;
}

/** The page's headers, with what the browser sent and the page didn't name. */
export function forwardedHeaders(own: HeadersInit | undefined, parent: Request): Headers {
  const headers = new Headers(own);
  for (let i = 0; i < FORWARDED_REQUEST_HEADERS.length; i++) {
    const name = FORWARDED_REQUEST_HEADERS[i]!;
    const value = parent.headers.get(name);
    if (value !== null && !headers.has(name)) headers.set(name, value);
  }
  return headers;
}

/** The signals that stop a page's request: its reader's, and the browser's own request. */
export function signalOf(signals: readonly (AbortSignal | null | undefined)[]): AbortSignal | undefined {
  const given = signals.filter((signal): signal is AbortSignal => signal !== undefined && signal !== null);
  return given.length < 2 ? given[0] : AbortSignal.any(given);
}

/** Zero-allocation 2-signal specialization of `signalOf` for in-memory `$fetch`. */
export function signalOfTwo(
  first: AbortSignal | null | undefined,
  second: AbortSignal | null | undefined,
): AbortSignal | undefined {
  if (first === undefined || first === null) return second ?? undefined;
  if (second === undefined || second === null || second === first) return first;
  return AbortSignal.any([first, second]);
}

export class InnerRequest {
  readonly #url: string;
  readonly #method: 'GET' | 'HEAD';
  readonly #parent: Request;
  readonly #init: RequestInit;
  readonly #meta: FetchInitMeta | undefined;
  #headers: Headers | undefined;
  #signal: AbortSignal | undefined;
  #real: Request | undefined;

  private constructor(url: string, method: 'GET' | 'HEAD', parent: Request, init: RequestInit) {
    this.#url = url;
    this.#method = method;
    this.#parent = parent;
    this.#init = init;
    this.#meta = fetchInitMeta(init);
  }

  /** `url` is one the URL standard keeps as it is. */
  static of(url: string, parent: Request, init: RequestInit): Request | undefined {
    const { method = 'GET', body } = init;
    if (Reflect.get(globalThis, ACCEPTED) !== true || (method !== 'GET' && method !== 'HEAD') || (body !== undefined && body !== null)) return undefined;
    return new InnerRequest(url, method, parent, init) as unknown as Request;
  }

  /** How a function's value is asked for (`x-aw-stream`), which a browser's own headers never say. */
  static streamMode(request: Request): string | null {
    if (!(#parent in request)) return request.headers.get('x-aw-stream');
    const own = request as unknown as InnerRequest;
    const headers = own.#headers ?? (own.#meta !== undefined ? own.#meta.headers : own.#init.headers);
    if (headers === undefined) return null;
    return (headers instanceof Headers ? headers : new Headers(headers)).get('x-aw-stream');
  }

  /** Throws if whoever this is for has left, without making a signal to ask. */
  static checkReader(request: Request): void {
    if (#parent in request) {
      const own = request as unknown as InnerRequest;
      own.#parent.signal.throwIfAborted();
      if (own.#meta !== undefined) {
        if (own.#meta.cancellation.aborted) own.#meta.cancellation.signal.throwIfAborted();
      } else {
        own.#init.signal?.throwIfAborted();
      }
    } else {
      request.signal.throwIfAborted();
    }
  }

  /** For `new Request(request)` and `fetch(request)`. */
  [REAL_REQUEST](): Request {
    return this.#asReal();
  }

  // Getters rather than own fields: Bun defines `url` and `method` as readonly getters on Request.prototype.
  get url(): string { return this.#url; }
  get method(): 'GET' | 'HEAD' { return this.#method; }

  get headers(): Headers {
    return this.#headers ??= forwardedHeaders(this.#meta !== undefined ? this.#meta.headers : this.#init.headers, this.#parent);
  }

  get signal(): AbortSignal {
    return this.#signal ??= signalOf([this.#parent.signal, this.#init.signal])!;
  }

  get body(): null { return null; }
  get bodyUsed(): boolean { return false; }
  text(): Promise<string> { return Promise.resolve(''); }
  json(): Promise<unknown> { return this.#asReal().json(); }
  arrayBuffer(): Promise<ArrayBuffer> { return this.#asReal().arrayBuffer(); }
  blob(): Promise<Blob> { return this.#asReal().blob(); }
  bytes(): Promise<Uint8Array> { return this.#asReal().bytes(); }
  formData(): Promise<FormData> { return this.#asReal().formData(); }
  clone(): Request { return this.#asReal().clone(); }

  get cache(): Request['cache'] { return this.#asReal().cache; }
  get credentials(): Request['credentials'] { return this.#asReal().credentials; }
  get destination(): Request['destination'] { return this.#asReal().destination; }
  get duplex(): string { return 'half'; }
  get integrity(): string { return this.#asReal().integrity; }
  get isHistoryNavigation(): boolean { return false; }
  get isReloadNavigation(): boolean { return false; }
  get keepalive(): boolean { return this.#asReal().keepalive; }
  get mode(): Request['mode'] { return this.#asReal().mode; }
  get redirect(): Request['redirect'] { return this.#asReal().redirect; }
  get referrer(): string { return this.#asReal().referrer; }
  get referrerPolicy(): Request['referrerPolicy'] { return this.#asReal().referrerPolicy; }
  get [Symbol.toStringTag](): string { return 'Request'; }

  #asReal(): Request {
    return this.#real ??= new Request(this.url, { ...this.#init, headers: this.headers, signal: this.signal });
  }
}

// What `instanceof Request` looks at. Not `extends`, whose constructor would make a real one.
if (typeof Request !== 'undefined') Object.setPrototypeOf(InnerRequest.prototype, Request.prototype);
