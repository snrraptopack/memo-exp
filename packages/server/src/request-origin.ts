/** Whether a request came from a page of another origin, for the requests that carry a user's cookies to a change. */

/** What a refused call answers with. The author meets it in the browser's network panel. */
export const CROSS_ORIGIN_CALL =
  "This call came from another website's page. If the page is yours, add its origin to serve({ trustedOrigins }).";

/**
 * The origins `serve({ trustedOrigins })` names. Each must be written as a browser sends it in
 * `Origin`, so that one with a path, or without a scheme, fails at startup and not in every call.
 */
export function trustedOriginSet(origins: readonly string[] = []): ReadonlySet<string> {
  for (const origin of origins) {
    if (URL.parse(origin)?.origin !== origin) {
      throw new TypeError(
        `memo-dom: trustedOrigins entry '${origin}' must be an origin only, like 'https://admin.example.com'`,
      );
    }
  }
  return new Set(origins);
}

/**
 * An origin the app trusts is checked first: a sibling subdomain is `same-site`, not `same-origin`.
 *
 * `Sec-Fetch-Site` is the browser's own answer, and the only one that holds behind a proxy: where
 * one ends HTTPS, `request.url` says `http:`, and its host can be the proxy's target. A browser
 * that doesn't send it (an old one, or a plain-HTTP page) sends `Origin`, whose host must be the
 * one asked for. A request with neither is not from a browser, and carries no one's cookies.
 */
export function fromAnotherOrigin(request: Request, trusted?: ReadonlySet<string>): boolean {
  const origin = request.headers.get('origin');
  if (origin !== null && trusted?.has(origin)) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null) return site !== 'same-origin' && site !== 'none';
  if (origin === null) return false;
  const parsed = URL.parse(origin);
  if (parsed === null) return true;
  // The host the browser asked for, whatever the scheme. With `trustProxy`, the request carries the
  // address the browser asked for, so its whole origin must match.
  const url = new URL(request.url);
  return parsed.host !== (request.headers.get('host') ?? url.host) && parsed.origin !== url.origin;
}
