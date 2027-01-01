/**
 * `window`: the global object itself, as in a browser, with what a native page adds to it. So `window.fetch` is `fetch`,
 * `typeof window` is `'object'`, and a library that keeps `window` in a variable finds everything on it.
 *
 * Lynx has no such name. Only the main thread gets it, where the page and the app run.
 *
 * What a native page has not is undefined, as code expects that asks for it first: `window.indexedDB`. What there is,
 * is listed in `docs/native/web-apis-and-packages.md`.
 */
import { defineMissing } from '../web-platform/define';
import type { AddEventListenerOptions, Event, EventListenerOrObject } from '../web-platform/events';
import { getComputedStyle } from './computed-style';
import { pixelRatio, windowSize } from './device';
import { pageDocument } from './document';
import { installElementTypes } from './element-types';
import { installEventTypes } from './event-types';
import { matchMedia } from './match-media';
import { navigator } from './navigator';
import { windowEvents } from './outside-events';

/** The names a browser has for the window itself. A native page is in no frame, so the outer ones are the same. */
const NAMES_OF_WINDOW = ['window', 'self', 'top', 'parent'];

/** What follows the window as it is now. */
const READ_AGAIN: Readonly<Record<string, () => unknown>> = {
  innerWidth: () => windowSize().width,
  innerHeight: () => windowSize().height,
  outerWidth: () => windowSize().width,
  outerHeight: () => windowSize().height,
  devicePixelRatio: pixelRatio,
  screen: () => ({ ...windowSize(), availWidth: windowSize().width, availHeight: windowSize().height }),
};

/** Add them, before any of the app's modules run (`web-platform/builtins.ts`). */
export function installWindow(): void {
  NAMES_OF_WINDOW.forEach((name) => defineMissing(name, globalThis));
  defineMissing('document', pageDocument);
  defineMissing('navigator', navigator);
  defineMissing('matchMedia', matchMedia);
  defineMissing('getComputedStyle', getComputedStyle);
  installElementTypes();
  installEventTypes();

  for (const [name, get] of Object.entries(READ_AGAIN)) {
    if (!(name in globalThis)) {
      Object.defineProperty(globalThis, name, { get, configurable: true });
    }
  }

  defineMissing('addEventListener', (type: string, listener: EventListenerOrObject | null, options?: boolean | AddEventListenerOptions) => {
    windowEvents.addEventListener(type, listener, options);
  });
  defineMissing('removeEventListener', (type: string, listener: EventListenerOrObject | null, options?: boolean | { readonly capture?: boolean }) => {
    windowEvents.removeEventListener(type, listener, options);
  });
  // A page may only close a window that it opened, which is none. On the desktop it is the app's own (`apis/window/`).
  defineMissing('close', () => {});
  defineMissing('dispatchEvent', (event: Event) => windowEvents.dispatchEvent(event));
}
