/**
 * Where the parts of the page were last seen, to point there once they are gone (`wiki/devtools.md`).
 *
 * Measuring each part of a long page takes longer than all the rest of a recorded turn, and only a part that leaves needs
 * it. Nobody knows beforehand which one that is, so all are measured while the page has nothing to do, a few at a time.
 */
import { settings } from './settings';

/** A box in page coordinates: a viewport box plus the scroll at the time. */
export interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How long one portion of measuring may take. */
const PORTION_MS = 4;

/** How long after the page's last update the measuring starts, where the browser cannot tell when it is idle. */
const WAIT_MS = 50;

const places = new WeakMap<Element, Place>();

/** Where `element` was when it was last seen on the page; `null` when it took no room, or left before it was measured. */
export function lastPlace(element: Element): Place | null {
  return places.get(element) ?? null;
}

function remember(element: Element): void {
  // What left the page keeps the place it had.
  if (!element.isConnected) return;

  const { left, top, width, height } = element.getBoundingClientRect();

  if (width === 0 && height === 0) {
    places.delete(element);
    return;
  }

  const view = settings.document.defaultView!;
  places.set(element, { left: left + view.scrollX, top: top + view.scrollY, width, height });
}

function whenIdle(work: () => void): () => void {
  const view = settings.document.defaultView!;

  if (typeof view.requestIdleCallback !== 'function') {
    const timer = setTimeout(work, WAIT_MS);
    return () => clearTimeout(timer);
  }

  const request = view.requestIdleCallback(work);
  return () => view.cancelIdleCallback(request);
}

/** Measures these elements while the page is idle. Returns the way to stop: the page is changing again. */
export function rememberPlaces(elements: Iterable<Element>): () => void {
  const left = elements[Symbol.iterator]();
  let cancel = whenIdle(measureSome);

  function measureSome(): void {
    const end = performance.now() + PORTION_MS;

    while (performance.now() < end) {
      const next = left.next();
      if (next.done === true) return;
      remember(next.value);
    }

    cancel = whenIdle(measureSome);
  }

  return () => cancel();
}
