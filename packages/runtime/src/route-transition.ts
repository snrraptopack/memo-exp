import { getActiveApplicationRuntime } from './kernel';

export interface TransitionLocation {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly href: string;
  readonly state: unknown;
}

/** Which way a navigation goes: to a page after this one, back to one before it, or in place of it. */
export type TransitionDirection = 'forward' | 'back' | 'replace';

export type RouteTransition = <T>(
  from: TransitionLocation,
  to: TransitionLocation,
  publish: () => T,
  isCurrent: () => boolean,
  beforeCapture: (motion: ViewTransition) => void,
  /** Which way it went. Only known once the page is published, as the history has moved by then. */
  direction?: () => TransitionDirection,
) => Promise<T> | undefined;

const key = 'aw:route-transition';
const hostKey = 'aw:route-host';

export function installRouteTransition(transition: RouteTransition): () => void {
  const { extensions } = getActiveApplicationRuntime().state;
  extensions.set(key, transition);
  return () => {
    if (extensions.get(key) === transition) {
      extensions.delete(key);
    }
  };
}

/**
 * What a host other than a browser does as a page gives way to another, whatever the app has for it. `goTo` gets the app's
 * own `<Transition>`, if there is one that follows the routes.
 */
export function installRouteHost(goTo: (own: RouteTransition | undefined) => RouteTransition): () => void {
  const { extensions } = getActiveApplicationRuntime().state;
  extensions.set(hostKey, goTo);
  return () => {
    if (extensions.get(hostKey) === goTo) {
      extensions.delete(hostKey);
    }
  };
}

/** The router can read the hook without importing the optional animation code. */
export function readRouteTransition(): RouteTransition | undefined {
  const { extensions } = getActiveApplicationRuntime().state;
  const own = extensions.get(key) as RouteTransition | undefined;
  const host = extensions.get(hostKey) as Parameters<typeof installRouteHost>[0] | undefined;
  return host === undefined ? own : host(own);
}
