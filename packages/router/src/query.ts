/**
 * @fileoverview Query-string serialization and parsing for @auwla/router.
 *
 * Bypasses Web IDL `URLSearchParams` allocation with unreserved-character fast paths and
 * reference memoization for runtime-immutable inputs, conforming to
 * `application/x-www-form-urlencoded` (spaces encoded as `+`).
 */
import type { ParsedRouteQuery, RouteParamValue, RouteQueryInput } from './types';

/**
 * Fast check if a string contains only unreserved URL query characters:
 * a-z (97-122), A-Z (65-90), 0-9 (48-57), '-' (45), '_' (95), '.' (46), '~' (126).
 */
function isCleanQueryString(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c === 46 || c === 126) {
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Encodes a query value into a URL-safe string representation,
 * encoding spaces as '+' conforming to standard URL query syntax.
 */
export function encodeQueryValue(value: RouteParamValue | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const str = String(value);
  return str === '' || isCleanQueryString(str) ? str : encodeURIComponent(str).replace(/%20/g, '+');
}

/** Encodes a query key into a URL-safe string representation. */
export function encodeQueryKey(key: string): string {
  return isCleanQueryString(key) ? key : encodeURIComponent(key).replace(/%20/g, '+');
}

/**
 * Decodes a query string component, replacing '+' with spaces.
 * Fast-paths clean strings without '%' or '+'.
 */
function decodeQueryComponent(value: string): string {
  if (!value.includes('%') && !value.includes('+')) return value;
  try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; }
}

const EMPTY_PARSED_QUERY: ParsedRouteQuery = Object.freeze(Object.create(null));
let lastDecodeInput = '';
let lastDecodeResult: ParsedRouteQuery = EMPTY_PARSED_QUERY;

/**
 * Parses a query string into a frozen null-prototype dictionary without instantiating
 * `URLSearchParams`. Supports scalar values, repeated keys into frozen arrays, and memoization.
 */
export function parseRouteQuery(search: string): ParsedRouteQuery {
  if (!search || search === '?') return EMPTY_PARSED_QUERY;
  if (search === lastDecodeInput) return lastDecodeResult;

  const query: Record<string, string | string[]> = Object.create(null);
  const raw = search.charCodeAt(0) === 63 ? search.slice(1) : search;
  for (const part of raw.split('&')) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    const key = decodeQueryComponent(eq === -1 ? part : part.slice(0, eq));
    const val = eq === -1 ? '' : decodeQueryComponent(part.slice(eq + 1));
    const existing = query[key];
    if (existing === undefined) query[key] = val;
    else if (Array.isArray(existing)) existing.push(val);
    else query[key] = [existing, val];
  }
  for (const key of Object.keys(query)) {
    const value = query[key];
    if (Array.isArray(value)) Object.freeze(value);
  }
  const frozen: ParsedRouteQuery = Object.freeze(query);
  lastDecodeInput = search;
  lastDecodeResult = frozen;
  return frozen;
}

let lastEncodeQuery: RouteQueryInput | undefined;
let lastEncodeResult = '';

/** Reference memoization is safe only for runtime-immutable input graphs. */
export function isMemoizableRouteQuery(query: RouteQueryInput | undefined): boolean {
  if (query === undefined) return true;
  if (!Object.isFrozen(query)) return false;
  for (const value of Object.values(query)) {
    if (Array.isArray(value) && !Object.isFrozen(value)) return false;
  }
  return true;
}

/**
 * Serializes a key-value dictionary into a deterministic URL query string.
 * Keys are sorted lexicographically so equivalent query objects produce identical URLs;
 * array values produce repeated keys (`?tag=alpha&tag=beta`); null/undefined values are omitted.
 */
export function createRouteQuery(query: RouteQueryInput | undefined): string {
  if (query === undefined) return '';
  const memoizable = isMemoizableRouteQuery(query);
  if (memoizable && query === lastEncodeQuery) return lastEncodeResult;

  const record = query as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return '';
  if (keys.length > 1) keys.sort();

  let out = '';
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const val = record[key];
    if (val === null || val === undefined) continue;
    const encKey = encodeQueryKey(key);
    if (Array.isArray(val)) {
      for (let j = 0; j < val.length; j++) {
        const item = val[j];
        if (item !== null && item !== undefined) {
          out += `${out === '' ? '?' : '&'}${encKey}=${encodeQueryValue(item as RouteParamValue)}`;
        }
      }
    } else {
      out += `${out === '' ? '?' : '&'}${encKey}=${encodeQueryValue(val as RouteParamValue)}`;
    }
  }

  if (memoizable) {
    lastEncodeQuery = query;
    lastEncodeResult = out;
  }
  return out;
}
