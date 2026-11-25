/** Whether a request came from a page of another origin, for the requests that carry a user's cookies to a change. */

/**
 * `Sec-Fetch-Site` is the browser's own answer, and the only one that holds behind a proxy: where
 * one ends HTTPS, `request.url` says `http:`, and its host can be the proxy's target. A browser
 * that doesn't send it (an old one, or a plain-HTTP page) sends `Origin`, whose host must be the
 * one asked for. A request with neither is not from a browser, and carries no one's cookies.
 */
export function fromAnotherOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null) return site !== 'same-origin' && site !== 'none';
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  const host = request.headers.get('host') ?? new URL(request.url).host;
  return URL.parse(origin)?.host !== host;
}
