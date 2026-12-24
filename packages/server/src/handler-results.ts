/**
 * What the router and its server-function routes share: how a handler's value becomes a
 * response, how a server page a function returns is rendered, where a request's stream errors are
 * reported, and the brand that marks a route as a server function's.
 */
import { isServerPage } from './page-definition';
import { assertNothingLost, inDevelopment, jsonResponse, textResponse } from './json-check';
import type { ServerContext, ServerRoute } from './http-router';

/**
 * String-keyed brand: route objects cross module instances (dev-server vs
 * host), where a Symbol identity would not match.
 */
export const SERVER_FUNCTION_ROUTE_KEY = '__memoDomServerFunctionRoute';

export type InternalServerFunctionRoute<TLocals extends object, TPlatform, TServices extends object> =
  ServerRoute<TLocals, TPlatform, TServices> & {
    readonly [SERVER_FUNCTION_ROUTE_KEY]?: true;
    readonly __awLive?: boolean;
    readonly __awNativeForm?: boolean;
    /** A WebSocket function: its socket checks access again on each message (`live-access.ts`). */
    readonly __awSocket?: boolean;
  };

/** What the framework keeps with a server function's call, for an answer that goes on after the handler returned. */
interface FunctionCall {
  /** Reports a failure of a live or streamed body, which runs after the dispatch's `try` has ended. */
  report?: (error: unknown) => Promise<void>;
  /** The request's own dispatch, for the `$fetch` of a page the function returns. */
  fetch?: typeof globalThis.fetch;
}

/** On the context, not enumerable. Native hosts may load several copies of this package. */
const FUNCTION_CALL = Symbol.for('auwla:function-call');

/** Give a context its call, before it is frozen. */
export function startFunctionCall(context: object, report: (error: unknown) => Promise<void>): void {
  Object.defineProperty(context, FUNCTION_CALL, { value: { report } satisfies FunctionCall });
}

function functionCall(context: object): FunctionCall | undefined {
  return Reflect.get(context, FUNCTION_CALL) as FunctionCall | undefined;
}

export function streamErrorReporter(context: object): FunctionCall['report'] {
  return functionCall(context)?.report;
}

/** @internal Same request dispatch capability already used by document SSR. */
export function installServerPageFetch(context: object, fetch: typeof globalThis.fetch): void {
  const call = functionCall(context);
  if (call !== undefined) call.fetch = fetch;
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
  const pageFetch = functionCall(fetchContext)?.fetch;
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
 * `headers` are for a response made here, never for one the author returned.
 */
export function normalizeHandlerResult(value: unknown, headers?: Readonly<Record<string, string>>): Response {
  if (value instanceof Response) return value;
  if (value === undefined) return new Response(null, { status: 204, headers });
  if (typeof value === 'string') {
    return textResponse(value, { headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (value instanceof ReadableStream) return new Response(value, { headers });
  return jsonResponse(value, headers === undefined ? undefined : { headers });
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

