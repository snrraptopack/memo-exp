/**
 * `matchMedia`: whether the person prefers a dark look, how wide the window is, and how it is turned.
 *
 * Style files need nothing from here. Lynx reads their own `@media`, and the host tells it of a dark phone directly.
 */
import { Event, EventTarget, type EventListenerOrObject } from '../web-platform/events';
import { deviceNow, windowSize } from './device';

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
  'prefers-color-scheme': (value) => value === (deviceNow().dark ? 'dark' : 'light'),
  orientation: (value) => value === (windowSize().width > windowSize().height ? 'landscape' : 'portrait'),
  'min-width': (value) => windowSize().width >= pixels(value),
  'max-width': (value) => windowSize().width <= pixels(value),
  'min-height': (value) => windowSize().height >= pixels(value),
  'max-height': (value) => windowSize().height <= pixels(value),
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
      checks.push(() => compareRange(windowSize()[axis], op, limit));
      continue;
    }
    const rev = RANGE_REV.exec(condition);
    if (rev !== null) {
      const limit = pixels(rev[1]!);
      const op = rev[2]!;
      const axis = rev[3] as 'width' | 'height';
      checks.push(() => compareRange(limit, op, windowSize()[axis]));
      continue;
    }
    const two = RANGE_TWO.exec(condition);
    if (two !== null) {
      const low = pixels(two[1]!);
      const lowOp = two[2]!;
      const axis = two[3] as 'width' | 'height';
      const highOp = two[4]!;
      const high = pixels(two[5]!);
      checks.push(() => compareRange(low, lowOp, windowSize()[axis]) && compareRange(windowSize()[axis], highOp, high));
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
export function matchMedia(query: string): MediaQueryList {
  // As a browser writes a query back: `(min-width: 600px)`.
  const text = String(query).trim().toLowerCase()
    .replace(/\s+/g, ' ').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').replace(/\s*:\s*/g, ': ');
  const known = mediaLists.get(text) ?? new MediaQueryList(text);
  mediaLists.set(text, known);
  return known;
}

/** Something that a query may ask for has changed. */
export function checkMediaLists(): void {
  for (const list of mediaLists.values()) {
    list.check();
  }
}
