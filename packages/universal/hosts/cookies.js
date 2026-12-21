/**
 * The desktop app's cookies, which a browser would keep for the page: what each server sets, sent
 * back with later requests to it. So signing in works as it does on the web, with nothing for the
 * app to do.
 *
 * Node's `fetch` keeps none. This follows the rules for browsers (RFC 6265, section 5): which
 * server a cookie goes back to, under which paths, and until when. The Android app's counterpart is
 * `Cookies.java`.
 *
 * A cookie with a lifetime (`Max-Age` or `Expires`) is kept in a file. One without lasts until the
 * app is closed, as it does until a browser is.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * Open the jar kept in `file`. A missing file, or one that can't be read, is an empty jar: the
 * person signs in again, which beats an app that does not open.
 */
export function openCookies(file) {
  /** Each cookie by what tells it from the others: its server, its path and its name. */
  const cookies = new Map();
  for (const cookie of readCookies(file)) {
    cookies.set(keyOf(cookie), cookie);
  }

  function dropExpired() {
    const now = Date.now();
    for (const [key, cookie] of cookies) {
      if (cookie.expires !== null && cookie.expires <= now) {
        cookies.delete(key);
      }
    }
  }

  return {
    /** The `Cookie` header for a request to `url`, or undefined when none go with it. */
    headerFor(url) {
      dropExpired();
      const target = new URL(url);
      const sent = [...cookies.values()].filter((cookie) => goesTo(cookie, target));
      // The most specific path first, as servers expect where two cookies share a name.
      sent.sort((one, other) => other.path.length - one.path.length);
      return sent.length === 0 ? undefined : sent.map(({ name, value }) => `${name}=${value}`).join('; ');
    },

    /** Keep what a response from `url` sets: its `Set-Cookie` headers, one text each. */
    keep(url, setCookies) {
      const from = new URL(url);
      let changed = false;
      for (const text of setCookies) {
        const cookie = parseCookie(text, from);
        if (cookie !== null) {
          // One already expired is how a server removes a cookie, which the next step does.
          cookies.set(keyOf(cookie), cookie);
          changed = true;
        }
      }

      if (changed) {
        dropExpired();
        writeCookies(file, [...cookies.values()].filter((cookie) => cookie.expires !== null));
      }
    },
  };
}

/** What tells one cookie from another. A tab can be in none of the three. */
function keyOf({ domain, path, name }) {
  return `${domain}\t${path}\t${name}`;
}

/**
 * One `Set-Cookie` text as a cookie, or null when it is not one the server at `from` may set.
 * `ownHostOnly` is a cookie that named no `Domain`: it goes back to that very host, and to none
 * under it.
 */
function parseCookie(text, from) {
  const [pair, ...attributes] = text.split(';');
  const separator = pair.indexOf('=');
  const name = pair.slice(0, separator).trim();
  if (separator === -1 || name === '') {
    return null;
  }

  const cookie = {
    name,
    value: pair.slice(separator + 1).trim(),
    domain: from.hostname,
    ownHostOnly: true,
    path: defaultPath(from.pathname),
    secure: false,
    expires: null,
  };

  let maxAge = null;
  for (const attribute of attributes) {
    const [key, ...rest] = attribute.split('=');
    const value = rest.join('=').trim();
    switch (key.trim().toLowerCase()) {
      case 'domain': {
        const domain = value.replace(/^\./, '').toLowerCase();
        // A server may name itself or a domain it is under, but not a whole ending such as `com`.
        if (domain !== '' && domain !== from.hostname) {
          if (!domain.includes('.') || !isUnder(from.hostname, domain)) {
            return null;
          }
        }
        if (domain !== '') {
          cookie.domain = domain;
          cookie.ownHostOnly = false;
        }
        break;
      }
      case 'path':
        if (value.startsWith('/')) {
          cookie.path = value;
        }
        break;
      case 'secure':
        cookie.secure = true;
        break;
      case 'max-age':
        if (/^-?\d+$/.test(value)) {
          maxAge = Number(value);
        }
        break;
      case 'expires': {
        const time = Date.parse(value);
        if (!Number.isNaN(time)) {
          cookie.expires = time;
        }
        break;
      }
      // `HttpOnly` hides a cookie from the page's scripts, which see none of these; `SameSite` is
      // about other sites' pages, and an app shows no page but its own.
    }
  }

  // `Max-Age` wins over `Expires`.
  if (maxAge !== null) {
    cookie.expires = maxAge <= 0 ? 0 : Date.now() + maxAge * 1000;
  }
  return cookie;
}

/** Whether `cookie` goes with a request to `url`. */
function goesTo(cookie, url) {
  const host = url.hostname === cookie.domain || (!cookie.ownHostOnly && isUnder(url.hostname, cookie.domain));
  const path = url.pathname === cookie.path
    || (url.pathname.startsWith(cookie.path) && (cookie.path.endsWith('/') || url.pathname[cookie.path.length] === '/'));
  return host && path && (!cookie.secure || isSecure(url));
}

/** HTTPS, or this PC itself, which browsers trust as much: a server being developed. */
function isSecure(url) {
  return url.protocol === 'https:'
    || url.protocol === 'wss:'
    || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

/** Whether `host` is under `domain`: `api.example.com` is under `example.com`. An address is not. */
function isUnder(host, domain) {
  return host.endsWith(`.${domain}`) && !/^[\d.]+$/.test(host) && !host.startsWith('[');
}

/** The path a cookie without one gets: the folder of the page that set it. */
function defaultPath(pathname) {
  const end = pathname.lastIndexOf('/');
  return end <= 0 ? '/' : pathname.slice(0, end);
}

/** The cookies in `file`: a list, as `writeCookies` left it. */
function readCookies(file) {
  try {
    const cookies = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(cookies) ? cookies : [];
  } catch {
    return [];
  }
}

/** Write to a file beside it first, then over it, so a crash never leaves half a file. */
function writeCookies(file, cookies) {
  const temporary = `${file}.tmp`;
  // Whoever has a sign-in cookie is signed in, so no other account on the PC may read these.
  writeFileSync(temporary, JSON.stringify(cookies, null, 2), { mode: 0o600 });
  renameSync(temporary, file);
}
