import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { getDeadline, waitUntil } from '@vercel/functions';
import { isLiveStream } from './graceful';
import { sendNodeResponse, toWebRequest } from './node';

interface Backend {
  installIntegration?: unknown;
  fetch(request: Request, options?: unknown): Response | undefined | Promise<Response | undefined>;
}

interface NodeBackend extends Backend {
  handleUpgrade?(request: Request, incoming: IncomingMessage, socket: Duplex, head: Buffer, platform: unknown): Promise<void>;
}

interface BunBackend<Data> extends Backend {
  idleTimeout?: number;
  websocket?: Bun.WebSocketHandler<Data>;
}

const executionCtx = { waitUntil };
const proxy = { trustProxy: true };
const reconnect = new TextEncoder().encode(': aw-reconnect\n\n');

/** Leave time for the last frame to reach the browser before Vercel ends the invocation. */
function liveDeadline(maxDuration: number): number {
  const now = Date.now();
  const deadline = getDeadline()?.getTime() ?? now + maxDuration * 1000;
  return Math.max(now, deadline - 5000);
}

/** Recycle Auwla live reads. Finite streams and ordinary responses keep their original body. */
export function endVercelLiveAt(request: Request, response: Response, deadline: number): Response {
  if (response.body === null || !isLiveStream(request, response)) {
    return response;
  }

  const reader = response.body.getReader();
  let finished = false;
  let timer: ReturnType<typeof setTimeout>;

  function finish(): boolean {
    if (finished) {
      return false;
    }
    finished = true;
    clearTimeout(timer);
    return true;
  }

  function cancel(reason?: unknown): Promise<void> | undefined {
    if (finish()) {
      return reader.cancel(reason).catch(() => {}).finally(() => reader.releaseLock());
    }
    return undefined;
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(() => {
        if (finished) {
          return;
        }
        controller.enqueue(reconnect);
        controller.close();
        void cancel();
      }, Math.max(0, deadline - Date.now()));
    },
    pull(controller) {
      return reader.read().then((next) => {
        if (finished) {
          return;
        }
        if (next.done) {
          finish();
          reader.releaseLock();
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      }, (error: unknown) => {
        if (finish()) {
          reader.releaseLock();
          controller.error(error);
        }
      });
    },
    cancel,
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

export function vercelNode(backend: NodeBackend, maxDuration: number) {
  async function handler(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    const deadline = liveDeadline(maxDuration);
    const request = toWebRequest(incoming, proxy);
    const platform = { incoming, outgoing, executionCtx };
    const response = await backend.fetch(request, backend.installIntegration ? { platform } : platform);
    const result = response === undefined
      ? new Response('Not Found', { status: 404 })
      : endVercelLiveAt(request, response, deadline);
    await sendNodeResponse(result, outgoing);
  }

  if (backend.handleUpgrade === undefined) {
    return handler;
  }

  const server = createServer((incoming, outgoing) => {
    void handler(incoming, outgoing).catch((error: unknown) => {
      console.error(error);
      if (outgoing.headersSent) {
        outgoing.destroy(error instanceof Error ? error : undefined);
        return;
      }
      outgoing.statusCode = 500;
      outgoing.end('Internal Server Error');
    });
  });
  server.on('upgrade', (incoming, socket, head) => {
    const platform = { incoming, socket, executionCtx };
    void Promise.resolve()
      .then(() => backend.handleUpgrade!(toWebRequest(incoming, proxy), incoming, socket, head, platform))
      .catch(() => socket.destroy());
  });
  // The Vercel launcher captures the listening server so it can send it upgrade requests.
  return server.listen(0, '127.0.0.1');
}

export function vercelBun<Data>(backend: BunBackend<Data>, maxDuration: number) {
  if (backend.websocket === undefined) {
    return vercelNode(backend, maxDuration);
  }

  return Bun.serve<Data>({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: backend.idleTimeout ?? 120,
    websocket: backend.websocket,
    async fetch(incoming, server) {
      const deadline = liveDeadline(maxDuration);
      const platform = { server, executionCtx };
      const request = backend.installIntegration ? vercelRequest(incoming) : incoming;
      const options = backend.installIntegration
        ? { platform, nativeSocketServer: server, nativeSocketRequest: incoming }
        : server;
      const response = await backend.fetch(request, options);
      if (response !== undefined) {
        return endVercelLiveAt(request, response, deadline);
      }
    },
  });
}

/** Vercel terminates TLS before the native Bun listener sees the request. */
function vercelRequest(request: Request): Request {
  const scheme = request.headers.get('x-forwarded-proto')?.split(',', 1)[0]?.trim();
  if (scheme !== 'https' && scheme !== 'http') {
    return request;
  }
  const url = new URL(request.url);
  if (url.protocol === `${scheme}:`) {
    return request;
  }
  url.protocol = scheme + ':';
  return new Request(url, request);
}
