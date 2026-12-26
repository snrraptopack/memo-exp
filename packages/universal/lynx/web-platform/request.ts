/**
 * `Request`: what `fetch` sends. Auwla's data layer makes requests itself (`@auwla/data`,
 * `server-base.ts`), and checks for them with `instanceof Request`.
 *
 * A relative URL resolves against the page's location, which on a native host is the app's
 * server (`location.ts`). With no server, only absolute URLs can be requested.
 *
 * Of the settings that only matter to a browser (`mode`, `credentials`, `cache`, `referrer` and
 * the rest), each is kept as given, so code can read it back, but none changes what is sent: a
 * native app is no web page, with no cross-origin rules, HTTP cache or referrer to apply them to.
 *
 * https://fetch.spec.whatwg.org/#request-class
 */
import { AbortController, AbortSignal } from './abort';
import { Body, extractBody, type BodyInit } from './body';
import { Headers, type HeadersInit } from './headers';
import { currentLocation } from '../window/location';

export type RequestInfo = string | URL | Request;

export interface RequestInit {
  readonly method?: string;
  readonly headers?: HeadersInit;
  readonly body?: BodyInit | null;
  readonly signal?: AbortSignal | null;
  readonly redirect?: RequestRedirect;
  readonly credentials?: 'omit' | 'same-origin' | 'include';
  readonly mode?: 'cors' | 'no-cors' | 'same-origin' | 'navigate';
  readonly cache?: 'default' | 'no-store' | 'reload' | 'no-cache' | 'force-cache' | 'only-if-cached';
  readonly referrer?: string;
  readonly referrerPolicy?: string;
  readonly integrity?: string;
  readonly keepalive?: boolean;
  readonly priority?: 'high' | 'low' | 'auto';
  /** `half` lets a browser send a stream body as it is read. Here a stream body is sent whole. */
  readonly duplex?: 'half';
}

/** What to do with a redirect: follow it, return it as it is, or fail. */
export type RequestRedirect = 'follow' | 'manual' | 'error';

/** The methods written in upper case whatever case they are given in, as the Fetch Standard says. */
const NORMALIZED_METHODS = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'];

/** Methods fetch refuses to send. */
const FORBIDDEN_METHODS = ['CONNECT', 'TRACE', 'TRACK'];

/** A method is an HTTP token. */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export class Request extends Body {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  /** Aborts when the signal the request was made with does: `fetch` stops then. */
  readonly signal: AbortSignal;
  readonly redirect: RequestRedirect;
  readonly credentials: 'omit' | 'same-origin' | 'include';
  readonly mode: 'cors' | 'no-cors' | 'same-origin' | 'navigate';
  readonly cache: 'default' | 'no-store' | 'reload' | 'no-cache' | 'force-cache' | 'only-if-cached';
  readonly referrer: string;
  readonly referrerPolicy: string;
  readonly integrity: string;
  readonly keepalive: boolean;
  /** What the request is for. Only requests the page itself makes have a destination. */
  readonly destination = '';

  constructor(input: RequestInfo, init: RequestInit = {}) {
    super();

    const source = input instanceof Request ? input : null;
    this.url = source?.url ?? resolveURL(input as string | URL);

    const method = init.method ?? source?.method ?? 'GET';
    this.method = checkedMethod(method);

    this.headers = new Headers(init.headers ?? source?.headers);
    this.redirect = init.redirect ?? source?.redirect ?? 'follow';
    this.credentials = init.credentials ?? source?.credentials ?? 'same-origin';
    this.mode = init.mode ?? source?.mode ?? 'cors';
    this.cache = init.cache ?? source?.cache ?? 'default';
    this.referrer = init.referrer ?? source?.referrer ?? 'about:client';
    this.referrerPolicy = init.referrerPolicy ?? source?.referrerPolicy ?? '';
    this.integrity = init.integrity ?? source?.integrity ?? '';
    this.keepalive = init.keepalive ?? source?.keepalive ?? false;

    // The request's own signal follows the one it was given, so aborting that aborts this.
    this.signal = followingSignal(init.signal !== undefined ? init.signal : source?.signal ?? null);

    if (init.body !== undefined && init.body !== null) {
      if (this.method === 'GET' || this.method === 'HEAD') {
        throw new TypeError(`auwla: a ${this.method} request cannot have a body.`);
      }

      const extracted = extractBody(init.body);
      this.bodyContent = extracted.content;
      if (extracted.contentType !== null && !this.headers.has('content-type')) {
        this.headers.set('content-type', extracted.contentType);
      }
    } else if (init.body === undefined && source !== null) {
      // Made from another request without a new body: a copy of that request's body.
      this.bodyContent = source.cloneContent();
    }
  }

  /** A copy of the request, with a body of its own to read. */
  clone(): Request {
    return new Request(this);
  }

  get [Symbol.toStringTag](): string {
    return 'Request';
  }
}

/**
 * `input` as an absolute URL. A relative one resolves against the page's location: the app's
 * server. A URL holding a user name or password is refused, as the Fetch Standard does.
 */
export function resolveURL(input: string | URL): string {
  const base = currentLocation()?.href;

  let url: URL;
  try {
    url = new URL(String(input), base);
  } catch {
    if (base === undefined) {
      throw new TypeError(
        `auwla: "${String(input)}" is a relative URL, and this native app has no server to resolve it against. `
          + 'Give the app its server: --server <url> on the desktop, or AUWLA_SERVER=<url> when building for a phone.',
      );
    }
    throw new TypeError(`auwla: "${String(input)}" is not a URL.`);
  }

  if (url.username !== '' || url.password !== '') {
    throw new TypeError(`auwla: a request URL cannot hold a user name or password: ${url.href}`);
  }

  return url.href;
}

/** `method` checked, and in upper case when it is one of the common methods. */
function checkedMethod(method: string): string {
  const text = String(method);
  if (!TOKEN.test(text)) {
    throw new TypeError(`auwla: "${text}" is not an HTTP method.`);
  }

  const upper = text.toUpperCase();
  if (FORBIDDEN_METHODS.includes(upper)) {
    throw new TypeError(`auwla: fetch does not send ${upper} requests.`);
  }

  return NORMALIZED_METHODS.includes(upper) ? upper : text;
}

/** A new signal that aborts, with the same reason, when `parent` does. */
function followingSignal(parent: AbortSignal | null): AbortSignal {
  const controller = new AbortController();
  if (parent === null) {
    return controller.signal;
  }

  if (parent.aborted) {
    controller.abort(parent.reason);
  } else {
    parent.addEventListener('abort', () => {
      controller.abort(parent.reason);
    }, { once: true });
  }

  return controller.signal;
}
