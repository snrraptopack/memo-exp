/**
 * `fetch` on the main thread, which has no network: each request goes to the background thread
 * as a message, and the response comes back in parts (`network/messages.ts`).
 *
 * The promise resolves when the response's head arrives, with the body as a stream that fills as
 * its chunks come, as a browser's does. Aborting the request's signal calls the request off: the
 * promise rejects with the signal's reason if the head has not come yet, and the body's stream
 * fails with it otherwise. Canceling the body's stream calls the request off too.
 *
 * Only http and https URLs can be fetched. A relative URL resolves against the app's server
 * (`location.ts`).
 *
 * https://fetch.spec.whatwg.org/#fetch-method
 */
import type {
  EncodedBody,
  EncodedBytes,
  NetworkChannel,
  NetworkRequest,
  NetworkResponseHead,
} from '../network/messages';
import { HostPiece, type Piece } from './blob';
import { currentLanguages } from '../window/device';
import { base64ToBytes, bytesToBase64 } from './bytes';
import { currentLocation } from '../window/location';
import { Request, type RequestInfo, type RequestInit } from './request';
import { networkResponse, type Response } from './response';
import { ReadableStream, type ReadableStreamController } from './streams';
import { TextDecoder } from './text';

export type { NetworkChannel };

export type Fetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** A request whose response is still coming. */
interface Exchange {
  /** Settle the `fetch` promise. Only the first call counts. */
  resolve(response: Response): void;
  reject(reason: unknown): void;
  /** The body's stream, once the head has arrived. */
  body: ReadableStreamController<Uint8Array> | null;
  /** Stop listening to the request's signal. */
  stopListening(): void;
}

/**
 * Text that is UTF-8 is sent as text: it arrives as the same bytes, and costs less to send than
 * base64. The decoder keeps a leading byte order mark, so those bytes arrive too.
 */
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** `en-GH, en;q=0.9, ak;q=0.8`: the languages in the order the person prefers them. */
function acceptedLanguages(languages: readonly string[]): string {
  const all = [...new Set(languages.flatMap((tag) => [tag, tag.split('-')[0]!]))];
  return all.map((tag, index) => (index === 0 ? tag : `${tag};q=${Math.max(0.1, 1 - index / 10)}`)).join(', ');
}

/** A `fetch` sending its requests on `channel`. */
export function createFetch(channel: NetworkChannel): Fetch {
  const exchanges = new Map<number, Exchange>();
  let lastId = 0;

  channel.onResponse((part) => {
    const exchange = exchanges.get(part.id);
    // A part for a request called off, or already finished, has no one waiting for it.
    if (exchange === undefined) {
      return;
    }

    switch (part.kind) {
      case 'head':
        exchange.resolve(responseFor(part, exchange, () => {
          finish(part.id);
          channel.abort(part.id);
        }));
        break;
      case 'chunk':
        exchange.body?.enqueue(base64ToBytes(part.base64));
        break;
      case 'end':
        exchange.body?.close();
        finish(part.id);
        break;
      case 'error': {
        const error = new TypeError(`auwla: the request failed: ${part.message}`);
        if (exchange.body === null) {
          exchange.reject(error);
        } else {
          exchange.body.error(error);
        }
        finish(part.id);
        break;
      }
    }
  });

  /** Forget request `id`: nothing more is expected for it. */
  function finish(id: number): void {
    exchanges.get(id)?.stopListening();
    exchanges.delete(id);
  }

  /**
   * The response for `head`, whose body stream the following chunks fill. Canceling the stream
   * calls the request off (`cancel`).
   */
  function responseFor(head: NetworkResponseHead, exchange: Exchange, cancel: () => void): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        exchange.body = controller;
      },
      cancel,
    });

    return networkResponse(head, { bytes: null, stream: body });
  }

  return async function fetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    request.signal.throwIfAborted();

    const protocol = new URL(request.url).protocol;
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new TypeError(`auwla: a native app can only fetch http and https URLs, not ${request.url}.`);
    }

    // The whole body is read first: the network gets it in one message. What the host keeps, it adds itself.
    const pieces = request.consumePieces();
    const body = pieces !== null ? encodePieces(pieces) : request.bodyContent === null ? null : encodeBody(await request.consumeBytes());
    // The signal may have aborted while a stream body was read.
    request.signal.throwIfAborted();

    const id = ++lastId;
    const message: NetworkRequest = {
      id,
      url: request.url,
      method: request.method,
      // As a browser does, so a server can answer in the person's language.
      headers: request.headers.has('accept-language')
        ? [...request.headers]
        : [...request.headers, ['accept-language', acceptedLanguages(currentLanguages())]],
      body,
      redirect: request.redirect,
      cookies: cookiesFor(request),
    };

    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        const reason = request.signal.reason;
        const exchange = exchanges.get(id);
        finish(id);
        channel.abort(id);

        if (exchange?.body !== null && exchange?.body !== undefined) {
          exchange.body.error(reason);
        } else if (!settled) {
          settled = true;
          reject(reason);
        }
      };

      exchanges.set(id, {
        resolve(response) {
          if (!settled) {
            settled = true;
            resolve(response);
          }
        },
        reject(reason) {
          if (!settled) {
            settled = true;
            reject(reason);
          }
        },
        body: null,
        stopListening() {
          request.signal.removeEventListener('abort', onAbort);
        },
      });

      request.signal.addEventListener('abort', onAbort, { once: true });
      channel.send(message);
    });
  };
}

/**
 * Which cookies go with `request`. As in a browser, unless it says otherwise, only one to the app's
 * own server has any: that is the page's origin here (`location.ts`).
 */
function cookiesFor(request: Request): NetworkRequest['cookies'] {
  if (request.credentials === 'same-origin' && new URL(request.url).origin !== currentLocation()?.origin) {
    return 'omit';
  }
  return request.credentials;
}

/** A body of which the host has a part, such as a form with a photo. */
function encodePieces(pieces: readonly Piece[]): EncodedBody {
  return {
    parts: pieces.map((piece) => (piece instanceof HostPiece ? { file: piece.file, from: piece.from, to: piece.to } : encodeBody(piece))),
  };
}

/** A body's bytes for the request message: as text when they are UTF-8, as base64 otherwise. */
function encodeBody(bytes: Uint8Array): EncodedBytes {
  try {
    return { text: strictUtf8.decode(bytes) };
  } catch {
    return { base64: bytesToBase64(bytes) };
  }
}
