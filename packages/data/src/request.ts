import { missingFunction, reloadForMissingFunction } from './deploy-skew';
import { isAbortError, RequestError } from './errors';
import { validateValue } from './schema';
import { responseDecoder } from './response-decoder';
import { bytesIdentity, createIdentityHash, finishIdentityHash, textIdentity, updateTextHash } from './request-hash';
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

export function normalizeFetchMethod(method: FetchMethod | undefined): FetchMethod {
  const normalized = (method ?? 'GET').toUpperCase();
  if (
    normalized !== 'GET' &&
    normalized !== 'POST' &&
    normalized !== 'PUT' &&
    normalized !== 'PATCH' &&
    normalized !== 'DELETE' &&
    normalized !== 'HEAD' &&
    normalized !== 'OPTIONS'
  ) {
    throw new TypeError(`Unsupported $fetch method '${String(method)}'`);
  }
  return normalized;
}

const opaqueBodyIds = new WeakMap<object, number>();
let nextOpaqueBodyId = 1;

function opaqueBodyIdentity(body: object): string {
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

function cloneFormData(input: FormData): PreparedRequestBody {
  const body = new FormData();
  const hash = createIdentityHash();
  for (const [key, value] of input) {
    updateTextHash(hash, `${key.length}:`);
    updateTextHash(hash, key);
    if (typeof value === 'string') {
      body.append(key, value);
      updateTextHash(hash, `=text:${value.length}:`);
      updateTextHash(hash, value);
    } else {
      body.append(key, value, value.name);
      updateTextHash(hash, `=file:${opaqueBodyIdentity(value)}`);
    }
    updateTextHash(hash, ';');
  }
  const identity = finishIdentityHash('form', hash);
  return { body, identity };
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
  if (input instanceof URLSearchParams) {
    const body = new URLSearchParams(input);
    const identity = textIdentity('params', body.toString());
    return { body, identity };
  }
  if (input instanceof Blob) {
    return { body: input, identity: opaqueBodyIdentity(input) };
  }
  if (input instanceof FormData) {
    return cloneFormData(input);
  }
  if (input instanceof ArrayBuffer) {
    const bytes = new Uint8Array(input.slice(0));
    const identity = bytesIdentity(bytes);
    return { body: bytes, identity };
  }
  if (ArrayBuffer.isView(input)) {
    const body = new Uint8Array(
      input.buffer,
      input.byteOffset,
      input.byteLength,
    ).slice();
    const identity = bytesIdentity(body);
    return { body, identity };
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

export function decodeResponse(
  response: Response,
  schema: StandardSchemaV1 | undefined,
  readJson?: (response: Response) => unknown,
): unknown {
  // Fast path for in-process SSR JSON responses with no schema: avoids async Promise allocation
  // when `readJson` (`readAnswer`) already holds the decoded answer synchronously.
  if (response.ok && schema === undefined && readJson !== undefined && response.status !== 204 && response.status !== 205) {
    const contentType = response.headers.get('content-type');
    if (contentType !== null && (contentType === 'application/json' || contentType.toLowerCase().includes('json'))) {
      try {
        const value = readJson(response);
        if (value === null || (typeof value !== 'object' && typeof value !== 'function') || typeof (value as PromiseLike<unknown>).then !== 'function') {
          return value;
        }
        return (value as PromiseLike<unknown>).then(undefined, (cause: unknown) => {
          if (isAbortError(cause)) throw cause;
          throw new RequestError('Failed to decode response', {
            kind: 'decode',
            status: response.status,
            statusText: response.statusText,
            cause,
          });
        });
      } catch (cause) {
        if (isAbortError(cause)) return Promise.reject(cause);
        return Promise.reject(new RequestError('Failed to decode response', {
          kind: 'decode',
          status: response.status,
          statusText: response.statusText,
          cause,
        }));
      }
    }
  }
  return decodeResponseAsync(response, schema, readJson);
}

async function decodeResponseAsync(
  response: Response,
  schema: StandardSchemaV1 | undefined,
  readJson?: (response: Response) => unknown,
): Promise<unknown> {
  // A call to a server function the server no longer has: this page is older than the server.
  if (!response.ok && missingFunction(response)) {
    const reloading = reloadForMissingFunction();
    if (reloading !== null) {
      await response.body?.cancel();
      return reloading;
    }
  }
  let data: unknown;
  try {
    if (response.status === 204 || response.status === 205) {
      data = undefined;
    } else {
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      const decode = response.ok ? responseDecoder(schema) : undefined;
      data = decode ? await decode(response) : contentType.includes('json')
        // A schema may change what it checks and give the same object: that is then not what came.
        ? await (readJson === undefined || schema !== undefined ? response.json() : readJson(response))
        : await response.text();
    }
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    if (!response.ok) {
      throw new RequestError(
        `Request failed with status ${response.status}`,
        {
          kind: 'http',
          status: response.status,
          statusText: response.statusText,
          cause,
        },
      );
    }
    throw new RequestError('Failed to decode response', {
      kind: 'decode',
      status: response.status,
      statusText: response.statusText,
      cause,
    });
  }

  if (!response.ok) {
    // `json({ message: 'Email or password is invalid' }, { status: 401 })`:
    // a body that explains itself is the message people should see.
    const explained = typeof data === 'object' && data !== null &&
      typeof (data as { message?: unknown }).message === 'string' &&
      (data as { message: string }).message.trim() !== ''
      ? (data as { message: string }).message : null;
    throw new RequestError(
      explained ?? `Request failed with status ${response.status}`,
      {
        kind: 'http',
        status: response.status,
        statusText: response.statusText,
        data,
      },
    );
  }

  if (schema !== undefined) return validateValue(schema, data);
  return data;
}

export function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

/**
 * What stops one request. Its `AbortSignal` is made when something asks for it: a server function
 * a page reads on its own server is over before anything could, and on Node a signal and its
 * listeners cost more than the call.
 */
export class Cancellation {
  #controller: AbortController | undefined;
  #stop: ((reason: unknown) => void) | undefined;

  get signal(): AbortSignal {
    return (this.#controller ??= new AbortController()).signal;
  }

  get aborted(): boolean {
    return this.#controller?.signal.aborted === true;
  }

  abort(reason?: unknown): void {
    const { signal } = this;
    this.#controller!.abort(reason);
    this.#stop?.(abortReason(signal));
  }

  /** `operation`'s result, or a rejection as soon as this is aborted, whatever `operation` does. */
  race<T>(operation: () => PromiseLike<T>): Promise<T> {
    if (this.aborted) return Promise.reject(abortReason(this.signal));
    return new Promise<T>((resolve, reject) => {
      this.#stop = reject;
      // One that throws at once rejects, as an executor's throw does.
      operation().then(resolve, reject);
    });
  }
}

/** Reject client interest immediately even when a custom fetcher ignores signals. */
export function abortable<T>(
  operation: () => PromiseLike<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener('abort', abort, { once: true });
    try {
      Promise.resolve(operation())
        .then(resolve, reject)
        .finally(() => {
          signal.removeEventListener('abort', abort);
        });
    } catch (error) {
      signal.removeEventListener('abort', abort);
      reject(error);
    }
  });
}

export function encodeRequestBody(
  input: unknown,
  headers: Headers,
): BodyInit | undefined {
  return prepareRequestBody(input, headers).body;
}
