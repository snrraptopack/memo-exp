/**
 * An application served below a path (FINALIZE P6). With Vite's `base: '/app/'` the pages are at
 * `/app/…` (the router reads routes below it, `wiki/compiler/routes.md`, "Base path"), and the
 * browser calls the server's own endpoints below it too: `/app/_fn/…`, `/app/_aw/live`,
 * `/app/_aw/routed`. A proxy that sends only `/app/` to this server then reaches all of it.
 *
 * The server takes the base off those paths before routing, so a server function keeps one path,
 * `/_fn/…`, which names it everywhere else: its route, a page's in-memory calls, the keys of data
 * sent with a page, a live read's subscription. Calls at the root still work. The author's own
 * routes (`app.get`) are matched as written.
 */
import { carrySocketUpgrade } from './websocket/upgrade';

/** The framework's own endpoints, below the base. */
function ownEndpoint(path: string): boolean {
  return path.startsWith('/_fn/') || path === '/_aw/live' || path === '/_aw/routed';
}

/** The request, with `base` taken off the path when it calls one of the server's own endpoints. */
export function belowBase(request: Request, base: string): Request {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(base) || !ownEndpoint(url.pathname.slice(base.length))) return request;
  const target = new URL(url.pathname.slice(base.length) + url.search, url);
  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
    redirect: request.redirect,
  };
  if (request.body !== null) {
    init.body = request.body;
    init.duplex = 'half';
  }
  return carrySocketUpgrade(request, new Request(target, init));
}
