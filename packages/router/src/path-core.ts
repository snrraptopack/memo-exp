/**
 * Core route path normalization, validation, segment splitting, and origin helpers.
 */

export const PARAM_SEGMENT = /^:([A-Za-z_$][A-Za-z0-9_$]*)$/;
export const PATTERN_CACHE_LIMIT = 4096;
const validatedPatternCache = new Map<string, string>();

/** Comparison key for a static path segment (percent-decoded for agreement with browsers). */
export function staticSegmentKey(segment: string): string {
  return decodePathValue(segment);
}

/** Splits a normalized path into non-empty segment strings. */
export function pathSegments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

/** The parameters a pattern names itself, in order: `/posts/:id/*` → `['id', '*']`. */
export function ownParamNames(pattern: string): readonly string[] {
  const names: string[] = [];
  for (const segment of pathSegments(pattern)) {
    if (segment === '*') names.push('*');
    else if (segment.startsWith(':')) names.push(segment.slice(1));
  }
  return Object.freeze(names);
}

export function segmentKind(segment: string): 1 | 2 | 3 {
  return segment === '*' ? 1 : PARAM_SEGMENT.test(segment) ? 2 : 3;
}

/** Decodes a URI component safely, falling back to the raw value on malformed URI sequences. */
export function decodePathValue(value: string): string {
  if (!value.includes('%')) return value;
  try { return decodeURIComponent(value); } catch { return value; }
}

let lastCleanPath = '';
let lastCleanResult = '';
const cleanPathCache: Record<string, string> = Object.create(null);
let cleanPathCacheSize = 0;

/** Normalizes a pathname to a single leading slash and no trailing slash. */
export function normalizeRoutePath(path: string): string {
  if (path === '/' || path === '') return '/';
  if (path === lastCleanPath) return lastCleanResult;

  const cached = cleanPathCache[path];
  if (cached !== undefined) {
    lastCleanPath = path;
    lastCleanResult = cached;
    return cached;
  }

  let normalized: string;
  if (
    path.charCodeAt(0) === 47 &&
    path.charCodeAt(path.length - 1) !== 47 &&
    !path.includes('?') &&
    !path.includes('#') &&
    !path.includes('//')
  ) {
    normalized = path;
  } else {
    const [pathname = ''] = path.split(/[?#]/, 1);
    const trimmed = pathname.replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
    normalized = trimmed === '' ? '/' : `/${trimmed}`;
  }

  if (cleanPathCacheSize < PATTERN_CACHE_LIMIT) {
    cleanPathCache[path] = normalized;
    cleanPathCacheSize++;
  }
  lastCleanPath = path;
  lastCleanResult = normalized;
  return normalized;
}

const origins = new WeakMap<URL, string>();

function originOf(url: URL): string {
  let origin = origins.get(url);
  if (origin === undefined) {
    origin = url.origin;
    origins.set(url, origin);
  }
  return origin;
}

/** @internal Whether two URLs have the same origin. */
export function sameOrigin(first: URL, second: URL): boolean {
  if (first === second) return true;
  const origin = originOf(second);
  if (origin !== 'null') {
    const href = first.href;
    if (href.startsWith(origin) && href.charCodeAt(origin.length) === 47) return true;
  }
  return originOf(first) === origin;
}

/** Validates and normalizes a route pattern declaration. */
export function validateRoutePattern(pattern: string): string {
  const cached = validatedPatternCache.get(pattern);
  if (cached !== undefined) return cached;

  if (pattern.includes('?') || pattern.includes('#')) {
    throw new TypeError(`Route pattern '${pattern}' must not contain a query or hash`);
  }
  if (pattern.includes('//')) {
    throw new TypeError(`Route pattern '${pattern}' contains an empty path segment`);
  }

  const normalized = normalizeRoutePath(pattern);
  const names = new Set<string>();
  const segments = pathSegments(normalized);
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    if (segment === '*') {
      if (index !== segments.length - 1) {
        throw new TypeError(`Route wildcard must be terminal in '${pattern}'`);
      }
      continue;
    }
    if (!segment.startsWith(':')) continue;
    const parameter = PARAM_SEGMENT.exec(segment);
    if (parameter === null) {
      throw new TypeError(`Invalid route parameter segment '${segment}' in '${pattern}'`);
    }
    const name = parameter[1]!;
    if (names.has(name)) {
      throw new TypeError(`Duplicate route parameter '${name}' in '${pattern}'`);
    }
    names.add(name);
  }
  if (validatedPatternCache.size >= PATTERN_CACHE_LIMIT) {
    const oldest = validatedPatternCache.keys().next().value as string | undefined;
    if (oldest !== undefined) validatedPatternCache.delete(oldest);
  }
  validatedPatternCache.set(pattern, normalized);
  return normalized;
}

let lastJoinParent = '';
let lastJoinChild = '';
let lastJoinResult = '';

/** Combines parent and child route paths safely. */
export function joinRoutePaths(parent: string, child: string): string {
  if (parent === lastJoinParent && child === lastJoinChild) return lastJoinResult;
  const base = validateRoutePattern(parent);
  const nested = validateRoutePattern(child);
  const result = nested === '/' ? base : base === '/' ? nested : validateRoutePattern(`${base}${nested}`);
  lastJoinParent = parent;
  lastJoinChild = child;
  lastJoinResult = result;
  return result;
}
