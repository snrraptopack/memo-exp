import { textIdentity } from './request-hash';
import { PendingMultipartPayload } from './server-function-request';
import type {
  FetchMethod,
  Query,
  RequestKey,
  StandardSchemaV1,
} from './types';

const schemaIds = new WeakMap<object, number>();
let nextSchemaId = 1;

function schemaId(schema: StandardSchemaV1 | undefined): string {
  if (schema === undefined) return 'none';
  let id = schemaIds.get(schema);
  if (id === undefined) {
    id = nextSchemaId++;
    schemaIds.set(schema, id);
  }
  return String(id);
}

/** Whether every character matches `[\w*.-]`, which `URLSearchParams` writes verbatim. */
function isPlainQueryToken(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (
      (c >= 97 && c <= 122) || // a-z
      (c >= 65 && c <= 90) ||  // A-Z
      (c >= 48 && c <= 57) ||  // 0-9
      c === 95 || c === 45 || c === 46 || c === 42 // _ - . *
    ) continue;
    return false;
  }
  return true;
}

function appendQuery(url: string, query: Query | undefined): string {
  if (!url.includes('?') && !url.includes('#')) {
    if (query === undefined) return url;
    let firstKey: string | undefined;
    let count = 0;
    for (const key in query) {
      if (!Object.prototype.hasOwnProperty.call(query, key)) continue;
      count++;
      if (count > 1) break;
      firstKey = key;
    }
    if (count === 0) return url;
    if (count === 1 && firstKey !== undefined) {
      const value = query[firstKey];
      if (value === undefined) return url;
      if (typeof value === 'string') {
        if (firstKey.length > 0 && isPlainQueryToken(firstKey) && isPlainQueryToken(value)) {
          return `${url}?${firstKey}=${value}`;
        }
      } else if (typeof value === 'number') {
        const text = String(value);
        if (firstKey.length > 0 && isPlainQueryToken(firstKey) && isPlainQueryToken(text)) {
          return `${url}?${firstKey}=${text}`;
        }
      }
    }
  }
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const path = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const parameters = new URLSearchParams(
    queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1),
  );

  if (query !== undefined) {
    for (const key of Object.keys(query).sort()) {
      const value = query[key];
      if (value === undefined) continue;
      parameters.delete(key);
      if (Array.isArray(value)) {
        for (const item of value) parameters.append(key, String(item));
      } else {
        parameters.append(key, String(value));
      }
    }
  }

  parameters.sort();
  const serialized = parameters.toString();
  return `${path}${serialized === '' ? '' : `?${serialized}`}`;
}

export function resolveRequestURL(
  target: string | URL,
  query: Query | undefined,
  baseURL: string | URL | undefined,
): string {
  const raw = target instanceof URL ? target.href : target;
  const resolved = baseURL === undefined ? raw : new URL(raw, baseURL).href;
  return appendQuery(resolved, query);
}

export function normalizedHeaders(headers: HeadersInit | undefined): string {
  if (headers === undefined) return '';
  const normalized = new Headers(headers);
  return [...normalized.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

function explicitKey(key: RequestKey): string {
  const parts = typeof key === 'string' ? [key] : key;
  return parts
    .map(part => `${typeof part}:${encodeURIComponent(String(part))}`)
    .join('|');
}

export function fetchIdentity(
  url: string,
  method: FetchMethod,
  headers: HeadersInit | undefined,
  bodyIdentity: string,
  key: RequestKey | undefined,
  schema: StandardSchemaV1 | undefined,
): string {
  if (key !== undefined) {
    const keyed = `${method}|explicit:${explicitKey(key)}`;
    return method === 'GET' || method === 'HEAD'
      ? keyed
      : `${keyed}|body:${bodyIdentity}`;
  }
  return `${method}|${url}|${normalizedHeaders(headers)}|body:${bodyIdentity}|schema:${schemaId(schema)}`;
}

const VALID_METHODS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export function normalizeFetchMethod(method: FetchMethod | undefined): FetchMethod {
  const normalized = (method ?? 'GET').toUpperCase();
  if (!VALID_METHODS.has(normalized)) {
    throw new TypeError(`Unsupported $fetch method '${String(method)}'`);
  }
  return normalized as FetchMethod;
}

const opaqueBodyIds = new WeakMap<object, number>();
let nextOpaqueBodyId = 1;

export function opaqueBodyIdentity(body: object): string {
  let id = opaqueBodyIds.get(body);
  if (id === undefined) {
    id = nextOpaqueBodyId++;
    opaqueBodyIds.set(body, id);
  }
  return `opaque:${id}`;
}

export interface PreparedRequestBody {
  readonly body: BodyInit | undefined;
  readonly identity: string;
}

export class PendingBinaryBody {
  constructor(readonly input: unknown) {}
}

type BinaryBodyPreparer = (input: unknown) => PreparedRequestBody | null;
let binaryBodyPreparer: BinaryBodyPreparer | null = null;

export function registerBinaryBodyPreparer(preparer: BinaryBodyPreparer): void {
  binaryBodyPreparer = preparer;
}

function isBinaryBodyInput(input: unknown): boolean {
  return input instanceof URLSearchParams
    || (typeof Blob !== 'undefined' && input instanceof Blob)
    || (typeof FormData !== 'undefined' && input instanceof FormData)
    || input instanceof ArrayBuffer
    || ArrayBuffer.isView(input);
}

function snapshotBinaryInput(input: unknown): unknown {
  if (input instanceof ArrayBuffer) return input.slice(0);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
  }
  if (typeof FormData !== 'undefined' && input instanceof FormData) {
    const copy = new FormData();
    input.forEach((value, key) => copy.append(key, value));
    return copy;
  }
  if (typeof URLSearchParams !== 'undefined' && input instanceof URLSearchParams) {
    return new URLSearchParams(input.toString());
  }
  return input;
}

/** Snapshot a replayable body and its synchronous request-key material. */
export function prepareRequestBody(
  input: unknown,
  headers: Headers,
): PreparedRequestBody {
  if (input === undefined) {
    return { body: undefined, identity: 'none' };
  }
  if (typeof input === 'string') {
    const identity = textIdentity('text', input);
    return { body: input, identity };
  }
  if (input instanceof PendingMultipartPayload) {
    return { body: input as unknown as BodyInit, identity: opaqueBodyIdentity(input) };
  }
  if (isBinaryBodyInput(input)) {
    if (binaryBodyPreparer !== null) {
      const prepared = binaryBodyPreparer(input);
      if (prepared !== null) return prepared;
    }
    // Capture mutable binary buffers/forms immediately so caller mutations before lazy
    // transport finishes loading never alter the queued request body.
    return {
      body: new PendingBinaryBody(snapshotBinaryInput(input)) as unknown as BodyInit,
      identity: opaqueBodyIdentity(input as object),
    };
  }

  const json = JSON.stringify(input);
  if (json === undefined) {
    throw new TypeError('Request body must be JSON-serializable');
  }
  if (!headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const identity = textIdentity('json', json);
  return { body: json, identity };
}

export function encodeRequestBody(
  input: unknown,
  headers: Headers,
): BodyInit | undefined {
  return prepareRequestBody(input, headers).body;
}
