import { whileApplicationMounted } from '@auwla/runtime';
import type { CoreRouteRuntime } from './runtime';
import { enableGeneralNavigation } from './general-navigation';
import { enableRouteSnapshots } from './snapshot-controls';
import { readRouteRegion, readRouteSwitch, trackRouteRead } from './route-reads';
import { createPreparedRouteMatcher, type PreparedRouteEntry } from './prepared-matcher';
import { ownParamNames } from './path-core';
import {
  activeRoute,
  connect as activeConnect,
  getActiveRouteRuntime,
  notePreparedManifestResolver,
  setApplicationBasePath,
} from './active-runtime';
export { activateRouteRuntime, hasRequestRoutes, routeTableAt, runWithLazyRouteRuntime, type LazyRouteRuntime } from './active-runtime';
export { createRequestRouteRuntime } from './request-runtime';
export { hasRoutedPreparations } from './preparation-capability';
export { withinBasePath } from './runtime';
import type { RouteListener } from './types';
import {
  invokeServerRoutedPreparation,
  prepareInitialRoutedRuntime,
  readRoutedPreparation as readPreparedValue,
  registerRoutedPreparation,
  restoreRoutedPreparationState,
  RoutedPreparationRedirectError,
  serializeRoutedPreparationState,
} from './preparation';
import {
  prepareInitialRouteModules as prepareInitialModules,
  readRouteComponent,
  registerRouteComponent,
} from './route-modules';
export { routeModulesOf } from './route-modules';
export type {
  RoutedServerContext,
  SerializedRoutedPreparationState,
} from './preparation';

export const route = activeRoute;

/**
 * The identity of compiled route region `id` in the active route, or null while it does not
 * match, read so the running computation follows it (`route-reads.ts`).
 */
export function routeRegion(id: string): string | null {
  return readRouteRegion(getActiveRouteRuntime(), id);
}

/**
 * The active index (or sorted indices, or `-1`) in a compiled run of sibling route regions,
 * tracked as one read (`route-reads.ts`).
 */
export function routeSwitch(table: ReadonlyMap<string, number>): number | readonly number[] {
  return readRouteSwitch(getActiveRouteRuntime(), table);
}

/**
 * A route as the compiler writes it in its table, leaving out what the router can tell from the
 * rest, which is sent to every visitor's first page (2026-12-03): `fullPattern` when it is the
 * route's own pattern, its parameters, read from the pattern, and `chain` for a route inside no
 * other, which is the route alone.
 */
export interface CompiledRouteEntry extends Omit<PreparedRouteEntry, 'fullPattern' | 'ownParamNames' | 'chain'> {
  readonly fullPattern?: string;
  readonly ownParamNames?: readonly string[];
  readonly chain?: readonly number[];
}

/** Extract pathname from an absolute URL string without allocating a RegExp match array. */
function pathnameOfHref(href: string): string | undefined {
  const scheme = href.indexOf('://');
  if (scheme <= 0) return undefined;
  const start = href.indexOf('/', scheme + 3);
  if (start === -1) return '';
  let end = href.indexOf('?', start);
  const hash = href.indexOf('#', start);
  if (hash !== -1 && (end === -1 || hash < end)) end = hash;
  return end === -1 ? href.slice(start) : href.slice(start, end);
}

/**
 * `'page'` while a `route-to` link's `href` is the page being shown, for its `aria-current`
 * (`compiler/src/features/routes/lower.ts`). A query or hash on either side changes nothing: the
 * page is the same. Read through `route.href`, so the link follows navigation.
 */
export function currentPage(href: string): 'page' | undefined {
  const here = activeRoute.href;
  const pathname = pathnameOfHref(here);
  if (href === '/') return pathname === '/' ? 'page' : undefined;
  // The path between the host and the query. A link's, as `buildRoutePath` writes it, is read the
  // same way unless a URL would write it otherwise.
  const path = PLAIN_LINK.exec(href)?.[1] ?? new URL(href, here).pathname;
  return path === pathname ? 'page' : undefined;
}

/** A link to a path that parsing it as a URL gives back as it is. */
const PLAIN_LINK = /^(\/(?!\/)(?!.*\/\.)[\w\-.~/]*)(?:[?#]|$)/;

export { createRouteRuntime } from './runtime-full';
export { redirectRoute } from './types';
export { scrollRoute } from './scroll-restoration';
export type { RouteRuntime } from './runtime';
export { createMemoryRouteHistory } from './history';
export { buildRoutePath } from './path-build';

/** Compiler-runtime boundary. Application code should not need these calls. */
export const connectRouter = (): (() => void) => activeConnect();
const connections = new Map<CoreRouteRuntime, () => void>();
let followsApplications = false;

/**
 * Connect the active route runtime to its window (history events, route-link clicks). It connects
 * when the route table installs, since the first route is matched before the application mounts,
 * and stays connected while an application is mounted: unmounting releases the listeners, so an
 * application started later in the same window (another bundle, a test) gets its own clicks. A
 * later mount connects again.
 */
function ensureRouterConnected(): void {
  connectActive();
  if (followsApplications) return;
  followsApplications = true;
  whileApplicationMounted(() => {
    connectActive();
    return () => {
      for (const disconnect of connections.values()) disconnect();
      connections.clear();
    };
  });
}

function connectActive(): void {
  const runtime = getActiveRouteRuntime();
  if (!connections.has(runtime)) connections.set(runtime, runtime.connect());
}
/**
 * Install a compiled route table (the compiler,`wiki/compiler/routes.md`): match locations with
 * it, on this runtime and every one activated later, and make clicks on route links navigate.
 * One call keeps the table out of the module's own bindings. `basePath`: the prefix the
 * application is mounted at (`/app`, the compiler's `base` option), set before the table matches.
 * A table without one is mounted at `/`, even after one that had a base (a hot update that
 * removed it): an application has one table, and its base comes with it.
 */
export function installRouteTable(entries: readonly CompiledRouteEntry[], basePath?: string): void {
  setApplicationBasePath(basePath ?? null);
  const match = createPreparedRouteMatcher(entries.map((entry, index): PreparedRouteEntry => ({
    ...entry,
    fullPattern: entry.fullPattern ?? entry.pattern,
    ownParamNames: entry.ownParamNames ?? ownParamNames(entry.pattern),
    chain: entry.chain ?? [index],
  })));
  notePreparedManifestResolver((location) => match(location.pathname, location.skippedRoutes), basePath ?? null);
  ensureRouterConnected();
}
export function subscribeRoute(listener: RouteListener): () => void {
  return enableRouteSnapshots(getActiveRouteRuntime()).subscribe(listener);
}
export { readRouteComponent, registerRouteComponent };
export function prepareInitialRouteModules(): Promise<void> {
  return prepareInitialModules(getActiveRouteRuntime());
}
/** Load and prepare before a fresh client mount; SSR already delivered its data. */
export async function prepareInitialRoute(): Promise<void> {
  const runtime = getActiveRouteRuntime();
  // Adoption normally restores this at mount(). Entry preparation happens
  // earlier, so deliver only the routed envelope now to avoid running gates twice.
  if (typeof document !== 'undefined') {
    const script = document.querySelector('script[type="application/aw+json"][data-aw-root]');
    if (script?.textContent) {
      try {
        const payload = JSON.parse(script.textContent);
        if (payload?.version === 1 && payload.routed !== undefined) {
          restoreRoutedPreparationState(runtime, payload.routed);
        }
      } catch {
        // Malformed payloads cannot substitute for actual preparation.
      }
    }
  }
  const outcome = await prepareInitialRoutedRuntime(runtime, { reusePrepared: true });
  if (outcome.kind === 'redirect') {
    const result = enableGeneralNavigation(runtime).navigate(outcome.redirect.to.toString(), {
      replace: outcome.redirect.replace ?? true,
      state: outcome.redirect.state ?? null,
    });
    const settled = result.status === 'preparing' ? await result.finished : result;
    if (settled.status === 'blocked') {
      throw new RoutedPreparationRedirectError(outcome.redirect);
    }
  }
}
export {
  invokeServerRoutedPreparation,
  prepareInitialRoutedRuntime,
  registerRoutedPreparation,
  restoreRoutedPreparationState,
  RoutedPreparationRedirectError,
  serializeRoutedPreparationState,
};
/**
 * A route's prepared value. Reported as a read of the route's location (`route-reads.ts`): a
 * navigation that keeps the page but prepares it again (a new query) commits new values, which
 * compiled code then reads again.
 */
export function readRoutedPreparation(id: string): unknown {
  const runtime = getActiveRouteRuntime();
  trackRouteRead(runtime, 'href');
  return readPreparedValue(runtime, id);
}
