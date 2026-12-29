import type { RouteMatch, RouteState } from './types';

interface SingleIdentity {
  readonly id: string;
  readonly value: string;
}

/**
 * Each region's identity, per matches array. A navigation freezes a new array (`runtime.ts`), so an
 * array's identities never change, and a page reading its regions again (every route region reads
 * its own twice: to choose, and as its component's key) gets the string it made the first time.
 * Single-match routes store one `{ id, value }` record instead of allocating a `Map` per request.
 */
const identities = new WeakMap<readonly RouteMatch[], SingleIdentity | Map<string, string | null>>();

/**
 * How many times each route's page was built anew (`renewRouteRegions`). Part of every region's
 * identity, so a renewal remounts them all, while a later navigation keeps an unchanged layout.
 */
const generations = new WeakMap<RouteState, number>();

/** True when `JSON.stringify(text)` is guaranteed to equal `"${text}"` (no quotes, backslashes, or control chars). */
function isPlainJsonText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || c === 34 || c === 92 || (c >= 0xd800 && c <= 0xdfff)) return false;
  }
  return true;
}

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

  const known = identities.get(matches);
  if (known !== undefined) {
    if (known instanceof Map) {
      const cached = known.get(id);
      if (cached !== undefined) return cached;
    } else if (known.id === id) {
      return known.value;
    }
  }

  // The consumed pathname contains inherited as well as local parameters.
  // Child changes therefore leave an unchanged parent layout instance intact.
  const generation = generations.get(route) ?? 0;
  const pathname = match.pathname;
  const identity = isPlainJsonText(id) && isPlainJsonText(pathname)
    ? (generation === 0 ? `["${id}","${pathname}"]` : `["${id}","${pathname}",${generation}]`)
    : JSON.stringify(generation === 0 ? [id, pathname] : [id, pathname, generation]);

  if (known === undefined) {
    identities.set(matches, { id, value: identity });
  } else if (known instanceof Map) {
    known.set(id, identity);
  } else {
    const map = new Map<string, string | null>();
    map.set(known.id, known.value);
    map.set(id, identity);
    identities.set(matches, map);
  }
  return identity;
}
