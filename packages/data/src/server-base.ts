/**
 * The path the application is served below, for the browser's calls to the server's own endpoints
 * (FINALIZE P6): with Vite's `base: '/app/'`, `/_fn/notes/get` is sent to `/app/_fn/notes/get`, and
 * the shared live stream and WebSocket connections the same way, so a proxy that sends only
 * `/app/` to the server reaches all of it.
 *
 * Only the request sent changes: the path stays `/_fn/…` everywhere else (a read's key, the data a
 * page was sent with, a live subscription), as the server, which takes the base off again
 * (`@auwla/server` `base-path.ts`), names it. Each generated client facade sets the base in the
 * browser; a server never does, since its calls to its own functions are made in memory by path.
 */

let serverBase = '';

/** `/app`, or `null` for none. Set by the generated facades of a client build with a `base`. */
export function setServerBasePath(base: string | null): void {
  serverBase = base ?? '';
}

function ownEndpoint(path: string): boolean {
  return path.startsWith('/_fn/') || path === '/_aw/live' || path === '/_aw/routed';
}

/** The URL the request goes to: below the base when it is one of this site's own endpoints. */
export function serverRequestURL(url: URL): URL {
  if (serverBase === '' || typeof location === 'undefined' || url.origin !== location.origin || !ownEndpoint(url.pathname)) return url;
  return new URL(serverBase + url.pathname + url.search + url.hash, url);
}

/** `fetch`, sending this site's own endpoints below the base. The same function when there is none. */
export function fetchBelowBase<T extends (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(implementation: T): T {
  if (serverBase === '') return implementation;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    // Only a browser has a base to send to; elsewhere the request goes as it came.
    if (typeof location === 'undefined') return implementation(input, init);
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const target = serverRequestURL(url);
    if (target === url) return implementation(input, init);
    return implementation(input instanceof Request ? new Request(target, input) : target, init);
  }) as T;
}
