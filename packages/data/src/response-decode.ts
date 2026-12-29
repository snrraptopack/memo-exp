/**
 * Async HTTP response decoding, deploy-skew detection, and Standard Schema validation.
 *
 * Lazy-loaded on the browser's first actual network response so SSR-hydrated pages do not download
 * response decoding, deploy-skew recovery, or schema validation upfront.
 */
import { missingFunction, reloadForMissingFunction } from './deploy-skew';
import { isAbortError, RequestError } from './errors';
import { responseDecoder } from './response-decoder';
import { validateValue } from './schema';
import type { StandardSchemaV1 } from './types';

function decodeError(response: Response, cause: unknown): RequestError {
  return new RequestError('Failed to decode response', {
    kind: 'decode',
    status: response.status,
    statusText: response.statusText,
    cause,
  });
}

export async function decodeResponseAsync(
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
      throw new RequestError(`Request failed with status ${response.status}`, {
        kind: 'http', status: response.status, statusText: response.statusText, cause,
      });
    }
    throw decodeError(response, cause);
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
