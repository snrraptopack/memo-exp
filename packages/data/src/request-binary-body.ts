/**
 * Opt-in / lazy-loaded binary and FormData request body cloning + deterministic identity hashing.
 *
 * Plain JSON and text bodies are prepared synchronously in `request.ts`. Binary payloads
 * (`FormData`, `Blob`, `ArrayBuffer`, typed arrays, `URLSearchParams`) use this module when
 * `enableBinaryRequestBodies()` is installed synchronously, or lazy-load it on first send.
 */
import { bytesIdentity, createIdentityHash, finishIdentityHash, textIdentity, updateTextHash } from './request-hash';
import { opaqueBodyIdentity, registerBinaryBodyPreparer, type PreparedRequestBody } from './request';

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

export function prepareBinaryRequestBody(input: unknown): PreparedRequestBody | null {
  if (input instanceof URLSearchParams) {
    const body = new URLSearchParams(input);
    const identity = textIdentity('params', body.toString());
    return { body, identity };
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return { body: input, identity: opaqueBodyIdentity(input) };
  }
  if (typeof FormData !== 'undefined' && input instanceof FormData) {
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
  return null;
}

/** Opt-in plugin: enable synchronous FormData / Blob / ArrayBuffer request body hashing. */
export function enableBinaryRequestBodies(): void {
  registerBinaryBodyPreparer(prepareBinaryRequestBody);
}
