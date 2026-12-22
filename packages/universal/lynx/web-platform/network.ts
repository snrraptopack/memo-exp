/**
 * The network part of the main thread's web platform: `fetch` with `Request`, `Response` and
 * `Headers`, `WebSocket` with `MessageEvent` and `CloseEvent`, and what bodies are made of:
 * `ReadableStream`, `Blob`, `File` and `FormData`.
 *
 * Requests and sockets go to the background thread over the channels given, which makes them on
 * the host's network (`network/`). Only a page whose entry asks for the network bundles this
 * (`renderPage`'s `network`, `page.ts`); see `index.ts` for the rest of the platform.
 */
import { installBlobGlobals } from './blob-globals';
import { defineMissing } from './define';
import { createFetch, type Fetch, type NetworkChannel } from './fetch';
import { FormData } from './form-data';
import { Headers } from './headers';
import { Request } from './request';
import { Response } from './response';
import { ReadableStream, ReadableStreamDefaultReader } from './streams';
import { CloseEvent, createWebSocketClass, MessageEvent, type SocketChannel } from './websocket';

/** The ways to the network: one for `fetch`'s requests, one for `WebSocket`'s sockets. */
export interface NetworkChannels {
  readonly network: () => NetworkChannel;
  readonly sockets: () => SocketChannel;
}

/** The network's globals, by the names code finds them under. */
const GLOBALS = {
  CloseEvent,
  FormData,
  Headers,
  MessageEvent,
  ReadableStream,
  ReadableStreamDefaultReader,
  Request,
  Response,
};

/**
 * Add the network's globals the thread lacks. Each channel is made when first needed, on the
 * first `fetch` or the first socket, so a page that uses neither never listens for them.
 */
export function installNetworkPlatform(channels: NetworkChannels): void {
  installBlobGlobals();
  for (const [name, value] of Object.entries(GLOBALS)) {
    defineMissing(name, value);
  }

  let fetch: Fetch | null = null;
  defineMissing('fetch', function fetchOnMainThread(...args: Parameters<Fetch>) {
    fetch ??= createFetch(channels.network());
    return fetch(...args);
  });

  defineMissing('WebSocket', createWebSocketClass(channels.sockets));
}
