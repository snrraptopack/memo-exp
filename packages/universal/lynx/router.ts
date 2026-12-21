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
 * - The page's `location` follows the page shown, and going somewhere with `location` navigates
 *   (`web-platform/location.ts`).
 * - The system's back button, on a phone, goes back a page while there is one (`back`, which the
 *   page calls when the host asks, `page.ts`).
 */
import {
  back,
  createMemoryRouteHistory,
  createRouteRuntime,
  setActiveRouteRuntime,
  type RouteRuntime,
} from '@auwla/router';
import type { ApplicationRuntime } from '@auwla/runtime/client';
import { setLinkFollower } from './native-tree';
import { openLink } from './open-link';
import { startPageMotion } from './page-motion';
import { setLocationHandlers, setLocationPath } from './web-platform';

/** The router of a page: its runtime, and how to stop it when the page goes. */
export interface NativeRouter {
  readonly runtime: RouteRuntime;
  /** Go to `href`, a path on the app's origin with any query and hash: `/notes/7?tab=1#end`. */
  go(href: string, options?: { readonly replace?: boolean }): void;
  /**
   * Follow a link to `href`. One to the page this one was opened from, such as a "‹" at its top, goes
   * back to it, as in a phone's apps: going there anew would leave this page behind it, and the
   * phone's back button would return here.
   */
  follow(href: string): void;
  /**
   * Go back a page, as the system's back button does. False when the page shown is the first, so
   * the host leaves the app instead.
   */
  back(): boolean;
  /**
   * Go from page to page in the app of this runtime: with motion between them as in a phone's apps
   * when `moves`, and otherwise at once (`page-motion.ts`).
   */
  startMotion(app: ApplicationRuntime, options: { readonly moves: boolean }): void;
  dispose(): void;
}

/**
 * Start the page's router at `startPath`, and make it the active one before the app mounts. The
 * history's origin is the app's server, when it has one, so the router's URLs and the page's
 * `location` agree.
 */
export function startRouter(options: { readonly startPath: string; readonly origin: string | undefined }): NativeRouter {
  const routeHistory = createMemoryRouteHistory({
    initialEntries: [options.startPath],
    ...(options.origin === undefined ? {} : { origin: options.origin }),
  });
  const runtime = createRouteRuntime({ routeHistory });
  let stopMotion: (() => void) | undefined;
  setActiveRouteRuntime(runtime);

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

  function follow(href: string): void {
    const before = routeHistory.peek(-1);
    if (before !== undefined && new URL(href, runtime.snapshot().href).href === before.href) {
      back();
      return;
    }
    go(href);
  }
  setLinkFollower(follow);
  setLocationHandlers({
    navigate(url, settings) {
      go(url.pathname + url.search + url.hash, settings);
    },
    reload() {
      // The page shown prepares its data again and is built anew, as a browser's reload shows it.
      runtime.reloadPage();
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
    startMotion(app, motion) {
      stopMotion = startPageMotion(app, routeHistory, motion);
    },
    dispose() {
      stopMotion?.();
      stopFollowing();
      setLinkFollower(null);
      setLocationHandlers(null);
      setActiveRouteRuntime(null);
      runtime.dispose();
    },
  };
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
