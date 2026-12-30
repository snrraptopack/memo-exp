/**
 * `matchMedia`: how wide the window is, whether the person prefers a dark look, whether there is a mouse (`media-query.ts`).
 *
 * Style files need little of it. Lynx reads their own `@media` for the window's size, and the host tells it of a dark phone
 * directly. For any other, the page has a class (`src/css/css-media.ts`).
 */
import { mediaMayDiffer } from '../styles/style-notes';
import { Event, EventTarget, type EventListenerOrObject } from '../web-platform/events';
import { readQuery } from './media-query';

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

/** The lists asked for, by their normalized query, and a fast raw-string cache to skip regex normalization. */
const mediaLists = new Map<string, MediaQueryList>();
const rawMediaLists = new Map<string, MediaQueryList>();

/**
 * Asking twice gives the same list, where a browser gives a new one each time. So the page keeps
 * one for each query an app has, however often a component asks.
 */
export function matchMedia(query: string): MediaQueryList {
  const direct = rawMediaLists.get(query);
  if (direct !== undefined) {
    return direct;
  }
  // As a browser writes a query back: `(min-width: 600px)`.
  const text = String(query).trim().toLowerCase()
    .replace(/\s+/g, ' ').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').replace(/\s*:\s*/g, ': ');
  const known = mediaLists.get(text) ?? new MediaQueryList(text);
  mediaLists.set(text, known);
  if (typeof query === 'string' && rawMediaLists.size < 256) {
    rawMediaLists.set(query, known);
  }
  return known;
}

/** Something that a query may ask for has changed. The page's own styles are the first to go by it. */
export function checkMediaLists(): void {
  mediaMayDiffer();
  for (const list of mediaLists.values()) {
    list.check();
  }
}
