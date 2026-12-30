/** The types of `cookie-rules.js`, for the page's code (`lynx/saved/document-cookie.ts`). */

/** A cookie, as the hosts keep it and give it to the page. */
export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  /** It named no `Domain`: it goes to that very host, and to none under it. */
  readonly ownHostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  /** Hidden from the page's scripts. The hosts give the page none of these. */
  readonly httpOnly?: boolean;
  /** When it is over, in milliseconds. Null for one that lasts until the app is closed. */
  readonly expires: number | null;
}

/** The parts of a `URL` that the rules read. */
export type CookieAddress = Pick<URL, 'hostname' | 'pathname' | 'protocol'>;

export function keyOf(cookie: Pick<Cookie, 'domain' | 'path' | 'name'>): string;
export function parseCookie(text: string, from: CookieAddress): Cookie | null;
export function isOver(cookie: Cookie): boolean;
export function cookiesAt(cookies: readonly Cookie[], url: CookieAddress): string;
