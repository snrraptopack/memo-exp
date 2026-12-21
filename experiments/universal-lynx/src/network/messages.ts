/**
 * The messages a request and its response travel as, between the page's two threads and the
 * network that serves them.
 *
 *     main thread                background thread             network
 *     fetch() ──── network-request ───▶ serveNetwork() ──▶ the desktop host (Node's fetch),
 *             ◀─── network-response ───                     or Lynx's own fetch on a phone
 *
 * The main thread runs the app and has no network of its own, so its `fetch`
 * (`web-platform/fetch.ts`) sends each request to the background thread, which passes it to a
 * network (`background.ts`) and sends the response back in parts: the head (status and headers)
 * as soon as it arrives, then the body a chunk at a time, then its end or an error. A reader on
 * the main thread sees each chunk as it comes, which is what live data needs.
 *
 * The desktop host gets the same request message through Lynxtron's bridge, and answers with the
 * same response messages (`host-network.js`), so these types describe its side too.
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

/** A request body: UTF-8 text as it is, or any other bytes as base64. */
export type EncodedBody = { readonly text: string } | { readonly base64: string };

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

/** Some of the body's bytes, as base64. */
export interface NetworkResponseChunk {
  readonly id: number;
  readonly kind: 'chunk';
  readonly base64: string;
}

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
