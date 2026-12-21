/**
 * The web platform on Lynx's main thread: what code written for the web expects to find, and
 * the main thread lacks. Auwla's router and data layer, and an app's own code, then run as they
 * do in a browser.
 *
 * - The JavaScript built-ins after ES2020, with `URL` and the rest, from core-js (`builtins.ts`).
 * - `fetch`, with `Request`, `Response` and `Headers`, over the background thread
 *   (`fetch.ts`, `network/`).
 * - `WebSocket`, with `MessageEvent` and `CloseEvent`, over the background thread too
 *   (`websocket.ts`).
 * - `AbortController` and `AbortSignal`, with `Event` and `EventTarget`.
 * - `ReadableStream`, `TextEncoder` and `TextDecoder`, for bodies that arrive in parts.
 * - `Blob`, `File` and `FormData`, for bodies with files.
 * - `structuredClone`, for deep copies (`structured-clone.ts`).
 * - `location`: the app's server, which relative URLs resolve against (`location.ts`).
 * - `queueMicrotask`.
 *
 * Each is added only where the thread has none, so an engine that gains one keeps its own.
 *
 * The page imports this module for the main thread only (`page.ts`). The background thread has
 * its own engine, with Lynx's own `fetch` and `WebSocket`, and none of this is bundled for it.
 */
import './builtins';
import { AbortController, AbortSignal } from './abort';
import { Blob, File } from './blob';
import { Event, EventTarget } from './events';
import { createFetch, type Fetch, type NetworkChannel } from './fetch';
import { FormData } from './form-data';
import { Headers } from './headers';
import { Location } from './location';
import { Request } from './request';
import { Response } from './response';
import { ReadableStream, ReadableStreamDefaultReader } from './streams';
import { structuredClone } from './structured-clone';
import { TextDecoder, TextEncoder } from './text';
import { CloseEvent, createWebSocketClass, MessageEvent, type SocketChannel } from './websocket';

export { setLocationHandlers, setLocationPath, type LocationHandlers } from './location';

/** The globals this module adds, by the names code finds them under. */
const CLASSES = {
  AbortController,
  AbortSignal,
  Blob,
  CloseEvent,
  Event,
  EventTarget,
  File,
  FormData,
  Headers,
  MessageEvent,
  ReadableStream,
  ReadableStreamDefaultReader,
  Request,
  Response,
  TextDecoder,
  TextEncoder,
};

/** The ways to the network: one for `fetch`'s requests, one for `WebSocket`'s sockets. */
export interface NetworkChannels {
  readonly network: () => NetworkChannel;
  readonly sockets: () => SocketChannel;
}

/**
 * Add the web platform's globals the thread lacks. Each channel is made when first needed, on
 * the first `fetch` or the first socket, so a page that uses neither never listens for them.
 */
export function installWebPlatform(channels: NetworkChannels): void {
  for (const [name, value] of Object.entries(CLASSES)) {
    defineMissing(name, value);
  }
  defineMissing('structuredClone', structuredClone);

  // Promise jobs run on the main thread, but there is no `queueMicrotask` to add one; Auwla uses
  // it to recover component builds a thrown error abandoned.
  defineMissing('queueMicrotask', (run: () => void) => {
    void Promise.resolve().then(run);
  });

  let fetch: Fetch | null = null;
  defineMissing('fetch', function fetchOnMainThread(...args: Parameters<Fetch>) {
    fetch ??= createFetch(channels.network());
    return fetch(...args);
  });

  defineMissing('WebSocket', createWebSocketClass(channels.sockets));
}

/**
 * Set where the app's server is, as the page's `location`; or say there is none (undefined), in
 * which case only absolute URLs can be fetched.
 */
export function setServer(server: string | undefined): void {
  const scope = globalThis as { location?: unknown };
  scope.location = server === undefined ? undefined : new Location(server);
}

/** Make `value` the global `name`, if the thread does not have one. */
function defineMissing(name: string, value: unknown): void {
  const scope = globalThis as Record<string, unknown>;
  if (scope[name] !== undefined) {
    return;
  }

  // Like the browser's own globals: writable and configurable, but not listed when enumerated.
  Object.defineProperty(scope, name, { value, writable: true, configurable: true, enumerable: false });
}
