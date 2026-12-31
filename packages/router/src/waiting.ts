/**
 * What a navigation is waiting for: `route.pending`, `route.next`, and the attributes CSS can use
 * while a page loads (`README.md`, "Showing that a page is loading").
 *
 * A navigation waits while a `$routed` loader runs or a lazy route's chunk downloads: the router
 * holds a preparation for it then (`runtime.ts`). The router tells this when that changes, which
 * can happen twice in one task, as a navigation with nothing to wait for starts and finishes at
 * once. So the change is looked at a microtask later, and a flip back reaches nobody.
 *
 * While a page loads, in a connected runtime with a page (a browser's, or a native app's):
 * - `<html>` has `data-navigating`;
 * - each link to the page being loaded has `aria-busy="true"`, which screen readers announce.
 * The framework writes attributes, never classes: `class` is the author's, and their components
 * write it again whenever its value changes.
 */
import type { RouteNavigationLocation } from './types';

/** A link as the marks use it. `href` is its whole address, as `HTMLAnchorElement.href` gives it. */
export interface MarkedLink {
  readonly href: string;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * The page that is marked while another loads: what is used of a browser's `document`. An app
 * without that global, such as a native one, gives its own page (`RouteRuntimeOptions.page`).
 */
export interface MarkedPage {
  readonly documentElement: {
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
  };
  querySelectorAll(selector: 'a[href]'): Iterable<MarkedLink>;
}

export interface WaitingOptions {
  readonly page?: MarkedPage;
  /** Where the router's current preparation is going, or null when there is none. */
  readonly destination: () => RouteNavigationLocation | null;
  /** Whether the runtime drives a page: a server's runtime touches no document. */
  readonly connected: () => boolean;
  /** Called after `next` changed. */
  readonly publish: () => void;
}

export interface Waiting {
  /** The page being loaded, as last published, or null. */
  readonly next: RouteNavigationLocation | null;
  /** The router's preparation changed; look again a microtask later. */
  note(): void;
  dispose(): void;
}

const NAVIGATING = 'data-navigating';
const BUSY = 'aria-busy';

export function createWaiting(options: WaitingOptions): Waiting {
  let next: RouteNavigationLocation | null = null;
  let queued = false;
  let disposed = false;
  /** Links this marked busy, so only those are cleared. */
  let busy: MarkedLink[] = [];
  let marked = false;

  function settle(): void {
    queued = false;
    if (disposed) return;
    const destination = options.destination();
    if (destination === next) return;
    next = destination;
    mark();
    options.publish();
  }

  function mark(): void {
    clear();
    const page = options.page;
    if (page === undefined || next === null || !options.connected()) return;
    marked = true;
    page.documentElement.setAttribute(NAVIGATING, '');
    const target = documentOf(next.href);
    for (const link of page.querySelectorAll('a[href]')) {
      if (link.hasAttribute(BUSY) || documentOf(link.href) !== target) continue;
      link.setAttribute(BUSY, 'true');
      busy.push(link);
    }
  }

  function clear(): void {
    if (!marked) return;
    marked = false;
    options.page?.documentElement.removeAttribute(NAVIGATING);
    for (const link of busy) link.removeAttribute(BUSY);
    busy = [];
  }

  return {
    get next() {
      return next;
    },
    note() {
      if (queued || disposed) return;
      queued = true;
      queueMicrotask(settle);
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}

/**
 * A whole address without its hash, which only scrolls the page. Both sides are written by the same serializer (`URL.href`,
 * `HTMLAnchorElement.href`), so two that lead to one page are the same text, and a long list's links are not taken apart.
 */
function documentOf(href: string): string {
  const hash = href.indexOf('#');
  const whole = hash === -1 ? href : href.slice(0, hash);
  return whole.endsWith('?') ? whole.slice(0, -1) : whole;
}
