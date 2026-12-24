/**
 * The desktop app's cookies, which a browser would keep for the page: what each server sets, sent
 * back with later requests to it. So signing in works as it does on the web, with nothing for the
 * app to do.
 *
 * Node's `fetch` keeps none. This follows the rules for browsers (`cookie-rules.js`): which
 * server a cookie goes back to, under which paths, and until when. The Android app's counterpart is
 * `Cookies.java`.
 *
 * A cookie with a lifetime (`Max-Age` or `Expires`) is kept in a file. One without lasts until the
 * app is closed, as it does until a browser is.
 *
 * The page reads and writes them with `document.cookie`, except those marked `HttpOnly`, which it is
 * never given (`serveCookies`).
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cookiesAt, isOver, keyOf, parseCookie } from './cookie-rules.js';

/** The channels of `lynx/saved/document-cookie.ts`. */
const COOKIE_WRITE = 'cookie-write';
const COOKIES = 'cookies';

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

  /** Those who hear when what a page may read has changed. */
  const watchers = new Set();

  function dropExpired() {
    for (const [key, cookie] of cookies) {
      if (isOver(cookie)) {
        cookies.delete(key);
      }
    }
  }

  /** Put `added` in the jar. */
  function add(added) {
    if (added.length === 0) {
      return;
    }

    let readableChanged = false;
    for (const cookie of added) {
      const before = cookies.get(keyOf(cookie));
      readableChanged ||= isReadable(cookie) || (before !== undefined && isReadable(before));
      // One already expired is how a server removes a cookie, which the next step does.
      cookies.set(keyOf(cookie), cookie);
    }
    dropExpired();
    writeCookies(file, [...cookies.values()].filter((cookie) => cookie.expires !== null));
    if (readableChanged) {
      watchers.forEach((tell) => tell());
    }
  }

  return {
    /** The `Cookie` header for a request to `url`, or undefined when none go with it. */
    headerFor(url) {
      dropExpired();
      return cookiesAt([...cookies.values()], new URL(url)) || undefined;
    },

    /** Keep what a response from `url` sets: its `Set-Cookie` headers, one text each. */
    keep(url, setCookies) {
      const from = new URL(url);
      add(setCookies.map((text) => parseCookie(text, from)).filter((cookie) => cookie !== null));
    },

    /**
     * Keep what the page at `url` set with `document.cookie`. A script can neither make a cookie that scripts
     * may not read nor replace one.
     */
    write(url, text) {
      const cookie = parseCookie(text, new URL(url));
      const before = cookie === null ? undefined : cookies.get(keyOf(cookie));
      if (cookie !== null && isReadable(cookie) && (before === undefined || isReadable(before))) {
        add([cookie]);
      } else {
        // The page has shown it since, and must hear that it is not there.
        watchers.forEach((tell) => tell());
      }
    },

    /** The cookies a page may read. */
    readable() {
      dropExpired();
      return [...cookies.values()].filter(isReadable);
    },

    /** Have `tell` called when those have changed. Returns a function that stops it. */
    watch(tell) {
      watchers.add(tell);
      return () => watchers.delete(tell);
    },
  };
}

/** Whether scripts may read `cookie`. A file from before this was kept does not say, and then they may not. */
function isReadable(cookie) {
  return cookie.httpOnly === false;
}

/** The cookies the page may read, as the text its start data has. */
export function cookiesForPage(cookies) {
  return JSON.stringify(cookies.readable());
}

/**
 * Keep what the page in `window` writes with `document.cookie`, and tell it each time a server, or the page itself, has
 * changed what it may read, until the window closes.
 */
export function serveCookies(window, cookies) {
  // The number of the page's last write that the jar has. The page still shows its later ones (`document-cookie.ts`).
  let written = 0;
  const tell = () => window.sendGlobalEvent(COOKIES, { cookies: cookiesForPage(cookies), written });

  window.on('-lynx-message', (channel, message) => {
    if (channel === COOKIE_WRITE) {
      written = message.number;
      cookies.write(message.url, message.text);
    }
  });
  window.once('closed', cookies.watch(tell));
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
