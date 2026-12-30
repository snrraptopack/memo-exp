/**
 * `WebSocket` on Lynx's main thread, with its `MessageEvent` and `CloseEvent`.
 *
 * The main thread has no network, so a socket lives on the network the background thread reaches
 * (`network/background.ts`): the desktop host's, or Lynx's own on a phone. This class asks for the
 * socket, sends on it and closes it over a `SocketChannel` (`network/messages.ts`), and turns what
 * comes back into the events a browser's socket sends. Auwla's data layer then uses it as it does
 * in a browser: live queries over one socket (`/_aw/live`), and WebSocket server functions.
 *
 * Left out, as a native page has no use for them: `bufferedAmount` counting (it stays 0; messages
 * are handed to the background thread at once), and extensions the page could ask for.
 *
 * https://websockets.spec.whatwg.org/
 */
import type { EncodedBytes, SocketChannel, SocketEvent } from '../network/messages';
import { base64ToBytes, bytesToBase64, copyBytes, isBinary } from './bytes';
import { Blob } from './blob';
import { Event, EventTarget, type EventInit } from './events';
import { TextEncoder } from './text';

export type { SocketChannel };

/** The four states of a socket, as `WebSocket.readyState` names them. */
const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

/** A message's data, as a browser hands it to `onmessage`. */
type MessageData = string | ArrayBuffer | Blob;

export interface MessageEventInit extends EventInit {
  readonly data?: unknown;
  readonly origin?: string;
  readonly lastEventId?: string;
}

/** A message a socket received. */
export class MessageEvent extends Event {
  readonly data: unknown;
  readonly origin: string;
  readonly lastEventId: string;
  /** Messages from a socket come from no window or port. */
  readonly source = null;
  readonly ports: readonly never[] = [];

  constructor(type: string, init: MessageEventInit = {}) {
    super(type, init);
    this.data = init.data ?? null;
    this.origin = init.origin ?? '';
    this.lastEventId = init.lastEventId ?? '';
  }
}

export interface CloseEventInit extends EventInit {
  readonly wasClean?: boolean;
  readonly code?: number;
  readonly reason?: string;
}

/** A socket closed: whether cleanly, and the code and reason the closing side gave. */
export class CloseEvent extends Event {
  readonly wasClean: boolean;
  readonly code: number;
  readonly reason: string;

  constructor(type: string, init: CloseEventInit = {}) {
    super(type, init);
    this.wasClean = init.wasClean === true;
    this.code = init.code ?? 0;
    this.reason = init.reason ?? '';
  }
}

/** For measuring a close reason in UTF-8 bytes (`close`). */
const encoder = new TextEncoder();

/** The handler properties a socket has, each with the event it handles. */
type HandlerName = 'onopen' | 'onmessage' | 'onerror' | 'onclose';

/**
 * Make the `WebSocket` class for a page, whose sockets go over the channel `channel` makes. The
 * channel is made when the first socket opens, so a page with no sockets never listens for socket
 * events.
 */
export function createWebSocketClass(channel: () => SocketChannel) {
  /** The page's sockets still open or opening, by their number. */
  const sockets = new Map<number, WebSocket>();
  let nextId = 1;
  let shared: SocketChannel | null = null;

  /** The channel, made with its one listener the first time a socket needs it. */
  function connection(): SocketChannel {
    if (shared === null) {
      shared = channel();
      shared.onEvent((event) => {
        // As in a browser, a socket's events come in tasks of their own, never during the call
        // that caused them (a channel may answer at once, such as on a host with no sockets).
        // Promise jobs run in the order they were added, so the events keep their order.
        void Promise.resolve().then(() => {
          sockets.get(event.id)?.receive(event);
        });
      });
    }
    return shared;
  }

  class WebSocket extends EventTarget {
    static readonly CONNECTING = CONNECTING;
    static readonly OPEN = OPEN;
    static readonly CLOSING = CLOSING;
    static readonly CLOSED = CLOSED;
    readonly CONNECTING = CONNECTING;
    readonly OPEN = OPEN;
    readonly CLOSING = CLOSING;
    readonly CLOSED = CLOSED;

    /** The URL the socket connects to, as a ws or wss URL. */
    readonly url: string;
    /** The subprotocol the server chose, once the socket is open. */
    protocol = '';
    /** The extensions the server chose, once the socket is open. */
    extensions = '';
    /** Messages are handed on at once, so none ever wait here. */
    readonly bufferedAmount = 0;

    private state = CONNECTING;
    private binary: 'blob' | 'arraybuffer' = 'blob';
    private readonly id = nextId++;
    private readonly handlers = new Map<HandlerName, ((event: Event) => unknown) | null>();

    constructor(url: string | URL, protocols: string | readonly string[] = []) {
      super();
      this.url = socketURL(url);
      const offered = typeof protocols === 'string' ? [protocols] : [...protocols];
      checkProtocols(offered);

      sockets.set(this.id, this);
      connection().open({ id: this.id, url: this.url, protocols: offered });
    }

    get readyState(): number {
      return this.state;
    }

    /** How binary messages arrive: as a `Blob` (the default, as in a browser) or an `ArrayBuffer`. */
    get binaryType(): 'blob' | 'arraybuffer' {
      return this.binary;
    }

    set binaryType(value: 'blob' | 'arraybuffer') {
      // A browser ignores any other value.
      if (value === 'blob' || value === 'arraybuffer') {
        this.binary = value;
      }
    }

    get onopen() {
      return this.handler('onopen');
    }

    set onopen(listener) {
      this.setHandler('onopen', 'open', listener);
    }

    get onmessage() {
      return this.handler('onmessage');
    }

    set onmessage(listener) {
      this.setHandler('onmessage', 'message', listener);
    }

    get onerror() {
      return this.handler('onerror');
    }

    set onerror(listener) {
      this.setHandler('onerror', 'error', listener);
    }

    get onclose() {
      return this.handler('onclose');
    }

    set onclose(listener) {
      this.setHandler('onclose', 'close', listener);
    }

    /** Send text, bytes or a blob to the server. */
    send(data: string | ArrayBuffer | ArrayBufferView | Blob): void {
      if (this.state === CONNECTING) {
        throw new DOMException('auwla: a WebSocket cannot send before it is open.', 'InvalidStateError');
      }
      // A browser drops what is sent on a socket that is closing or closed.
      if (this.state !== OPEN) {
        return;
      }

      if (typeof data === 'string') {
        connection().send({ id: this.id, data: { text: data } });
      } else if (data instanceof Blob) {
        const sendBytes = (bytes: Uint8Array) => connection().send({ id: this.id, data: { base64: bytesToBase64(bytes) } });
        const bytes = data.bytesHere;
        if (bytes !== null) {
          sendBytes(bytes);
        } else {
          // A picked file, which the host keeps, so it goes once it is read.
          void data.bytes().then(sendBytes);
        }
      } else if (isBinary(data)) {
        connection().send({ id: this.id, data: { base64: bytesToBase64(copyBytes(data)) } });
      } else {
        // A browser sends anything else as its text.
        connection().send({ id: this.id, data: { text: String(data) } });
      }
    }

    /**
     * Close the socket. A code must be 1000 or one of 3000 to 4999, and a reason at most 123
     * bytes of UTF-8, as in a browser.
     */
    close(code?: number, reason?: string): void {
      if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
        throw new DOMException(`auwla: a WebSocket close code must be 1000 or 3000 to 4999, not ${code}.`, 'InvalidAccessError');
      }
      if (reason !== undefined && encoder.encode(reason).length > 123) {
        throw new DOMException('auwla: a WebSocket close reason must be at most 123 bytes.', 'SyntaxError');
      }
      if (this.state === CLOSING || this.state === CLOSED) {
        return;
      }

      this.state = CLOSING;
      connection().close({
        id: this.id,
        ...(code === undefined ? {} : { code }),
        ...(reason === undefined ? {} : { reason }),
      });
    }

    /** @internal What happened to this socket, from the network. */
    receive(event: SocketEvent): void {
      switch (event.kind) {
        case 'open':
          // A socket closed while it was opening stays closing: its close is on its way.
          if (this.state !== CONNECTING) {
            return;
          }
          this.state = OPEN;
          this.protocol = event.protocol;
          this.extensions = event.extensions;
          this.dispatchEvent(new Event('open'));
          return;

        case 'message':
          if (this.state !== OPEN) {
            return;
          }
          this.dispatchEvent(new MessageEvent('message', {
            data: this.messageData(event.data),
            origin: new URL(this.url).origin,
          }));
          return;

        case 'error':
          this.dispatchEvent(new Event('error'));
          return;

        case 'close':
          this.state = CLOSED;
          sockets.delete(this.id);
          this.dispatchEvent(new CloseEvent('close', {
            wasClean: event.wasClean,
            code: event.code,
            reason: event.reason,
          }));
          return;
      }
    }

    /** A message's data as `onmessage` gets it: text, or bytes as the `binaryType` says. */
    private messageData(data: EncodedBytes): MessageData {
      if ('text' in data) {
        return data.text;
      }
      const bytes = base64ToBytes(data.base64);
      return this.binary === 'arraybuffer'
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        : new Blob([bytes]);
    }

    private handler(name: HandlerName) {
      return this.handlers.get(name) ?? null;
    }

    /**
     * Set an `on...` handler: it listens alongside `addEventListener`'s listeners, and setting
     * another replaces it in its place.
     */
    private setHandler(name: HandlerName, type: string, listener: ((event: Event) => unknown) | null) {
      const previous = this.handlers.get(name);
      if (previous) {
        this.removeEventListener(type, previous);
      }
      const next = typeof listener === 'function' ? listener : null;
      this.handlers.set(name, next);
      if (next !== null) {
        this.addEventListener(type, next);
      }
    }
  }

  return WebSocket;
}

/**
 * The socket's URL, as a browser works it out: relative to the page's `location`, with http and
 * https meaning ws and wss, and no fragment.
 */
function socketURL(input: string | URL): string {
  const scope = globalThis as { location?: { href: string } };
  let url: URL;
  try {
    url = new URL(String(input), scope.location?.href);
  } catch {
    throw new DOMException(`auwla: "${String(input)}" is not a URL a WebSocket can connect to.`, 'SyntaxError');
  }

  if (url.protocol === 'http:') {
    url.protocol = 'ws:';
  } else if (url.protocol === 'https:') {
    url.protocol = 'wss:';
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new DOMException(`auwla: a WebSocket connects to a ws or wss URL, not "${url.href}".`, 'SyntaxError');
  }
  if (url.hash !== '') {
    throw new DOMException(`auwla: a WebSocket URL cannot have a fragment ("${url.hash}").`, 'SyntaxError');
  }
  return url.href;
}

/** Subprotocols must be tokens (RFC 6455), each offered once. */
function checkProtocols(protocols: readonly string[]): void {
  const seen = new Set<string>();
  for (const protocol of protocols) {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(protocol)) {
      throw new DOMException(`auwla: "${protocol}" is not a valid WebSocket subprotocol.`, 'SyntaxError');
    }
    if (seen.has(protocol)) {
      throw new DOMException(`auwla: the WebSocket subprotocol "${protocol}" is offered twice.`, 'SyntaxError');
    }
    seen.add(protocol);
  }
}
