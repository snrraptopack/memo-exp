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
 * - A pressed link (`<a route-to>`) navigates (`native-tree.ts`, links).
 * - The page's `location` follows the page shown, and going somewhere with `location` navigates
 *   (`web-platform/location.ts`).
 */
import {
  createMemoryRouteHistory,
  createRouteRuntime,
  setActiveRouteRuntime,
  type RouteRuntime,
} from '@auwla/router';
import { setLinkFollower } from './native-tree';
import { setLocationHandlers, setLocationPath } from './web-platform';

/** The router of a page: its runtime, and how to stop it when the page goes. */
export interface NativeRouter {
  readonly runtime: RouteRuntime;
  /** Go to `href`, a path on the app's origin with any query and hash: `/notes/7?tab=1#end`. */
  go(href: string, options?: { readonly replace?: boolean }): void;
  dispose(): void;
}

/**
 * Start the page's router at `startPath`, and make it the active one before the app mounts. The
 * history's origin is the app's server, when it has one, so the router's URLs and the page's
 * `location` agree.
 */
export function startRouter(options: { readonly startPath: string; readonly origin: string | undefined }): NativeRouter {
  const runtime = createRouteRuntime({
    routeHistory: createMemoryRouteHistory({
      initialEntries: [options.startPath],
      ...(options.origin === undefined ? {} : { origin: options.origin }),
    }),
  });
  setActiveRouteRuntime(runtime);

  function go(href: string, settings: { readonly replace?: boolean } = {}): void {
    // Relative to the page shown, as a link's `href` is in a browser.
    const url = new URL(href, runtime.snapshot().href);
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

  setLinkFollower((href) => {
    go(href);
  });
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
    dispose() {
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
