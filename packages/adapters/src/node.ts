import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WebHandler } from './index';
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { assetResolver, assetResponse, type AssetOptions } from './assets';

export interface NodeAdapterOptions {
  trustProxy?: boolean;
}

/** Generated production integration; only build-declared assets are readable. */
export function createAssetHandler(root: URL, options: AssetOptions) {
  const resolveAsset = assetResolver(options);
  return async (request: Request): Promise<Response | undefined> => {
    const asset = resolveAsset(request);
    if (asset === undefined) return undefined;
    if (asset === null) return new Response('Not Found', { status: 404 });
    return assetResponse(request, asset, async (name) => {
      const path = new URL(name.split('/').map(encodeURIComponent).join('/'), root);
      const stats = await stat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (stats === null || !stats.isFile()) return null;
      return {
        size: stats.size,
        modified: stats.mtimeMs,
        // Streamed as it is sent, rather than read whole into memory first.
        body: (range) => Readable.toWeb(createReadStream(path, range)) as unknown as ReadableStream<Uint8Array>,
      };
    });
  };
}

function requestOrigin(request: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? request.headers['x-forwarded-proto'] : undefined;
  const protocol = Array.isArray(forwarded)
    ? forwarded[0]
    : forwarded?.split(',')[0]?.trim();
  const secure = 'encrypted' in request.socket && request.socket.encrypted === true;
  const scheme = protocol ?? (secure ? 'https' : 'http');
  const host = request.headers.host ?? 'localhost';
  return `${scheme}://${host}`;
}

function waitForDrainOrClose(target: ServerResponse): Promise<void> {
  if (target.destroyed || target.writableEnded) return Promise.resolve();
  return new Promise(resolve => {
    const finish = (): void => {
      target.off('drain', finish);
      target.off('close', finish);
      target.off('error', finish);
      resolve();
    };
    target.once('drain', finish);
    target.once('close', finish);
    target.once('error', finish);
  });
}

/**
 * The body, read from the connection only as its reader asks. `Readable.toWeb` starts reading at
 * once and destroys the connection when its reader stops, and with it an answer such as a 413.
 */
function requestBody(request: IncomingMessage): ReadableStream<Uint8Array> {
  let started = false;
  let settled = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const settle = (finish: () => void): void => {
        if (settled) return;
        settled = true;
        finish();
      };
      if (!started) {
        started = true;
        request.on('data', (chunk: Buffer) => {
          if (settled) return;
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if ((controller.desiredSize ?? 0) <= 0) request.pause();
        });
        request.once('end', () => settle(() => controller.close()));
        request.once('error', error => settle(() => controller.error(error)));
        request.once('close', () => settle(() => controller.error(new Error('Request closed'))));
      }
      request.resume();
    },
    cancel() {
      settled = true;
    },
  }, { highWaterMark: 0 });
}

/**
 * Let go of what the client is still sending once it has its answer. A client that can't finish
 * sending may never read the answer, and the connection could not serve its next request.
 */
function discardRest(request: IncomingMessage): void {
  if (request.complete) return;
  request.removeAllListeners('data');
  request.resume();
}

/** Convert a Node IncomingMessage into a Web Request with abort propagation. */
export function toWebRequest(
  request: IncomingMessage,
  options: NodeAdapterOptions = {},
): Request {
  const url = new URL(request.url ?? '/', requestOrigin(request, options.trustProxy === true));
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }

  const abort = new AbortController();
  request.once('aborted', () => abort.abort(new Error('Request aborted')));
  request.once('close', () => {
    if (!request.complete) abort.abort(new Error('Request closed'));
  });

  const method = request.method ?? 'GET';
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    signal: abort.signal,
  };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = requestBody(request);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

/** A response's whole text, where it is known: shared with `@auwla/server` through this symbol. */
const BODY_TEXT = Symbol.for('auwla:body-text');

/** Stream a Web Response into a Node ServerResponse with backpressure. */
export async function sendNodeResponse(
  response: Response,
  target: ServerResponse,
): Promise<void> {
  target.statusCode = response.status;
  target.statusMessage = response.statusText;

  for (const [name, value] of response.headers) {
    if (name === 'set-cookie') continue;
    target.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) target.setHeader('set-cookie', cookies);

  target.once('finish', () => discardRest(target.req));
  // All of it at once, where the framework made the response from a text (`@auwla/server`,
  // `json-check.ts`), unless something has read it since.
  const text = Reflect.get(response, BODY_TEXT) as string | undefined;
  if (text !== undefined && !response.bodyUsed) {
    target.setHeader('content-length', Buffer.byteLength(text));
    target.end(text);
    return;
  }
  if (response.body === null) {
    target.end();
    return;
  }

  const reader = response.body.getReader();
  const cancel = () => void reader.cancel(new Error('Client disconnected'));
  target.once('close', cancel);
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      if (!target.write(result.value)) {
        await waitForDrainOrClose(target);
        if (target.destroyed || target.writableEnded) return;
      }
    }
    target.end();
  } finally {
    target.off('close', cancel);
    reader.releaseLock();
  }
}

/** Adapt a Web handler to Node request/response callbacks. */
export function createNodeHandler(
  handler: WebHandler,
  options: NodeAdapterOptions = {},
) {
  return async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const result = await handler(toWebRequest(request, options));
    await sendNodeResponse(result, response);
  };
}

export { createServerDrain, DEFAULT_SHUTDOWN_TIMEOUT, stopWithProcess, type ServerDrain } from './graceful';
