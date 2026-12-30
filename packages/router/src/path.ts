/**
 * Path manipulation, pattern validation, and template interpolation barrel for @auwla/router.
 */
export {
  decodePathValue,
  joinRoutePaths,
  normalizeRoutePath,
  ownParamNames,
  pathSegments,
  sameOrigin,
  staticSegmentKey,
  validateRoutePattern,
} from './path-core';
export { buildRoutePath, resolveRoutePath } from './path-build';
export { compareRoutePatterns, matchRoutePattern, rankRoutePattern, validateRoutePatterns } from './path-match';
export { createRouteQuery, parseRouteQuery } from './query';
export { createRouteMatcher } from './matcher';
