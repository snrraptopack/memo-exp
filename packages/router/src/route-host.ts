/**
 * What the runtime (`runtime.ts`) gives the browser hosts that turn browser events into its
 * navigations: `history-host.ts` (popstate, hashchange, link clicks) and `navigation-host.ts`
 * (the Navigation API's `navigate` event). Private to the router.
 */
import type { RouteControlContext } from './control-context';
import type { HistoryPosition } from './history-state';
import type { RouteEnvironment } from './route-environment';
import type { ScrollCoordinator } from './scroll';
import type { NavigationType, RouteNavigation, RouteNavigationLocation } from './types';

export interface RouteHostContext {
  readonly controls: RouteControlContext;
  readonly environment: RouteEnvironment;
  readonly scroll: ScrollCoordinator;
  readonly position: HistoryPosition;
  /** The published location's history state; `controls.url` is its URL. */
  readonly state: unknown;
  /**
   * Counts published locations. A step reads it before and after a call to learn whether the
   * call (a history store, a `navigate` listener) published the location itself.
   */
  readonly locationRevision: number;
  /** The first render of the last published location, until it settles. */
  readonly pendingRenderReady: Promise<void> | undefined;
  /** The route pathname of a URL pathname, or null when it is outside the base path. */
  applicationPathname(pathname: string): string | null;
  navigationLocation(url: URL, state: unknown): RouteNavigationLocation;
  setLocation(href: string | URL, type?: NavigationType, state?: unknown): void;
  /** Hold `preparation` as the one a navigation (to its destination) waits on, or none. */
  setPreparation(preparation: AbortController | null, navigation?: RouteNavigation): void;
}

/** A host's browser listeners, added while the runtime is connected. */
export interface RouteBrowserHost {
  listen(): void;
  unlisten(): void;
  /** Navigation API host: navigate the document for an already-prepared navigation. */
  commit?(next: URL, options: Pick<import('./types').NavigateOptions, 'replace' | 'state'>): boolean;
  /** History API host: reject any pending traversal retry when superseded or disposed. */
  supersede?(reason: () => unknown): void;
}
