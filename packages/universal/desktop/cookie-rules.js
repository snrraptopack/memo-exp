/**
 * The rules browsers follow for a cookie (RFC 6265, section 5): what a `Set-Cookie` text says, which addresses it goes
 * to, and what tells it from another. For the desktop app's jar (`cookies.js`), and for `document.cookie` on the page
 * (`lynx/saved/document-cookie.ts`), so that the two agree. On Android OkHttp knows them (`Cookies.java`).
 */

/** What tells one cookie from another. A tab can be in none of the three. */
export function keyOf({ domain, path, name }) {
  return `${domain}\t${path}\t${name}`;
}

/**
 * One `Set-Cookie` text as a cookie, or null when it is not one the server at `from` may set.
 * `ownHostOnly` is a cookie that named no `Domain`: it goes back to that very host, and to none
 * under it.
 */
export function parseCookie(text, from) {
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
    httpOnly: false,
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
      case 'httponly':
        cookie.httpOnly = true;
        break;
      case 'max-age':
        if (/^-?\d+$/.test(value)) {
          maxAge = Number(value);
        }
        break;
      case 'expires': {
        // Also the older way of writing it, `Thu, 01-Jan-1970 00:00:00 GMT`, which Lynx's own `Date` cannot read.
        const time = Date.parse(value.replace(/(\d)-([a-z]{3})-(\d)/i, '$1 $2 $3'));
        if (!Number.isNaN(time)) {
          cookie.expires = time;
        }
        break;
      }
      // `SameSite` is about other sites' pages, and an app shows no page but its own.
    }
  }

  // `Max-Age` wins over `Expires`.
  if (maxAge !== null) {
    cookie.expires = maxAge <= 0 ? 0 : Date.now() + maxAge * 1000;
  }
  return cookie;
}

/** Whether `cookie` is over, which is also how one is removed. */
export function isOver(cookie) {
  return cookie.expires !== null && cookie.expires <= Date.now();
}

/** `cookies` as a request to `url` names them, or a page there reads them: `a=1; b=2`. Empty when none go to it. */
export function cookiesAt(cookies, url) {
  const going = cookies.filter((cookie) => !isOver(cookie) && goesTo(cookie, url));
  // The most specific path first, as servers expect where two cookies share a name.
  going.sort((one, other) => other.path.length - one.path.length);
  return going.map(({ name, value }) => `${name}=${value}`).join('; ');
}

/** Whether `cookie` goes with a request to `url`. */
function goesTo(cookie, url) {
  const host = url.hostname === cookie.domain || (!cookie.ownHostOnly && isUnder(url.hostname, cookie.domain));
  const path = url.pathname === cookie.path
    || (url.pathname.startsWith(cookie.path) && (cookie.path.endsWith('/') || url.pathname[cookie.path.length] === '/'));
  return host && path && (!cookie.secure || isSecure(url));
}

/** HTTPS, or this device itself, which browsers trust as much: a server being developed. */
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
