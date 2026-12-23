/**
 * The built-ins Lynx's main thread is missing, added before any other code runs there: compiled
 * modules can use them as they load, as a module of shared state starts its updates with
 * `queueMicrotask`.
 *
 * - The JavaScript built-ins of ES2021 to ES2024: `Array.prototype.at`, `Object.hasOwn`,
 *   `String.prototype.replaceAll`, `Error`'s `cause` and the rest (`language.ts`).
 * - The web's `URL` and `URLSearchParams` (`url.ts`), which Auwla's router and data layer use for
 *   every path and request; `DOMException` (`dom-exception.ts`); `atob` and `btoa`
 *   (`base64-text.ts`).
 * - `AbortController` and `AbortSignal`, with `Event` and `EventTarget`; `TextEncoder` and
 *   `TextDecoder`; `structuredClone`; and `queueMicrotask`.
 * - `navigator`, `matchMedia`, and the window's `online` and `offline` events (`device.ts`).
 *
 * Lynx has timers, but stricter than the web's; the web's stand in for them (`timers.ts`).
 *
 * Each is this folder's own, written from its standard, and added only where the engine has none.
 * They are written here rather than taken from core-js, whose versions of these came to about
 * 130 kB in each bundle; these come to about a sixth of that.
 *
 * The page imports this module for the main thread only (`web-platform/index.ts`); the background
 * thread has its own engine and needs none of it.
 */
import { AbortController, AbortSignal } from './abort';
import { atob, btoa } from './base64-text';
import { defineMissing } from './define';
import { installDevice } from './device';
import { DOMException } from './dom-exception';
import { Event, EventTarget } from './events';
import { installLanguage } from './language';
import { structuredClone } from './structured-clone';
import { TextDecoder, TextEncoder } from './text';
import { webTimers, type LynxTimers } from './timers';
import { URL, URLSearchParams } from './url';

installLanguage();

/** The web's globals this module adds, by the names code finds them under. */
const GLOBALS: Readonly<Record<string, unknown>> = {
  AbortController,
  AbortSignal,
  atob,
  btoa,
  DOMException,
  Event,
  EventTarget,
  structuredClone,
  TextDecoder,
  TextEncoder,
  URL,
  URLSearchParams,
};

for (const [name, value] of Object.entries(GLOBALS)) {
  defineMissing(name, value);
}
installDevice();

// Lynx has a `performance` of its own elsewhere, without the web's clock.
const timeOrigin = Date.now();
defineMissing('performance', { timeOrigin, now: () => Date.now() - timeOrigin });

// Lynx tells a frame its time since the device started. In a browser it is on `performance.now()`'s clock, and an app
// that takes one from the other gets how long something has been going on.
const nextFrame = (globalThis as { requestAnimationFrame?: (callback: (time: number) => void) => number }).requestAnimationFrame;
if (nextFrame !== undefined) {
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (callback: (time: number) => void) => nextFrame(() => {
      callback(performance.now());
    }),
  });
}


// In place of Lynx's own, which this wraps.
Object.assign(globalThis, webTimers(globalThis as unknown as LynxTimers));

// Promise jobs run on the main thread, but there is no `queueMicrotask` to add one; Auwla uses it
// to start the updates of shared state and to recover component builds a thrown error abandoned.
defineMissing('queueMicrotask', (run: () => void) => {
  void Promise.resolve().then(run);
});
