/**
 * What the router and its server-function routes share: how a handler's value becomes a
 * response, how a server page a function returns is rendered, where a request's stream errors are
 * reported, and the brand that marks a route as a server function's.
 */
import type { StandardSchemaV1 } from '@auwla/data';
import { isServerPage } from './page-definition';
import { assertNothingLost, hostJson, hostText, inDevelopment, jsonResponse, textResponse, type HeaderValues } from './json-check';
import { jsonCopy } from './json-copy';
import type { ServerContext, ServerFunctionRouteParameter, ServerRoute } from './http-router';

/**
 * String-keyed brand: route objects cross module instances (dev-server vs
 * host), where a Symbol identity would not match.
 */
export const SERVER_FUNCTION_ROUTE_KEY = '__memoDomServerFunctionRoute';

/** Direct in-process invocation descriptor for eligible GET server functions during SSR. */
export interface DirectServerFunctionRoute<TLocals extends object, TPlatform, TServices extends object> {
  readonly id: string;
  readonly path: string;
  readonly parameters: readonly ServerFunctionRouteParameter[];
  readonly schemaInput: boolean;
  readonly input: StandardSchemaV1 | undefined;
  readonly handler: (context: ServerContext<TLocals, TPlatform, TServices>, ...args: unknown[]) => unknown;
}

export type InternalServerFunctionRoute<TLocals extends object, TPlatform, TServices extends object> =
  ServerRoute<TLocals, TPlatform, TServices> & {
    readonly [SERVER_FUNCTION_ROUTE_KEY]?: true;
    readonly __awLive?: boolean;
    readonly __awNativeForm?: boolean;
    /** A WebSocket function: its socket checks access again on each message (`live-access.ts`). */
    readonly __awSocket?: boolean;
    /** Eligible for direct in-process SSR invocation without HTTP request/response boxing. */
    readonly __awDirect?: DirectServerFunctionRoute<TLocals, TPlatform, TServices>;
  };

type FunctionContext = ServerContext<object, unknown, object>;

/**
 * What the framework keeps with a server function's call, for an answer that goes on after the
 * handler returned. A class, with nothing made for a call until it is used: every call has one.
 */
export class FunctionCall {
  /** Set once the context it is kept on exists. */
  context: FunctionContext | undefined;
  /** The request's own dispatch, for the `$fetch` of a page the function returns, or what makes it. */
  fetch: typeof globalThis.fetch | undefined;
  makeFetch: ((context: never) => typeof globalThis.fetch) | undefined;
  readonly #request: Request;
  readonly #onError: ((error: unknown, context: never) => Response | Promise<Response>) | undefined;

  constructor(request: Request, onError: ((error: unknown, context: never) => Response | Promise<Response>) | undefined) {
    this.#request = request;
    this.#onError = onError;
  }

  /** Reports a failure of a live or streamed body, which runs after the dispatch's `try` has ended. */
  async report(error: unknown): Promise<void> {
    // Headers/status are already committed: use onError for server-side
    // observation, discard its replacement response and release its body.
    if (this.#onError === undefined) {
      reportUnhandledError(this.#request, error);
      return;
    }
    const response = await this.#onError(error, this.context as never);
    await response.body?.cancel();
  }

  pageFetch(): typeof globalThis.fetch | undefined {
    return this.fetch ??= this.makeFetch?.(this.context as never);
  }
}

/** On the context, `undefined` for anything but a server function. Native hosts may load several copies of this package. */
export const FUNCTION_CALL = Symbol.for('auwla:function-call');

function functionCall(context: object): FunctionCall | undefined {
  return Reflect.get(context, FUNCTION_CALL) as FunctionCall | undefined;
}

export function streamErrorReporter(context: object): ((error: unknown) => Promise<void>) | undefined {
  const call = functionCall(context);
  return call === undefined ? undefined : (error) => call.report(error);
}

/** @internal Same request dispatch capability already used by document SSR. */
export function installServerPageFetch(context: object, fetch: typeof globalThis.fetch): void {
  const call = functionCall(context);
  if (call !== undefined) call.fetch = fetch;
}

/** The same, made only if the function returns a page. */
export function makeServerPageFetch(context: object, make: (context: never) => typeof globalThis.fetch): void {
  const call = functionCall(context);
  if (call !== undefined) call.makeFetch = make;
}

/**
 * Whether a function's value is sent as it is: not a page to render (`serverFunctionValue`). In
 * development, also checks that JSON keeps all of it.
 */
export function isOrdinaryValue(value: unknown, context: ServerContext<object, unknown, object>): boolean {
  if (isServerPage(value)) return false;
  if (inDevelopment()) assertNothingLost(value, context.url.pathname);
  return true;
}

/** A server page a function returned, rendered (or streamed) for this request; any other value as is. */
export async function serverFunctionValue(
  value: unknown,
  context: ServerContext<object, unknown, object>,
  fetchContext: object = context,
  html = false,
): Promise<unknown> {
  if (isOrdinaryValue(value, context) || !isServerPage(value)) return value;
  const { renderServerPage, serverPageResponse, serverPageUpdates, serverPageStreamResponse } = await import('./page');
  const pageFetch = functionCall(fetchContext)?.pageFetch();
  const options = {
    // The function's own path, at the root: a base the app is served below was taken off it
    // (`base-path.ts`), so the page reads its routes from `/`, not below the base.
    url: context.url.href, basePath: '/', signal: context.request.signal, routedContext: context,
    ...(pageFetch === undefined ? {} : { fetch: pageFetch }),
  };
  if (context.request.headers.get('x-aw-page-stream') === '1' && context.request.headers.get('x-aw-stream') !== 'snapshot') {
    const updates = serverPageUpdates(value, options);
    return html ? serverPageStreamResponse(updates, context.request, streamErrorReporter(fetchContext)) : updates;
  }
  const rendered = await renderServerPage(value, options);
  return html ? serverPageResponse(rendered) : rendered;
}

/** A consistency retry owns its discarded body/iterator, not the eventual caller. */
export async function discardServerFunctionValue(value: unknown): Promise<void> {
  if (value instanceof Response) await value.body?.cancel();
  else if (value !== null && typeof value === 'object' && Symbol.asyncIterator in value) {
    const iterator = (value as AsyncIterable<unknown>)[Symbol.asyncIterator]();
    await iterator.return?.();
  }
}

/**
 * A handler's value as a response: nothing is a 204, a string is text, anything else JSON.
 * `cacheControl` is for a response made here, never for one the author returned.
 */
export function normalizeHandlerResult(value: unknown, cacheControl?: string): Response {
  if (value instanceof Response) return value;
  const known = headersFor(cacheControl);
  if (value === undefined) return new Response(null, { status: 204, headers: known.own });
  if (typeof value === 'string') return hostText(value, known.textValues) ?? textResponse(value, { headers: known.text });
  if (value instanceof ReadableStream) return new Response(value, { headers: known.stream });
  return hostJson(value, known.jsonValues) ?? jsonResponse(value, known.own === undefined ? undefined : { headers: known.own });
}

/** Where the page's own request finds what it was answered, without reading it (`data/src/serialization.ts`). */
const ANSWER = Symbol.for('auwla:answer');

/**
 * Lightweight Headers for `PageResponse`: avoids allocating a native `Headers` object on
 * in-memory SSR answers unless middleware mutates or iterates headers.
 */
class PageHeaders {
  readonly #cacheControl: string;
  #real: Headers | undefined;

  constructor(cacheControl: string) {
    this.#cacheControl = cacheControl;
  }

  materialize(): Headers {
    return this.#real ??= new Headers({
      'cache-control': this.#cacheControl,
      'content-type': 'application/json',
    });
  }

  get(name: string): string | null {
    if (this.#real !== undefined) return this.#real.get(name);
    if (name === 'content-type') return 'application/json';
    if (name === 'cache-control') return this.#cacheControl;
    if (name === 'x-aw-updates') return null;
    const lower = name.toLowerCase();
    if (lower === 'content-type') return 'application/json';
    if (lower === 'cache-control') return this.#cacheControl;
    return null;
  }

  has(name: string): boolean {
    if (this.#real !== undefined) return this.#real.has(name);
    if (name === 'cache-control' || name === 'content-type') return true;
    const lower = name.toLowerCase();
    return lower === 'cache-control' || lower === 'content-type';
  }

  set(name: string, value: string): void { this.materialize().set(name, value); }
  append(name: string, value: string): void { this.materialize().append(name, value); }
  delete(name: string): void { this.materialize().delete(name); }
  getSetCookie(): string[] { return this.#real === undefined ? [] : this.#real.getSetCookie(); }
  forEach(callback: (value: string, key: string, parent: Headers) => void, thisArg?: unknown): void {
    this.materialize().forEach(callback, thisArg);
  }
  entries(): HeadersIterator<[string, string]> { return this.materialize().entries(); }
  keys(): HeadersIterator<string> { return this.materialize().keys(); }
  values(): HeadersIterator<string> { return this.materialize().values(); }
  [Symbol.iterator](): HeadersIterator<[string, string]> { return this.materialize()[Symbol.iterator](); }
  get [Symbol.toStringTag](): string { return 'Headers'; }
}
if (typeof Headers !== 'undefined') Object.setPrototypeOf(PageHeaders.prototype, Headers.prototype);

/**
 * Lightweight Response for in-process `answerToPage()` calls: never leaves the process, so it
 * skips native `Response`/`Headers`/UTF-8 body allocation while staying indistinguishable from a
 * real `Response` if middleware reads, mutates, or clones it.
 */
class PageResponse {
  readonly #text: string;
  readonly #headers: PageHeaders;
  #used = false;
  #real: Response | undefined;
  [ANSWER]?: { readonly data: object; readonly text: string };

  constructor(text: string, cacheControl: string, answer: { readonly data: object; readonly text: string } | undefined) {
    this.#text = text;
    this.#headers = new PageHeaders(cacheControl);
    this[ANSWER] = answer;
  }

  get status(): number { return 200; }
  get statusText(): string { return ''; }
  get ok(): boolean { return true; }
  get headers(): Headers { return this.#headers as unknown as Headers; }
  get type(): ResponseType { return 'default'; }
  get url(): string { return ''; }
  get redirected(): boolean { return false; }
  get bodyUsed(): boolean { return this.#real?.bodyUsed ?? this.#used; }
  get body(): Response['body'] { return this.#asReal().body; }

  text(): Promise<string> {
    if (this.#real !== undefined || this.#used) return this.#asReal().text();
    this.#used = true;
    return Promise.resolve(this.#text);
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  arrayBuffer(): Promise<ArrayBuffer> { return this.#asReal().arrayBuffer(); }
  blob(): Promise<Blob> { return this.#asReal().blob(); }
  bytes(): Promise<Uint8Array> { return this.#asReal().bytes(); }
  formData(): Promise<FormData> { return this.#asReal().formData(); }
  clone(): Response { return this.#asReal().clone(); }

  #asReal(): Response {
    if (this.#real === undefined) {
      const real = new Response(this.#text, { status: 200, headers: this.#headers.materialize() });
      if (this.#used) void real.text();
      this.#real = real;
    }
    return this.#real;
  }

  get [Symbol.toStringTag](): string { return 'Response'; }
}
if (typeof Response !== 'undefined') Object.setPrototypeOf(PageResponse.prototype, Response.prototype);

/** Direct in-process JSON copy + wire text without allocating `PageResponse` or `PageHeaders`. */
export function directAnswerOf(value: object): { readonly data: object; readonly text: string } | undefined {
  const data = jsonCopy(value);
  if (data === undefined || data === null || typeof data !== 'object') return undefined;
  return { data, text: JSON.stringify(data) };
}

/** The same for a page's own call, whose answer stays in the process: with the value it reads and its text. */
export function answerToPage(value: unknown, cacheControl: string): Response {
  if (value === null || typeof value !== 'object' || value instanceof Response || value instanceof ReadableStream) {
    return normalizeHandlerResult(value, cacheControl);
  }
  const data = jsonCopy(value);
  // Its `toJSON` gave nothing: `Response.json` says so.
  if (data === undefined) return normalizeHandlerResult(value, cacheControl);
  const text = JSON.stringify(data);
  const answer = data !== null && typeof data === 'object' ? { data, text } : undefined;
  return new PageResponse(text, cacheControl, answer) as unknown as Response;
}

interface KnownHeaders {
  readonly own: Headers | undefined;
  readonly text: Headers;
  /**
   * For a stream. Without `nosniff`, a client may keep the first 512 bytes back until it has guessed from them what
   * they are, as an iPhone app's `URLSession` does, and a short first part comes with the last.
   */
  readonly stream: Headers;
  /** The same as `text` for a host that makes its own responses (`hostText`), content type included. */
  readonly textValues: HeaderValues;
  readonly jsonValues: HeaderValues;
}

/** The headers of those responses, made once: a response copies them, for less than reading an object again. */
const knownHeaders = new Map<string | undefined, KnownHeaders>();

function headersFor(cacheControl: string | undefined): KnownHeaders {
  let known = knownHeaders.get(cacheControl);
  if (known === undefined) {
    const values: HeaderValues = cacheControl === undefined ? {} : { 'cache-control': cacheControl };
    const textValues = { ...values, 'content-type': 'text/plain; charset=utf-8' };
    known = {
      own: cacheControl === undefined ? undefined : new Headers(values),
      text: new Headers(textValues),
      stream: new Headers({ ...values, 'x-content-type-options': 'nosniff' }),
      textValues,
      jsonValues: { ...values, 'content-type': 'application/json' },
    };
    knownHeaders.set(cacheControl, known);
  }
  return known;
}

/** What a server function and `$routed` work answer is one person's own. */
export const PRIVATE_RESPONSE = 'private, no-store';

/**
 * The response with `entries` among its headers. A response from `fetch` or `Response.redirect` has
 * headers that can't change, so that one is copied. Copying every response instead would turn a
 * short body into a stream.
 */
export function withHeaders(response: Response, entries: readonly (readonly [name: string, value: string])[]): Response {
  if (entries.length === 0) return response;
  try {
    for (const [name, value] of entries) response.headers.set(name, value);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const [name, value] of entries) headers.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}

/**
 * Says how the response may be stored, unless its author did. Without it, a proxy or a CDN decides
 * for itself, and could keep one person's data for the next.
 */
export function withCacheControl(response: Response, value: string): Response {
  return response.headers.has('cache-control') ? response : withHeaders(response, [['cache-control', value]]);
}

/**
 * Without `onError`, the client still gets a private 500, but the failure is
 * never silent on the server: a page that renders empty must say why.
 */
export function reportUnhandledError(request: Request, error: unknown): void {
  // A request its caller cancelled (a navigation, a finished page render)
  // did not fail.
  if (request.signal.aborted || (error as { name?: unknown } | null)?.name === 'AbortError') return;
  const url = new URL(request.url);
  console.error(`[auwla] ${request.method} ${url.pathname} failed (reference ${errorReference(error)}):`, error);
}

const references = new WeakMap<object, string>();

/**
 * A short id for a failure, the same in the server's log and in what the browser is told
 * (`liveErrorFields`), so a report from a user leads to the log line. The failure itself stays here.
 */
export function errorReference(error: unknown): string {
  const known = error !== null && typeof error === 'object' ? references.get(error) : undefined;
  if (known !== undefined) return known;
  const reference = crypto.randomUUID().slice(0, 8);
  if (error !== null && typeof error === 'object') references.set(error, reference);
  return reference;
}

