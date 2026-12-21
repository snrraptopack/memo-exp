/**
 * The built-ins Lynx's main thread is missing, added before any other code runs there.
 *
 * - The JavaScript built-ins of ES2021 to ES2024: `Array.prototype.at`, `Object.hasOwn`,
 *   `String.prototype.replaceAll`, `Error`'s `cause` and the rest (`language.ts`).
 * - The web's `URL` and `URLSearchParams` (`url.ts`), which Auwla's router and data layer use for
 *   every path and request; `DOMException` (`dom-exception.ts`); `atob` and `btoa`
 *   (`base64-text.ts`).
 *
 * Each is this folder's own, written from its standard, and added only where the engine has none.
 * They are written here rather than taken from core-js, whose versions of these came to about
 * 130 kB in each bundle; these come to about a sixth of that.
 *
 * The page imports this module for the main thread only (`web-platform/index.ts`); the background
 * thread has its own engine and needs none of it.
 */
import { atob, btoa } from './base64-text';
import { DOMException } from './dom-exception';
import { installLanguage } from './language';
import { URL, URLSearchParams } from './url';

installLanguage();

const scope = globalThis as Record<string, unknown>;

/** The web's globals this module adds, by the names code finds them under. */
const GLOBALS: Readonly<Record<string, unknown>> = { atob, btoa, DOMException, URL, URLSearchParams };

for (const [name, value] of Object.entries(GLOBALS)) {
  if (scope[name] === undefined) {
    Object.defineProperty(scope, name, { value, writable: true, configurable: true, enumerable: false });
  }
}
