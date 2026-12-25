/**
 * The Navigation API host. Every navigation of the document, from a link, a form, the back
 * button or the runtime itself, arrives as one `navigate` event before the browser commits it.
 * The host intercepts the ones inside the application: those the runtime did not start are
 * prepared like `navigate()` calls; those it started (`commit`) are published as they are.
 */
import { belongsToBrowser, clickedLink } from './links';
import { sameOrigin } from './path';
import { hasRoutedPreparations } from './preparation-capability';
import { generateHistoryKey } from './history-state';
import type { NavigationEventLike } from './route-environment';
import type { RouteBrowserHost, RouteHostContext } from './route-host';
import type { NavigateOptions, NavigationType } from './types';

/**
 * What an intercepted navigation leaves to the app. Scroll: the router's coordinator restores it.
 * Focus: the browser's default moves it to the top of the document after every navigation, so a
 * keyboard user who followed a link in a sidebar that stays on the page had to tab back from the
 * start. Left alone, focus stays on that link, as it does without the Navigation API; a link the
 * navigation removed leaves focus on the document, as before.
 */
const APPLICATION_OWNED = { scroll: 'manual', focusReset: 'manual' } as const;

export interface NavigationHost extends RouteBrowserHost {
  /**
   * Navigate the document to `next` for a navigation the runtime has prepared. False when no
   * `navigate` event took it (nothing listens before the runtime connects), so the runtime
   * publishes the location itself.
   */
  commit(next: URL, options: Pick<NavigateOptions, 'replace' | 'state'>): boolean;
}

export function createNavigationHost(host: RouteHostContext): NavigationHost {
  const { controls, environment, scroll, position, setLocation } = host;
  const { executePreparedNavigation, finishNavigation, supersedePreparation } = controls;
  /** Counts `navigate` events, so a commit learns whether the browser sent one for it. */
  let navigateEvents = 0;
  /**
   * How deep the runtime is in its own `navigation.navigate` calls: a `navigate` event during one
   * is a navigation the runtime has already prepared.
   */
  let committing = 0;

  function retargetCommittedScroll(
    event: NavigationEventLike,
    destination: URL,
  ): void {
    // For push/replace, Chrome's pre-commit destination.key can be empty.
    // The intercept handler runs after commit, when currentEntry has its real
    // key. Retarget restoration before any scroll events can save an offset.
    if (event.destination.key || controls.url.href !== destination.href) return;
    const key = environment.navigation?.currentEntry?.key;
    if (!key) return;
    position.key = key;
    scroll.retarget(key);
  }

  /**
   * The link being followed, for browsers whose `navigate` event doesn't name it (`sourceElement`).
   * The browser follows a link in the task its click is handled in, so it is forgotten after that.
   */
  let followed: HTMLAnchorElement | null = null;
  const onClick: EventListener = event => {
    followed = clickedLink(event);
    if (followed !== null) setTimeout(() => { followed = null; });
  };

  const onNavigate: EventListener = event => {
    navigateEvents++;
    const navigationEvent = event as NavigationEventLike;
    const source = navigationEvent.sourceElement
      // A handler on the link may have gone somewhere else instead.
      ?? (followed?.href === navigationEvent.destination.url ? followed : null);
    // The runtime's own navigations are its own, even one that a handler on such a link started.
    if (committing === 0 && source instanceof HTMLAnchorElement && belongsToBrowser(source)) return;
    // A reload loads the document again, as the person (or `location.reload()`, such as
    // Vite clearing its error overlay) asked. Intercepting it would only re-render this one.
    // A POST form also needs its native request to reach the server.
    if (
      !navigationEvent.canIntercept ||
      navigationEvent.navigationType === 'reload' ||
      navigationEvent.formData != null ||
      navigationEvent.downloadRequest !== null &&
      navigationEvent.downloadRequest !== undefined
    ) return;

    const destination = new URL(navigationEvent.destination.url, controls.url);
    if (
      !sameOrigin(destination, controls.url) ||
      host.applicationPathname(destination.pathname) === null
    ) return;
    const type: NavigationType = navigationEvent.navigationType === 'traverse'
      ? 'pop'
      : navigationEvent.navigationType === 'push'
        ? 'push'
        : 'replace';
    const destinationState = navigationEvent.destination.getState?.() ?? null;

    if (committing === 0) {
      const prepared = controls.prepareNavigation(destination, {
        replace: type !== 'push',
        state: destinationState,
      }, type);
      if (prepared.status === 'blocked') {
        navigationEvent.preventDefault();
        return;
      }
      /** Cancel the browser's navigation for the runtime's own, to wherever it was prepared for. */
      const takeOver = () => {
        navigationEvent.preventDefault();
        const result = executePreparedNavigation(prepared);
        if (result.status === 'preparing') void result.finished.catch(() => {});
      };
      if (prepared.next.href !== destination.href) return takeOver();
      const probe = new AbortController();
      const destinationMatches = controls.resolveDestination(
        destination,
        type,
        destinationState,
        probe.signal,
      );
      if (!controls.isHashOnlyDestination(destination, destinationState) && hasRoutedPreparations(destinationMatches.matches)) {
        if (type !== 'pop') return takeOver();

        scroll.capture(position.key);
        supersedePreparation();
        let entryCommitted = false;
        const traversal = controls.prepareRouteEntry(prepared, destinationMatches, probe, () => {
          position.key = navigationEvent.destination.key ?? position.key;
          setLocation(destination, 'pop', destinationState);
          entryCommitted = true;
          return finishNavigation(prepared.navigation, prepared.redirects, probe, true);
        }, error => {
          if (!entryCommitted && !probe.signal.aborted && controls.navigationId === prepared.navigation.id) {
            controls.reportNavigationError(Object.freeze({
              phase: 'error',
              navigation: prepared.navigation,
              error,
              retry: () => controls.navigateToURL(destination, {
                replace: true,
                state: destinationState,
              }),
            }));
          }
        });
        navigationEvent.intercept({
          ...APPLICATION_OWNED,
          async handler() {
            if (traversal.status === 'preparing') await traversal.finished;
          },
        });
        return;
      }
      scroll.capture(position.key);
      supersedePreparation();
      let published = false;
      const result = controls.publishNavigation(prepared, () => {
        position.key = navigationEvent.destination.key || generateHistoryKey();
        setLocation(destination, type, destinationState);
        published = true;
        return finishNavigation(prepared.navigation, prepared.redirects);
      });
      navigationEvent.intercept({
        ...APPLICATION_OWNED,
        async handler() {
          if (!published && result.status === 'preparing') await result.finished;
          retargetCommittedScroll(navigationEvent, destination);
          if (result.status === 'preparing') await result.finished;
        },
      });
      return;
    }

    position.key = navigationEvent.destination.key || position.key;
    setLocation(destination, type, destinationState);
    const ready = host.pendingRenderReady;
    navigationEvent.intercept({
      ...APPLICATION_OWNED,
      async handler() {
        retargetCommittedScroll(navigationEvent, destination);
        // Route subscribers render from the synchronous location update.
        // Yielding here lets their microtask commit settle before navigation
        // success. Our coordinator, not the browser, owns scroll restoration.
        await ready;
      },
    });
  };

  return {
    listen() {
      environment.navigation!.addEventListener('navigate', onNavigate);
      // Before the page's own handlers, one of which may keep the click from going further up.
      environment.addEventListener?.('click', onClick, true);
    },
    unlisten() {
      environment.navigation!.removeEventListener('navigate', onNavigate);
      environment.removeEventListener?.('click', onClick, true);
    },
    commit(next, options) {
      const beforeNavigation = host.locationRevision;
      const beforeEvent = navigateEvents;
      committing++;
      try {
        environment.navigation!.navigate(next.href, {
          history: options.replace ? 'replace' : 'push',
          state: options.state ?? null,
        });
      } finally {
        committing--;
      }
      // A connected Navigation API dispatches `navigate` synchronously.
      return navigateEvents !== beforeEvent || host.locationRevision !== beforeNavigation;
    },
  };
}
