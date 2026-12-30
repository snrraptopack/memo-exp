/**
 * Multipart `FormData` encoder for server-function mutations carrying `File` or `Blob` values.
 *
 * Lazy-loaded automatically on first file upload from compiled apps, or installed synchronously
 * upfront via the opt-in `enableMultipartUploads()` plugin.
 */
import { registerMultipartEncoder } from './server-function-request';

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

function setOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

export function encodeMultipart(payload: unknown): FormData {
  const form = new FormData();
  const blobIndices = new Map<Blob, number>();
  let nextIndex = 0;

  const replace = (value: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) {
      throw new RangeError(`auwla: multipart server function payload exceeds maximum nesting depth (${MAX_DEPTH})`);
    }
    if (value === null || typeof value !== 'object') {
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
      setOwnProperty(out, key, replace((value as Record<string, unknown>)[key], depth + 1));
    }
    return needsMultipartEscape(keys, out) ? { [MULTIPART_ESCAPE_MARKER]: out } : out;
  };

  form.append(MULTIPART_JSON_FIELD, JSON.stringify(replace(payload, 0)));
  return form;
}

/** Opt-in plugin: enable synchronous multipart `FormData` encoding for server function uploads. */
export function enableMultipartUploads(): void {
  registerMultipartEncoder(encodeMultipart);
}
