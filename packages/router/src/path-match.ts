/**
 * Standalone route pattern matching, ranking, and table validation helpers.
 * Kept separate from `path-core.ts` so compiled browser bundles using `createPreparedRouteMatcher`
 * never ship standalone `matchRoutePattern` or `validateRoutePatterns`.
 */
import {
  decodePathValue,
  normalizeRoutePath,
  PARAM_SEGMENT,
  pathSegments,
  PATTERN_CACHE_LIMIT,
  segmentKind,
  staticSegmentKey,
  validateRoutePattern,
} from './path-core';
import type { MatchPatternOptions, PatternMatch } from './types';

const EMPTY_PARAMS: Readonly<Record<string, string>> = Object.freeze(Object.create(null));
const compiledPatterns = new Map<string, CompiledPattern>();

type PatternChunk =
  | { readonly kind: 'static'; readonly key: string }
  | { readonly kind: 'param'; readonly name: string }
  | { readonly kind: 'wildcard' };

interface CompiledPattern {
  readonly pattern: string;
  readonly chunks: readonly PatternChunk[];
  readonly isStatic: boolean;
  exactMatch?: PatternMatch;
  lastPath?: string;
  lastEnd?: boolean;
  lastResult?: PatternMatch | null;
}

function patternSegments(pattern: string): string[] {
  return pathSegments(validateRoutePattern(pattern));
}

/** Validates an array of route pattern declarations, detecting duplicate IDs and ambiguous definitions. */
export function validateRoutePatterns(
  definitions: readonly { readonly id: string; readonly pattern: string }[],
): void {
  const seenIds = new Set<string>();
  const seenSignatures = new Map<string, string>();
  for (const def of definitions) {
    if (seenIds.has(def.id)) throw new TypeError(`Duplicate route ID '${def.id}'`);
    seenIds.add(def.id);
    const signature = validateRoutePattern(def.pattern)
      .split('/')
      .map(s => (s === '*' ? '*' : s.startsWith(':') ? ':param' : s))
      .join('/');
    const existing = seenSignatures.get(signature);
    if (existing !== undefined && existing !== def.id) {
      throw new TypeError(`Ambiguous routes '${existing}' and '${def.id}' share pattern signature '${signature}'`);
    }
    seenSignatures.set(signature, def.id);
  }
}

/** Compiles the shared path template; matching state is created only by matching. */
function compilePattern(pattern: string): CompiledPattern {
  const normalized = validateRoutePattern(pattern);
  const cached = compiledPatterns.get(normalized);
  if (cached !== undefined) return cached;

  const chunks: PatternChunk[] = [];
  let isStatic = true;
  for (const segment of pathSegments(normalized)) {
    if (segment === '*') {
      isStatic = false;
      chunks.push({ kind: 'wildcard' });
    } else if (PARAM_SEGMENT.test(segment)) {
      isStatic = false;
      chunks.push({ kind: 'param', name: segment.slice(1) });
    } else {
      chunks.push({ kind: 'static', key: staticSegmentKey(segment) });
    }
  }
  const compiled: CompiledPattern = { pattern: normalized, chunks, isStatic };
  if (compiledPatterns.size >= PATTERN_CACHE_LIMIT) {
    const oldest = compiledPatterns.keys().next().value as string | undefined;
    if (oldest !== undefined) compiledPatterns.delete(oldest);
  }
  compiledPatterns.set(normalized, compiled);
  return compiled;
}

function joinedSegments(segments: readonly string[], start: number, end: number): string {
  return start === end ? '/' : `/${segments.slice(start, end).join('/')}`;
}

/**
 * Matches a route pattern against an incoming pathname string.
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
      if (segment === undefined) { matched = false; break; }
      if (chunk.kind === 'param') (params ??= {})[chunk.name] = decodePathValue(segment);
      else if (staticSegmentKey(segment) !== chunk.key) { matched = false; break; }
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

/** Calculates the specificity ranking integer for a route pattern. */
export function rankRoutePattern(pattern: string): number {
  let rank = 1;
  for (const segment of patternSegments(pattern)) rank = rank * 4 + segmentKind(segment);
  return rank;
}

/** Compares two route patterns for sorting. More specific routes sort first. */
export function compareRoutePatterns(first: string, second: string): number {
  const left = patternSegments(first);
  const right = patternSegments(second);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const l = left[index];
    const r = right[index];
    if (l === undefined) return 1;
    if (r === undefined) return -1;
    if (l === r) continue;
    return segmentKind(r) - segmentKind(l);
  }
  return 0;
}
