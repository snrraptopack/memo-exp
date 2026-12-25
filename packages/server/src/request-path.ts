/**
 * A request's path, without parsing its whole URL. Every request needs the path to find its route,
 * and most handlers need nothing else of the URL, which costs more to parse than the route does to
 * find (`bench/server`). `context.url` parses it when it is read.
 *
 * A `Request`'s `url` is already serialized as the URL standard says: a host, then a path with its
 * dot segments resolved and its characters escaped. So the path is what stands between them. Route
 * and middleware paths guard access, so anything that doesn't look serialized is parsed instead.
 */
export function requestPath(request: Request, written = writtenPath(request)): string {
  return written === undefined || written.includes('/.') || written.includes('\\') || written.includes('#')
    ? new URL(request.url).pathname
    : written;
}

/** What stands where the path does, unchecked: enough to compare with a path known to be good. */
export function writtenPath(request: Request): string | undefined {
  const href = request.url;
  const host = href.startsWith('http://') ? 7 : href.startsWith('https://') ? 8 : 0;
  const start = host === 0 ? -1 : href.indexOf('/', host);
  if (start === -1) return undefined;
  let end = href.indexOf('?', start);
  if (end === -1) end = href.indexOf('#', start);
  return end === -1 ? href.slice(start) : href.slice(start, end);
}

/** What reading a query takes. A `URLSearchParams` is one. */
export interface RequestQuery extends Iterable<[string, string]> {
  keys(): Iterable<string>;
  getAll(name: string): string[];
}

/** What follows the `?` of a request's address, read the way `context.url.searchParams` reads it. */
export function requestQuery(request: Request): RequestQuery {
  const href = request.url;
  const start = href.indexOf('?');
  if (start === -1) return new PlainQuery('');
  const hash = href.indexOf('#');
  const query = hash === -1 ? href.slice(start + 1) : hash < start ? '' : href.slice(start + 1, hash);
  // Only a query with an escape needs decoding, and an address has nothing else that isn't text.
  // `URLSearchParams` drops one leading `?`, which may be the query's own (`/a??b`).
  return query.includes('%') || query.includes('+') ? new URLSearchParams(`?${query}`) : new PlainQuery(query);
}

/**
 * `a=1&b=2`, split as `URLSearchParams` splits it, for a small part of what making one costs. Plain
 * loops over two arrays: every `get` function's call reads its arguments through this.
 */
class PlainQuery implements RequestQuery {
  readonly #names: string[] = [];
  readonly #values: string[] = [];

  constructor(query: string) {
    let start = 0;
    while (start < query.length) {
      let end = query.indexOf('&', start);
      if (end === -1) end = query.length;
      if (end > start) {
        const equals = query.indexOf('=', start);
        const named = equals !== -1 && equals < end;
        this.#names.push(query.slice(start, named ? equals : end));
        this.#values.push(named ? query.slice(equals + 1, end) : '');
      }
      start = end + 1;
    }
  }

  getAll(name: string): string[] {
    const found: string[] = [];
    for (let index = 0; index < this.#names.length; index++) {
      if (this.#names[index] === name) found.push(this.#values[index]!);
    }
    return found;
  }

  keys(): Iterable<string> {
    return this.#names;
  }

  *[Symbol.iterator](): Generator<[string, string]> {
    for (let index = 0; index < this.#names.length; index++) yield [this.#names[index]!, this.#values[index]!];
  }
}

/** Whether a request's address is a URL at all: a host can pass one on whose `Host` header isn't. */
export function hasAddress(request: Request): boolean {
  return request.url.startsWith('http') || URL.canParse(request.url);
}
