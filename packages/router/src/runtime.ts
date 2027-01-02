/**
 * The lean reactive route shell: initial URL, base path, active matches (`route`), and
 * subscriptions. Full client navigation (`navigation-engine.ts`), scroll restoration (`scroll.ts`),
 * page announcements (`announce.ts`), and the host of a browser without the Navigation API
 * (`history-host.ts`) lazy-load on `connect()` in compiled apps, or attach synchronously through
 * `createRouteRuntime` (`runtime-full.ts`) and opt-in plugins (`@auwla/router/plugins`).
 */
import {
  normalizeRoutePath,
  sameOrigin,
  validateRoutePattern,
} from './path-core';
import {
  providedNavigationEngine,
  registerRouteControlContext,
  registerRouteEngineHost,
  type AttachedNavigationEngine,
  type CoreRouteEngineHost,
  type PreparedRouteMatches,
  type RouteControlContext,
} from './control-context';
import { RouteHistoryCommittedUpdateError, type RouteHistory } from './history';
import { renewRouteRegions } from './region-identity';
import { browserWindow, type RouteEnvironment } from './route-environment';
import { prepareKnownMatches, sameMatches, sameMatchesAndTable } from './route-matches';
import { readonlyQuery } from './route-query';
import type { MarkedPage } from './waiting';
import type {
  NavigateArguments,
  NavigationType,
  RelativeNavigateArguments,
  RouteListener,
  RouteLocationSnapshot,
  RouteMatch,
  RouteNavigationBlocker,
  RouteNavigationListener,
  RouteNavigationLocation,
  RouteNavigationResult,
  RoutePatternDefinition,
  RouteResolver,
  RouteSelectionEquality,
  RouteSelectionListener,
  RouteSelector,
  RouteSnapshot,
  RouteState,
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
  /** Enable automatic scroll restoration (default `true`; lazy-loaded on browser `connect()`). */
  readonly scroll?: boolean;
  /** Select browser host mode: `'auto'` (default), `'history'`, `'navigation'`, or `false`. */
  readonly browserHost?: 'auto' | 'history' | 'navigation' | false;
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
  let basePath = staticBasePath(options.basePath ?? '/');

  function applicationPathname(pathname: string): string | null {
    return pathBelowBase(pathname, basePath);
  }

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
  let placeholderLocation = routeHistory === undefined && environment.location?.href === undefined;
  const initialPathname = applicationPathname(url.pathname);
  if (initialPathname === null) {
    throw new TypeError(
      `Initial URL pathname '${url.pathname}' is outside router basePath '${basePath}'`,
    );
  }
  let pathname: string = initialPathname;
  const rawInitialState = environment.history?.state ?? null;
  let state: unknown = routeHistory !== undefined
    ? routeHistory.location.state
    : (rawInitialState !== null && typeof rawInitialState === 'object' && typeof (rawInitialState as Record<string, unknown>).__aw_key === 'string' && '__aw_val' in rawInitialState
      ? (rawInitialState as Record<string, unknown>).__aw_val
      : rawInitialState);
  let navigationType: NavigationType = 'load';
  let matches: readonly RouteMatch[] = Object.freeze([]);
  let params: Readonly<Record<string, string>> = Object.freeze({});
  let query = readonlyQuery(url.search);
  let controller: AbortController | null = null;
  const locationSignal = (): AbortSignal => {
    if (controller === null) {
      controller = new AbortController();
      if (disposed) controller.abort();
    }
    return controller.signal;
  };
  let connectionCount = 0;
  let disposed = false;
  let resolver: RouteResolver | null = options.resolver ?? null;
  let resolverRevision = 0;
  let skipped: { readonly pathname: string; readonly routes: ReadonlySet<string> } | null = null;
  if (resolver === null && options.routes !== undefined) {
    resolver = resolveDefinitions!(options.routes);
  }
  /**
   * The reload that the page is still to be built anew for, by the id of its navigation, or 0: `reloadPage` was asked
   * for and nothing was published since. A navigation that takes the reload's place (`reloadData(); navigate('/')`)
   * builds every region anew then. Going to the page shown would otherwise change nothing, and a layout that stays
   * would keep the values of the person signed in before.
   */
  let renewalOwed = 0;
  let resolving = false;
  let blocking = false;
  let revision = 0;
  let locationRevision = 0;
  let navigationId = 0;
  let emitting = false;
  let emissionPending = false;
  let notifySnapshots: RouteControlContext['notifySnapshots'];
  const waitingListeners = new Set<() => void>();
  let readWaitingNext: () => RouteNavigationLocation | null = () => null;
  const selectedListeners = new Set<{
    selector: RouteSelector<unknown>;
    listener: RouteSelectionListener<unknown>;
    equals: RouteSelectionEquality<unknown>;
    value: unknown;
  }>();

  let engine: AttachedNavigationEngine | null = null;
  let engineLoad: Promise<AttachedNavigationEngine> | null = null;
  let removeEarlyClick: (() => void) | null = null;
  let connectGeneration = 0;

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
    get pending() { return readWaitingNext() !== null; },
    get next() { return readWaitingNext(); },
  });

  function skippedAt(at: string): ReadonlySet<string> | undefined {
    return skipped !== null && skipped.pathname === at ? skipped.routes : undefined;
  }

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

  function publishRenewed(prepared: PreparedRouteMatches): void {
    renewalOwed = 0;
    renewRouteRegions(route);
    // A new array: region identities are kept per array (`region-identity.ts`).
    matches = Object.freeze([...prepared.matches]);
    params = prepared.params;
  }

  function commitLocationState(
    next: URL,
    nextPathname: string,
    type: NavigationType,
    nextState: unknown,
    collectReadiness?: (run: () => void) => Promise<void> | undefined,
    fromRouteHistory = false,
  ) {
    placeholderLocation = false;
    const renewed = renewalOwed !== 0;
    const changed = renewed || next.href !== url.href || !Object.is(nextState, state);
    if (!changed) {
      return { changed, renewed, previousPathname: pathname, previousMatches: matches, ready: undefined };
    }
    const previousURL = url;
    const previousPathname = pathname;
    const previousState = state;
    const previousNavigationType = navigationType;
    const previousQuery = query;
    const previousController = controller;
    const previousMatches = matches;
    if (previousController !== null) controller = null;
    url = next;
    pathname = nextPathname;
    state = nextState;
    navigationType = type;
    query = readonlyQuery(url.search);
    let prepared: PreparedRouteMatches;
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
    if (renewed) {
      publishRenewed(prepared);
    } else if (!sameMatchesAndTable(previousMatches, prepared.matches)) {
      matches = prepared.matches;
      params = prepared.params;
    }
    previousController?.abort();
    locationRevision++;
    let ready: Promise<void> | undefined;
    try {
      ready = collectReadiness !== undefined ? collectReadiness(emit) : (emit(), undefined);
    } catch (error) {
      if (fromRouteHistory) throw new RouteHistoryCommittedUpdateError(error);
      throw error;
    }
    return { changed, renewed, previousPathname, previousMatches, ready };
  }

  function setLocation(href: string | URL, type: NavigationType = 'replace', nextState: unknown = null): void {
    if (engine !== null) {
      engine.setLocation(href, type, nextState);
      return;
    }
    assertMutable('Cannot set location on a disposed route runtime');
    const next = typeof href === 'string' ? new URL(href, url) : href;
    commitLocationState(next, requiredPathname(next), type, nextState);
  }

  function loadEngine(): Promise<AttachedNavigationEngine> {
    if (engine !== null) return Promise.resolve(engine);
    const attach = (provider: NonNullable<ReturnType<typeof providedNavigationEngine>>): AttachedNavigationEngine =>
      engine ??= provider(runtime, engineHost);
    const provided = providedNavigationEngine();
    return engineLoad ??= provided === null
      ? import('./navigation-engine').then(m => attach(m.navigationEngineOf))
      : Promise.resolve(provided).then(attach);
  }

  function attachEarlyClick(): void {
    if (removeEarlyClick !== null || environment.addEventListener === undefined) return;
    const onEarlyClick: EventListener = event => {
      const mouseEvent = event as MouseEvent;
      if (
        mouseEvent.defaultPrevented || mouseEvent.button !== 0 ||
        mouseEvent.metaKey || mouseEvent.ctrlKey || mouseEvent.shiftKey || mouseEvent.altKey
      ) return;
      const pathAnchor = mouseEvent.composedPath?.().find(
        target => target instanceof HTMLAnchorElement && target.hasAttribute('href'),
      ) as HTMLAnchorElement | undefined;
      const target = mouseEvent.target;
      const anchor = pathAnchor ?? (target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null);
      if (
        anchor === null || anchor.hasAttribute('download') ||
        (anchor.target !== '' && anchor.target.toLowerCase() !== '_self') ||
        anchor.relList.contains('external')
      ) return;
      const destination = new URL(anchor.href, url);
      if (
        !sameOrigin(destination, url) || applicationPathname(destination.pathname) === null ||
        (destination.protocol !== 'http:' && destination.protocol !== 'https:')
      ) return;
      if (destination.pathname === url.pathname && destination.search === url.search && destination.hash !== url.hash) return;
      mouseEvent.preventDefault();
      void loadEngine().then(loaded => {
        if (!disposed) {
          const result = loaded.navigateToURL(destination, { state: null });
          if (result.status === 'preparing') void result.finished.catch(() => {});
        }
      });
    };
    environment.addEventListener('click', onEarlyClick);
    removeEarlyClick = () => {
      environment.removeEventListener?.('click', onEarlyClick);
      removeEarlyClick = null;
    };
  }

  function disconnect(): void {
    assertNotResolving();
    if (connectionCount === 0) return;
    connectionCount--;
    if (connectionCount !== 0) return;
    connectGeneration++;
    removeEarlyClick?.();
    engine?.disconnect();
  }

  function connect(): () => void {
    if (disposed) throw new Error('Cannot connect a disposed route runtime');
    assertNotResolving();
    connectionCount++;
    try {
      if (connectionCount === 1) {
        const gen = ++connectGeneration;
        if (engine !== null) {
          engine.connect();
        } else {
          if (routeHistory === undefined && options.browserHost !== false) attachEarlyClick();
          void loadEngine().then(loaded => {
            if (disposed || gen !== connectGeneration || connectionCount === 0) return;
            // Keep the early click listener active until `loaded.connect()` finishes attaching
            // the permanent browser host (`core.releaseEarlyClick()`), avoiding any SPA escape gap.
            loaded.connect();
          });
        }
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

  function replaceBasePath(nextBasePath: string): void {
    assertMutable('Cannot replace the base path of a disposed route runtime');
    const next = staticBasePath(nextBasePath);
    if (next === basePath) return;
    const previous = basePath;
    basePath = next;
    let nextPathname = applicationPathname(url.pathname);
    if (nextPathname === null && placeholderLocation) {
      url = new URL(`${next}${url.search}${url.hash}`, url);
      nextPathname = '/';
    }
    if (nextPathname === null) {
      basePath = previous;
      throw new TypeError(`URL pathname '${url.pathname}' is outside router basePath '${next}'`);
    }
    pathname = nextPathname;
    if (resolver !== null) {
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
    const installedRevision = ++resolverRevision;
    if (!sameMatches(matches, prepared.matches)) {
      matches = prepared.matches;
      params = prepared.params;
      emit();
    } else {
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

  function reloadPage(): RouteNavigationResult {
    assertMutable('Cannot reload a disposed route runtime');
    if (engine !== null) return engine.reloadPage();
    const loc = Object.freeze({ href: url.href, pathname, search: url.search, hash: url.hash, state });
    const navigation = Object.freeze({ id: ++navigationId, from: loc, to: loc, type: 'replace' as const });
    renewalOwed = navigation.id;
    const finished = loadEngine().then(loaded => {
      // A navigation, which attaches the engine at once, or a later reload has taken this one's place meanwhile.
      if (renewalOwed !== navigation.id || loaded.preparing) {
        throw new DOMException('Route preparation was superseded', 'AbortError');
      }
      const result = loaded.reloadPage();
      return result.status === 'preparing' ? result.finished : result;
    });
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation, redirects: 0, finished });
  }

  function dispose(): void {
    if (disposed) return;
    assertNotDeciding();
    let made: DOMException | undefined;
    const reason = (): DOMException => made ??= new DOMException('Route runtime was disposed', 'AbortError');
    while (connectionCount > 0) disconnect();
    disposed = true;
    engine?.dispose(reason);
    waitingListeners.clear();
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

  const unattached = (): never => {
    throw new Error('auwla: navigation engine is not attached to this route runtime');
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
    navigationRecord: unattached,
    navigateToURL: unattached,
    prepareNavigation: unattached,
    supersedePreparation: unattached,
    executePreparedNavigation: unattached,
    resolveDestination: unattached,
    isHashOnlyDestination: unattached,
    publishNavigation: unattached,
    prepareRouteEntry: unattached,
    reportNavigationError: unattached,
    finishNavigation: unattached,
    commitNavigation: unattached,
  };
  registerRouteControlContext(runtime, controls);

  const engineHost: CoreRouteEngineHost = {
    runtime,
    controls,
    environment,
    routeHistory,
    browser,
    page: options.page,
    scrollEnabled: options.scroll !== false,
    browserHostMode: options.browserHost ?? 'auto',
    get url() { return url; },
    get pathname() { return pathname; },
    get state() { return state; },
    get navigationType() { return navigationType; },
    get matches() { return matches; },
    get disposed() { return disposed; },
    get connectionCount() { return connectionCount; },
    get locationRevision() { return locationRevision; },
    get resolver() { return resolver; },
    waitingListeners,
    get skipped() { return skipped; },
    set skipped(value) { skipped = value; },
    get navigationId() { return navigationId; },
    set navigationId(value) { navigationId = value; },
    get renewalOwed() { return renewalOwed; },
    set renewalOwed(value) { renewalOwed = value; },
    applicationPathname,
    requiredPathname,
    applicationURL,
    assertNotResolving,
    assertNotDeciding,
    assertMutable,
    runResolver,
    emit,
    commitLocationState,
    publishRenewed,
    setWaitingReader(reader) { readWaitingNext = reader; },
    releaseEarlyClick() { removeEarlyClick?.(); },
  };
  registerRouteEngineHost(runtime, engineHost, attached => { engine = attached; });

  return runtime;
}
