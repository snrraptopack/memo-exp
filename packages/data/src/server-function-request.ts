/**
 * Lean server-function mutation request builder emitted by the compiler.
 *
 * Plain JSON payloads carry zero `FormData` / multipart encoding code. When a payload contains a
 * `File` or `Blob`, it uses the synchronous encoder if `enableMultipartUploads()` was registered,
 * otherwise defers encoding to a lazy `import('./server-function-multipart')` inside `FetchEntry`.
 */
const MULTIPART_HEADER = 'x-aw-multipart';

export class PendingMultipartPayload {
  constructor(readonly payload: unknown) {}
}

let multipartEncoder: ((payload: unknown) => FormData) | null = null;

export function registerMultipartEncoder(encoder: (payload: unknown) => FormData): void {
  multipartEncoder = encoder;
}

export function hasBlob(root: unknown): boolean {
  if (typeof Blob === 'undefined' || root === null || typeof root !== 'object') {
    return false;
  }
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== 'object') continue;
    if (value instanceof Blob) return true;
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index--) {
        stack.push(value[index]);
      }
      continue;
    }
    for (const key of Object.keys(value)) {
      stack.push((value as Record<string, unknown>)[key]);
    }
  }
  return false;
}

export function serverFunctionCallRequest(
  method: string,
  payload: unknown,
  schemaInput = false,
): { readonly method: string; readonly body: unknown; readonly headers?: Record<string, string> } {
  if (hasBlob(payload)) {
    return {
      method,
      body: multipartEncoder !== null ? multipartEncoder(payload) : new PendingMultipartPayload(payload),
      headers: { [MULTIPART_HEADER]: '1' },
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
