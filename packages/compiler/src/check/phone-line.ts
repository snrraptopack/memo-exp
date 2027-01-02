/**
 * A server in front of the app's own, which answers as a deployed app does on a phone with a slow connection: over HTTP/2,
 * compressed, and with the delay and the bandwidth that Lighthouse gives its phone.
 *
 * Chrome can slow its own network down, but it delays each request as if it opened a connection of its own. Here the files
 * of a page share one connection, and the important ones go first, as between a browser and a real server.
 */
import { request as askOverHttp, type IncomingMessage } from 'node:http';
import { createSecureServer, type Http2ServerRequest, type Http2ServerResponse } from 'node:http2';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { constants, createBrotliCompress } from 'node:zlib';
import { localCertificate } from './certificate';

/** One way there and back, in milliseconds. */
const ROUND_TRIP = 150;

/** Finding the server, connecting, agreeing on a key, and the request itself. */
const FIRST_ROUND_TRIPS = 4;

/** 1.6 Mbit a second, in bytes a millisecond. */
const BYTES_PER_MS = (1.6 * 1024 * 1024) / 8 / 1000;

const COMPRESSED = /^(?:text\/(?!event-stream)|application\/(?:javascript|json|manifest|xml|wasm)|image\/svg)/;

/** What of a message is between two servers only, or has another meaning in HTTP/2. */
const BETWEEN_SERVERS = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'http2-settings', 'te']);

/** One thing that the page asked its server for. */
export interface Answered {
  readonly method: string;
  /** The path and the query. */
  readonly path: string;
  /** What the browser wants it for: `document`, `script`, `style`, `image`, `font`, or `empty` for a request of the program. */
  readonly use: string;
  readonly status: number;
  /** What kind of thing came, without the parameters: `text/html`. */
  readonly type: string;
  /** What went over the line. */
  bytes: number;
}

export interface PhoneLine {
  /** Where the browser finds the app. */
  readonly origin: string;
  /** What was asked since the last time this was called. */
  takeAnswered(): Answered[];
  close(): Promise<void>;
}

/** One piece of an answer that waits for its turn on the line. `bytes` is `null` at the answer's end. */
interface Waiting {
  readonly to: Http2ServerResponse;
  readonly rank: number;
  bytes: Uint8Array | null;
}

/** What goes first when several files share the line, as a browser asks for it. */
function rankOf(use: string): number {
  if (use === 'document') return 0;
  if (use === 'style' || use === 'font') return 1;
  if (use === 'image' || use === 'video' || use === 'audio') return 3;
  return 2;
}

/** Sends what waits at the speed of the line, the most important first. */
class Line {
  private readonly waiting: Waiting[] = [];
  private timer: NodeJS.Timeout | null = null;
  private last = 0;

  send(piece: Waiting): void {
    const later = this.waiting.findIndex((other) => other.rank > piece.rank);
    this.waiting.splice(later === -1 ? this.waiting.length : later, 0, piece);

    if (this.timer !== null) return;
    this.last = performance.now();
    this.timer = setInterval(() => this.move(), 4);
  }

  private move(): void {
    const now = performance.now();
    let room = Math.floor((now - this.last) * BYTES_PER_MS);
    this.last = now;

    while (this.waiting.length > 0) {
      const piece = this.waiting[0]!;
      const gone = piece.to.stream?.destroyed === true;

      if (piece.bytes === null || gone) {
        if (!gone) piece.to.end();
        this.waiting.shift();
        continue;
      }

      if (room <= 0) return;
      piece.to.write(piece.bytes.subarray(0, room));
      const left = piece.bytes.subarray(room);
      room -= piece.bytes.length;
      if (left.length > 0) piece.bytes = left;
      else this.waiting.shift();
    }

    this.stop();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

const after = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function headersForApp(request: Http2ServerRequest): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};

  for (const [name, value] of Object.entries(request.headers)) {
    if (name.startsWith(':') || BETWEEN_SERVERS.has(name) || value === undefined) continue;
    headers[name] = value;
  }

  // A request over HTTP/1.1, where the browser makes one, has only `host`.
  const host = request.headers[':authority'] ?? request.headers.host;
  if (host !== undefined) headers.host = host;
  headers['x-forwarded-proto'] = 'https';
  // The line compresses, whatever the app's server does.
  delete headers['accept-encoding'];
  return headers;
}

function headersForBrowser(answer: IncomingMessage, compress: boolean): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};

  for (const [name, value] of Object.entries(answer.headers)) {
    if (BETWEEN_SERVERS.has(name) || value === undefined || (compress && name === 'content-length')) continue;
    headers[name] = value;
  }

  if (compress) headers['content-encoding'] = 'br';
  return headers;
}

/** Starts the line in front of the app at `origin` (`http://127.0.0.1:4321`). */
export async function openPhoneLine(origin: string): Promise<PhoneLine> {
  const app = new URL(origin);
  const line = new Line();
  const sockets = new Set<Socket>();
  let answered: Answered[] = [];

  const answer = async (request: Http2ServerRequest, response: Http2ServerResponse): Promise<void> => {
    const use = String(request.headers['sec-fetch-dest'] ?? 'empty');
    await after(ROUND_TRIP * (use === 'document' ? FIRST_ROUND_TRIPS : 1));

    const upstream = askOverHttp({
      host: app.hostname, port: app.port, method: request.method, path: request.url, headers: headersForApp(request),
    });

    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });

    upstream.on('response', (found) => {
      const type = String(found.headers['content-type'] ?? '').split(';')[0]!.trim();
      const compress = COMPRESSED.test(type) && found.headers['content-encoding'] === undefined && request.method !== 'HEAD';
      const entry: Answered = { method: request.method, path: request.url, use, status: found.statusCode ?? 0, type, bytes: 0 };
      answered.push(entry);
      response.writeHead(entry.status, headersForBrowser(found, compress));

      const rank = rankOf(use);
      const { BROTLI_OPERATION_FLUSH, BROTLI_PARAM_QUALITY } = constants;
      // Flushed at each part: a page that is sent as it is made must not wait for its end.
      const body = compress
        ? found.pipe(createBrotliCompress({ flush: BROTLI_OPERATION_FLUSH, params: { [BROTLI_PARAM_QUALITY]: 5 } }))
        : found;

      body.on('data', (bytes: Uint8Array) => {
        entry.bytes += bytes.length;
        line.send({ to: response, rank, bytes });
      });
      body.on('end', () => line.send({ to: response, rank, bytes: null }));
    });

    response.on('close', () => upstream.destroy());
    request.pipe(upstream);
  };

  const server = createSecureServer({ ...localCertificate(), allowHTTP1: true }, (request, response) => {
    void answer(request, response);
  });

  // A WebSocket comes over HTTP/1.1, and goes on to the app as it is.
  server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const upstream = connect(Number(app.port), app.hostname, () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        lines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    const close = () => {
      socket.destroy();
      upstream.destroy();
    };
    socket.on('error', close);
    upstream.on('error', close);
  });

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    origin: `https://localhost:${(server.address() as AddressInfo).port}`,
    takeAnswered() {
      const taken = answered;
      answered = [];
      return taken;
    },
    async close() {
      line.stop();
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
