/**
 * The messages a request and its response travel as, between the page's two threads and the
 * network that serves them.
 *
 *     main thread                background thread             network
 *     fetch() ──── network-request ───▶ serveNetwork() ──▶ the host (the desktop's or Android app's),
 *             ◀─── network-response ───                     or Lynx's own fetch
 *
 * The main thread runs the app and has no network of its own, so its `fetch`
 * (`web-platform/fetch.ts`) sends each request to the background thread, which passes it to a
 * network (`background.ts`) and sends the response back in parts: the head (status and headers)
 * as soon as it arrives, then the body a chunk at a time, then its end or an error. A reader on
 * the main thread sees each chunk as it comes, which is what live data needs.
 *
 * The host gets the same request message through its bridge, and answers with the
 * same response messages (`host-network.js`, `PageNetwork.java`), so these types describe its side too.
 *
 * Every message is plain data, the only kind the threads and the bridge pass: bodies travel as
 * text, either as written or as base64 for bytes that are not text (`web-platform/bytes.ts`).
 */

/** The channel the main thread sends requests on, and the background thread forwards them on. */
export const NETWORK_REQUEST = 'network-request';

/** The channel a request is called off on: the main thread no longer wants its response. */
export const NETWORK_ABORT = 'network-abort';

/** The channel the parts of each response come back on. */
export const NETWORK_RESPONSE = 'network-response';

/** Bytes: UTF-8 text as it is, or any others as base64. */
export type EncodedBytes = { readonly text: string } | { readonly base64: string };

/** Bytes `from` up to `to` of a file the person picked, which the host keeps (`web-platform/blob.ts`). */
export interface HostFilePart {
  readonly file: number;
  readonly from: number;
  readonly to: number;
}

/** A request body: its bytes, or parts of it in their order when the host has some. Only a host that keeps files gets those. */
export type EncodedBody = EncodedBytes | { readonly parts: readonly (EncodedBytes | HostFilePart)[] };

/** A request, as the main thread sends it. */
export interface NetworkRequest {
  /** The request's number, which each part of its response carries. Unique within the page. */
  readonly id: number;
  /** An absolute http or https URL. */
  readonly url: string;
  readonly method: string;
  /** Each header as a pair of lower-case name and value. */
  readonly headers: readonly (readonly [string, string])[];
  readonly body: EncodedBody | null;
  /** What to do with a redirect: follow it, return it, or fail (`RequestInit.redirect`). */
  readonly redirect: 'follow' | 'manual' | 'error';
  /**
   * Which cookies go with the request, and are kept from its response (`RequestInit.credentials`):
   * every server's, only those of the request's own origin should it be redirected, or none.
   */
  readonly cookies: 'include' | 'same-origin' | 'omit';
}

/** The main thread no longer wants request `id`'s response. */
export interface NetworkAbort {
  readonly id: number;
}

/** One part of a response. */
export type NetworkResponsePart =
  | NetworkResponseHead
  | NetworkResponseChunk
  | NetworkResponseEnd
  | NetworkResponseError;

/** The response's status and headers, which come before any of its body. */
export interface NetworkResponseHead {
  readonly id: number;
  readonly kind: 'head';
  readonly status: number;
  readonly statusText: string;
  /** Each header as a pair of lower-case name and value. Each `set-cookie` is a pair of its own. */
  readonly headers: readonly (readonly [string, string])[];
  /** The URL the response came from, after any redirects. */
  readonly url: string;
  readonly redirected: boolean;
}

/**
 * Some of the body's bytes. A host sends them as text wherever they are, and never splits a character between two chunks
 * of it: the page then has its text without a letter of work (`web-platform/arriving.ts`).
 */
export type NetworkResponseChunk = {
  readonly id: number;
  readonly kind: 'chunk';
} & EncodedBytes;

/** The body has ended: every chunk has been sent. */
export interface NetworkResponseEnd {
  readonly id: number;
  readonly kind: 'end';
}

/**
 * The request failed: before its head (no response at all, as a browser's `fetch` rejects with a
 * `TypeError`), or while its body was arriving (the body's stream fails).
 */
export interface NetworkResponseError {
  readonly id: number;
  readonly kind: 'error';
  readonly message: string;
}

/**
 * A way to send requests and get their responses back. The main thread's `fetch` sends on one to
 * the background thread (`main-thread.ts`); the background thread sends on one to a network
 * (`background.ts`).
 */
export interface NetworkChannel {
  /** Send a request. */
  send(request: NetworkRequest): void;
  /** Call request `id` off: the network stops it, and sends nothing more for it. */
  abort(id: number): void;
  /** Receive each part of every response. Returns a function that stops receiving. */
  onResponse(receive: (part: NetworkResponsePart) => void): () => void;
}

/*
 * WebSockets travel the same way: the main thread's `WebSocket` (`web-platform/websocket.ts`)
 * asks the background thread to open, send on and close a socket, and the background thread
 * passes each to a network that has sockets, then sends back what happens to the socket.
 *
 *     main thread                  background thread               network
 *     WebSocket ── socket-open ──▶ serveNetwork() ──▶ the desktop host (Node's WebSocket),
 *               ── socket-send ──▶                     or Lynx's own WebSocket on a phone
 *               ── socket-close ─▶
 *               ◀─ socket-event ──
 */

/** The channel the main thread asks for a new socket on. */
export const SOCKET_OPEN = 'socket-open';

/** The channel a message to send on a socket goes on. */
export const SOCKET_SEND = 'socket-send';

/** The channel the main thread closes a socket on. */
export const SOCKET_CLOSE = 'socket-close';

/** The channel what happens to each socket comes back on. */
export const SOCKET_EVENT = 'socket-event';

/** Open a socket to `url`. */
export interface SocketOpen {
  /** The socket's number, which each of its events carries. Unique within the page. */
  readonly id: number;
  /** An absolute ws or wss URL. */
  readonly url: string;
  /** The subprotocols to offer the server, in order of preference. */
  readonly protocols: readonly string[];
}

/** Send a message on socket `id`: text as it is, or bytes as base64. */
export interface SocketSend {
  readonly id: number;
  readonly data: EncodedBytes;
}

/** Close socket `id`, with the close code and reason to give the server, when the page gave them. */
export interface SocketClose {
  readonly id: number;
  readonly code?: number;
  readonly reason?: string;
}

/** What happened to a socket. */
export type SocketEvent =
  | { readonly id: number; readonly kind: 'open'; readonly protocol: string; readonly extensions: string }
  | { readonly id: number; readonly kind: 'message'; readonly data: EncodedBytes }
  | { readonly id: number; readonly kind: 'error'; readonly message: string }
  | { readonly id: number; readonly kind: 'close'; readonly code: number; readonly reason: string; readonly wasClean: boolean };

/**
 * A way to open sockets and hear what happens to them. The main thread's `WebSocket` uses one to
 * the background thread (`main-thread.ts`); the background thread uses one to a network
 * (`background.ts`).
 *
 * After an `error`, a `close` always follows; after a `close`, nothing more comes for the socket.
 */
export interface SocketChannel {
  open(request: SocketOpen): void;
  send(message: SocketSend): void;
  close(request: SocketClose): void;
  /** Receive what happens to every socket. Returns a function that stops receiving. */
  onEvent(receive: (event: SocketEvent) => void): () => void;
}
