/**
 * Auwla's router on a native page.
 *
 * In a browser the router keeps the page's address in the address bar and its history in the
 * browser's (`history.pushState`, the back button). A native page has neither, so its router keeps
 * them in memory (`createMemoryRouteHistory`). Everything else is the router as it is: the
 * compiled routes (`route="/notes/:id"`), `route-to` links, `navigate`, `back`, `forward`, `$routed`
 * preparations and `blockNavigation` work unchanged, because they all go through the active route
 * runtime this module installs.
 *
 * It also joins the router to the rest of the page:
 *
 * - A pressed link (`<a route-to>`) navigates (`native-tree.ts`, links). One that leads to the page
 *   before this one goes back to it, and one that leads out of the app opens outside it
 *   (`open-link.ts`).
 * - The page and its links are marked while another page loads, as in a browser: `data-navigating`
 *   on `document.documentElement`, `aria-busy` on the links to it (`window/html-element.ts`).
 * - The page's `location` follows the page shown, and going somewhere with `location` navigates
 *   (`window/location.ts`).
 * - The system's back button, on a phone, goes back a page while there is one (`back`, which the
 *   page calls when the host asks, `page.ts`).
 */
import {
  back,
  createMemoryRouteHistory,
  createRouteRuntime,
  setActiveRouteRuntime,
  type RouteHistory,
  type RouteRuntime,
  type RouteRuntimeOptions,
} from '@auwla/router';
import type { ApplicationRuntime } from '@auwla/runtime/client';
import { attachedPage } from '../tree/attached-page';
import { setLinkFollower } from '../tree/default-actions';
import { openLink } from './open-link';
import { startPageMotion, switchAtOnce, type MotionOptions } from './page-motion';
import { pageDocument } from '../window/document';
import { setLocationHandlers, setLocationPath } from '../window/location';

/** The pages the person went through, and which of them is shown. */
export interface PageHistory {
  readonly entries: readonly {
    /** A path of the app, with its query and hash: `/notes/7?tab=1`. */
    readonly href: string;
    /** What the app gave the router to keep with it. */
    readonly state: unknown;
  }[];
  readonly index: number;
}

/** The router of a page: its runtime, and how to stop it when the page goes. */
export interface NativeRouter {
  readonly runtime: RouteRuntime;
  /** Go to `href`, a path on the app's origin with any query and hash: `/notes/7?tab=1#end`. */
  go(href: string, options?: { readonly replace?: boolean }): void;
  /**
   * Follow a link to `href`. One to the page this one was opened from, such as a "‹" at its top, goes
   * back to it, as in a phone's apps: going there anew would leave this page behind it, and the
   * phone's back button would return here.
   *
   * One in a menu (`inMenu`), such as the tabs at the bottom, leads to a page beside this one and not into it, so the
   * pages do not move for it.
   */
  follow(href: string, inMenu?: boolean): void;
  /**
   * Go back a page, as the system's back button does. False when the page shown is the first, so
   * the host leaves the app instead.
   */
  back(): boolean;
  /**
   * Go from page to page in the app of this runtime: with motion between them as in a phone's apps
   * when `moves`, and otherwise at once (`page-motion.ts`).
   */
  startMotion(app: ApplicationRuntime, options: MotionOptions): void;
  /** Hear of every change of the pages the person went through, and first of them as they are. */
  onHistory(listener: (history: PageHistory) => void): void;
  dispose(): void;
}

type MarkedPage = NonNullable<RouteRuntimeOptions['page']>;

/**
 * The page that the router marks while another loads (`html[data-navigating]`, `a[aria-busy]`), as it marks a browser's. It
 * marks the links there are: asked through `document`, a long list would make all its rows for it, at each navigation.
 */
const markedPage: MarkedPage = {
  get documentElement() {
    return (pageDocument as unknown as MarkedPage).documentElement;
  },
  querySelectorAll: (links) => (attachedPage()?.madeElements(links) ?? []) as unknown as ReturnType<MarkedPage['querySelectorAll']>,
};

/**
 * Start the page's router at `startPath`, or with the pages of an earlier one (`history`), and make it the active one before the app mounts. The
 * history's origin is the app's server, when it has one, so the router's URLs and the page's
 * `location` agree.
 */
export function startRouter(options: {
  readonly startPath: string;
  readonly origin: string | undefined;
  readonly history?: PageHistory;
  /** The page the app was opened for from outside, as by the press of a notification. The phone's back button leads from it to the start. */
  readonly openAt?: string;
}): NativeRouter {
  const { entries, index } = openedAt(options.openAt, options.history ?? { entries: [{ href: options.startPath, state: null }], index: 0 });
  const routeHistory = createMemoryRouteHistory({
    initialEntries: entries,
    initialIndex: index,
    ...(options.origin === undefined ? {} : { origin: options.origin }),
  });
  const runtime = createRouteRuntime({ routeHistory, page: markedPage });
  let stopMotion: (() => void) | undefined;
  let stopReporting: (() => void) | undefined;
  setActiveRouteRuntime(runtime);
  // This router drives the page until it is disposed of. In a browser the route table connects the active router as
  // it loads and as the app mounts. A native app's table loads before there is this router, and its page mounts the
  // app itself (`page.ts`), so nothing else would.
  runtime.connect();

  function go(href: string, settings: { readonly replace?: boolean } = {}): void {
    // Relative to the page shown, as a link's `href` is in a browser.
    const shown = new URL(runtime.snapshot().href);
    const url = new URL(href, shown);
    // Another site, an email address, a phone number: not a page of this app.
    if (url.origin !== shown.origin) {
      openLink(url.href);
      return;
    }

    // The router builds its destination from a path, a query and a hash, and refuses a path
    // that holds either of the others.
    runtime.navigate(decodeURIComponent(url.pathname), {
      query: queryOf(url.searchParams),
      ...(url.hash === '' ? {} : { hash: url.hash.slice(1) }),
      replace: settings.replace === true,
    });
  }

  // The page's location names the page shown, as the address bar does in a browser.
  const stopFollowing = runtime.subscribe(() => {
    const shown = runtime.snapshot();
    setLocationPath(shown.pathname + shown.search + shown.hash);
  });

  function follow(href: string, inMenu = false): void {
    if (inMenu) {
      switchAtOnce(new URL(href, runtime.snapshot().href).href);
    }
    const before = routeHistory.peek(-1);
    if (before !== undefined && new URL(href, runtime.snapshot().href).href === before.href) {
      back();
      return;
    }
    go(href);
  }
  setLinkFollower(follow, () => runtime.snapshot().href);
  setLocationHandlers({
    navigate(url, settings) {
      go(url.pathname + url.search + url.hash, settings);
    },
    reload() {
      // The page shown prepares its data again and is built anew, as a browser's reload shows it.
      runtime.reloadPage();
    },
    open(path) {
      const shown = runtime.snapshot().href;
      if (new URL(path, shown).href !== shown) {
        go(path);
      }
    },
  });

  return {
    runtime,
    go,
    follow,
    back() {
      // The router's own back: through `$routed` preparations and navigation blockers, as a
      // browser's back button goes. It gives nothing when there is no page to go back to. A
      // blocked step back still counts: the app stays where it is, on purpose.
      return back() !== null;
    },
    onHistory(listener) {
      // It tells a new subscriber at once.
      stopReporting = runtime.subscribe(() => {
        listener(historyOf(routeHistory));
      });
    },
    startMotion(app, motion) {
      stopMotion = startPageMotion(app, routeHistory, motion, () => runtime.route.matches.map(({ id }) => id));
    },
    dispose() {
      stopMotion?.();
      stopReporting?.();
      stopFollowing();
      setLinkFollower(null);
      setLocationHandlers(null);
      setActiveRouteRuntime(null);
      runtime.dispose();
    },
  };
}

/** `history` with the page at `href` after the one it shows, unless it shows that one. What is no page of the app is left out. */
function openedAt(href: string | undefined, history: PageHistory): PageHistory {
  // Any origin does: this only tells `/alert/7` from an address elsewhere, such as `//example.com`.
  const base = 'http://app.invalid';
  const url = href !== undefined && URL.canParse(href, base) ? new URL(href, base) : undefined;
  const path = url?.origin === base ? url.pathname + url.search + url.hash : undefined;
  if (path === undefined || path === history.entries[history.index]?.href) {
    return history;
  }
  return { entries: [...history.entries.slice(0, history.index + 1), { href: path, state: null }], index: history.index + 1 };
}

/** The pages in `routeHistory`, as paths of the app: its server's address may change between two starts. */
function historyOf(routeHistory: RouteHistory): PageHistory {
  const { index } = routeHistory.location;
  const entries: { href: string; state: unknown }[] = [];
  for (let delta = -index; ; delta += 1) {
    const entry = delta === 0 ? routeHistory.location : routeHistory.peek(delta);
    if (entry === undefined) {
      return { entries, index };
    }
    const url = new URL(entry.href);
    entries.push({ href: url.pathname + url.search + url.hash, state: entry.state });
  }
}

/**
 * A query as the router takes it: each name with its value, or with every value when the name
 * repeats (`?tag=a&tag=b`).
 */
function queryOf(params: URLSearchParams): Record<string, string | string[]> | undefined {
  const query: Record<string, string | string[]> = {};
  for (const name of new Set(params.keys())) {
    const values = params.getAll(name);
    query[name] = values.length === 1 ? values[0]! : values;
  }
  return Object.keys(query).length === 0 ? undefined : query;
}
