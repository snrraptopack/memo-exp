/**
 * The browser surface the runtime drives, typed by what it uses, so tests and other hosts can
 * hand it their own. A runtime uses one of three hosts: a custom `RouteHistory`, the Navigation
 * API (`navigation-host.ts`) where the browser has one, or the History API (`history-host.ts`).
 */

export interface RouteEnvironment {
  readonly location?: Location;
  readonly history?: History;
  readonly navigation?: NavigationController;
  addEventListener?(
    type: 'popstate' | 'hashchange' | 'click',
    listener: EventListener,
  ): void;
  removeEventListener?(
    type: 'popstate' | 'hashchange' | 'click',
    listener: EventListener,
  ): void;
}

export interface NavigationDestinationLike {
  readonly url: string;
  readonly key?: string;
  /** Its place in the history, or -1 for one that is new. */
  readonly index?: number;
  getState?(): unknown;
}

export interface NavigationEventLike extends Event {
  readonly canIntercept: boolean;
  readonly destination: NavigationDestinationLike;
  readonly downloadRequest?: string | null;
  readonly formData?: FormData | null;
  readonly hashChange: boolean;
  readonly hasUAVisualTransition?: boolean;
  readonly navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  scroll?(): void;
  intercept(options?: {
    readonly handler?: () => Promise<void> | void;
    readonly scroll?: 'after-transition' | 'manual';
    readonly focusReset?: 'after-transition' | 'manual';
  }): void;
}

export interface NavigationController {
  readonly currentEntry?: { readonly key: string; readonly index?: number };
  addEventListener(type: 'navigate', listener: EventListener): void;
  removeEventListener(type: 'navigate', listener: EventListener): void;
  navigate(
    url: string,
    options?: {
      readonly history?: 'auto' | 'push' | 'replace';
      readonly state?: unknown;
    },
  ): unknown;
  back(): unknown;
  forward(): unknown;
}

/**
 * The browser page a router can drive: where the address bar and the back button go through `history`. None on a server, and
 * none in a native app. That has a `window` too, without a `history`, and gives the router its own (`RouteHistory`): it keeps
 * the pages itself, follows links, scrolls, and has a screen reader hear of a new page.
 *
 * Ask this and not `typeof window`. A router starts as its module loads, before a native app has given it anything.
 */
export function browserWindow(): (Window & typeof globalThis) | undefined {
  return typeof window === 'undefined' || window.history === undefined ? undefined : window;
}

export function supportsNavigationAPI(
  environment: RouteEnvironment = (browserWindow() ?? {}) as unknown as RouteEnvironment,
): boolean {
  return environment.navigation !== undefined;
}
