/**
 * Automatic multipart transport for server-function mutations carrying `File` or `Blob` values.
 *
 * When a mutation's arguments contain no `Blob` (or `File`), the request uses plain JSON with no
 * extra overhead. When any `Blob` appears anywhere in the arguments (top-level, positional, nested
 * object, or array), the payload is packed into `FormData`: `__aw_json` holds the JSON structure
 * with `{ __aw_f: index }` placeholders, and `__aw_f_<index>` holds each binary part. Non-file
 * types (numbers, booleans, nulls, arrays, nested objects) stay typed instead of stringifying.
 */

export const MULTIPART_SERVER_FUNCTION_HEADER = 'x-aw-multipart';
export const MULTIPART_JSON_FIELD = '__aw_json';
export const MULTIPART_FILE_PREFIX = '__aw_f_';
export const MULTIPART_FILE_MARKER = '__aw_f';
export const MULTIPART_TYPE_MARKER = '__aw_t';
export const MULTIPART_ESCAPE_MARKER = '__aw_e';

const MAX_DEPTH = 32;

function needsMultipartEscape(keys: readonly string[], record: Record<string, unknown>): boolean {
  if (keys.length === 1) {
    return keys[0] === MULTIPART_FILE_MARKER || keys[0] === MULTIPART_ESCAPE_MARKER;
  }
  return keys.length === 2
    && Object.hasOwn(record, MULTIPART_FILE_MARKER)
    && Object.hasOwn(record, MULTIPART_TYPE_MARKER);
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob;
}

function hasBlob(value: unknown, depth = 0, seen?: Set<object>): boolean {
  if (typeof Blob === 'undefined' || depth > MAX_DEPTH || value === null || typeof value !== 'object') {
    return false;
  }
  if (value instanceof Blob) {
    return true;
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return false;
  }

  const visited = seen ?? new Set<object>();
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (hasBlob(value[index], depth + 1, visited)) return true;
    }
    return false;
  }

  for (const key of Object.keys(value)) {
    if (hasBlob((value as Record<string, unknown>)[key], depth + 1, visited)) return true;
  }
  return false;
}

function encodeMultipart(payload: unknown): FormData {
  const form = new FormData();
  const blobIndices = new Map<Blob, number>();
  let nextIndex = 0;

  const replace = (value: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') {
      return value;
    }
    if (isBlob(value)) {
      let index = blobIndices.get(value);
      if (index === undefined) {
        index = nextIndex++;
        blobIndices.set(value, index);
        if (typeof File !== 'undefined') {
          const file = value instanceof File ? value : new File([value], 'blob', { type: value.type });
          form.append(`${MULTIPART_FILE_PREFIX}${index}`, file, file.name);
        } else {
          form.append(`${MULTIPART_FILE_PREFIX}${index}`, value);
        }
      }
      return value.type !== ''
        ? { [MULTIPART_FILE_MARKER]: index, [MULTIPART_TYPE_MARKER]: value.type }
        : { [MULTIPART_FILE_MARKER]: index };
    }
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => replace(item, depth + 1));
    }

    const out: Record<string, unknown> = {};
    const keys = Object.keys(value);
    for (const key of keys) {
      out[key] = replace((value as Record<string, unknown>)[key], depth + 1);
    }
    return needsMultipartEscape(keys, out) ? { [MULTIPART_ESCAPE_MARKER]: out } : out;
  };

  form.append(MULTIPART_JSON_FIELD, JSON.stringify(replace(payload, 0)));
  return form;
}

/**
 * Build the `$fetch` options for a non-GET server function call. Uses plain JSON unless any
 * argument contains a `File` or `Blob`, in which case it switches to `FormData` automatically.
 */
export function serverFunctionRequest(
  method: string,
  payload: unknown,
  schemaInput = false,
): { readonly method: string; readonly body: unknown; readonly headers?: Record<string, string> } {
  if (hasBlob(payload)) {
    return {
      method,
      body: encodeMultipart(payload),
      headers: { [MULTIPART_SERVER_FUNCTION_HEADER]: '1' },
    };
  }

  if (schemaInput) {
    return {
      method,
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    };
  }

  return { method, body: payload };
}
