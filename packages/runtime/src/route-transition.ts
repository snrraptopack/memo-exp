import { getActiveApplicationRuntime } from './kernel';

export interface TransitionLocation {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly href: string;
  readonly state: unknown;
}

type RouteTransition = <T>(
  from: TransitionLocation,
  to: TransitionLocation,
  publish: () => T,
  isCurrent: () => boolean,
  beforeCapture: (finished: Promise<void>) => void,
) => Promise<T> | undefined;

const key = 'aw:route-transition';

export function installRouteTransition(transition: RouteTransition): () => void {
  const { extensions } = getActiveApplicationRuntime().state;
  extensions.set(key, transition);
  return () => {
    if (extensions.get(key) === transition) {
      extensions.delete(key);
    }
  };
}

/** The router can read the hook without importing the optional animation code. */
export function readRouteTransition(): RouteTransition | undefined {
  return getActiveApplicationRuntime().state.extensions.get(key) as RouteTransition | undefined;
}
