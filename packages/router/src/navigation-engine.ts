/**
 * Client navigation engine (`navigation-engine.ts`): transitions, `$routed` preparation,
 * `route.pending` / `route.next` waiting state, scroll restoration, page announcements,
 * browser host wiring, and `reloadPage()`.
 *
 * Kept separate from the lean reactive route shell (`runtime.ts`) so SSR-hydrated pages do not
 * download the navigation engine on initial load; compiled apps lazy-load it on `connect()`, while
 * programmatic APIs (`createRouteRuntime`, `navigate`, `blockNavigation`, plugins) attach it
 * synchronously via `ensureNavigationEngine(runtime)`.
 */
import { collectRenderReadiness, readRouteTransition } from '@auwla/runtime';
import { sameOrigin } from './path-core';
import { createWaiting } from './waiting';
import { readScrollPolicy } from './scroll-policy';
import { hasRoutedPreparations, prepareRoutedMatches, resolveRedirectPath } from './preparation-capability';
import { RouteHistoryCommittedUpdateError } from './history';
import { generateHistoryKey, unwrapHistoryState, wrapHistoryState, type HistoryPosition } from './history-state';
import { supportsNavigationAPI } from './route-environment';
import { sameMatches } from './route-matches';
import { readonlyQuery } from './route-query';
import { createNavigationHost } from './navigation-host';
import {
  provideNavigationEngine,
  routeEngineSlot,
  type AttachedNavigationEngine,
  type CoreRouteEngineHost,
  type PreparedRouteMatches,
  type PreparedRouteNavigation,
  type RouteNavigationPreparation,
} from './control-context';
import type { ScrollCoordinator, ScrollCoordinatorOptions } from './scroll';
import type { PageAnnouncer } from './announce';
import type { RouteBrowserHost, RouteHostContext } from './route-host';
import type { CoreRouteRuntime } from './runtime';
import type { RoutedPreparationOutcome } from './preparation';
import type {
  NavigateOptions,
  NavigationType,
  RouteNavigation,
  RouteNavigationEvent,
  RouteNavigationLocation,
  RouteNavigationResult,
  RouteNavigationSettledResult,
} from './types';

const NOOP_SCROLL_COORDINATOR: ScrollCoordinator = {
  capture() {},
  restore() {},
  retarget() {},
  beforeTransitionCapture() {},
  cancel() {},
  connect: () => () => {},
  dispose() {},
};

export function attachNavigationEngine(core: CoreRouteEngineHost): AttachedNavigationEngine {
  const { runtime, controls, environment, routeHistory, browser } = core;
  let scrollEnabled = core.scrollEnabled;
  const browserHostMode = core.browserHostMode;
  let scrollCoordinator: ScrollCoordinator = NOOP_SCROLL_COORDINATOR;
  let pageAnnouncer: PageAnnouncer | null = null;
  let disconnectScroll: (() => void) | null = null;
  let browserHostFactory: ((context: RouteHostContext) => RouteBrowserHost) | null = null;
  let browserHost: RouteBrowserHost | null = null;
  let hostListening = false;
  let connectGeneration = 0;

  const initialUnwrapped = routeHistory === undefined
    ? unwrapHistoryState(environment.history?.state ?? null)
    : { userState: routeHistory.location.state, key: routeHistory.location.key, index: routeHistory.location.index };
  const initialIndex = routeHistory?.location.index ?? environment.navigation?.currentEntry?.index ?? initialUnwrapped.index ?? 0;
  const position: HistoryPosition = {
    key: routeHistory?.location.key ?? environment.navigation?.currentEntry?.key ?? initialUnwrapped.key ?? generateHistoryKey(),
    index: initialIndex,
    browserIndex: initialIndex,
  };

  /** The addresses left so far, by their place in the history. It begins anew with each load. */
  const visited: string[] = [];
  let activePreparation: AbortController | null = null;
  let preparing: RouteNavigationLocation | null = null;
  let pendingRenderReady: Promise<void> | undefined;
  let unsubscribeRouteHistory: (() => void) | null = null;

  /** What a scroll coordinator works with: the browser page this router drives, or none. */
  const scrollOptions = (): ScrollCoordinatorOptions => ({
    window: browser,
    document: browser?.document,
    history: environment.history,
    policy: () => readScrollPolicy(core.matches),
  });

  const loadingPage = createWaiting({
    page: core.page ?? (typeof document === 'undefined' ? undefined : document),
    destination: () => preparing,
    connected: () => core.connectionCount > 0 && !core.disposed,
    publish: () => {
      for (const listener of [...core.waitingListeners]) listener();
    },
  });
  core.setWaitingReader(() => loadingPage.next);

  function setPreparation(preparation: AbortController | null, navigation?: RouteNavigation): void {
    activePreparation = preparation;
    preparing = preparation === null ? null : navigation?.to ?? preparing;
    loadingPage.note();
  }

  function supersedePreparation(): void {
    const previous = activePreparation;
    setPreparation(null);
    previous?.abort(new DOMException('Route preparation was superseded', 'AbortError'));
    browserHost?.supersede?.(() => new DOMException('History retry was superseded', 'AbortError'));
    scrollCoordinator.cancel();
  }

  /** Whether going to `next` only moves within the page shown, which then needs no preparation. */
  function isHashOnlyDestination(next: URL, nextState: unknown): boolean {
    return core.renewalOwed === 0 && next.pathname === core.url.pathname && next.search === core.url.search &&
      next.hash !== core.url.hash && Object.is(nextState, core.state);
  }

  function resolveDestination(
    destination: URL,
    type: NavigationType,
    destinationState: unknown,
    signal: AbortSignal,
    skippedRoutes?: ReadonlySet<string>,
  ): PreparedRouteMatches {
    if (core.resolver === null) return controls.prepareMatches([]);
    return core.runResolver(core.resolver, Object.freeze({
      href: destination.href,
      pathname: core.requiredPathname(destination),
      search: destination.search,
      query: readonlyQuery(destination.search),
      hash: destination.hash,
      state: destinationState,
      navigationType: type,
      signal,
      skippedRoutes,
    }));
  }

  function setLocation(
    href: string | URL,
    type: NavigationType = 'replace',
    nextState: unknown = null,
    fromRouteHistory = false,
  ): void {
    core.assertMutable('Cannot set location on a disposed route runtime');
    const next = typeof href === 'string' ? new URL(href, core.url) : href;
    const nextPathname = core.requiredPathname(next);
    const previousReady = pendingRenderReady;
    const result = core.commitLocationState(next, nextPathname, type, nextState, collectRenderReadiness, fromRouteHistory);
    if (!result.changed) return;

    let ready = result.ready;
    // Query/hash publication retains the route instance. Its unfinished
    // first activation still matters even if no new atomic region is made.
    if (previousReady !== undefined && !result.renewed && sameMatches(result.previousMatches, core.matches)) {
      ready = ready === undefined ? previousReady : Promise.all([previousReady, ready]).then(() => {});
    }
    pendingRenderReady = ready;
    if (ready !== undefined) {
      void ready.then(() => {
        if (pendingRenderReady === ready) pendingRenderReady = undefined;
      }, () => {
        if (pendingRenderReady === ready) pendingRenderReady = undefined;
      });
    }
    scrollCoordinator.restore(core.url, core.navigationType, position.key, ready);
    if (core.connectionCount > 0 && type !== 'load' && nextPathname !== result.previousPathname) {
      if (pageAnnouncer !== null) {
        pageAnnouncer.announce(ready);
      } else if (browser?.document !== undefined) {
        void import('./announce').then(({ createPageAnnouncer }) => {
          if (core.disposed) return;
          pageAnnouncer ??= createPageAnnouncer(browser.document);
          if (core.connectionCount > 0) pageAnnouncer.announce(ready);
        });
      }
    }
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
    if (!sameOrigin(locationURL, core.url)) {
      throw new TypeError(`Route destination '${locationURL.href}' must be same-origin`);
    }
    return Object.freeze({
      href: locationURL.href,
      pathname: core.requiredPathname(locationURL),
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
    const navigation = navigationRecord(++core.navigationId, navigationLocation(core.url, core.state), next, options, type);
    controls.emit?.(Object.freeze({ phase: 'start', navigation }));
    const prepared: PreparedRouteNavigation = { status: 'ready', next, options, navigation, redirects: 0 };
    return controls.prepare?.(prepared) ?? prepared;
  }

  function finishNavigation(
    navigation: RouteNavigation,
    redirects: number,
    preparation?: AbortController,
    preparingAlready = false,
  ): RouteNavigationResult {
    const ready = pendingRenderReady;
    const complete = (): RouteNavigationSettledResult => {
      if (core.disposed || core.navigationId !== navigation.id || preparation?.signal.aborted) {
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
      if (!core.disposed && !waiting.signal.aborted && core.navigationId === navigation.id) {
        controls.emit?.(Object.freeze({ phase: 'error', navigation, error }));
      }
      throw error;
    });
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation, redirects, finished });
  }

  function ensureSyncHost(): RouteBrowserHost | null {
    if (browserHost !== null) return browserHost;
    if (browserHostFactory === null) return null;
    browserHost = browserHostFactory(host);
    return browserHost;
  }

  function connect(): void {
    const gen = ++connectGeneration;
    let shouldLazyLoadScroll = false;
    if (scrollCoordinator !== NOOP_SCROLL_COORDINATOR) {
      disconnectScroll = scrollCoordinator.connect();
    } else if (scrollEnabled && routeHistory === undefined && browser !== undefined) {
      shouldLazyLoadScroll = true;
    }
    if (routeHistory === undefined && browserHostMode !== false) {
      const listen = (ready: RouteBrowserHost): void => {
        // The permanent host listens before the early click listener goes, so no click falls in between.
        ready.listen();
        core.releaseEarlyClick();
        hostListening = true;
      };
      const useNavigation = browserHostMode === 'navigation'
        || (browserHostMode !== 'history' && supportsNavigationAPI(environment));
      const ready = ensureSyncHost() ?? (useNavigation ? browserHost = createNavigationHost(host) : null);
      if (ready !== null) {
        listen(ready);
      } else {
        void import('./history-host').then(({ createHistoryHost }) => {
          if (core.disposed || gen !== connectGeneration || core.connectionCount === 0 || browserHost !== null) return;
          listen(browserHost = createHistoryHost(host));
        });
      }
    } else {
      core.releaseEarlyClick();
    }
    const shown = routeHistory === undefined && environment.location !== undefined ? new URL(environment.location.href) : null;
    if (shown !== null && core.applicationPathname(shown.pathname) !== null) {
      const { userState, key } = unwrapHistoryState(environment.history?.state ?? null);
      if (key !== null) position.key = key;
      // Only where the browser has moved since the router began. A reload that was asked for meanwhile is still to be
      // prepared: publishing the same address now would build the page anew with the data it has (`renewalOwed`).
      if (shown.href !== core.url.href || !Object.is(userState, core.state)) setLocation(shown, 'replace', userState);
    }
    if (routeHistory === undefined && !supportsNavigationAPI(environment) && environment.history !== undefined) {
      environment.history.replaceState(
        wrapHistoryState(core.state, position.key, position.index), '', core.url,
      );
    }
    scrollCoordinator.restore(core.url, 'load', position.key);
    if (shouldLazyLoadScroll) {
      const initialRevision = core.locationRevision;
      void import('./scroll').then(({ createScrollCoordinator }) => {
        if (core.disposed || gen !== connectGeneration || core.connectionCount === 0 || !scrollEnabled || scrollCoordinator !== NOOP_SCROLL_COORDINATOR) return;
        scrollCoordinator = createScrollCoordinator(scrollOptions());
        disconnectScroll = scrollCoordinator.connect();
        // Run the initial load restore once the coordinator arrives so `activeKey` and `#hash`
        // / reload restoration work; if a navigation already happened meanwhile, sync `activeKey`.
        if (core.locationRevision === initialRevision) {
          scrollCoordinator.restore(core.url, 'load', position.key);
        } else {
          scrollCoordinator.retarget(position.key);
        }
      });
    }
  }

  function disconnect(): void {
    connectGeneration++;
    disconnectScroll?.();
    disconnectScroll = null;
    if (hostListening) {
      browserHost?.unlisten();
      hostListening = false;
    }
  }

  function commitNavigation(
    next: URL,
    options: Pick<NavigateOptions, 'replace' | 'state'>,
  ): void {
    scrollCoordinator.capture(position.key);
    if (routeHistory !== undefined) {
      const beforeNavigation = core.locationRevision;
      if (options.replace) routeHistory.replace(next, options.state ?? null);
      else routeHistory.push(next, options.state ?? null);
      if (core.locationRevision !== beforeNavigation) return;
    } else {
      if (!options.replace) position.key = generateHistoryKey();
      position.index = options.replace ? position.browserIndex : position.browserIndex + 1;
      position.browserIndex = position.index;
      if (environment.navigation !== undefined) {
        const activeHost = ensureSyncHost();
        if (activeHost !== null) {
          if (activeHost.commit?.(next, options)) return;
        } else if (environment.history !== undefined) {
          const wrapped = wrapHistoryState(options.state ?? null, position.key, position.index);
          if (options.replace) environment.history.replaceState(wrapped, '', next);
          else environment.history.pushState(wrapped, '', next);
        }
      } else if (environment.history !== undefined) {
        const wrapped = wrapHistoryState(options.state ?? null, position.key, position.index);
        if (options.replace) environment.history.replaceState(wrapped, '', next);
        else environment.history.pushState(wrapped, '', next);
      }
    }
    setLocation(next, options.replace ? 'replace' : 'push', options.state ?? null);
  }

  function publishNavigation(
    prepared: PreparedRouteNavigation,
    publish: () => RouteNavigationResult,
  ): RouteNavigationResult {
    const animate = prepared.isSeen === true ? undefined : readRouteTransition();
    if (animate === undefined) return publish();
    const { navigation, redirects } = prepared;
    const before = core.locationRevision;
    const index = position.index;
    /** Where a step back leads. */
    const previous = visited[index - 1];
    visited[index] = navigation.from.href;
    const transition = animate(navigation.from, navigation.to, publish,
      () => !core.disposed && core.navigationId === navigation.id,
      motion => {
        if (core.locationRevision !== before && core.url.href === prepared.next.href) {
          scrollCoordinator.beforeTransitionCapture(motion.finished, () => motion.skipTransition());
        }
      },
      // A link to the page before this one reads as going back, whatever the history makes of it.
      () => position.index < index || (position.index > index && previous === navigation.to.href) ? 'back'
        : position.index === index ? 'replace' : 'forward');
    if (transition === undefined) return publish();
    const finished = transition.then(result => result.status === 'preparing' ? result.finished : result);
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation, redirects, finished });
  }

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
    const destinationPathname = core.requiredPathname(prepared.next);
    if (core.skipped?.pathname === destinationPathname) core.skipped = null;
    const failedRoutes = new Set<string>();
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
      if (failedRoutes.size > 0) core.skipped = { pathname: destinationPathname, routes: failedRoutes };
      let result: RouteNavigationResult;
      if (outcome.kind === 'redirect') {
        setPreparation(null);
        const to = outcome.redirect.to instanceof URL ? outcome.redirect.to
          : core.applicationURL(resolveRedirectPath(prepared.navigation.to.pathname, outcome.redirect.to));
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
    void finished.catch(() => {});
    return Object.freeze({ status: 'preparing', navigation: prepared.navigation,
      redirects: prepared.redirects, finished });
  }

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
    const { next, options, navigation: routeNavigation, redirects } = prepared;
    supersedePreparation();
    const preparation = new AbortController();
    const destinationMatches = resolveDestination(
      next, routeNavigation.type, options.state ?? null, preparation.signal,
    );
    if (!isHashOnlyDestination(next, options.state ?? null) && hasRoutedPreparations(destinationMatches.matches)) {
      let entryCommitted = false;
      return prepareRouteEntry(prepared, destinationMatches, preparation, () => {
        commitNavigation(next, options);
        entryCommitted = true;
        return finishNavigation(routeNavigation, redirects, preparation, true);
      }, error => {
        if (!entryCommitted && !preparation.signal.aborted && core.navigationId === routeNavigation.id) {
          reportNavigationError(Object.freeze({
            phase: 'error',
            navigation: routeNavigation,
            error,
            retry: () => {
              if (core.disposed || core.navigationId !== routeNavigation.id) {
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
    core.assertMutable('Cannot navigate with a disposed route runtime');
    const prepared = prepareNavigation(requested, requestedOptions);
    return prepared.status === 'blocked'
      ? prepared
      : executePreparedNavigation(prepared);
  }

  /**
   * After `reloadData()`: prepare the page shown again and build every route region
   * anew, at the same URL. The cookie now belongs to another person, so what `$routed` gave, and what
   * a component made with it, belongs to the one before; a region reads its `$routed` value once, when
   * built, and a layout that stays on screen would keep the previous person's. Preparation runs as
   * a navigation's does: a route that now fails shows what matches without it, a redirect goes
   * there, and `route.pending` holds meanwhile. History, scroll and blockers are left alone: the
   * person stays where they are. A navigation that starts meanwhile takes its place, and builds every
   * region anew instead (`renewalOwed`).
   */
  function reloadPage(): RouteNavigationResult {
    core.assertMutable('Cannot reload a disposed route runtime');
    supersedePreparation();
    const options = { replace: true, state: core.state } as const;
    const navigation = navigationRecord(++core.navigationId, navigationLocation(core.url, core.state), core.url, options, 'replace');
    core.renewalOwed = navigation.id;
    const prepared = { status: 'ready', next: core.url, options, navigation, redirects: 0 } as const;
    // The preparation below may skip routes again; the earlier ones get another try.
    core.skipped = null;
    const renew = (): RouteNavigationResult => {
      core.publishRenewed(core.resolver === null ? controls.prepareMatches([]) : core.runResolver(core.resolver));
      core.emit();
      return finishNavigation(navigation, 0, preparation, true);
    };
    const preparation = new AbortController();
    const destination = resolveDestination(core.url, 'replace', core.state, preparation.signal);
    if (!hasRoutedPreparations(destination.matches)) return renew();
    return prepareRouteEntry(prepared, destination, preparation, renew, error => {
      if (!preparation.signal.aborted && core.navigationId === navigation.id) {
        reportNavigationError(Object.freeze({ phase: 'error', navigation, error }));
      }
    });
  }

  function dispose(reason: () => DOMException): void {
    disconnect();
    disconnectScroll?.();
    disconnectScroll = null;
    scrollCoordinator.dispose();
    pageAnnouncer?.dispose();
    unsubscribeRouteHistory?.();
    unsubscribeRouteHistory = null;
    activePreparation?.abort(reason());
    activePreparation = null;
    preparing = null;
    loadingPage.dispose();
    browserHost?.supersede?.(reason);
  }

  const host: RouteHostContext = {
    controls,
    environment,
    get scroll() { return scrollCoordinator; },
    position,
    get state() { return core.state; },
    get locationRevision() { return core.locationRevision; },
    get pendingRenderReady() { return pendingRenderReady; },
    applicationPathname: core.applicationPathname,
    navigationLocation,
    setLocation,
    setPreparation,
  };

  Object.assign(controls, {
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
    installScrollCoordinator(create: (options: ScrollCoordinatorOptions) => ScrollCoordinator) {
      if (core.disposed || scrollCoordinator !== NOOP_SCROLL_COORDINATOR) return;
      scrollEnabled = true;
      scrollCoordinator = create(scrollOptions());
      if (core.connectionCount > 0) {
        disconnectScroll = scrollCoordinator.connect();
        scrollCoordinator.retarget(position.key);
      }
    },
    disableScrollRestoration() {
      scrollEnabled = false;
      disconnectScroll?.();
      disconnectScroll = null;
      scrollCoordinator.dispose();
      scrollCoordinator = NOOP_SCROLL_COORDINATOR;
    },
    installBrowserHostFactory(factory: (h: RouteHostContext) => RouteBrowserHost) {
      if (core.disposed) return;
      browserHostFactory = factory;
      if (core.connectionCount > 0 && routeHistory === undefined && browserHost === null) {
        browserHost = factory(host);
        browserHost.listen();
        core.releaseEarlyClick();
        hostListening = true;
      }
    },
    installPageAnnouncer(create: (document: Document | undefined) => PageAnnouncer) {
      if (core.disposed) return;
      pageAnnouncer?.dispose();
      pageAnnouncer = create(browser?.document);
    },
  });

  return {
    get preparing() { return activePreparation !== null; },
    setLocation, connect, disconnect, reloadPage, navigateToURL, dispose,
  };
}

/** Synchronously attach the client navigation engine to `runtime` if not already attached. */
export function ensureNavigationEngine(runtime: CoreRouteRuntime): AttachedNavigationEngine | undefined {
  const slot = routeEngineSlot(runtime);
  if (slot === undefined) return undefined;
  if (slot.engine === null) {
    slot.engine = attachNavigationEngine(slot.host);
    slot.attach(slot.engine);
  }
  return slot.engine;
}

/** The engine of `runtime`, attached if need be. */
export function navigationEngineOf(runtime: CoreRouteRuntime, host: CoreRouteEngineHost): AttachedNavigationEngine {
  return ensureNavigationEngine(runtime) ?? attachNavigationEngine(host);
}

provideNavigationEngine(navigationEngineOf);
