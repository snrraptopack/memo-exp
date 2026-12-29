/**
 * Synchronous multipart transport for direct callers and tests (`serverFunctionRequest`).
 *
 * Compiled client facades emit `serverFunctionCallRequest` (`server-function-request.ts`) so
 * apps that only send JSON do not bundle multipart `FormData` encoding upfront.
 */
import {
  encodeMultipart,
  MULTIPART_ESCAPE_MARKER,
  MULTIPART_FILE_MARKER,
  MULTIPART_FILE_PREFIX,
  MULTIPART_JSON_FIELD,
  MULTIPART_SERVER_FUNCTION_HEADER,
  MULTIPART_TYPE_MARKER,
} from './server-function-multipart';
import { hasBlob } from './server-function-request';

export {
  MULTIPART_ESCAPE_MARKER,
  MULTIPART_FILE_MARKER,
  MULTIPART_FILE_PREFIX,
  MULTIPART_JSON_FIELD,
  MULTIPART_SERVER_FUNCTION_HEADER,
  MULTIPART_TYPE_MARKER,
};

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
