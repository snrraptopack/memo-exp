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
    capture?: boolean,
  ): void;
  removeEventListener?(
    type: 'popstate' | 'hashchange' | 'click',
    listener: EventListener,
    capture?: boolean,
  ): void;
}

export interface NavigationDestinationLike {
  readonly url: string;
  readonly key?: string;
  getState?(): unknown;
}

export interface NavigationEventLike extends Event {
  readonly canIntercept: boolean;
  readonly destination: NavigationDestinationLike;
  readonly downloadRequest?: string | null;
  readonly formData?: FormData | null;
  readonly hashChange: boolean;
  readonly navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  /** The link or form that started it. Newer than the rest of the Navigation API. */
  readonly sourceElement?: Element | null;
  scroll?(): void;
  intercept(options?: {
    readonly handler?: () => Promise<void> | void;
    readonly scroll?: 'after-transition' | 'manual';
    readonly focusReset?: 'after-transition' | 'manual';
  }): void;
}

export interface NavigationController {
  readonly currentEntry?: { readonly key: string };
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

export function supportsNavigationAPI(
  environment: RouteEnvironment = typeof window === 'undefined' ? {} : (window as unknown as RouteEnvironment),
): boolean {
  return environment.navigation !== undefined;
}
