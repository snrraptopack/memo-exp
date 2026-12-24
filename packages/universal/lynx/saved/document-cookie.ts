/**
 * `document.cookie` on a native page: the app's own cookies, which the host keeps and sends with its requests
 * (`desktop/cookies.js`, `Cookies.java`).
 *
 * A read answers at once, so the page has its own copy of those it may read. The host gives them with the page's start
 * data, and again whenever a server has set or removed one. Those marked `HttpOnly` it never gives. A write changes the
 * copy at once and goes to the host, which sends it with the next request.
 *
 *     main thread                     background thread        host
 *     document.cookie = '…' ── cookie-write ──▶ passCookies() ──▶ its jar
 *                           ◀──── cookies ─────               ◀──
 *
 * An app that has no `document.cookie` leaves this file out (`BROWSER_PARTS`, `src/build/native-build.ts`).
 *
 * https://html.spec.whatwg.org/multipage/dom.html#dom-document-cookie
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { cookiesAt, keyOf, parseCookie, type Cookie } from '../../desktop/cookie-rules.js';
import { hostBridgeSend } from '../host/bridge';
import { setPageCookies } from '../web-platform/device';
import { currentLocation } from '../web-platform/location';

/** The message with what the page wrote. */
export const COOKIE_WRITE = 'cookie-write';
/** The message with the cookies that the page may read, after a change. */
export const COOKIES = 'cookies';

/** What the page wrote: the text it set `document.cookie` to, and the page's address then. */
export interface CookieWrite {
  /** Counts the page's writes, from 1. */
  readonly number: number;
  readonly url: string;
  readonly text: string;
}

/** The cookies the page may read. */
export interface CookiesNow {
  /** A list of `Cookie`, as JSON: it goes through two bridges, which have their own ideas of null and of large numbers. */
  readonly cookies: string;
  /** The number of the page's last write that is in them. */
  readonly written: number;
}

/** The address of an app without a server. Its cookies are its own, and go nowhere. */
const NO_SERVER = 'https://app.invalid/';

/** Main thread: give `document` its cookies, `saved` to start with (`StartData.cookies`). */
export function startCookies(saved: string | undefined, host: {
  send(write: CookieWrite): void;
  onChange(receive: (now: CookiesNow) => void): void;
}): void {
  let cookies = new Map<string, Cookie>();
  /** The writes that the host's last word did not have yet. */
  let ahead: CookieWrite[] = [];
  let count = 0;

  function apply({ url, text }: CookieWrite): void {
    const cookie = parseCookie(text, new URL(url));
    // A script can't make one that scripts may not read.
    if (cookie !== null && cookie.httpOnly !== true) {
      cookies.set(keyOf(cookie), cookie);
    }
  }

  function take(text: string): void {
    cookies = new Map((JSON.parse(text) as Cookie[]).map((cookie) => [keyOf(cookie), cookie]));
  }

  const address = () => currentLocation()?.href ?? NO_SERVER;

  take(saved ?? '[]');
  host.onChange(({ cookies: text, written }) => {
    take(text);
    ahead = ahead.filter(({ number }) => number > written);
    ahead.forEach(apply);
  });
  setPageCookies({
    read: () => cookiesAt([...cookies.values()], new URL(address())),
    write(text) {
      const write = { number: ++count, url: address(), text };
      ahead.push(write);
      apply(write);
      host.send(write);
    },
  });
}

/** Background thread: pass both messages on. */
export function passCookies(page: BTSPageRuntime): void {
  const send = hostBridgeSend();
  page.onMessage<CookieWrite>(COOKIE_WRITE, (write) => {
    send?.(COOKIE_WRITE, write);
  });
  page.onGlobalEvent<[CookiesNow]>(COOKIES, (now) => {
    page.sendMessage<CookiesNow>(COOKIES, now);
  });
}
