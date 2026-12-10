/**
 * @fileoverview Path manipulation, pattern validation, and template interpolation for @auwla/router.
 *
 * Implements high-throughput URL pattern matching and path interpolation:
 * - Pre-compiled regex and chunked template caches.
 * - Single-parameter and multi-parameter extraction.
 * - Terminal wildcard capture (/docs/*).
 * - Specificity ranking and comparison for deterministic route tables.
 */

import { createRouteQuery, isMemoizableRouteQuery } from './query';
import type {
  MatchPatternOptions,
  PatternMatch,
  RouteParamValue,
  RouteParams,
  RouteQueryInput,
} from './types';

export { createRouteQuery, parseRouteQuery } from './query';
export { createRouteMatcher } from './matcher';

const PARAM_SEGMENT = /^:([A-Za-z_$][A-Za-z0-9_$]*)$/;
const PATTERN_CACHE_LIMIT = 4096;
const EMPTY_PARAMS: Readonly<Record<string, string>> = Object.freeze(Object.create(null));
const compiledPatterns = new Map<string, CompiledPattern>();
const validatedPatternCache = new Map<string, string>();

type PatternChunk =
  | { readonly kind: 'static'; readonly text: string; readonly key: string }
  | { readonly kind: 'param'; readonly name: string }
  | { readonly kind: 'wildcard' };

interface CompiledPattern {
  readonly pattern: string;
  readonly keys: readonly string[];
  readonly chunks: readonly PatternChunk[];
  readonly isStatic: boolean;
  exactMatch?: PatternMatch;
  lastPath?: string;
  lastEnd?: boolean;
  lastResult?: PatternMatch | null;
}

/**
 * Comparison key for a static path segment. Browsers percent-encode
 * non-ASCII pathnames, so authored and requested segments compare decoded.
 * Every matcher must use this key to stay in agreement.
 */
export function staticSegmentKey(segment: string): string {
  return decodePathValue(segment);
}

/**
 * Splits a normalized path into non-empty segment strings.
 */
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

function patternSegments(pattern: string): string[] {
  return pathSegments(validateRoutePattern(pattern));
}

function segmentKind(segment: string): 1 | 2 | 3 {
  if (segment === '*') return 1;
  if (PARAM_SEGMENT.test(segment)) return 2;
  return 3;
}

let lastCleanPath = '';
let lastCleanResult = '';
const cleanPathCache: Record<string, string> = Object.create(null);
let cleanPathCacheSize = 0;

/**
 * Normalizes a pathname string to ensure a single leading slash and no trailing slash.
 * Fast-paths already normalized paths without string allocation.
 */
export function normalizeRoutePath(path: string): string {
  if (path === '/' || path === '') return '/';
  if (path === lastCleanPath) return lastCleanResult;

  const cached = cleanPathCache[path];
  if (cached !== undefined) {
    lastCleanPath = path;
    lastCleanResult = cached;
    return cached;
  }

  const len = path.length;
  let normalized: string;
  // Fast path for already-normalized paths (starts with '/', does not end with '/', no query/hash/double-slash)
  if (
    path.charCodeAt(0) === 47 /* '/' */ &&
    path.charCodeAt(len - 1) !== 47 /* '/' */ &&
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

const RELATIVE_ROUTE_ORIGIN = 'http://auwla.relative';
const RELATIVE_ROUTE_URL = new URL(RELATIVE_ROUTE_ORIGIN);

/**
 * Each URL's origin, read once. A URL getter crosses into the browser and builds a new string on
 * every read: in Chromium, `origin` costs about half as much as parsing a short URL. The router reads
 * the same URLs' origins several times a navigation, and never sets a protocol, host or port, the
 * only parts an origin comes from.
 */
const origins = new WeakMap<URL, string>();

function originOf(url: URL): string {
  let origin = origins.get(url);
  if (origin === undefined) {
    origin = url.origin;
    origins.set(url, origin);
  }
  return origin;
}

/**
 * @internal Whether two URLs have the same origin. `second` is the one kept: the route's own URL,
 * or a constant. `first` is usually new, so it is tested by its `href`, a string the URL keeps:
 * an href that starts with a scheme-host-port origin and then `/` has that origin, as its
 * authority ends at that `/` (no user info, the same host and port). Anything else, including an
 * opaque origin (`null`), compares origins.
 */
export function sameOrigin(first: URL, second: URL): boolean {
  if (first === second) return true;
  const origin = originOf(second);
  if (origin !== 'null') {
    const href = first.href;
    if (href.startsWith(origin) && href.charCodeAt(origin.length) === 47 /* '/' */) return true;
  }
  return originOf(first) === origin;
}

/**
 * Resolves a destination relative to a route pathname. Route paths are treated
 * as directories, so `details` from `/projects/one` becomes
 * `/projects/one/details`, while `../two` becomes `/projects/two`.
 */
export function resolveRoutePath(base: string, destination: string): string {
  const baseURL = new URL(base, RELATIVE_ROUTE_ORIGIN);
  if (!sameOrigin(baseURL, RELATIVE_ROUTE_URL)) {
    throw new TypeError(`Relative route base '${base}' must be same-origin`);
  }

  let next: URL;
  if (destination === '') {
    next = baseURL;
  } else if (destination.startsWith('?') || destination.startsWith('#')) {
    next = new URL(destination, baseURL);
  } else {
    const directory = new URL(baseURL.href);
    directory.search = '';
    directory.hash = '';
    if (!directory.pathname.endsWith('/')) directory.pathname += '/';
    next = new URL(destination, directory);
  }

  if (!sameOrigin(next, RELATIVE_ROUTE_URL)) {
    throw new TypeError(`Relative route destination '${destination}' must be same-origin`);
  }
  return `${normalizeRoutePath(next.pathname)}${next.search}${next.hash}`;
}

let lastJoinParent = '';
let lastJoinChild = '';
let lastJoinResult = '';

/**
 * Combines parent and child route paths safely.
 */
export function joinRoutePaths(parent: string, child: string): string {
  if (parent === lastJoinParent && child === lastJoinChild) return lastJoinResult;

  const base = validateRoutePattern(parent);
  const nested = validateRoutePattern(child);
  let result: string;
  if (nested === '/') {
    result = base;
  } else if (base === '/') {
    result = nested;
  } else {
    result = validateRoutePattern(`${base}${nested}`);
  }

  lastJoinParent = parent;
  lastJoinChild = child;
  lastJoinResult = result;
  return result;
}

/**
 * Validates and normalizes a route pattern declaration.
 * Results are cached to avoid repeated Set allocations and segment parsing.
 */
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

/**
 * Validates an array of route pattern declarations, detecting duplicate IDs and ambiguous definitions.
 */
export function validateRoutePatterns(
  definitions: readonly { readonly id: string; readonly pattern: string }[],
): void {
  const seenIds = new Set<string>();
  const seenSignatures = new Map<string, string>();

  for (const def of definitions) {
    if (seenIds.has(def.id)) {
      throw new TypeError(`Duplicate route ID '${def.id}'`);
    }
    seenIds.add(def.id);

    const normalized = validateRoutePattern(def.pattern);
    const signature = normalized
      .split('/')
      .map(segment => {
        if (segment === '*') return '*';
        if (segment.startsWith(':')) return ':param';
        return segment;
      })
      .join('/');

    const existing = seenSignatures.get(signature);
    if (existing !== undefined && existing !== def.id) {
      throw new TypeError(
        `Ambiguous routes '${existing}' and '${def.id}' share pattern signature '${signature}'`,
      );
    }
    seenSignatures.set(signature, def.id);
  }
}

/**
 * Compiles the shared path template; matching state is created only by matching.
 */
function compilePattern(pattern: string): CompiledPattern {
  const normalized = validateRoutePattern(pattern);
  const cached = compiledPatterns.get(normalized);
  if (cached !== undefined) return cached;

  const keys: string[] = [];
  const chunks: PatternChunk[] = [];
  const segments = pathSegments(normalized);

  for (const segment of segments) {
    if (segment === '*') {
      keys.push('*');
      chunks.push({ kind: 'wildcard' });
      continue;
    }
    const param = PARAM_SEGMENT.exec(segment);
    if (param !== null) {
      const name = param[1]!;
      keys.push(name);
      chunks.push({ kind: 'param', name });
      continue;
    }
    chunks.push({ kind: 'static', text: `/${segment}`, key: staticSegmentKey(segment) });
  }

  const isStatic = keys.length === 0 && !normalized.includes('*') && !normalized.includes(':');
  const compiled: CompiledPattern = {
    pattern: normalized,
    keys,
    chunks,
    isStatic,
    exactMatch: undefined,
  };
  if (compiledPatterns.size >= PATTERN_CACHE_LIMIT) {
    const oldest = compiledPatterns.keys().next().value as string | undefined;
    if (oldest !== undefined) compiledPatterns.delete(oldest);
  }
  compiledPatterns.set(normalized, compiled);
  return compiled;
}

/**
 * Decodes a URI component safely, falling back to the raw value on malformed URI sequences.
 */
export function decodePathValue(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function joinedSegments(segments: readonly string[], start: number, end: number): string {
  return start === end ? '/' : `/${segments.slice(start, end).join('/')}`;
}

/**
 * Matches a route pattern against an incoming pathname string.
 *
 * Uses the same segment rules as the route table matcher. Exact static routes
 * skip segment scanning, and the latest result per pattern is memoized.
 */
export function matchRoutePattern(
  pattern: string,
  pathname: string,
  options: MatchPatternOptions = {},
): PatternMatch | null {
  const compiled = compilePattern(pattern);
  const normalizedPathname = normalizeRoutePath(pathname);
  const matchEnd = options.end ?? true;

  if (compiled.lastPath === normalizedPathname && compiled.lastEnd === matchEnd) {
    return compiled.lastResult!;
  }

  let result: PatternMatch | null = null;
  if (compiled.isStatic && matchEnd && normalizedPathname === compiled.pattern) {
    result = compiled.exactMatch ??= Object.freeze({
      pattern: compiled.pattern,
      pathname: compiled.pattern,
      params: EMPTY_PARAMS,
      consumed: compiled.pattern,
      remaining: '/',
    });
  } else {
    const segments = pathSegments(normalizedPathname);
    let params: Record<string, string> | null = null;
    let index = 0;
    let matched = true;
    for (const chunk of compiled.chunks) {
      if (chunk.kind === 'wildcard') {
        (params ??= {})['*'] = decodePathValue(segments.slice(index).join('/'));
        index = segments.length;
        break;
      }
      const segment = segments[index];
      if (segment === undefined) {
        matched = false;
        break;
      }
      if (chunk.kind === 'param') {
        (params ??= {})[chunk.name] = decodePathValue(segment);
      } else if (staticSegmentKey(segment) !== chunk.key) {
        matched = false;
        break;
      }
      index++;
    }
    if (matched && (!matchEnd || index === segments.length)) {
      result = Object.freeze({
        pattern: compiled.pattern,
        pathname: normalizedPathname,
        params: params === null ? EMPTY_PARAMS : Object.freeze(params),
        consumed: joinedSegments(segments, 0, index),
        remaining: joinedSegments(segments, index, segments.length),
      });
    }
  }

  compiled.lastPath = normalizedPathname;
  compiled.lastEnd = matchEnd;
  compiled.lastResult = result;
  return result;
}

function encodePathSegment(text: string, name: string): string {
  if (text === '.' || text === '..') {
    throw new TypeError(`Route parameter '${name}' must not be a dot segment`);
  }
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (
      (c >= 97 && c <= 122) ||
      (c >= 65 && c <= 90) ||
      (c >= 48 && c <= 57) ||
      c === 45 ||
      c === 95 ||
      c === 46 ||
      c === 64
    ) {
      continue;
    }
    return encodeURIComponent(text).replace(/%40/g, '@');
  }
  return text;
}

let lastBuildPattern: unknown = undefined;
let lastBuildParams: unknown = undefined;
let lastBuildQuery: unknown = undefined;
let lastBuildHash: unknown = undefined;
let lastBuildResult = '';

/**
 * Interpolates parameters, query inputs, and hash fragments into a concrete URL path.
 *
 * Fast-paths static patterns and chunked templates without regex evaluation.
 */
export function buildRoutePath<Path extends string>(
  pattern: Path,
  params?: RouteParams<Path>,
  query?: RouteQueryInput,
  hash?: string,
): string {
  const memoizable = (params === undefined || Object.isFrozen(params)) &&
    isMemoizableRouteQuery(query);
  if (
    memoizable &&
    pattern === lastBuildPattern &&
    params === lastBuildParams &&
    query === lastBuildQuery &&
    hash === lastBuildHash
  ) {
    return lastBuildResult;
  }

  if (pattern.includes('?') || pattern.includes('#')) {
    throw new TypeError(
      `Route destination '${pattern}' must not contain a query or hash; use the query and hash options`,
    );
  }

  let result: string;

  // Fast path for static path without query/hash
  if (
    params === undefined &&
    query === undefined &&
    hash === undefined &&
    !pattern.includes(':') &&
    !pattern.includes('*')
  ) {
    result = normalizeRoutePath(pattern);
  } else {
    const compiled = compilePattern(pattern);
    if (compiled.isStatic) {
      const queryStr = createRouteQuery(query);
      const hashStr = hash === undefined || hash === ''
        ? ''
        : hash.startsWith('#') ? hash : `#${hash}`;
      result = `${compiled.pattern}${queryStr}${hashStr}`;
    } else {
      const supplied = params as Readonly<Record<string, RouteParamValue>> | undefined;
      let pathname = '';
      for (let i = 0; i < compiled.chunks.length; i++) {
        const chunk = compiled.chunks[i]!;
        if (chunk.kind === 'static') {
          pathname += chunk.text;
        } else if (chunk.kind === 'param') {
          const value = supplied?.[chunk.name];
          if (value === undefined) {
            throw new TypeError(`Missing route parameter '${chunk.name}' for '${pattern}'`);
          }
          pathname += `/${encodePathSegment(String(value), chunk.name)}`;
        } else {
          const value = supplied?.['*'];
          if (value === undefined) {
            throw new TypeError(`Missing route parameter '*' for '${pattern}'`);
          }
          const wildcard = String(value);
          const segments = wildcard.split('/');
          if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
            throw new TypeError(`Route wildcard '*' contains an invalid path segment`);
          }
          for (let s = 0; s < segments.length; s++) {
            pathname += `/${encodePathSegment(segments[s]!, '*')}`;
          }
        }
      }

      if (pathname === '') pathname = '/';
      const queryStr = createRouteQuery(query);
      const normalizedHash = hash === undefined || hash === ''
        ? ''
        : hash.startsWith('#') ? hash : `#${hash}`;
      result = `${pathname}${queryStr}${normalizedHash}`;
    }
  }

  if (memoizable) {
    lastBuildPattern = pattern;
    lastBuildParams = params;
    lastBuildQuery = query;
    lastBuildHash = hash;
    lastBuildResult = result;
  }
  return result;
}

/**
 * Calculates the specificity ranking integer for a route pattern.
 */
export function rankRoutePattern(pattern: string): number {
  let rank = 1;
  for (const segment of patternSegments(pattern)) {
    rank = rank * 4 + segmentKind(segment);
  }
  return rank;
}

/**
 * Compares two route patterns for sorting. More specific routes sort first.
 */
export function compareRoutePatterns(first: string, second: string): number {
  const left = patternSegments(first);
  const right = patternSegments(second);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const leftSegment = left[index];
    const rightSegment = right[index];
    if (leftSegment === undefined) return 1;
    if (rightSegment === undefined) return -1;
    if (leftSegment === rightSegment) continue;
    return segmentKind(rightSegment) - segmentKind(leftSegment);
  }
  return 0;
}
