import { createRouteMatcher } from './matcher';
import { decodePathValue, normalizeRoutePath, pathSegments, staticSegmentKey } from './path-core';
import type { RouteMatch } from './types';

/** Validated graph facts supplied by the compiler or the public manifest builder. */
export interface PreparedRouteEntry {
  readonly id: string;
  readonly pattern: string;
  readonly fullPattern: string;
  readonly ownParamNames: readonly string[];
  readonly chain: readonly number[];
  readonly metadata?: unknown;
}

const EMPTY_MATCHES: readonly RouteMatch[] = Object.freeze([]);
const EMPTY_PARAMS: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Shared route execution; graph validation and composition belong to its producer. `skipped`
 * names routes that can't show here (`RouteLocationSnapshot.skippedRoutes`): a route that is one
 * of them, or sits inside one, doesn't match, and the next most specific route does.
 */
export function createPreparedRouteMatcher(
  entries: readonly PreparedRouteEntry[],
): (pathname: string, skipped?: ReadonlySet<string>) => readonly RouteMatch[] {
  const table = createRouteMatcher(entries.map(entry => ({
    id: entry.id, pattern: entry.fullPattern,
  })));
  const byId = new Map(entries.map(entry => [entry.id, entry]));

  // Any path shared with a nested route (e.g. a layout + its index child) must go through the
  // full matcher so the deeper chain wins.
  const nestedPatterns = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    if (entries[i]!.chain.length > 1) nestedPatterns.add(entries[i]!.fullPattern);
  }

  // Pre-build frozen match tuples for single-entry static routes (O(1), zero allocations per hit).
  const staticMatches = new Map<string, readonly RouteMatch[]>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (
      entry.chain.length === 1 &&
      entry.ownParamNames.length === 0 &&
      !nestedPatterns.has(entry.fullPattern) &&
      !staticMatches.has(entry.fullPattern) &&
      !entry.fullPattern.includes(':') &&
      !entry.fullPattern.includes('*') &&
      !entry.fullPattern.includes('%')
    ) {
      staticMatches.set(
        entry.fullPattern,
        Object.freeze([
          Object.freeze({
            id: entry.id,
            pattern: entry.pattern,
            pathname: entry.fullPattern,
            params: EMPTY_PARAMS,
            metadata: entry.metadata,
          }),
        ]),
      );
    }
  }

  return (pathname, skipped) => {
    const noSkipped = skipped === undefined || skipped.size === 0;
    if (noSkipped) {
      const staticHit = staticMatches.get(pathname);
      if (staticHit !== undefined) return staticHit;
    }
    const accept = noSkipped ? undefined
      : (id: string) => !byId.get(id)!.chain.some(index => skipped.has(entries[index]!.id));
    const leafMatch = table.match(pathname, accept);
    if (leafMatch === null) return EMPTY_MATCHES;
    const leafEntry = byId.get(leafMatch.id)!;
    const chain = leafEntry.chain;
    // Fast path for non-nested routes: `table.match` already validated and extracted params.
    if (chain.length === 1) {
      const ownNames = leafEntry.ownParamNames;
      let params: Readonly<Record<string, string>>;
      if (ownNames.length === 0) {
        params = EMPTY_PARAMS;
      } else {
        const extracted: Record<string, string> = {};
        for (let i = 0; i < ownNames.length; i++) {
          const name = ownNames[i]!;
          const value = leafMatch.params[name];
          if (value !== undefined) extracted[name] = value;
        }
        params = Object.freeze(extracted);
      }
      return Object.freeze([
        Object.freeze({
          id: leafEntry.id,
          pattern: leafEntry.pattern,
          pathname: leafMatch.pathname,
          params,
          metadata: leafEntry.metadata,
        }),
      ]);
    }
    const normalizedPath = normalizeRoutePath(pathname);
    const segments = pathSegments(normalizedPath);
    const matches: RouteMatch[] = new Array(chain.length);
    for (let index = 0; index < chain.length; index++) {
      const entry = entries[chain[index]!]!;
      const patSegs = pathSegments(entry.fullPattern);
      const isLast = index === chain.length - 1;
      const allParams: Record<string, string> = {};
      let segIndex = 0;
      let matched = true;
      for (let s = 0; s < patSegs.length; s++) {
        const pat = patSegs[s]!;
        if (pat === '*') {
          allParams['*'] = decodePathValue(segments.slice(segIndex).join('/'));
          segIndex = segments.length;
          break;
        }
        const seg = segments[segIndex];
        if (seg === undefined) { matched = false; break; }
        if (pat.startsWith(':')) allParams[pat.slice(1)] = decodePathValue(seg);
        else if (staticSegmentKey(seg) !== staticSegmentKey(pat)) { matched = false; break; }
        segIndex++;
      }
      if (!matched || (isLast && segIndex !== segments.length)) {
        throw new Error(`Resolved route '${entry.id}' did not match '${pathname}'`);
      }
      const params: Record<string, string> = {};
      for (const name of entry.ownParamNames) {
        const value = allParams[name];
        if (value !== undefined) params[name] = value;
      }
      matches[index] = Object.freeze({
        id: entry.id,
        pattern: entry.pattern,
        pathname: segIndex === 0 ? '/' : `/${segments.slice(0, segIndex).join('/')}`,
        params: Object.freeze(params),
        metadata: entry.metadata,
      });
    }
    return Object.freeze(matches);
  };
}
