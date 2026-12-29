/**
 * The route engine: the published location and matches (`route`), navigations from preparation
 * to the first render, and the history entries they make. Browser events reach it through one
 * host (`navigation-host.ts`, `history-host.ts`, or a custom `RouteHistory`); the optional public
 * controls reach it through its control context (`control-context.ts`).
 */
import {
  normalizeRoutePath,
  resolveRoutePath,
  sameOrigin,
  validateRoutePattern,
} from './path';
import { createScrollCoordinator } from './scroll';
import { createPageAnnouncer } from './announce';
import { createWaiting, type MarkedPage } from './waiting';
import { registerRouteControlContext, type RouteControlContext,
  type PreparedRouteNavigation, type RouteNavigationPreparation, type PreparedRouteMatches } from './control-context';
import { collectRenderReadiness, readRouteTransition } from '@auwla/runtime';
import { readScrollPolicy } from './scroll-policy';
import { hasRoutedPreparations, prepareRoutedMatches } from './preparation-capability';
import {
  RouteHistoryCommittedUpdateError,
  type RouteHistory,
} from './history';
import { generateHistoryKey, unwrapHistoryState, wrapHistoryState, type HistoryPosition } from './history-state';
import { createHistoryHost } from './history-host';
import { createNavigationHost } from './navigation-host';
import { browserWindow, supportsNavigationAPI, type RouteEnvironment } from './route-environment';
import type { RouteBrowserHost, RouteHostContext } from './route-host';
import { prepareKnownMatches, sameMatches, sameMatchesAndTable } from './route-matches';
import { readonlyQuery } from './route-query';
import { renewRouteRegions } from './region-identity';
import type { RoutedPreparationOutcome } from './preparation';
import type {
  NavigateOptions,
  NavigateArguments,
  NavigationType,
  RouteListener,
  RouteLocationSnapshot,
  RouteMatch,
  RouteNavigation,
  RouteNavigationBlocker,
  RouteNavigationEvent,
  RouteNavigationListener,
  RouteNavigationLocation,
  RouteNavigationResult,
  RouteNavigationSettledResult,
  RoutePatternDefinition,
  RouteResolver,
  RouteSelectionEquality,
  RouteSelectionListener,
  RouteSelector,
  RouteSnapshot,
  RouteState,
  RelativeNavigateArguments,
} from './types';

const FALLBACK_ORIGIN = 'http://auwla.local';
const FALLBACK_URL = new URL(FALLBACK_ORIGIN);

export interface RouteRuntime {
  readonly route: RouteState;
  snapshot(): RouteSnapshot;
  subscribe(listener: RouteListener): () => void;
  subscribeSelected<Value>(
    selector: RouteSelector<Value>,
    listener: RouteSelectionListener<Value>,
    equals?: RouteSelectionEquality<Value>,
  ): () => void;
  /** @internal Called when `route.pending` / `route.next` change (`waiting.ts`), for `route-reads.ts`. */
  subscribeWaiting(listener: () => void): () => void;
  connect(): () => void;
  installResolver(resolver: RouteResolver): () => void;
  replaceResolver(resolver: RouteResolver): () => void;
  /** Mounts the application at a static prefix (`/app`), read again from the current URL. */
  replaceBasePath(basePath: string): void;
  navigate<Path extends string>(
    pattern: Path,
    ...arguments_: NavigateArguments<Path>
  ): RouteNavigationResult;
  navigateRelative<Path extends string>(
    pattern: Path,
    ...arguments_: RelativeNavigateArguments<Path>
  ): RouteNavigationResult;
  blockNavigation(blocker: RouteNavigationBlocker): () => void;
  subscribeNavigation(listener: RouteNavigationListener): () => void;
  back(): RouteNavigationResult | null;
  forward(): RouteNavigationResult | null;
  setLocation(href: string | URL, type?: NavigationType, state?: unknown): void;
  setMatches(matches: readonly RouteMatch[]): void;
  /** @internal Match the current location around routes whose `$routed` failed (`preparation.ts`). */
  skipRoutes(routes: Iterable<string>): void;
  /** @internal The routes skipped at the current location. */
  readonly skippedRoutes: readonly string[];
  /** @internal Prepare the page shown again and build its route regions anew (`reloadData`). */
  reloadPage(): RouteNavigationResult;
  dispose(): void;
}

/** Operations needed by compiled routing; optional public controls attach to this engine. */
export type CoreRouteRuntime = Omit<RouteRuntime,
  'installResolver' | 'navigate' | 'navigateRelative' | 'blockNavigation' | 'subscribeNavigation' | 'back' | 'forward' | 'setMatches' | 'snapshot' | 'subscribe'>;

function initialURL(environment: RouteEnvironment): URL {
  const href = environment.location?.href;
  return new URL(href ?? '/', href ?? FALLBACK_ORIGIN);
}

export interface RouteRuntimeOptions {
  readonly environment?: RouteEnvironment;
  readonly routeHistory?: RouteHistory;
  readonly resolver?: RouteResolver;
  readonly routes?: readonly (RoutePatternDefinition | string)[];
  /** Static URL prefix where the application is mounted, such as `/app`. */
  readonly basePath?: string;
  /**
   * The page to mark while another loads (`data-navigating`, `aria-busy`), for a host that does the rest of a browser's
   * part itself: the history, the scrolling, and telling a screen reader of a new page. A native app's is one. Left out,
   * the router drives the browser's own page.
   */
  readonly page?: MarkedPage;
}

/** `/app/` → `/app`; `/` stays. A base is a fixed prefix: no parameters, no wildcard. */
function staticBasePath(value: string): string {
  const basePath = validateRoutePattern(value);
  if (basePath.includes(':') || basePath.includes('*')) {
    throw new TypeError('Route runtime basePath must be static');
  }
  return basePath;
}

/** The route pathname of `pathname` below a validated `basePath`, or null outside it. */
export function pathBelowBase(pathname: string, basePath: string): string | null {
  const normalized = normalizeRoutePath(pathname);
  if (basePath === '/') return normalized;
  if (normalized === basePath) return '/';
  if (normalized.startsWith(`${basePath}/`)) {
    return normalized.slice(basePath.length);
  }
  return null;
}

/**
 * Whether `pathname` is at or below `basePath` (`/app` or `/app/`), as a router with that base
 * reads it. A server asks before it renders a page (`@auwla/server`, `application-handler.ts`):
 * one outside its application's base is not one of its pages.
 */
export function withinBasePath(pathname: string, basePath: string): boolean {
  return pathBelowBase(pathname, staticBasePath(basePath)) !== null;
}

export function createRouteRuntime(
  options: RouteRuntimeOptions = {},
  resolveDefinitions?: (definitions: readonly (RoutePatternDefinition | string)[]) => RouteResolver,
  normalizeMatches: (matches: readonly RouteMatch[]) => PreparedRouteMatches = prepareKnownMatches,
): CoreRouteRuntime {
  let prepareMatches = normalizeMatches;
  /** The browser page this router drives. None for a host that gives its own (`page`). */
  const browser = options.page !== undefined ? undefined : browserWindow();
  const environment: RouteEnvironment = options.environment ?? ((browser ?? {}) as unknown as RouteEnvironment);
  const routeHistory = options.routeHistory;
  /** Replaced once by a compiled application that declares its base (`replaceBasePath`). */
  let basePath = staticBasePath(options.basePath ?? '/');

  function applicationPathname(pathname: string): string | null {
    return pathBelowBase(pathname, basePath);
  }

  /** The route pathname of a URL that must be inside the application. */
  function requiredPathname(location: URL): string {
    const routePathname = applicationPathname(location.pathname);
    if (routePathname === null) {
      throw new TypeError(`URL pathname '${location.pathname}' is outside router basePath '${basePath}'`);
    }
    return routePathname;
  }

  function assertNotResolving(): void {
    if (resolving) throw new Error('Route resolvers must not mutate router state');
  }

  function assertNotDeciding(): void {
    if (resolving || blocking) {
      throw new Error('Route resolvers and blockers must not mutate router state');
    }
  }

  function assertMutable(disposedMessage: string): void {
    if (disposed) throw new Error(disposedMessage);
    assertNotDeciding();
  }

  function applicationURL(href: string): URL {
    const destination = new URL(href, FALLBACK_ORIGIN);
    if (!sameOrigin(destination, FALLBACK_URL)) {
      throw new TypeError(`Route destination '${href}' must be application-relative`);
    }
    const routePath = normalizeRoutePath(destination.pathname);
    const mountedPath = basePath === '/'
      ? routePath
      : routePath === '/' ? basePath : `${basePath}${routePath}`;
    return new URL(`${mountedPath}${destination.search}${destination.hash}`, url);
  }

  let url = routeHistory === undefined
    ? initialURL(environment)
    : new URL(routeHistory.location.href, FALLBACK_ORIGIN);
  /** True until a location is set: no history and no page location, so `url` is only the fallback. */
  let placeholderLocation = routeHistory === undefined && environment.location?.href === undefined;
  const initialPathname = applicationPathname(url.pathname);
  if (initialPathname === null) {
    throw new TypeError(
      `Initial URL pathname '${url.pathname}' is outside router basePath '${basePath}'`,
    );
  }
  let pathname: string = initialPathname;
  const initialUnwrapped = routeHistory === undefined
    ? unwrapHistoryState(environment.history?.state ?? null)
    : { userState: routeHistory.location.state, key: routeHistory.location.key, index: routeHistory.location.index };
  let state: unknown = initialUnwrapped.userState;
  const initialIndex = routeHistory?.location.index ?? environment.navigation?.currentEntry?.index ?? initialUnwrapped.index ?? 0;
  const position: HistoryPosition = {
    key: routeHistory?.location.key ?? environment.navigation?.currentEntry?.key ?? initialUnwrapped.key ?? generateHistoryKey(),
    index: initialIndex,
    browserIndex: initialIndex,
  };
  const scrollCoordinator = createScrollCoordinator({
    window: browser,
    document: browser?.document,
    history: environment.history,
    policy: () => readScrollPolicy(matches),
  });
  // A connected browser runtime says each new page's title to screen readers (`announce.ts`).
  const pageAnnouncer = createPageAnnouncer(browser?.document);
  let disconnectScroll: (() => void) | null = null;
  /** Where browser navigations come from while connected; none with a custom `RouteHistory`. */
  let browserHost: RouteBrowserHost | null = null;
  let navigationType: NavigationType = 'load';
  /** The addresses left so far, by their place in the history. It begins anew with each load. */
  const visited: string[] = [];
  let matches: readonly RouteMatch[] = Object.freeze([]);
  let params: Readonly<Record<string, string>> = Object.freeze({});
  let query = readonlyQuery(url.search);
  /**
   * The current location's controller, made when its signal is first read. A location whose signal
   * nobody read has nothing to abort, so a server render, which reads none, makes no controller
   * and builds no abort reason when it is disposed.
   */
  let controller: AbortController | null = null;
  const locationSignal = (): AbortSignal => {
    if (controller === null) {
      controller = new AbortController();
      // Read after disposal, it is aborted, as the disposed runtime's always was.
      if (disposed) controller.abort();
    }
    return controller.signal;
  };
  let connectionCount = 0;
  let disposed = false;
  let resolver: RouteResolver | null = options.resolver ?? null;
  /** Names the installed resolver: only the cleanup of the latest installation may remove it. */
  let resolverRevision = 0;
  /**
   * Routes whose `$routed` failed at `pathname` (`RoutedPreparationError`). The resolver matches
   * around them there, so what would match without them shows instead (a catch-all `route="/*"`),
   * through a hash change too, until a navigation prepares that pathname again.
   */
  let skipped: { readonly pathname: string; readonly routes: ReadonlySet<string> } | null = null;
  if (resolver === null && options.routes !== undefined) {
    resolver = resolveDefinitions!(options.routes);
  }
  /**
   * The page is still to be built anew: `reloadPage` was asked for and nothing was published since. A navigation that
   * takes the reload's place (`reloadData(); navigate('/')`) builds every region anew then. Going to the page shown
   * would otherwise change nothing, and a layout that stays would keep the values of the person signed in before.
   */
  let renewalOwed = false;
  /** A resolver or a blocker is running: it must not change router state. */
  let resolving = false;
  let blocking = false;
  /** Counts publications (`emit`): a listener that publishes again restarts the round it is in. */
  let revision = 0;
  /** Counts published locations (`RouteHostContext.locationRevision`). */
  let locationRevision = 0;
  /** The latest navigation to start. An older one that finishes later has been superseded. */
  let navigationId = 0;
  let activePreparation: AbortController | null = null;
  /** Where the active preparation's navigation is going. */
  let preparing: RouteNavigationLocation | null = null;
  const waitingListeners = new Set<() => void>();
  const loadingPage = createWaiting({
    page: options.page ?? (typeof document === 'undefined' ? undefined : document),
    destination: () => preparing,
    connected: () => connectionCount > 0 && !disposed,
    publish: () => {
      for (const listener of [...waitingListeners]) listener();
    },
  });

  /**
   * Hold `preparation` as the one a navigation waits on (to `navigation`'s destination), or none.
   * `route.pending` follows it (`waiting.ts`).
   */
  function setPreparation(preparation: AbortController | null, navigation?: RouteNavigation): void {
    activePreparation = preparation;
    preparing = preparation === null ? null : navigation?.to ?? preparing;
    loadingPage.note();
  }
  /** The first render of the last published location, until it settles. */
  let pendingRenderReady: Promise<void> | undefined;

  function supersedePreparation(): void {
    const previous = activePreparation;
    setPreparation(null);
    previous?.abort(new DOMException('Route preparation was superseded', 'AbortError'));
    historyHost.supersede(() => new DOMException('History retry was superseded', 'AbortError'));
    scrollCoordinator.cancel();
  }

  /** Whether going to `next` only moves within the page shown, which then needs no preparation. */
  function isHashOnlyDestination(next: URL, nextState: unknown): boolean {
    return !renewalOwed && next.pathname === url.pathname && next.search === url.search &&
      next.hash !== url.hash && Object.is(nextState, state);
  }
  let emitting = false;
  let emissionPending = false;
  let notifySnapshots: RouteControlContext['notifySnapshots'];
  const selectedListeners = new Set<{
    selector: RouteSelector<unknown>;
    listener: RouteSelectionListener<unknown>;
    equals: RouteSelectionEquality<unknown>;
    value: unknown;
  }>();
  let unsubscribeRouteHistory: (() => void) | null = null;

  const route: RouteState = Object.freeze({
    get href() { return url.href; },
    get pathname() { return pathname; },
    get search() { return url.search; },
    get query() { return query; },
    get hash() { return url.hash; },
    get state() { return state; },
    get navigationType() { return navigationType; },
    get params() { return params; },
    get matches() { return matches; },
    get matched() { return matches.at(-1) ?? null; },
    get signal() { return locationSignal(); },
    get pending() { return loadingPage.next !== null; },
    get next() { return loadingPage.next; },
  });

  function locationSnapshot(): RouteLocationSnapshot {
    return Object.freeze({
      href: url.href,
      pathname,
      search: url.search,
      query,
      hash: url.hash,
      state,
      navigationType,
      get signal() { return locationSignal(); },
      skippedRoutes: skippedAt(pathname),
    });
  }

  function skippedAt(at: string): ReadonlySet<string> | undefined {
    return skipped !== null && skipped.pathname === at ? skipped.routes : undefined;
  }

  function emit(): void {
    revision++;
    if (notifySnapshots === undefined && selectedListeners.size === 0) return;
    if (emitting) {
      emissionPending = true;
      return;
    }

    emitting = true;
    const errors: unknown[] = [];
    try {
      do {
        emissionPending = false;
        const emittedRevision = revision;
        notifySnapshots?.(errors, emittedRevision);
        if (revision !== emittedRevision) {
          emissionPending = true;
          continue;
        }
        for (const subscription of [...selectedListeners]) {
          if (!selectedListeners.has(subscription)) continue;
          try {
            const nextValue = subscription.selector(route);
            if (!subscription.equals(subscription.value, nextValue)) {
              subscription.value = nextValue;
              subscription.listener(nextValue, route);
            }
          } catch (error) {
            errors.push(error);
          }
          if (revision !== emittedRevision) {
            emissionPending = true;
            break;
          }
        }
      } while (emissionPending);
    } finally {
      emitting = false;
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'Route listeners failed');
  }

  function runResolver(
    nextResolver: RouteResolver,
    location: RouteLocationSnapshot = locationSnapshot(),
  ): PreparedRouteMatches {
    assertNotResolving();
    resolving = true;
    try {
      return prepareMatches(nextResolver(location));
    } finally {
      resolving = false;
    }
  }

  /**
   * The matches at a navigation's `destination`. A navigation gives a failed route another try, so
   * routes skipped at the current location don't apply: only `skippedRoutes`, the ones this
   * navigation's own preparation found failing (`prepareRouteEntry`).
   */
  function resolveDestination(
    destination: URL,
    type: NavigationType,
    destinationState: unknown,
    signal: AbortSignal,
    skippedRoutes?: ReadonlySet<string>,
  ): PreparedRouteMatches {
    if (resolver === null) return prepareMatches([]);
    return runResolver(resolver, Object.freeze({
      href: destination.href,
      pathname: requiredPathname(destination),
      search: destination.search,
      query: readonlyQuery(destination.search),
      hash: destination.hash,
      state: destinationState,
      navigationType: type,
      signal,
      skippedRoutes,
    }));
  }

  /**
   * Show what matches here without `routes` (`RoutedPreparationError`): the first page, whose
   * preparation found them failing (`prepareInitialRoutedRuntime`), or the browser adopting a page
   * the server rendered that way (`restoreRoutedPreparationState`).
   */
  function skipRoutes(routes: Iterable<string>): void {
    assertMutable('Cannot skip routes on a disposed route runtime');
    skipped = { pathname, routes: new Set([...(skippedAt(pathname) ?? []), ...routes]) };
    if (resolver !== null) publishMatches(runResolver(resolver));
  }

  if (resolver !== null) {
    const initialPrepared = runResolver(resolver);
    matches = initialPrepared.matches;
    params = initialPrepared.params;
  }

  /** Have these matches with a new identity for every region, so each is built anew. The caller emits. */
  function publishRenewed(prepared: PreparedRouteMatches): void {
    renewalOwed = false;
    renewRouteRegions(route);
    // A new array: region identities are kept per array (`region-identity.ts`).
    matches = Object.freeze([...prepared.matches]);
    params = prepared.params;
  }

  function setLocation(
    href: string | URL,
    type: NavigationType = 'replace',
    nextState: unknown = null,
    fromRouteHistory = false,
  ): void {
    assertMutable('Cannot set location on a disposed route runtime');
    const next = typeof href === 'string' ? new URL(href, url) : href;
    const nextPathname = requiredPathname(next);
    placeholderLocation = false;
    const renews = renewalOwed;
    const changed = renews || next.href !== url.href || !Object.is(nextState, state);
    if (!changed) return;

    const previousURL = url;
    const previousPathname = pathname;
    const previousState = state;
    const previousNavigationType = navigationType;
    const previousQuery = query;
    const previousController = controller;
    const previousMatches = matches;
    const previousReady = pendingRenderReady;
    // A signal handed out belongs to the location it was read at; the next location makes its own.
    if (previousController !== null) controller = null;
    url = next;
    pathname = nextPathname;
    state = nextState;
    navigationType = type;
    query = readonlyQuery(url.search);
    let prepared: ReturnType<typeof prepareMatches>;
    try {
      prepared = resolver === null ? prepareMatches([]) : runResolver(resolver);
    } catch (error) {
      url = previousURL;
      pathname = previousPathname;
      state = previousState;
      navigationType = previousNavigationType;
      query = previousQuery;
      if (previousController !== null) {
        controller?.abort();
        controller = previousController;
      }
      throw error;
    }
    // A query or hash change matches the same routes. Keeping the published arrays keeps them the
    // same objects for whatever reads them, so no route region works out its identity again
    // (`region-identity.ts`).
    if (renews) {
      publishRenewed(prepared);
    } else if (!sameMatchesAndTable(previousMatches, prepared.matches)) {
      matches = prepared.matches;
      params = prepared.params;
    }
    previousController?.abort();
    locationRevision++;
    let ready: Promise<void> | undefined;
    try {
      ready = collectRenderReadiness(emit);
      // Query/hash publication retains the route instance. Its unfinished
      // first activation still matters even if no new atomic region is made.
      if (previousReady !== undefined && !renews && sameMatches(previousMatches, matches)) {
        ready = ready === undefined ? previousReady : Promise.all([previousReady, ready]).then(() => {});
      }
    } catch (error) {
      if (fromRouteHistory) throw new RouteHistoryCommittedUpdateError(error);
      throw error;
    }
    pendingRenderReady = ready;
    if (ready !== undefined) {
      void ready.then(() => {
        if (pendingRenderReady === ready) pendingRenderReady = undefined;
      }, () => {
        if (pendingRenderReady === ready) pendingRenderReady = undefined;
      });
    }
    scrollCoordinator.restore(url, navigationType, position.key, ready);
    if (connectionCount > 0 && type !== 'load' && nextPathname !== previousPathname) pageAnnouncer.announce(ready);
  }

  if (routeHistory !== undefined) {
    unsubscribeRouteHistory = routeHistory.subscribe(update => {
      scrollCoordinator.capture(position.key);
      const previousKey = position.key;
      const previousIndex = position.index;
      position.key = update.location.key;
      position.index = update.location.index;
      try {
        setLocation(update.location.href, update.action, update.location.state, true);
      } catch (error) {
        if (!(error instanceof RouteHistoryCommittedUpdateError)) {
          position.key = previousKey;
          position.index = previousIndex;
        }
        throw error;
      }
    });
  }

  function navigationLocation(
    locationURL: URL,
    locationState: unknown,
  ): RouteNavigationLocation {
    if (!sameOrigin(locationURL, url)) {
      throw new TypeError(`Route destination '${locationURL.href}' must be same-origin`);
    }
    return Object.freeze({
      href: locationURL.href,
      pathname: requiredPathname(locationURL),
      search: locationURL.search,
      hash: locationURL.hash,
      state: locationState,
    });
  }

  function navigationRecord(
    id: number,
    from: RouteNavigationLocation,
    next: URL,
    options: Pick<NavigateOptions, 'replace' | 'state'>,
    type: Exclude<NavigationType, 'load'> = options.replace ? 'replace' : 'push',
  ): RouteNavigation {
    return Object.freeze({
      id,
      from,
      to: navigationLocation(next, options.state ?? null),
      type,
    });
  }

  function prepareNavigation(
    next: URL,
    options: Pick<NavigateOptions, 'replace' | 'state'>,
    type: Exclude<NavigationType, 'load'> = options.replace ? 'replace' : 'push',
  ): RouteNavigationPreparation {
    const navigation = navigationRecord(++navigationId, navigationLocation(url, state), next, options, type);
    controls.emit?.(Object.freeze({ phase: 'start', navigation }));
    const prepared: PreparedRouteNavigation = { status: 'ready', next, options, navigation, redirects: 0 };
    return controls.prepare?.(prepared) ?? prepared;
  }

  // History publication is not DOM readiness. An atomic destination can be
  // visible only as a pending arm until the renderer's first commit settles.
  function finishNavigation(
    navigation: RouteNavigation,
    redirects: number,
    preparation?: AbortController,
    preparingAlready = false,
  ): RouteNavigationResult {
    const ready = pendingRenderReady;
    const complete = (): RouteNavigationSettledResult => {
      if (disposed || navigationId !== navigation.id || preparation?.signal.aborted) {
        throw preparation?.signal.reason ?? new DOMException('Route navigation was superseded', 'AbortError');
      }
      if (activePreparation === preparation) setPreparation(null);
      controls.emit?.(Object.freeze({ phase: 'complete', navigation }));
      return Object.freeze({ status: 'completed', navigation, redirects });
    };
    if (ready === undefined) return complete();
    const waiting = preparation ?? new AbortController();
    setPreparation(waiting, navigation);
    if (!preparingAlready) controls.emit?.(Object.freeze({ phase: 'prepare', navigation }));
    const finished = new Promise<void>((resolve, reject) => {
      const aborted = () => reject(waiting.signal.reason ?? new DOMException('Route navigation was superseded', 'AbortError'));
      if (waiting.signal.aborted) { aborted(); return; }
      waiting.signal.addEventListener('abort', aborted, { once: true });
      void ready.then(resolve, reject).finally(() => waiting.signal.removeEventListener('abort', aborted));
    }).then(() => {
      if (activePreparation === waiting) setPreparation(null);
      return complete();
    }).catch(error => {
      if (activePreparation === waiting) setPreparation(null);
      if (!disposed && !waiting.signal.aborted && navigationId === navigation.id) {
        // Entry already succeeded. The failed owned region's Group arm owns
        // retry; rerunning navigation would duplicate history or replay gates.
        controls.emit?.(Object.freeze({ phase: 'error', navigation, error }));
      }
      throw error;
    });
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation, redirects, finished });
  }

  function disconnect(): void {
    assertNotResolving();
    if (connectionCount === 0) return;
    connectionCount--;
    if (connectionCount !== 0) return;
    disconnectScroll?.();
    disconnectScroll = null;
    browserHost?.unlisten();
    browserHost = null;
  }

  function connect(): () => void {
    if (disposed) throw new Error('Cannot connect a disposed route runtime');
    assertNotResolving();
    connectionCount++;
    try {
      if (connectionCount === 1) {
        disconnectScroll = scrollCoordinator.connect();
        // A custom RouteHistory is subscribed to for the runtime's whole life, above.
        if (routeHistory === undefined) {
          browserHost = supportsNavigationAPI(environment) ? navigationHost : historyHost;
          browserHost.listen();
        }
        if (
          routeHistory === undefined &&
          environment.location !== undefined &&
          applicationPathname(new URL(environment.location.href).pathname) !== null
        ) {
          const { userState, key } = unwrapHistoryState(environment.history?.state ?? null);
          if (key !== null) position.key = key;
          setLocation(
            environment.location.href,
            'replace',
            userState,
          );
        }
        if (routeHistory === undefined && !supportsNavigationAPI(environment) && environment.history !== undefined) {
          environment.history.replaceState(
            wrapHistoryState(state, position.key, position.index), '', url,
          );
        }
        scrollCoordinator.restore(url, 'load', position.key);
      }
    } catch (error) {
      disconnect();
      throw error;
    }
    let connected = true;
    return () => {
      if (!connected) return;
      connected = false;
      disconnect();
    };
  }

  function subscribeSelected<Value>(
    selector: RouteSelector<Value>,
    listener: RouteSelectionListener<Value>,
    equals: RouteSelectionEquality<Value> = Object.is,
  ): () => void {
    assertMutable('Cannot subscribe to a disposed route runtime');
    const subscription = {
      selector: selector as RouteSelector<unknown>,
      listener: listener as RouteSelectionListener<unknown>,
      equals: equals as RouteSelectionEquality<unknown>,
      value: selector(route),
    };
    selectedListeners.add(subscription);
    try {
      listener(subscription.value as Value, route);
    } catch (error) {
      selectedListeners.delete(subscription);
      throw error;
    }
    return () => selectedListeners.delete(subscription);
  }


  /**
   * Mounts the application at `nextBasePath` (`/app`), the base a compiled application declares
   * (`active-runtime.ts`, `setApplicationBasePath`). The default runtime is made before any
   * application code runs, so it learns its base here: the route pathname is read again from the
   * current URL under the new base, and matches follow it.
   */
  function replaceBasePath(nextBasePath: string): void {
    assertMutable('Cannot replace the base path of a disposed route runtime');
    const next = staticBasePath(nextBasePath);
    if (next === basePath) return;
    const previous = basePath;
    basePath = next;
    let nextPathname = applicationPathname(url.pathname);
    if (nextPathname === null && placeholderLocation) {
      // No page is open here (a server bundle loading, before any request has a runtime of its
      // own): the fallback `/` is no location at all, so it moves to the base's root.
      url = new URL(`${next}${url.search}${url.hash}`, url);
      nextPathname = '/';
    }
    if (nextPathname === null) {
      basePath = previous;
      throw new TypeError(`URL pathname '${url.pathname}' is outside router basePath '${next}'`);
    }
    pathname = nextPathname;
    if (resolver !== null) {
      // Publishes and emits when the matches changed; otherwise the pathname change is emitted.
      const before = matches;
      publishMatches(runResolver(resolver));
      if (before !== matches) return;
    }
    emit();
  }

  function replaceResolver(nextResolver: RouteResolver): () => void {
    assertMutable('Cannot replace a resolver on a disposed route runtime');
    return publishResolver(nextResolver);
  }

  function publishResolver(nextResolver: RouteResolver): () => void {
    const prepared = runResolver(nextResolver);
    resolver = nextResolver;
    // A callback can be installed repeatedly, including during emit(). The
    // cleanup handle owns this publication, rather than the callback object.
    const installedRevision = ++resolverRevision;
    if (!sameMatches(matches, prepared.matches)) {
      matches = prepared.matches;
      params = prepared.params;
      emit();
    } else {
      // The same routes, from another resolver: nothing a route read sees has changed, but each
      // match's metadata (the preparations and lazy module a compiled table gives it) is the new
      // resolver's. A table evaluated again (a hot update, a fresh app) must not run the old ones.
      matches = prepared.matches;
    }

    let installed = true;
    return () => {
      if (!installed) return;
      assertNotResolving();
      installed = false;
      if (resolverRevision !== installedRevision) return;
      resolver = null;
      if (disposed || matches.length === 0) return;
      matches = Object.freeze([]);
      params = Object.freeze({});
      emit();
    };
  }

  function publishMatches(prepared: PreparedRouteMatches): void {
    if (sameMatches(matches, prepared.matches)) return;
    matches = prepared.matches;
    params = prepared.params;
    emit();
  }

  function commitNavigation(
    next: URL,
    options: Pick<NavigateOptions, 'replace' | 'state'>,
  ): void {
    scrollCoordinator.capture(position.key);
    if (routeHistory !== undefined) {
      const beforeNavigation = locationRevision;
      if (options.replace) routeHistory.replace(next, options.state ?? null);
      else routeHistory.push(next, options.state ?? null);
      // Custom stores are required to publish synchronously. Keep navigation
      // useful if an adapter violates that contract, without double-emitting.
      if (locationRevision !== beforeNavigation) return;
    } else {
      if (!options.replace) position.key = generateHistoryKey();
      position.index = options.replace ? position.browserIndex : position.browserIndex + 1;
      position.browserIndex = position.index;
      if (environment.navigation !== undefined) {
        if (navigationHost.commit(next, options)) return;
      } else if (environment.history !== undefined) {
        const wrapped = wrapHistoryState(options.state ?? null, position.key, position.index);
        if (options.replace) environment.history.replaceState(wrapped, '', next);
        else environment.history.pushState(wrapped, '', next);
      }
    }
    setLocation(
      next,
      options.replace ? 'replace' : 'push',
      options.state ?? null,
    );
  }

  function publishNavigation(
    prepared: PreparedRouteNavigation,
    publish: () => RouteNavigationResult,
  ): RouteNavigationResult {
    const animate = prepared.isSeen === true ? undefined : readRouteTransition();
    if (animate === undefined) {
      return publish();
    }

    const { navigation, redirects } = prepared;
    const before = locationRevision;
    const index = position.index;
    /** Where a step back leads. */
    const previous = visited[index - 1];
    visited[index] = navigation.from.href;
    const transition = animate(navigation.from, navigation.to, publish,
      () => !disposed && navigationId === navigation.id,
      motion => {
        if (locationRevision !== before && url.href === prepared.next.href) {
          scrollCoordinator.beforeTransitionCapture(motion.finished, () => motion.skipTransition());
        }
      },
      // A link to the page before this one reads as going back, whatever the history makes of it.
      () => position.index < index || (position.index > index && previous === navigation.to.href) ? 'back'
        : position.index === index ? 'replace' : 'forward');
    if (transition === undefined) {
      return publish();
    }

    const finished = transition.then(result => result.status === 'preparing' ? result.finished : result);
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation, redirects, finished });
  }

  /** Preparation ordering is shared; each host owns publication and recovery. */
  function prepareRouteEntry(
    prepared: Extract<ReturnType<typeof prepareNavigation>, { status: 'ready' }>,
    destination: ReturnType<typeof resolveDestination>,
    preparation: AbortController,
    publish: () => RouteNavigationResult,
    failed: (error: unknown) => void,
    redirect = (to: URL, options: Pick<NavigateOptions, 'replace' | 'state'>) => navigateToURL(to, options),
  ): RouteNavigationResult {
    setPreparation(preparation, prepared.navigation);
    controls.emit?.(Object.freeze({ phase: 'prepare', navigation: prepared.navigation }));
    // A navigation prepares its pathname again, so a route that failed there before gets another try.
    const destinationPathname = requiredPathname(prepared.next);
    if (skipped?.pathname === destinationPathname) skipped = null;
    const failedRoutes = new Set<string>();
    // A route whose `$routed` returns an error response can't show: prepare what matches without
    // it (a catch-all), as the server does for the first page (`prepareInitialRoutedRuntime`).
    const prepareMatching = (candidates: PreparedRouteMatches): Promise<RoutedPreparationOutcome> =>
      prepareRoutedMatches(runtime, candidates.matches, {
        href: prepared.next.href, params: candidates.params, signal: preparation.signal,
      }).then(outcome => {
        if (outcome.kind !== 'error' || outcome.route === undefined || failedRoutes.has(outcome.route)) return outcome;
        failedRoutes.add(outcome.route);
        return prepareMatching(resolveDestination(prepared.next, prepared.navigation.type,
          prepared.options.state ?? null, preparation.signal, failedRoutes));
      });
    const finished: Promise<RouteNavigationSettledResult> = prepareMatching(destination).then(outcome => {
      if (activePreparation !== preparation || preparation.signal.aborted) {
        throw preparation.signal.reason ?? new DOMException('Route preparation was superseded', 'AbortError');
      }
      // The commit below resolves the destination again, around the routes that failed.
      if (failedRoutes.size > 0) skipped = { pathname: destinationPathname, routes: failedRoutes };
      let result: RouteNavigationResult;
      if (outcome.kind === 'redirect') {
        setPreparation(null);
        const to = outcome.redirect.to instanceof URL ? outcome.redirect.to
          : applicationURL(resolveRoutePath(prepared.navigation.to.pathname, outcome.redirect.to));
        result = redirect(to, {
          replace: outcome.redirect.replace ?? prepared.options.replace,
          state: outcome.redirect.state ?? null,
        });
      } else result = publishNavigation(prepared, publish);
      return result.status === 'preparing' ? result.finished : result;
    }).catch(error => {
      if (activePreparation === preparation) setPreparation(null);
      failed(error);
      throw error;
    });
    // Callers that invoke `navigate()` synchronously without awaiting `.finished` must not trigger
    // an uncaught `AbortError` when a newer navigation supersedes this one; callers that do await
    // `.finished` still observe the rejection.
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation: prepared.navigation,
      redirects: prepared.redirects, finished });
  }

  /** Report a non-aborted navigation failure: emit to listeners, or log loudly when none listen. */
  function reportNavigationError(event: RouteNavigationEvent): void {
    const observed = controls.emit?.(event) === true;
    if (!observed) {
      console.error(
        `auwla: navigation to ${event.navigation.to.pathname}${event.navigation.to.search} failed`,
        event.error,
      );
    }
  }

  function executePreparedNavigation(
    prepared: Extract<ReturnType<typeof prepareNavigation>, { status: 'ready' }>,
  ): RouteNavigationResult {
    const {
      next,
      options,
      navigation: routeNavigation,
      redirects,
    } = prepared;
    supersedePreparation();
    const preparation = new AbortController();
    const destinationMatches = resolveDestination(
      next,
      routeNavigation.type,
      options.state ?? null,
      preparation.signal,
    );
    if (!isHashOnlyDestination(next, options.state ?? null) && hasRoutedPreparations(destinationMatches.matches)) {
      let entryCommitted = false;
      return prepareRouteEntry(prepared, destinationMatches, preparation, () => {
        commitNavigation(next, options);
        entryCommitted = true;
        return finishNavigation(routeNavigation, redirects, preparation, true);
      }, error => {
        if (!entryCommitted && !preparation.signal.aborted && navigationId === routeNavigation.id) {
          reportNavigationError(Object.freeze({
            phase: 'error',
            navigation: routeNavigation,
            error,
            retry: () => {
              if (disposed || navigationId !== routeNavigation.id) {
                return Object.freeze({ status: 'blocked', navigation: routeNavigation, redirects });
              }
              return navigateToURL(next, options);
            },
          }));
        }
      });
    }
    return publishNavigation(prepared, () => {
      commitNavigation(next, options);
      return finishNavigation(routeNavigation, redirects);
    });
  }

  function navigateToURL(
    requested: URL,
    requestedOptions: Pick<NavigateOptions, 'replace' | 'state'>,
  ): RouteNavigationResult {
    assertMutable('Cannot navigate with a disposed route runtime');
    const prepared = prepareNavigation(requested, requestedOptions);
    return prepared.status === 'blocked'
      ? prepared
      : executePreparedNavigation(prepared);
  }


  /**
   * Prepare the page shown again and build every route region anew, at the same URL
   * (`reloadData`, after signing in as someone else). A page's `$routed` values are read when it is
   * built, and a layout that stays on screen would keep the previous person's. Preparation runs as
   * a navigation's does: a route that now fails shows what matches without it, a redirect goes
   * there, and `route.pending` holds meanwhile. History, scroll and blockers are left alone: the
   * person stays where they are. A navigation that starts meanwhile takes its place, and builds every
   * region anew instead (`renewalOwed`).
   */
  function reloadPage(): RouteNavigationResult {
    assertMutable('Cannot reload a disposed route runtime');
    supersedePreparation();
    renewalOwed = true;
    const options = { replace: true, state } as const;
    const navigation = navigationRecord(++navigationId, navigationLocation(url, state), url, options, 'replace');
    const prepared = { status: 'ready', next: url, options, navigation, redirects: 0 } as const;
    // The preparation below may skip routes again; the earlier ones get another try.
    skipped = null;
    const renew = (): RouteNavigationResult => {
      publishRenewed(resolver === null ? prepareMatches([]) : runResolver(resolver));
      emit();
      return finishNavigation(navigation, 0, preparation, true);
    };
    const preparation = new AbortController();
    const destination = resolveDestination(url, 'replace', state, preparation.signal);
    if (!hasRoutedPreparations(destination.matches)) return renew();
    return prepareRouteEntry(prepared, destination, preparation, renew, error => {
      if (!preparation.signal.aborted && navigationId === navigation.id) {
        reportNavigationError(Object.freeze({
          phase: 'error',
          navigation,
          error,
        }));
      }
    });
  }

  function dispose(): void {
    if (disposed) return;
    assertNotDeciding();
    // Made only for a preparation or a history retry still waiting: a server render has neither.
    let made: DOMException | undefined;
    const reason = (): DOMException => made ??= new DOMException('Route runtime was disposed', 'AbortError');
    while (connectionCount > 0) disconnect();
    disconnectScroll?.();
    disconnectScroll = null;
    scrollCoordinator.dispose();
    pageAnnouncer.dispose();
    unsubscribeRouteHistory?.();
    unsubscribeRouteHistory = null;
    disposed = true;
    activePreparation?.abort(reason());
    activePreparation = null;
    preparing = null;
    loadingPage.dispose();
    waitingListeners.clear();
    historyHost.supersede(reason);
    controller?.abort();
    selectedListeners.clear();
    controls.dispose?.();
    resolver = null;
    matches = Object.freeze([]);
    params = Object.freeze({});
  }

  const runtime: CoreRouteRuntime = {
    route,
    subscribeSelected,
    subscribeWaiting(listener: () => void) {
      waitingListeners.add(listener);
      return () => waitingListeners.delete(listener);
    },
    connect,
    replaceResolver,
    replaceBasePath,
    setLocation,
    skipRoutes,
    get skippedRoutes() { return [...(skippedAt(pathname) ?? [])]; },
    reloadPage,
    dispose,
  };

  const controls: RouteControlContext = {
    environment,
    history: routeHistory,
    get disposed() { return disposed; },
    get resolving() { return resolving; },
    get blocking() { return blocking; },
    set blocking(value) { blocking = value; },
    get resolver() { return resolver; },
    get navigationId() { return navigationId; },
    get revision() { return revision; },
    get notifySnapshots() { return notifySnapshots; },
    set notifySnapshots(value) { notifySnapshots = value; },
    get url() { return url; },
    applicationURL,
    publishResolver,
    publishMatches,
    get prepareMatches() { return prepareMatches; },
    set prepareMatches(value) { prepareMatches = value; },
    navigationRecord,
    navigateToURL,
    prepareNavigation,
    supersedePreparation,
    executePreparedNavigation,
    resolveDestination,
    isHashOnlyDestination,
    publishNavigation,
    prepareRouteEntry,
    reportNavigationError,
    finishNavigation,
    commitNavigation,
  };
  registerRouteControlContext(runtime, controls);

  const host: RouteHostContext = {
    controls,
    environment,
    scroll: scrollCoordinator,
    position,
    get state() { return state; },
    get locationRevision() { return locationRevision; },
    get pendingRenderReady() { return pendingRenderReady; },
    applicationPathname,
    navigationLocation,
    setLocation,
    setPreparation,
  };
  const historyHost = createHistoryHost(host);
  const navigationHost = createNavigationHost(host);

  return runtime;
}
