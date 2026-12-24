/**
 * A request's path, without parsing its whole URL. Every request needs the path to find its route,
 * and most handlers need nothing else of the URL, which costs more to parse than the route does to
 * find (`bench/server`). `context.url` parses it when it is read.
 *
 * A `Request`'s `url` is already serialized as the URL standard says: a host, then a path with its
 * dot segments resolved and its characters escaped. So the path is what stands between them. Route
 * and middleware paths guard access, so anything that doesn't look serialized is parsed instead.
 */
export function requestPath(request: Request): string {
  const href = request.url;
  const host = href.startsWith('http://') ? 7 : href.startsWith('https://') ? 8 : 0;
  const start = host === 0 ? -1 : href.indexOf('/', host);
  if (start === -1) return new URL(href).pathname;
  let end = href.indexOf('?', start);
  if (end === -1) end = href.indexOf('#', start);
  const path = end === -1 ? href.slice(start) : href.slice(start, end);
  return path.includes('/.') || path.includes('\\') || path.includes('#') ? new URL(href).pathname : path;
}

/** What follows the `?` of a request's address, read the way `context.url.searchParams` reads it. */
export function requestQuery(request: Request): URLSearchParams {
  const href = request.url;
  const start = href.indexOf('?');
  if (start === -1) return new URLSearchParams();
  const hash = href.indexOf('#');
  if (hash === -1) return new URLSearchParams(href.slice(start + 1));
  return new URLSearchParams(hash < start ? '' : href.slice(start + 1, hash));
}

/** Whether a request's address is a URL at all: a host can pass one on whose `Host` header isn't. */
export function hasAddress(request: Request): boolean {
  return request.url.startsWith('http') || URL.canParse(request.url);
}
