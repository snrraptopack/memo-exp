/**
 * Route path interpolation (`buildRoutePath`) and relative resolution (`resolveRoutePath`).
 */
import { normalizeRoutePath, pathSegments, sameOrigin, validateRoutePattern } from './path-core';
import { createRouteQuery, isMemoizableRouteQuery } from './query';
import type { RouteParamValue, RouteParams, RouteQueryInput } from './types';

const RELATIVE_ROUTE_ORIGIN = 'http://auwla.relative';
const RELATIVE_ROUTE_URL = new URL(RELATIVE_ROUTE_ORIGIN);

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

function encodePathSegment(text: string, name: string): string {
  if (text === '.' || text === '..') {
    throw new TypeError(`Route parameter '${name}' must not be a dot segment`);
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c === 46 || c === 64) {
      continue;
    }
    return encodeURIComponent(text).replace(/%40/g, '@');
  }
  return text;
}

let lastBuildPattern: unknown;
let lastBuildParams: unknown;
let lastBuildQuery: unknown;
let lastBuildHash: unknown;
let lastBuildResult = '';

/**
 * Interpolates parameters, query inputs, and hash fragments into a concrete URL path.
 * Fast-paths static patterns and memoizes frozen inputs.
 */
export function buildRoutePath<Path extends string>(
  pattern: Path,
  params?: RouteParams<Path>,
  query?: RouteQueryInput,
  hash?: string,
): string {
  const memoizable = (params === undefined || Object.isFrozen(params)) && isMemoizableRouteQuery(query);
  if (memoizable && pattern === lastBuildPattern && params === lastBuildParams && query === lastBuildQuery && hash === lastBuildHash) {
    return lastBuildResult;
  }

  if (pattern.includes('?') || pattern.includes('#')) {
    throw new TypeError(`Route destination '${pattern}' must not contain a query or hash; use the query and hash options`);
  }

  let pathname: string;
  if (!pattern.includes(':') && !pattern.includes('*')) {
    pathname = validateRoutePattern(pattern);
  } else {
    const normalized = validateRoutePattern(pattern);
    const supplied = params as Readonly<Record<string, RouteParamValue>> | undefined;
    pathname = '';
    for (const segment of pathSegments(normalized)) {
      if (segment === '*') {
        const value = supplied?.['*'];
        if (value === undefined) throw new TypeError(`Missing route parameter '*' for '${pattern}'`);
        const parts = String(value).split('/');
        if (parts.some(p => p === '' || p === '.' || p === '..')) {
          throw new TypeError(`Route wildcard '*' contains an invalid path segment`);
        }
        for (const p of parts) pathname += `/${encodePathSegment(p, '*')}`;
      } else if (segment.startsWith(':')) {
        const name = segment.slice(1);
        const value = supplied?.[name];
        if (value === undefined) throw new TypeError(`Missing route parameter '${name}' for '${pattern}'`);
        pathname += `/${encodePathSegment(String(value), name)}`;
      } else {
        pathname += `/${segment}`;
      }
    }
    if (pathname === '') pathname = '/';
  }

  const queryStr = query === undefined ? '' : createRouteQuery(query);
  const hashStr = hash === undefined || hash === '' ? '' : hash.startsWith('#') ? hash : `#${hash}`;
  const result = `${pathname}${queryStr}${hashStr}`;

  if (memoizable) {
    lastBuildPattern = pattern;
    lastBuildParams = params;
    lastBuildQuery = query;
    lastBuildHash = hash;
    lastBuildResult = result;
  }
  return result;
}
