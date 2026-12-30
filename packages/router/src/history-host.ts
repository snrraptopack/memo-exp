/**
 * The History API host, for browsers without the Navigation API. Same-origin link clicks become
 * runtime navigations; a back or forward button press arrives as popstate (or hashchange) after
 * the browser has already moved, so a traversal that is blocked or fails moves the browser back
 * to the entry it left, and its retry moves it forward again.
 */
import { sameOrigin } from './path-core';
import { hasRoutedPreparations } from './preparation-capability';
import { unwrapHistoryState } from './history-state';
import type { RouteBrowserHost, RouteHostContext } from './route-host';
import type {
  NavigateOptions,
  RouteNavigationResult,
  RouteNavigationSettledResult,
} from './types';

export interface HistoryHost extends RouteBrowserHost {
  /**
   * A newer navigation started, or the runtime is gone: a waiting traversal retry ends with what
   * `reason` returns, made only when a retry is waiting.
   */
  supersede(reason: () => unknown): void;
}

/** A failed traversal's retry, waiting for the browser to come back to its entry. */
interface TraversalRetry {
  readonly href: string;
  readonly index: number;
  readonly result: Extract<RouteNavigationResult, { status: 'preparing' }>;
  resolve(result: RouteNavigationSettledResult): void;
  reject(error: unknown): void;
}

export function createHistoryHost(host: RouteHostContext): HistoryHost {
  const { controls, environment, position, applicationPathname, setPreparation } = host;
  const { finishNavigation, navigateToURL, supersedePreparation } = controls;
  /**
   * The entry the host is moving the browser back to, after a traversal it could not take: the
   * popstate that arrives there is that move, not a new navigation.
   */
  let rollbackHref: string | null = null;
  /** The traversal being prepared: the hashchange the browser fires for it is not a new one. */
  let pendingHref: string | null = null;
  let retry: TraversalRetry | null = null;

  function recoverTraversal(previousIndex: number, targetIndex: number | null): void {
    if (targetIndex === null || targetIndex === previousIndex) return;
    rollbackHref = controls.url.href;
    environment.history?.go(previousIndex - targetIndex);
  }

  function prepareTraversal(destination: URL, userState: unknown, key: string | null, index: number | null, isSeen = false): RouteNavigationResult {
    const previousIndex = position.index;
    host.scroll.capture(position.key);
    supersedePreparation();
    const prepared = controls.prepareNavigation(destination, { replace: true, state: userState }, 'pop');
    if (prepared.status === 'blocked') {
      recoverTraversal(previousIndex, index);
      return prepared;
    }
    const preparation = new AbortController();
    setPreparation(preparation, prepared.navigation);
    pendingHref = destination.href;
    const destinationMatches = controls.resolveDestination(
      prepared.next, 'pop', userState, preparation.signal,
    );
    let entryCommitted = false;
    let preparingEntry = false;
    const publish = () => {
      pendingHref = null;
      const previousKey = position.key;
      if (key !== null) position.key = key;
      if (index !== null) position.index = index;
      const before = host.locationRevision;
      try {
        host.setLocation(prepared.next, 'pop', userState);
      } catch (error) {
        if (before === host.locationRevision) {
          position.key = previousKey;
          position.index = previousIndex;
        }
        throw error;
      } finally {
        entryCommitted = before !== host.locationRevision || controls.url.href === prepared.next.href;
      }
      return finishNavigation(prepared.navigation, prepared.redirects, preparation, preparingEntry);
    };
    const redirect = (to: URL, options: Pick<NavigateOptions, 'replace' | 'state'>) => {
      pendingHref = null;
      if (index !== null) position.index = index;
      if (key !== null) position.key = key;
      return navigateToURL(to, options);
    };
    if (prepared.next.href !== destination.href) {
      setPreparation(null);
      return redirect(prepared.next, prepared.options);
    }
    if (controls.isHashOnlyDestination(destination, userState) || !hasRoutedPreparations(destinationMatches.matches)) {
      return controls.publishNavigation({ ...prepared, isSeen }, publish);
    }
    preparingEntry = true;
    return controls.prepareRouteEntry({ ...prepared, isSeen }, destinationMatches, preparation, publish, error => {
      if (preparation.signal.aborted || controls.disposed || entryCommitted || controls.navigationId !== prepared.navigation.id) return;
      pendingHref = null;
      recoverTraversal(previousIndex, index);
      controls.reportNavigationError(Object.freeze({
        phase: 'error', navigation: prepared.navigation, error,
        retry: () => {
          if (controls.disposed || controls.navigationId !== prepared.navigation.id) {
            return Object.freeze({ status: 'blocked', navigation: prepared.navigation, redirects: prepared.redirects });
          }
          // Restore the tracked history entry rather than inserting a duplicate.
          if (index !== null && index !== position.index) {
            if (retry?.href === destination.href) return retry.result;
            let resolve!: (result: RouteNavigationSettledResult) => void;
            let reject!: (error: unknown) => void;
            const finished = new Promise<RouteNavigationSettledResult>((yes, no) => {
              resolve = yes;
              reject = no;
            });
            const result = Object.freeze({
              status: 'preparing' as const, navigation: prepared.navigation,
              redirects: prepared.redirects, finished,
            });
            retry = { href: destination.href, index, result, resolve, reject };
            if (rollbackHref === null) environment.history?.go(index - position.browserIndex);
            return result;
          }
          return navigateToURL(destination, { replace: true, state: userState });
        },
      }));
    }, (to, options) => redirect(to, { ...options, replace: true }));
  }

  const onPopState: EventListener = event => {
    const location = environment.location;
    if (
      location !== undefined &&
      applicationPathname(new URL(location.href).pathname) !== null
    ) {
      const { userState, key, index } = unwrapHistoryState(environment.history?.state ?? null);
      if (index !== null) position.browserIndex = index;
      if (rollbackHref === location.href) {
        rollbackHref = null;
        if (retry !== null) environment.history?.go(retry.index - position.browserIndex);
        return;
      }
      rollbackHref = null;
      const waiting = retry?.href === location.href ? retry : null;
      if (waiting !== null) retry = null;
      try {
        const result = prepareTraversal(new URL(location.href), userState, key, index,
          (event as PopStateEvent).hasUAVisualTransition === true);
        if (result.status === 'preparing') {
          void result.finished.then(value => waiting?.resolve(value), error => waiting?.reject(error));
        } else waiting?.resolve(result);
      } catch (error) {
        waiting?.reject(error);
        if (controls.url.href === location.href) throw error;
        supersedePreparation();
        recoverTraversal(position.index, index);
        controls.reportNavigationError(Object.freeze({
          phase: 'error', error,
          navigation: controls.navigationRecord(
            controls.navigationId,
            host.navigationLocation(controls.url, host.state),
            new URL(location.href),
            { replace: true, state: userState },
            'pop',
          ),
        }));
      }
    }
  };

  const onHashChange: EventListener = () => {
    const location = environment.location;
    if (
      location !== undefined &&
      location.href !== controls.url.href &&
      location.href !== pendingHref &&
      applicationPathname(new URL(location.href).pathname) !== null
    ) {
      const { userState, key, index } = unwrapHistoryState(environment.history?.state ?? null);
      if (index !== null) position.browserIndex = index;
      const result = prepareTraversal(new URL(location.href), userState, key, index);
      if (result.status === 'preparing') void result.finished.catch(() => {});
    }
  };

  const onClick: EventListener = event => {
    const mouseEvent = event as MouseEvent;
    if (
      mouseEvent.defaultPrevented ||
      mouseEvent.button !== 0 ||
      mouseEvent.metaKey ||
      mouseEvent.ctrlKey ||
      mouseEvent.shiftKey ||
      mouseEvent.altKey
    ) return;

    const pathAnchor = mouseEvent.composedPath().find(
      target => target instanceof HTMLAnchorElement && target.hasAttribute('href'),
    ) as HTMLAnchorElement | undefined;
    const target = mouseEvent.target;
    const anchor = pathAnchor ?? (target instanceof Element
      ? target.closest<HTMLAnchorElement>('a[href]')
      : null);
    if (
      anchor === null ||
      anchor.hasAttribute('download') ||
      (anchor.target !== '' && anchor.target.toLowerCase() !== '_self') ||
      anchor.relList.contains('external')
    ) return;

    const url = controls.url;
    const destination = new URL(anchor.href, url);
    if (
      !sameOrigin(destination, url) ||
      applicationPathname(destination.pathname) === null ||
      (destination.protocol !== 'http:' && destination.protocol !== 'https:')
    ) return;
    if (
      destination.pathname === url.pathname &&
      destination.search === url.search &&
      destination.hash !== url.hash
    ) return;

    mouseEvent.preventDefault();
    navigateToURL(destination, { state: null });
  };

  return {
    listen() {
      environment.addEventListener?.('popstate', onPopState);
      environment.addEventListener?.('hashchange', onHashChange);
      environment.addEventListener?.('click', onClick);
    },
    unlisten() {
      environment.removeEventListener?.('popstate', onPopState);
      environment.removeEventListener?.('hashchange', onHashChange);
      environment.removeEventListener?.('click', onClick);
    },
    supersede(reason) {
      retry?.reject(reason());
      retry = null;
      pendingHref = null;
    },
  };
}
