/**
 * The request a built Node server gives its application. Node has no `Request` of its own for a
 * connection, and making one costs more than Node's whole part of a short answer: a parsed URL, a
 * `Headers`, an abort signal that follows another, and a stream for the body. Most handlers use one or
 * two of these. So this reads what `node:http` has, and makes the real one when something is
 * asked for that only a real one has (`#asReal`).
 *
 * `instanceof Request` holds, and `new Request(request)` and `fetch(request)` take it
 * (`node-globals.ts`).
 */
import type { IncomingMessage } from 'node:http';
import { NodeHeaders, type HeaderRecord } from './node-headers';

/** Where `node-globals.ts` finds the real request. */
const REAL_REQUEST = Symbol.for('auwla:real-request');

/** A path and query the URL standard keeps as they are written. Anything else goes through `URL`. */
const PLAIN_TARGET = /^\/(?!\/)[\w\-.~!$&()*+,;=:@%/?]*$/;
/** A `.` or `..` segment, which the standard resolves, in any way it can be written. */
const DOT_SEGMENT = /\/(?:\.|%2e)/i;

/** The last `Host` seen, and the address it makes: nearly every request of a server has the same one. */
let lastHost: string | undefined;
let lastOrigin: string | undefined;

/** `http://host`, as a URL spells it, or `undefined` if none can be made of it. */
function originOf(scheme: string, host: string): string | undefined {
  const written = `${scheme}://${host}`;
  if (written !== lastHost) {
    lastHost = written;
    const parsed = URL.parse(written);
    lastOrigin = parsed === null || parsed.host === '' ? undefined : `${parsed.protocol}//${parsed.host}`;
  }
  return lastOrigin;
}

function addressOf(incoming: IncomingMessage): string {
  const target = incoming.url ?? '/';
  const secure = 'encrypted' in incoming.socket && incoming.socket.encrypted === true;
  const scheme = secure ? 'https' : 'http';
  const host = incoming.headers.host ?? 'localhost';
  const origin = originOf(scheme, host);
  // Not an address: the application answers 400 (`hasAddress`, `@auwla/server`).
  if (origin === undefined) return `//${host}`;
  if (PLAIN_TARGET.test(target) && !DOT_SEGMENT.test(target)) return origin + target;
  return targetURL(target, origin)?.href ?? `//${host}`;
}

/**
 * What a request line asks for, as a URL. A path goes after the origin as it is: resolved against it,
 * `//elsewhere/admin` would be `/admin` of another host. A client may also send a whole address.
 */
export function targetURL(target: string, origin: string): URL | null {
  return target.startsWith('/') ? URL.parse(origin + target) : URL.parse(target, origin);
}

export class NodeRequest {
  readonly #incoming: IncomingMessage;
  #url: string | undefined;
  #headers: NodeHeaders | undefined;
  #abort: AbortController | undefined;
  /** The body was read here, so a real request made after it has one that is read already. */
  #used = false;
  #real: Request | undefined;

  constructor(incoming: IncomingMessage) {
    this.#incoming = incoming;
  }

  /** For `new Request(request)` and `fetch(request)`. */
  [REAL_REQUEST](): Request {
    return this.#asReal();
  }

  get method(): string { return this.#incoming.method ?? 'GET'; }
  get url(): string { return this.#url ??= addressOf(this.#incoming); }

  get headers(): Headers {
    return (this.#headers ??= new NodeHeaders(this.#incoming.headers as HeaderRecord, false)) as unknown as Headers;
  }

  /** Aborts when the browser leaves before its request is answered. */
  get signal(): AbortSignal {
    if (this.#abort === undefined) {
      const abort = this.#abort = new AbortController();
      const incoming = this.#incoming;
      const left = (message: string): void => abort.abort(new Error(message));
      if (incoming.destroyed && !(incoming.complete && incoming.readableEnded)) {
        // It left before anything asked.
        left('Request aborted');
      } else {
        incoming.once('aborted', () => left('Request aborted'));
        incoming.once('close', () => { if (!incoming.complete) left('Request closed'); });
      }
    }
    return this.#abort.signal;
  }

  get #hasBody(): boolean {
    return this.method !== 'GET' && this.method !== 'HEAD';
  }

  get body(): Request['body'] { return this.#hasBody ? this.#asReal().body : null; }
  get bodyUsed(): boolean { return this.#real?.bodyUsed ?? this.#used; }

  text(): Promise<string> {
    return this.#readsHere() ? readAll(this.#incoming).then(decode) : this.#asReal().text();
  }

  json(): Promise<unknown> {
    return this.#readsHere() ? readAll(this.#incoming).then((bytes) => JSON.parse(decode(bytes))) : this.#asReal().json();
  }

  arrayBuffer(): Promise<ArrayBuffer> { return this.#asReal().arrayBuffer(); }
  blob(): Promise<Blob> { return this.#asReal().blob(); }
  bytes(): Promise<Uint8Array> { return this.#asReal().bytes(); }
  formData(): Promise<FormData> { return this.#asReal().formData(); }
  clone(): Request { return this.#asReal().clone(); }

  get cache(): Request['cache'] { return this.#asReal().cache; }
  get credentials(): Request['credentials'] { return this.#asReal().credentials; }
  get destination(): Request['destination'] { return this.#asReal().destination; }
  get duplex(): string { return 'half'; }
  get integrity(): string { return this.#asReal().integrity; }
  get isHistoryNavigation(): boolean { return false; }
  get isReloadNavigation(): boolean { return false; }
  get keepalive(): boolean { return this.#asReal().keepalive; }
  get mode(): Request['mode'] { return this.#asReal().mode; }
  get redirect(): Request['redirect'] { return this.#asReal().redirect; }
  get referrer(): string { return this.#asReal().referrer; }
  get referrerPolicy(): Request['referrerPolicy'] { return this.#asReal().referrerPolicy; }
  get [Symbol.toStringTag](): string { return 'Request'; }

  /** Whether the body is read straight from the connection: once, and only if no real request has it. */
  #readsHere(): boolean {
    if (this.#real !== undefined || this.#used || !this.#hasBody) return false;
    this.#used = true;
    return true;
  }

  #asReal(): Request {
    if (this.#real === undefined) {
      const init: RequestInit & { duplex?: 'half' } = {
        method: this.method,
        headers: (this.headers as unknown as NodeHeaders).real(),
        signal: this.signal,
      };
      if (this.#hasBody) {
        init.body = this.#used ? '' : requestBody(this.#incoming);
        init.duplex = 'half';
      }
      const real = new Request(this.url, init);
      // Refuses to be read again, as the standard says.
      if (this.#used) void real.text();
      this.#headers!.real(real.headers);
      this.#real = real;
    }
    return this.#real;
  }
}

// What `instanceof Request` looks at. Not `extends`, whose constructor would make a real one.
Object.setPrototypeOf(NodeRequest.prototype, Request.prototype);

const decoder = new TextDecoder();
const decode = (bytes: Uint8Array): string => decoder.decode(bytes);

/** The whole body. One that stops before its end fails, as reading a real request's does. */
function readAll(incoming: IncomingMessage): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (incoming.destroyed) {
      reject(new Error('Request closed'));
      return;
    }
    const chunks: Buffer[] = [];
    let ended = false;
    incoming.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    incoming.once('end', () => {
      ended = true;
      resolve(chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks));
    });
    incoming.once('error', reject);
    // Every request closes. An error made for each would cost more than reading its body.
    incoming.once('close', () => { if (!ended) reject(new Error('Request closed')); });
  });
}

/**
 * The body, read from the connection only as its reader asks. `Readable.toWeb` starts reading at
 * once and destroys the connection when its reader stops, and with it an answer such as a 413.
 */
export function requestBody(request: IncomingMessage): ReadableStream<Uint8Array> {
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