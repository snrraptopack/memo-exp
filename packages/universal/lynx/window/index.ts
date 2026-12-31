/**
 * `window`, `document` and `navigator` on a native page. They are real: `typeof window` is `'object'`, and an app or a
 * library uses them as it does in a browser. A file for each thing:
 *
 * | What code writes | File |
 * | --- | --- |
 * | `window`, `innerWidth`, `devicePixelRatio`, `addEventListener` | `window.ts` |
 * | `window.matchMedia` | `match-media.ts` |
 * | `window.location` | `location.ts` |
 * | `window.getComputedStyle` | `computed-style.ts`, `transforms.ts` |
 * | `'gap' in element.style` | `src/shared/style-names.ts` |
 * | `node instanceof HTMLElement`, `NodeList` | `element-types.ts` |
 * | `new CustomEvent()`, `event instanceof MouseEvent` | `event-types.ts` |
 * | `ResizeObserver`, `IntersectionObserver`, `MutationObserver` | `observers/` |
 * | `navigator.onLine`, `navigator.language` | `navigator.ts` |
 * | `document.title`, `cookie`, `visibilityState`, `activeElement` | `document.ts` |
 * | `document.querySelector`, `createElement`, `body` | `document-elements.ts` |
 * | `document.documentElement` | `html-element.ts` |
 *
 * Behind them: how things are now (`device.ts`), what the host says of it (`host-news.ts`), and the events that leave the
 * page (`outside-events.ts`).
 *
 * These have a home elsewhere:
 *
 * - `window.scrollTo` and `scrollY`: `layout/page-scroll.ts`.
 * - `localStorage` and the cookies: `saved/`.
 * - `navigator.share`, `clipboard`, `geolocation` and the rest that a phone does: `apis/`, a folder for each.
 * - `fetch`, `URL`, timers and what else needs no window: `web-platform/`.
 * - What each element has, such as `getBoundingClientRect`: `tree/element-members.ts`.
 */
export { deviceNow, type DeviceState } from './device';
export { isTyping, noteTitle, onDocumentTitle } from './document';
export { pageSize, setPageSize, startDevice, updateDevice } from './host-news';
export { watchScheme } from './html-element';
export { setLocationHandlers, setLocationPath, type LocationHandlers } from './location';
