import type { RouteMatch, RouteState } from './types';

/**
 * Each region's identity, per matches array. A navigation freezes a new array (`runtime.ts`), so an
 * array's identities never change, and a page reading its regions again (every route region reads
 * its own twice: to choose, and as its component's key) gets the string it made the first time.
 */
const identities = new WeakMap<readonly RouteMatch[], Map<string, string | null>>();

/**
 * How many times each route's page was built anew (`renewRouteRegions`). Part of every region's
 * identity, so a renewal remounts them all, while a later navigation keeps an unchanged layout.
 */
const generations = new WeakMap<RouteState, number>();

/**
 * @internal Every region of `route` gets a new identity, so each remounts from scratch: after
 * `reloadData`, a page reads its `$routed` values again. The caller publishes a new matches array.
 */
export function renewRouteRegions(route: RouteState): void {
  generations.set(route, (generations.get(route) ?? 0) + 1);
}

/** @internal Identity of one matched region, excluding query/hash refreshes. */
export function routeRegionIdentity(route: RouteState, id: string): string | null {
  const matches = route.matches;
  const len = matches.length;
  if (len === 0) return null;

  let match: RouteMatch | undefined;
  if (len === 1) {
    const only = matches[0]!;
    if (only.id !== id) return null;
    match = only;
  } else {
    for (let i = 0; i < len; i++) {
      if (matches[i]!.id === id) {
        match = matches[i]!;
        break;
      }
    }
    if (match === undefined) return null;
  }

  let known = identities.get(matches);
  if (known === undefined) {
    known = new Map();
    identities.set(matches, known);
  }
  const cached = known.get(id);
  if (cached !== undefined) return cached;

  // The consumed pathname contains inherited as well as local parameters.
  // Child changes therefore leave an unchanged parent layout instance intact.
  const generation = generations.get(route) ?? 0;
  const identity = JSON.stringify(generation === 0 ? [id, match.pathname] : [id, match.pathname, generation]);
  known.set(id, identity);
  return identity;
}
