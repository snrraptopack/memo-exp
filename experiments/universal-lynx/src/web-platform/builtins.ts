/**
 * The JavaScript built-ins Lynx's main thread is missing, from core-js.
 *
 * The main thread's engine has the language up to about ES2020, but not the built-in functions
 * that came after it: `Array.prototype.at`, `Object.hasOwn`, `String.prototype.replaceAll`,
 * `Error`'s `cause` and others. Nor does it have `URL`, which Auwla's router
 * and data layer use for every path they read. Code written for the web uses all of these
 * without a second thought, so the main thread gets them before the app's code runs.
 *
 * core-js adds each one only where the engine lacks it, or has a version that does not follow
 * the standard. The background thread has its own engine and needs none of this: the page
 * imports this module only for the main thread (`web-platform/index.ts`).
 *
 * What is listed: the built-ins of ES2022 to ES2024, and the web's `URL`, `URLSearchParams`,
 * `DOMException`, `atob` and `btoa`. (`structuredClone` is this folder's own,
 * `structured-clone.ts`: core-js's brings more than 50 kB of core-js with it.)
 *
 * Additions from ES2025 on (iterator helpers, the new `Set` methods and others) are not listed,
 * which keeps the main thread's bundle about 40 kB smaller; add them here when an app needs them.
 *
 * Probed on Lynxtron 0.0.34's main thread (wiki7/lynx.md, "What the threads have").
 */

// ES2022
import 'core-js/actual/error/index.js'; // `cause`, as in new Error('…', { cause })
import 'core-js/actual/array/at.js';
import 'core-js/actual/string/at.js';
import 'core-js/actual/typed-array/at.js';
import 'core-js/actual/object/has-own.js';

// ES2023
import 'core-js/actual/array/find-last.js';
import 'core-js/actual/array/find-last-index.js';
import 'core-js/actual/array/to-reversed.js';
import 'core-js/actual/array/to-sorted.js';
import 'core-js/actual/array/to-spliced.js';
import 'core-js/actual/array/with.js';
import 'core-js/actual/typed-array/find-last.js';
import 'core-js/actual/typed-array/find-last-index.js';
import 'core-js/actual/typed-array/to-reversed.js';
import 'core-js/actual/typed-array/to-sorted.js';
import 'core-js/actual/typed-array/with.js';

// ES2024
import 'core-js/actual/object/group-by.js';
import 'core-js/actual/map/group-by.js';
import 'core-js/actual/promise/with-resolvers.js';
import 'core-js/actual/string/is-well-formed.js';
import 'core-js/actual/string/to-well-formed.js';

// ES2021, which the engine also lacks.
import 'core-js/actual/string/replace-all.js';

// The web platform's own.
import 'core-js/actual/url/index.js';
import 'core-js/actual/url-search-params/index.js';
import 'core-js/actual/dom-exception/index.js';
import 'core-js/actual/atob.js';
import 'core-js/actual/btoa.js';
