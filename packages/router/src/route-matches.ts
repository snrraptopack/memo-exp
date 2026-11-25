/** Comparing and preparing the matches a resolver gives for a location. */
import type { PreparedRouteMatches } from './control-context';
import type { RouteMatch } from './types';

/** Compiler/manifest producers already validate graph facts and freeze each record. */
export function prepareKnownMatches(nextMatches: readonly RouteMatch[]): PreparedRouteMatches {
  const params: Record<string, string> = {};
  for (const match of nextMatches) Object.assign(params, match.params);
  return { matches: Object.freeze(nextMatches), params: Object.freeze(params) };
}

/** The same routes, at the same paths, with the same parameters. */
export function sameMatches(
  first: readonly RouteMatch[],
  second: readonly RouteMatch[],
): boolean {
  if (first.length !== second.length) return false;
  return first.every((match, index) => {
    const other = second[index];
    if (
      other === undefined ||
      match.id !== other.id ||
      match.pattern !== other.pattern ||
      match.pathname !== other.pathname
    ) return false;
    const keys = Object.keys(match.params);
    return keys.length === Object.keys(other.params).length &&
      keys.every(key => match.params[key] === other.params[key]);
  });
}

/**
 * The same matches from the same route table: each match's metadata is the table entry's own
 * object, so a table evaluated again gives other metadata over the same routes.
 */
export function sameMatchesAndTable(
  first: readonly RouteMatch[],
  second: readonly RouteMatch[],
): boolean {
  return sameMatches(first, second) && first.every((match, index) => match.metadata === second[index]!.metadata);
}
