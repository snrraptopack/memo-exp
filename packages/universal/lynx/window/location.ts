/**
 * The page's `location` on a native host: where the app's server is.
 *
 * A browser page comes from its server, so `location` says both where the page is and which
 * server it talks to. Relative URLs resolve against it (`fetch('/api/notes')`), and Auwla's data
 * layer reads it to tell its own server's endpoints from other sites' (`@auwla/data`,
 * `server-base.ts` and `live-multiplex.ts`) and to know it runs in a client rather than on the
 * server (`socket.ts`).
 *
 * A native app's page comes from its bundle, not from a server, so the server is a setting: the
 * desktop host's `--server`, or `AUWLA_SERVER` when the bundle is built (`page.ts`). The location
 * starts at that server's root; the router moves its path as the app navigates, so the location
 * names the page shown, as in a browser (`setLocationPath`).
 *
 * Going somewhere with `location` (`assign`, `replace`, setting `href`, `reload`) asks the app:
 * a navigation within the server's origin is the router's (`setLocationHandlers`). A URL elsewhere
 * opens outside the app, which stays as it is (`open-link.ts`).
 *
 * https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-location-interface
 */

import { openLink } from '../pages/open-link';

/** What the app does when code goes somewhere with `location`. */
export interface LocationHandlers {
  /** Show `url`, on the app's server, in place of the current page or after it. */
  navigate(url: URL, options: { readonly replace: boolean }): void;
  /** Start the current page afresh, as a browser's reload does. */
  reload(): void;
  /** Show the app's page at `path`, unless it is the one shown. */
  open(path: string): void;
}

let handlers: LocationHandlers | null = null;

/** Set what the app does when code goes somewhere with `location`, or clear it with null. */
export function setLocationHandlers(next: LocationHandlers | null): void {
  handlers = next;
}

/** Show the app's page at `path`, `/alert/7`, as something outside the page asks for it. An app without routes has only the one. */
export function openPage(path: string): void {
  handlers?.open(path);
}

export class Location {
  /** The URL the page is at: the server's origin, with the route shown as its path. */
  private url: URL;

  constructor(server: string) {
    const url = new URL(server);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new TypeError(`auwla: the app's server must be an http or https URL, not "${server}".`);
    }

    this.url = new URL('/', url);
  }

  get href(): string {
    return this.url.href;
  }

  /** Setting `href` goes there, as `assign` does. */
  set href(value: string) {
    this.assign(value);
  }

  get origin(): string {
    return this.url.origin;
  }

  get protocol(): string {
    return this.url.protocol;
  }

  get host(): string {
    return this.url.host;
  }

  get hostname(): string {
    return this.url.hostname;
  }

  get port(): string {
    return this.url.port;
  }

  get pathname(): string {
    return this.url.pathname;
  }

  get search(): string {
    return this.url.search;
  }

  get hash(): string {
    return this.url.hash;
  }

  /** Go to `url`, after the current page. */
  assign(url: string | URL): void {
    this.go(url, false);
  }

  /** Go to `url`, in place of the current page. */
  replace(url: string | URL): void {
    this.go(url, true);
  }

  /** Start the current page afresh. */
  reload(): void {
    if (handlers === null) {
      throw new Error('auwla: this native app cannot reload its page: nothing handles location.reload().');
    }
    handlers.reload();
  }

  toString(): string {
    return this.href;
  }

  /** @internal The page now shows `path` (with its query and hash): the router says so. */
  showPath(path: string): void {
    this.url = new URL(path, this.url.origin);
  }

  private go(target: string | URL, replace: boolean): void {
    const url = new URL(String(target), this.url);
    if (url.origin !== this.url.origin) {
      openLink(url.href);
      return;
    }
    if (handlers === null) {
      throw new Error(`auwla: this native app has no router to go to ${url.pathname}.`);
    }

    handlers.navigate(url, { replace });
  }
}

/** The page's location, or undefined when the app was given no server. */
export function currentLocation(): Location | undefined {
  const location = (globalThis as { location?: unknown }).location;
  return location instanceof Location ? location : undefined;
}

/** Move the page's location to `path`, if it has one. The router calls this as it navigates. */
export function setLocationPath(path: string): void {
  currentLocation()?.showPath(path);
}
