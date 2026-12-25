import { error, type ErrorResponse } from '@auwla/server';
import type { AuthErrorBody } from '../types';

/** Return a typed `{ message }` error response so Auwla `$forms` renders `err.message`. */
export function authError(
  message: string,
  status: number,
  headers?: HeadersInit,
): ErrorResponse<AuthErrorBody> {
  return error({ message }, headers ? { status, headers } : { status });
}

/**
 * Build the list of trusted browser origins from a base URL plus optional comma-separated
 * or array extras. For `localhost` / `127.0.0.1`, both hostnames are trusted automatically
 * so local dev works seamlessly regardless of how the developer opened the browser.
 */
export function trustedOrigins(
  baseUrl?: string,
  extra?: string | readonly string[],
): string[] {
  const origins = new Set<string>();
  const add = (raw: string | undefined): void => {
    if (!raw) return;
    try {
      const url = new URL(raw);
      origins.add(url.origin);
      if (url.hostname === 'localhost') {
        const loopback = new URL(url.origin);
        loopback.hostname = '127.0.0.1';
        origins.add(loopback.origin);
      } else if (url.hostname === '127.0.0.1') {
        const local = new URL(url.origin);
        local.hostname = 'localhost';
        origins.add(local.origin);
      }
    } catch {
      // Ignore malformed origin entries.
    }
  };

  add(baseUrl);
  if (typeof extra === 'string') {
    for (const entry of extra.split(',')) add(entry.trim());
  } else if (Array.isArray(extra)) {
    for (const entry of extra) add(entry.trim());
  }
  return [...origins];
}

/**
 * Verify that an incoming browser mutation belongs to this site or a trusted origin.
 * Requests without `Origin` (non-browser clients / same-origin SSR calls) are permitted
 * unless `Sec-Fetch-Site` explicitly declares `'cross-site'`.
 */
export function isTrustedOrigin(
  request: Request,
  extraOrigins?: readonly string[],
): boolean {
  const allowed = new Set(trustedOrigins(request.url, extraOrigins));
  const origin = request.headers.get('origin');
  if (origin) {
    return allowed.has(origin);
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
    return false;
  }
  return true;
}

/** Copy every `Set-Cookie` header from one `Response` onto another without clobbering existing cookies. */
export function copyCookies(from: Response, to: Response): void {
  const cookies = typeof from.headers.getSetCookie === 'function'
    ? from.headers.getSetCookie()
    : [];
  if (cookies.length > 0) {
    for (const cookie of cookies) {
      to.headers.append('set-cookie', cookie);
    }
    return;
  }
  const single = from.headers.get('set-cookie');
  if (single) to.headers.append('set-cookie', single);
}

/** Determine whether the current request arrived over HTTPS (for setting the `Secure` cookie flag). */
export function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
    if (first === 'http') return false;
  }
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Normalize an auth basePath (default `'/api/auth'`, leading `/`, no trailing slash). */
export function normalizeBasePath(basePath?: string): string {
  const cleaned = (basePath ?? '/api/auth').trim().replace(/\/+$/, '');
  if (!cleaned.startsWith('/') || cleaned === '/') {
    throw new TypeError(`@auwla/auth: basePath must be a non-root path like '/api/auth', got '${basePath ?? ''}'`);
  }
  return cleaned;
}

/**
 * Validate a relative redirect path to prevent open redirects (rejects `//evil.com`,
 * `https://evil.com`, backslashes, and control characters).
 */
export function safeRedirectPath(candidate: string | null | undefined, fallback: string): string {
  if (!candidate) return fallback;
  const trimmed = candidate.trim();
  // A browser drops tabs and newlines before it reads a URL, so `/<tab>/evil.com` is `//evil.com`.
  // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
  if (!trimmed.startsWith('/') || trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;
  try {
    // Read as the browser will: whatever it takes for another site isn't a path of this one.
    return new URL(trimmed, 'http://site.invalid').origin === 'http://site.invalid' ? trimmed : fallback;
  } catch {
    return fallback;
  }
}

/** The origin of `baseUrl`, checked. */
export function baseOrigin(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
  } catch {
    // Refused below.
  }
  throw new TypeError(`@auwla/auth: baseUrl must be your site's address, like 'https://example.com', got '${baseUrl}'`);
}

/**
 * The origin for a link in an email, or `null` when it can't be known.
 *
 * It must not come from the request: whoever sends one chooses its `Host`, so a reset asked for
 * someone else with `Host: evil.com` would mail them a link that hands their token to evil.com. Only
 * this machine's own address is taken as it is, and any while developing or testing.
 */
export function emailLinkOrigin(url: URL, baseUrl: string | undefined): string | null {
  if (baseUrl !== undefined) return baseOrigin(baseUrl);
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') return url.origin;
  const mode = typeof process === 'undefined' ? undefined : process.env?.NODE_ENV;
  return mode === 'development' || mode === 'test' ? url.origin : null;
}

/** Normalize an email address for lookup and storage. A client may send anything: what isn't text is no address. */
export function normalizeEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/** Basic RFC-practical email format validation. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

/** Return a copy of a user object with sensitive fields (like `passwordHash`) stripped. */
export function sanitizeUser<TUser extends object>(user: TUser): TUser {
  if (!('passwordHash' in user)) return user;
  const copy = { ...(user as Record<string, unknown>) };
  delete copy.passwordHash;
  return copy as TUser;
}
