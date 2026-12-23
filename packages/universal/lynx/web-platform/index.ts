/**
 * The web platform on Lynx's main thread: what code written for the web expects to find, and
 * the main thread lacks. Auwla's runtime and router, and an app's own code, then run as they do
 * in a browser.
 *
 * Every page gets, as this module loads, before any of the app's modules (`builtins.ts`):
 *
 * - The JavaScript built-ins after ES2020, with `URL`, `URLSearchParams`, `DOMException`, `atob`
 *   and `btoa` (`builtins.ts`).
 * - `AbortController` and `AbortSignal`, with `Event` and `EventTarget`.
 * - `TextEncoder` and `TextDecoder`.
 * - `structuredClone`, for deep copies (`structured-clone.ts`).
 * - `location`: the app's server, which relative URLs resolve against (`location.ts`).
 * - `queueMicrotask`.
 * - `navigator`, `matchMedia`, and the events for the network and the app's coming and going
 *   (`device.ts`).
 *
 * A page that talks to a server, or has routes (the router makes `Request`s), also gets the
 * network: `fetch` with `Request`, `Response` and `Headers`, `WebSocket`, streams, `Blob`, `File`
 * and `FormData` (`network.ts`). Its entry asks for it (`renderPage`'s `network`), so the bundle
 * of an app without a server leaves all of it out. In a page without it, `fetch` and `WebSocket`
 * fail with a message saying so (`installNetworkStubs`).
 *
 * Each is added only where the thread has none, so an engine that gains one keeps its own.
 *
 * The page imports this module for the main thread only (`page.ts`). The background thread has
 * its own engine, with Lynx's own `fetch` and `WebSocket`, and none of this is bundled for it.
 */
import './builtins';
import { Location } from './location';
import { defineMissing } from './define';

export { isTyping, pageSize, setPageSize, startDevice, updateDevice, type DeviceState } from './device';
export { setLocationHandlers, setLocationPath, type LocationHandlers } from './location';

/**
 * In a page bundled without the network, make `fetch` and `WebSocket` say why they cannot work,
 * rather than leave them undefined. Called after the network would have been installed, so a
 * page with the network keeps its own.
 */
export function installNetworkStubs(): void {
  const missing = (name: string) =>
    `auwla: ${name} is not in this page's bundle. Pass the network to renderPage ` +
    "(`network: pageNetwork`, from './network/main-thread'), as an app with a server does.";

  defineMissing('fetch', () => Promise.reject(new TypeError(missing('fetch'))));
  defineMissing('WebSocket', function WebSocket() {
    throw new TypeError(missing('WebSocket'));
  });
}

/**
 * Set where the app's server is, as the page's `location`; or say there is none (undefined), in
 * which case only absolute URLs can be fetched.
 */
export function setServer(server: string | undefined): void {
  const scope = globalThis as { location?: unknown };
  scope.location = server === undefined ? undefined : new Location(server);
}
