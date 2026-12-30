/**
 * `Response`: what `fetch` gives back, and what code can make itself (`Response.json(data)`).
 * A response from the network carries its body as a stream, filled as the chunks arrive
 * (`fetch.ts`), so a reader sees each chunk as soon as it comes.
 *
 * https://fetch.spec.whatwg.org/#response-class
 */
import { Body, extractBody, type BodyContent, type BodyInit } from './body';
import { Headers, type HeadersInit } from './headers';
import { resolveURL } from './request';

export interface ResponseInit {
  readonly status?: number;
  readonly statusText?: string;
  readonly headers?: HeadersInit;
}

/** `basic` for a response from the network, `default` for one made with `new`, `error` for `Response.error()`. */
export type ResponseType = 'basic' | 'cors' | 'default' | 'error' | 'opaque' | 'opaqueredirect';

/** Statuses that never carry a body. */
const NULL_BODY_STATUSES = [101, 103, 204, 205, 304];

/** Statuses a redirect can have. */
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

/** A reason phrase is any visible ASCII, space and tab (RFC 9112). */
const REASON_PHRASE = /^[\t\x20-\x7e\x80-\xff]*$/;

/** How a network response is described when it is made (`networkResponse`). */
export interface NetworkResponseHead {
  readonly status: number;
  readonly statusText: string;
  readonly headers: readonly (readonly [string, string])[];
  /** The URL the response came from, after any redirects. */
  readonly url: string;
  readonly redirected: boolean;
}

export class Response extends Body {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;

  /** @internal Set for responses from the network (`networkResponse`) and `Response.error()`. */
  origin: { type: ResponseType; url: string; redirected: boolean } = { type: 'default', url: '', redirected: false };

  constructor(body: BodyInit | null = null, init: ResponseInit = {}) {
    super();

    const status = init.status ?? 200;
    if (!Number.isInteger(status) || status < 200 || status > 599) {
      throw new RangeError(`auwla: a response status must be from 200 to 599, not ${status}.`);
    }

    const statusText = init.statusText ?? '';
    if (!REASON_PHRASE.test(statusText)) {
      throw new TypeError(`auwla: "${statusText}" is not a valid status text.`);
    }

    this.status = status;
    this.statusText = statusText;
    this.headers = new Headers(init.headers);

    if (body !== null) {
      if (NULL_BODY_STATUSES.includes(status)) {
        throw new TypeError(`auwla: a response with status ${status} cannot have a body.`);
      }

      const extracted = extractBody(body);
      this.bodyContent = extracted.content;
      if (extracted.contentType !== null && !this.headers.has('content-type')) {
        this.headers.set('content-type', extracted.contentType);
      }
    }
  }

  /** A response that stands for a network error, as `fetch` rejects with in a browser. */
  static error(): Response {
    const response = new Response(null, { status: 200 });
    (response as { status: number }).status = 0;
    response.origin = { type: 'error', url: '', redirected: false };
    return response;
  }

  /** A response whose body is `data` as JSON, with the JSON content type. */
  static json(data: unknown, init: ResponseInit = {}): Response {
    const text = JSON.stringify(data);
    if (text === undefined) {
      throw new TypeError('auwla: the value has no JSON form, so it cannot be a JSON response.');
    }

    const headers = new Headers(init.headers);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    return new Response(text, { ...init, headers });
  }

  /** A redirect to `url`, with one of the redirect statuses. */
  static redirect(url: string | URL, status = 302): Response {
    if (!REDIRECT_STATUSES.includes(status)) {
      throw new RangeError(`auwla: ${status} is not a redirect status.`);
    }

    return new Response(null, { status, headers: { location: resolveURL(url) } });
  }

  /** Whether the status is a success, from 200 to 299. */
  get ok(): boolean {
    return this.status >= 200 && this.status <= 299;
  }

  get type(): ResponseType {
    return this.origin.type;
  }

  /** The URL the response came from, or an empty string for one made with `new`. */
  get url(): string {
    return this.origin.url;
  }

  /** Whether the request was redirected on its way to this response. */
  get redirected(): boolean {
    return this.origin.redirected;
  }

  /** A copy of the response, with a body of its own to read. */
  clone(): Response {
    const copy = new Response(null, {
      status: this.status === 0 ? 200 : this.status,
      statusText: this.statusText,
      headers: this.headers,
    });
    (copy as { status: number }).status = this.status;
    copy.origin = { ...this.origin };
    copy.bodyContent = this.cloneContent();
    return copy;
  }

  get [Symbol.toStringTag](): string {
    return 'Response';
  }
}

/**
 * A response from the network (`fetch.ts`): its status, headers and URL as the server sent them,
 * and its body as `content`, often a stream still filling. Made here rather than with `new`,
 * which allows only the statuses code may give a response (no 1xx, for one).
 */
export function networkResponse(head: NetworkResponseHead, content: BodyContent | null): Response {
  const response = new Response(null);
  const fields = response as { status: number; statusText: string };
  fields.status = head.status;
  fields.statusText = head.statusText;

  for (const [name, value] of head.headers) {
    response.headers.append(name, value);
  }

  response.origin = { type: 'basic', url: head.url, redirected: head.redirected };
  // A response that cannot carry a body has none, whatever arrived.
  response.bodyContent = NULL_BODY_STATUSES.includes(head.status) || content === null ? null : content;
  return response;
}
