/**
 * What the router and its server-function routes share: how a handler's value becomes a
 * response, how a server page a function returns is rendered, where a request's stream errors are
 * reported, and the brand that marks a route as a server function's.
 */
import { isServerPage } from './page-definition';
import { isPageContent } from '@memoized-dom/runtime';
import { jsonLoss } from '@memoized-dom/data/internal';
import type { ServerContext, ServerRoute } from './http-router';

/**
 * String-keyed brand: route objects cross module instances (dev-server vs
 * host), where a Symbol identity would not match.
 */
export const SERVER_FUNCTION_ROUTE_KEY = '__memoDomServerFunctionRoute';

export type InternalServerFunctionRoute<TLocals extends object, TPlatform, TServices extends object> =
  ServerRoute<TLocals, TPlatform, TServices> & {
    readonly [SERVER_FUNCTION_ROUTE_KEY]?: true;
    readonly __memoizedLive?: boolean;
    readonly __memoizedNativeForm?: boolean;
  };

const pageFetches = new WeakMap<object, typeof globalThis.fetch>();

/** @internal Same request dispatch capability already used by document SSR. */
export function installServerPageFetch(context: object, fetch: typeof globalThis.fetch): void {
  pageFetches.set(context, fetch);
}

// Keep reporting request-scoped without adding public context fields or retaining
// completed requests. Live bodies execute after the dispatch try/catch returns.
export const streamErrorReporters = new WeakMap<object, (error: unknown) => Promise<void>>();

/** A server page a function returned, rendered (or streamed) for this request; any other value as is. */
export async function serverFunctionValue(
  value: unknown,
  context: ServerContext<object, unknown, object>,
  fetchContext: object = context,
  html = false,
): Promise<unknown> {
  if (!isServerPage(value)) {
    if (inDevelopment()) assertNothingLost(value, context.url.pathname);
    return value;
  }
  const { renderServerPage, serverPageResponse, serverPageUpdates, serverPageStreamResponse } = await import('./page');
  const options = {
    url: context.url.href, signal: context.request.signal, routedContext: context,
    ...(pageFetches.has(fetchContext) ? { fetch: pageFetches.get(fetchContext)! } : {}),
  };
  if (context.request.headers.get('x-mmd-page-stream') === '1' && context.request.headers.get('x-mmd-stream') !== 'snapshot') {
    const updates = serverPageUpdates(value, options);
    return html ? serverPageStreamResponse(updates, context.request, streamErrorReporters.get(fetchContext)) : updates;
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

function textResponse(value: string): Response {
  return new Response(value, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/** A handler's value as a response: nothing is a 204, a string is text, anything else JSON. */
export function normalizeHandlerResult(value: unknown): Response {
  if (value instanceof Response) return value;
  if (value === undefined) return new Response(null, { status: 204 });
  if (typeof value === 'string') return textResponse(value);
  if (value instanceof ReadableStream) return new Response(value);
  return Response.json(value);
}

/**
 * Says how the response may be stored, unless its author did. Without it, a proxy or a CDN decides
 * for itself, and could keep one person's data for the next.
 */
export function withCacheControl(response: Response, value: string): Response {
  if (response.headers.has('cache-control')) return response;
  // A response from `fetch` or `Response.redirect` has headers that can't change. Copying every
  // response instead would turn a text body into a stream.
  try {
    response.headers.set('cache-control', value);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set('cache-control', value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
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
  console.error(`[memoized-dom] ${request.method} ${url.pathname} failed (reference ${errorReference(error)}):`, error);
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

/**
 * In development, a value JSON would send without part of it fails, naming the place and what to
 * send instead (`jsonLoss`); in production it is sent as JSON makes it. A response, a stream and a
 * page are sent as they are.
 */
export function assertNothingLost(value: unknown, source: string): void {
  if (value instanceof Response || value instanceof ReadableStream || isPageContent(value)
    || (value !== null && typeof value === 'object' && Symbol.asyncIterator in value)) return;
  const loss = jsonLoss(value);
  if (loss === undefined) return;
  throw new TypeError(
    `memo-dom: ${source} returned ${loss.kind} at ${loss.path}, which JSON can't send whole. Send ${loss.instead}.`,
  );
}

/** Whether the server runs in development (`NODE_ENV=development`, as Vite's dev server sets it). */
export function inDevelopment(): boolean {
  return typeof process !== 'undefined' && process.env.NODE_ENV === 'development';
}
