/**
 * What a page can ask, at any time, about the device it runs on:
 *
 * - whether there is a network: `navigator.onLine`, and the `online` and `offline` events;
 * - whether the app is in front: `document.visibilityState`, and `visibilitychange`;
 * - whether the person prefers a dark look: `matchMedia('(prefers-color-scheme: dark)')`;
 * - the languages they read: `navigator.language` and `navigator.languages`;
 * - how large the page is: `innerWidth`, `innerHeight`, the `resize` event, and
 *   `matchMedia('(min-width: 600px)')`.
 *
 * `document.cookie` is here too, for an app that uses it (`document-cookie.ts`).
 *
 * The host says how things are in the page's start data, and again whenever something changes
 * (`page.ts`). The style sheets' own `@media (prefers-color-scheme: dark)` needs nothing from here:
 * Lynx's engine reads those, and the host tells it directly.
 *
 * **`window` and `document` do not exist on a native page.** Libraries, and Auwla itself, look for
 * them to tell that they are in a browser with a DOM, which this is not. The few members above are
 * the exception, so the build points code that names them here (`withPageMembers`,
 * `src/build/native-build.ts`):
 *
 *     document.visibilityState      →   __auwlaDocument.visibilityState
 *     window.addEventListener(…)    →   globalThis.addEventListener(…)
 */
import { defineMissing } from './define';
import { Event, EventTarget, type EventListenerOrObject, type AddEventListenerOptions } from './events';

/** How things are with the device. Hosts send all of it each time. */
export interface DeviceState {
  /** Whether the device has a network. */
  readonly online: boolean;
  /** Whether the app is in front, and not behind another or minimized. */
  readonly visible: boolean;
  /** Whether the person prefers a dark look. */
  readonly dark: boolean;
  /** The languages the person reads, the preferred one first: `['en-GH', 'ak']`. */
  readonly languages: readonly string[];
}

/** Until the host says otherwise, and on a host that says nothing, such as Lynx Explorer. */
let device: DeviceState = { online: true, visible: true, dark: false, languages: ['en-US'] };

/** The languages the person reads, the preferred one first. */
export function currentLanguages(): readonly string[] {
  return device.languages;
}

// ---- What the web calls each --------------------------------------------------------------------

/** `navigator`. What else the host can do is added to it as the page starts (`apis/`). */
const navigator = {
  userAgent: 'Auwla',
  get onLine(): boolean {
    return device.online;
  },
  get language(): string {
    return device.languages[0]!;
  },
  get languages(): readonly string[] {
    return device.languages;
  },
};

/** An element's event, on its way out of the page (`lynx/tree/native-events.ts`). */
export interface LeavingEvent {
  readonly type: string;
  readonly propagationStopped: boolean;
  readonly immediatePropagationStopped: boolean;
}

/** Hears of each type of event that something listens for on `document` or `window` (`hearOutside`). */
let heardOutside: (type: string) => void = () => {};
const outsideTypes = new Set<string>();

/** What `document` and `window` have in common: an element's event comes to them last, when it bubbles. */
class OutsideTarget extends EventTarget {
  override addEventListener(type: string, listener: EventListenerOrObject | null, options?: boolean | AddEventListenerOptions): void {
    super.addEventListener(type, listener, options);
    if (!outsideTypes.has(type)) {
      outsideTypes.add(type);
      heardOutside(type);
    }
  }

  /** An element's event has come this far, or was stopped on the way. */
  reach(event: LeavingEvent): void {
    if (!event.immediatePropagationStopped) {
      this.tell(event, () => event.immediatePropagationStopped, event.propagationStopped);
    }
  }
}

/** Where the window's own events go: `online`, `offline`. */
const windowEvents = new OutsideTarget();

/** The element that currently holds focus on the page, for `document.activeElement`. */
let focusedElement: unknown = null;

/** Record which element currently holds focus (`native-tree.ts`). */
export function setActiveElement(element: unknown): void {
  focusedElement = element;
}

/** The cookies behind `document.cookie`. */
export interface PageCookies {
  /** Those that go to the page's address, as `a=1; b=2`. */
  read(): string;
  /** Set one, from a text such as `theme=dark; path=/; max-age=3600`. */
  write(text: string): void;
}

/** None in an app that never asks for them (`document-cookie.ts`). */
let pageCookies: PageCookies = { read: () => '', write() {} };

/** Give `document` its cookies. */
export function setPageCookies(cookies: PageCookies): void {
  pageCookies = cookies;
}

/** What `document` still means on a page without a DOM: whether the app is in front, what is focused, and its cookies. */
class PageDocument extends OutsideTarget {
  get cookie(): string {
    return pageCookies.read();
  }

  set cookie(text: string) {
    pageCookies.write(String(text));
  }

  get visibilityState(): 'visible' | 'hidden' {
    return device.visible ? 'visible' : 'hidden';
  }

  get hidden(): boolean {
    return !device.visible;
  }

  get activeElement(): unknown {
    return focusedElement;
  }
}
const pageDocument = new PageDocument();

/** Pass an element's event on to `document`, and then to `window`, as the last it comes to. */
export function passOutside(event: LeavingEvent): void {
  pageDocument.reach(event);
  windowEvents.reach(event);
}

/**
 * Have `call` told each type of event that is listened for out there, now and later. The page then hears of a press
 * that no element wanted, such as one beside an open menu, which closes it.
 */
export function hearOutside(call: (type: string) => void): void {
  heardOutside = call;
  outsideTypes.forEach(call);
}

/** The page itself was scrolled (`page-scroll.ts`). As in a browser, `document` hears of it first and then `window`. */
export function tellPageScrolled(): void {
  if (outsideTypes.has('scroll')) {
    pageDocument.dispatchEvent(new Event('scroll'));
    windowEvents.dispatchEvent(new Event('scroll'));
  }
}

/** The page's size, in CSS pixels. Falls back to `SystemInfo` before the first `layoutchange`. */
function initialSize(): { width: number; height: number } {
  const info = (globalThis as { readonly SystemInfo?: { readonly pixelWidth?: number; readonly pixelHeight?: number; readonly pixelRatio?: number } }).SystemInfo;
  const ratio = typeof info?.pixelRatio === 'number' && info.pixelRatio > 0 ? info.pixelRatio : 1;
  if (typeof info?.pixelWidth === 'number' && info.pixelWidth > 0 && typeof info?.pixelHeight === 'number' && info.pixelHeight > 0) {
    return { width: info.pixelWidth / ratio, height: info.pixelHeight / ratio };
  }
  return { width: 0, height: 0 };
}

let size = initialSize();

/** One condition of a query: `(name: value)`. */
const CONDITION = /^\(\s*([a-z-]+)\s*:\s*([^()]+?)\s*\)$/;
/** A Media Queries Level 4 range: `(width >= 760px)`, `(760px <= width)`, or `(600px <= width <= 1200px)`. */
const RANGE_ONE = /^\(\s*(width|height)\s*(<=|>=|<|>|=)\s*([\d.]+(?:px|r?em))\s*\)$/;
const RANGE_REV = /^\(\s*([\d.]+(?:px|r?em))\s*(<=|>=|<|>|=)\s*(width|height)\s*\)$/;
const RANGE_TWO = /^\(\s*([\d.]+(?:px|r?em))\s*(<=|<)\s*(width|height)\s*(<=|<)\s*([\d.]+(?:px|r?em))\s*\)$/;

function compareRange(left: number, op: string, right: number): boolean {
  if (op === '>=') return left >= right;
  if (op === '<=') return left <= right;
  if (op === '>') return left > right;
  if (op === '<') return left < right;
  return left === right;
}

/** What a query may ask here, each with whether `value` holds now. Sizes are in pixels. */
const CONDITIONS: Readonly<Record<string, (value: string) => boolean>> = {
  'prefers-color-scheme': (value) => value === (device.dark ? 'dark' : 'light'),
  orientation: (value) => value === (size.width > size.height ? 'landscape' : 'portrait'),
  'min-width': (value) => size.width >= pixels(value),
  'max-width': (value) => size.width <= pixels(value),
  'min-height': (value) => size.height >= pixels(value),
  'max-height': (value) => size.height <= pixels(value),
};

/** `600px`, or `40em` and `40rem`, whose size in a query is always the browser's 16 pixels. */
function pixels(value: string): number {
  return parseFloat(value) * (/r?em$/.test(value) ? 16 : 1);
}

/** Whether `query`, conditions joined by `and`, holds now; null for one this does not know. */
function readQuery(query: string): (() => boolean) | null {
  const conditions = query.split(/\s+and\s+/).filter((part) => part !== 'screen' && part !== 'all');
  const checks: (() => boolean)[] = [];
  for (const condition of conditions) {
    const [, name, value] = CONDITION.exec(condition) ?? [];
    if (name !== undefined) {
      const check = CONDITIONS[name];
      if (check === undefined) {
        return null;
      }
      checks.push(() => check(value!));
      continue;
    }
    const one = RANGE_ONE.exec(condition);
    if (one !== null) {
      const axis = one[1] as 'width' | 'height';
      const op = one[2]!;
      const limit = pixels(one[3]!);
      checks.push(() => compareRange(size[axis], op, limit));
      continue;
    }
    const rev = RANGE_REV.exec(condition);
    if (rev !== null) {
      const limit = pixels(rev[1]!);
      const op = rev[2]!;
      const axis = rev[3] as 'width' | 'height';
      checks.push(() => compareRange(limit, op, size[axis]));
      continue;
    }
    const two = RANGE_TWO.exec(condition);
    if (two !== null) {
      const low = pixels(two[1]!);
      const lowOp = two[2]!;
      const axis = two[3] as 'width' | 'height';
      const highOp = two[4]!;
      const high = pixels(two[5]!);
      checks.push(() => compareRange(low, lowOp, size[axis]) && compareRange(size[axis], highOp, high));
      continue;
    }
    return null;
  }
  return () => checks.every((check) => check());
}

/**
 * What `matchMedia` gives: whether the query holds now, with a `change` event for when that turns.
 * A query for anything not above never matches, and its `media` is `not all`, which is how a browser
 * marks a query it does not know.
 */
class MediaQueryList extends EventTarget {
  readonly media: string;
  onchange: ((event: Event) => unknown) | null = null;
  private readonly holds: (() => boolean) | null;
  /** What the query was last known to say. */
  private last: boolean;

  constructor(query: string) {
    super();
    this.holds = readQuery(query);
    this.media = this.holds === null ? 'not all' : query;
    this.last = this.matches;
  }

  get matches(): boolean {
    return this.holds?.() ?? false;
  }

  /** The names these had before `addEventListener`, which older code still calls. */
  addListener(listener: EventListenerOrObject | null): void {
    this.addEventListener('change', listener);
  }

  removeListener(listener: EventListenerOrObject | null): void {
    this.removeEventListener('change', listener);
  }

  /** @internal Something a query asks for has changed: say so when the answer has turned. */
  check(): void {
    const { matches, media } = this;
    if (matches === this.last) {
      return;
    }
    this.last = matches;
    const event = Object.assign(new Event('change'), { matches, media });
    this.onchange?.(event);
    this.dispatchEvent(event);
  }
}

/** The lists asked for, by their query. */
const mediaLists = new Map<string, MediaQueryList>();

/**
 * Asking twice gives the same list, where a browser gives a new one each time. So the page keeps
 * one for each query an app has, however often a component asks.
 */
function matchMedia(query: string): MediaQueryList {
  // As a browser writes a query back: `(min-width: 600px)`.
  const text = String(query).trim().toLowerCase()
    .replace(/\s+/g, ' ').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').replace(/\s*:\s*/g, ': ');
  const known = mediaLists.get(text) ?? new MediaQueryList(text);
  mediaLists.set(text, known);
  return known;
}

function checkMediaLists(): void {
  for (const list of mediaLists.values()) {
    list.check();
  }
}

/** Add the globals above, before any of the app's modules run. */
export function installDevice(): void {
  defineMissing('navigator', navigator);
  defineMissing('matchMedia', matchMedia);
  defineMissing('__auwlaDocument', pageDocument);

  defineMissing('addEventListener', (
    type: string,
    listener: EventListenerOrObject | null,
    options?: boolean | AddEventListenerOptions,
  ) => {
    windowEvents.addEventListener(type, listener, options);
  });
  defineMissing('removeEventListener', (
    type: string,
    listener: EventListenerOrObject | null,
    options?: boolean | { readonly capture?: boolean },
  ) => {
    windowEvents.removeEventListener(type, listener, options);
  });
  for (const [name, side] of [['innerWidth', 'width'], ['innerHeight', 'height']] as const) {
    if (!(name in globalThis)) {
      Object.defineProperty(globalThis, name, { get: () => size[side], configurable: true });
    }
  }
  defineMissing('dispatchEvent', (event: Event) => windowEvents.dispatchEvent(event));
}

// ---- What the host says -------------------------------------------------------------------------

/** How things are as the page starts. Nothing has changed yet, so this sends no event. */
export function startDevice(state: Partial<DeviceState>): void {
  device = withoutGaps(state);
}

/** How things are now. Sends the web's event for each thing that has changed. */
export function updateDevice(state: Partial<DeviceState>): void {
  const before = device;
  device = withoutGaps(state);

  if (device.online !== before.online) {
    windowEvents.dispatchEvent(new Event(device.online ? 'online' : 'offline'));
  }
  if (device.languages.join() !== before.languages.join()) {
    windowEvents.dispatchEvent(new Event('languagechange'));
  }
  if (device.dark !== before.dark) {
    checkMediaLists();
  }
  if (device.visible !== before.visible) {
    pageDocument.dispatchEvent(new Event('visibilitychange'));
  }
}

/** Whether something on the page has the focus, which on a phone is a field with the keyboard open. */
export function isTyping(): boolean {
  return focusedElement !== null;
}

/** The page's size, or nothing as long as nobody has said it. */
export function pageSize(): { readonly width: number; readonly height: number } | undefined {
  return size.width === 0 ? undefined : size;
}

/** The page now has this size. */
export function setPageSize(width: number, height: number): void {
  if (width === size.width && height === size.height) {
    return;
  }
  const first = size.width === 0;
  size = { width, height };
  checkMediaLists();
  // The first is the size it starts with, which is no change.
  if (!first) {
    windowEvents.dispatchEvent(new Event('resize'));
  }
}

/** `state` over what is known already, for a host that says only some of it. */
function withoutGaps(state: Partial<DeviceState>): DeviceState {
  return {
    online: state.online ?? device.online,
    visible: state.visible ?? device.visible,
    dark: state.dark ?? device.dark,
    languages: state.languages !== undefined && state.languages.length > 0 ? state.languages : device.languages,
  };
}
