/** How large a request's body may be: `serve({ maxBodySize })`. */

/** A size such as `'500kb'`, `'25mb'` or `'1gb'`. */
export type BodySize = `${number}${'kb' | 'mb' | 'gb'}`;

export const DEFAULT_MAX_BODY_SIZE: BodySize = '10mb';

const BYTES = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as const;

/** The size in bytes. Anything else fails when the server starts. */
export function bodySizeBytes(size: BodySize): number {
  const [, amount, unit] = /^(\d+(?:\.\d+)?)(kb|mb|gb)$/.exec(String(size)) ?? [];
  const bytes = amount === undefined ? 0 : Math.floor(Number(amount) * BYTES[unit as keyof typeof BYTES]);
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new TypeError(`memo-dom: maxBodySize takes a size like '500kb', '25mb' or '1gb' (got ${JSON.stringify(size)})`);
  }
  return bytes;
}

/** What reading a body past the limit fails with. The request is answered with a 413 whatever its reader makes of it. */
export class BodyTooLargeError extends Error {}

export interface LimitedRequest {
  readonly request: Request;
  /** Whether more arrived than the limit allows. Known from the start, or while the body is read. */
  exceeded(): boolean;
}

/**
 * The request, with its body cut off at the limit. The host holds a body to its `content-length`,
 * so one that says it is small enough passes as it is; one that says nothing is counted as it is read.
 */
export function limitBody(request: Request, limit: number): LimitedRequest {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) <= limit) return { request, exceeded: () => false };
  if (declared !== null) return { request, exceeded: () => true };
  if (request.body === null) return { request, exceeded: () => false };

  let exceeded = false;
  let read = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const source = request.body;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      reader ??= source.getReader();
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      read += next.value.byteLength;
      if (read > limit) {
        exceeded = true;
        // The rest is left to the host, which can still answer: a cancelled body may close the
        // connection, and the 413 with it.
        controller.error(new BodyTooLargeError('Request body is too large'));
        return;
      }
      controller.enqueue(next.value);
    },
    cancel(reason) {
      return reader === undefined ? source.cancel(reason) : reader.cancel(reason);
    },
  }, { highWaterMark: 0 });
  const init: RequestInit & { duplex: 'half' } = { body, duplex: 'half' };
  return { request: new Request(request, init), exceeded: () => exceeded };
}

/** The answer. The message is for the person who sent it: a form shows it. */
export function bodyTooLarge(limit: number): Response {
  const size = limit >= BYTES.mb ? `${Number((limit / BYTES.mb).toFixed(1))} MB` : `${Number((limit / BYTES.kb).toFixed(1))} KB`;
  return Response.json({
    error: 'request_too_large',
    message: `This is larger than the ${size} the server accepts.`,
  }, { status: 413 });
}
