/**
 * What a page can ask, at any time, about the device it runs on:
 *
 * - whether there is a network: `navigator.onLine`, and the `online` and `offline` events;
 * - whether the app is in front: `document.visibilityState`, and `visibilitychange`;
 * - whether the person prefers a dark look: `matchMedia('(prefers-color-scheme: dark)')`;
 * - the languages they read: `navigator.language` and `navigator.languages`.
 *
 * The host says how things are in the page's start data, and again whenever something changes
 * (`page.ts`). The style sheets' own `@media (prefers-color-scheme: dark)` needs nothing from here:
 * Lynx's engine reads those, and the host tells it directly.
 *
 * **`window` and `document` do not exist on a native page.** Libraries, and Auwla itself, look for
 * them to tell that they are in a browser with a DOM, which this is not. The few members above are
 * the exception, so the build points code that names them here (`withPageMembers`,
 * `src/native-build.ts`):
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

/** Where the window's own events go: `online`, `offline`. */
const windowEvents = new EventTarget();

/** What `document` still means on a page without a DOM: whether the app is in front. */
class PageDocument extends EventTarget {
  get visibilityState(): 'visible' | 'hidden' {
    return device.visible ? 'visible' : 'hidden';
  }

  get hidden(): boolean {
    return !device.visible;
  }
}
const pageDocument = new PageDocument();

/** The one thing a query may ask here, and the look it asks for: `(prefers-color-scheme: dark)`. */
const COLOR_SCHEME_QUERY = /^\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)$/i;

/**
 * What `matchMedia` gives: whether the query holds now, with a `change` event for when that turns.
 * A query for anything but the color scheme never matches, and its `media` is `not all`, which is
 * how a browser marks a query it does not know.
 */
class MediaQueryList extends EventTarget {
  readonly media: string;
  onchange: ((event: Event) => unknown) | null = null;
  /** The look the query asks for, or null for a query this does not know. */
  private readonly wantsDark: boolean | null;

  constructor(query: string) {
    super();
    const scheme = COLOR_SCHEME_QUERY.exec(query.trim())?.[1]?.toLowerCase();
    this.wantsDark = scheme === undefined ? null : scheme === 'dark';
    this.media = scheme === undefined ? 'not all' : `(prefers-color-scheme: ${scheme})`;
  }

  get matches(): boolean {
    return this.wantsDark === device.dark;
  }

  /** The names these had before `addEventListener`, which older code still calls. */
  addListener(listener: EventListenerOrObject | null): void {
    this.addEventListener('change', listener);
  }

  removeListener(listener: EventListenerOrObject | null): void {
    this.removeEventListener('change', listener);
  }

  /** @internal The look has changed, so the answer has turned. */
  changed(): void {
    const { matches, media } = this;
    const event = Object.assign(new Event('change'), { matches, media });
    this.onchange?.(event);
    this.dispatchEvent(event);
  }
}

/** The lists asked for, by their normalized query: one for dark, one for light. */
const colorSchemeLists = new Map<string, MediaQueryList>();

/**
 * Asking twice gives the same list, where a browser gives a new one each time. So the page keeps
 * two at most, however often a component asks.
 */
function matchMedia(query: string): MediaQueryList {
  const list = new MediaQueryList(String(query));
  if (list.media === 'not all') {
    return list;
  }

  const known = colorSchemeLists.get(list.media);
  if (known !== undefined) {
    return known;
  }
  colorSchemeLists.set(list.media, list);
  return list;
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
    for (const list of colorSchemeLists.values()) {
      list.changed();
    }
  }
  if (device.visible !== before.visible) {
    pageDocument.dispatchEvent(new Event('visibilitychange'));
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
