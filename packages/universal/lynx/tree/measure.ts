/**
 * Asking Lynx where it has laid an element out, for who cannot wait: `getBoundingClientRect()` gives its answer as it
 * returns.
 *
 * Lynx's own method for it, `boundingClientRect`, waits on Android while the phone has still to place its views. That is
 * so from a change until the next frame. **The first question in a handler brought it about itself**: Lynx puts what the
 * handler has changed so far on the screen after each answer, so the second question had none before the call returned,
 * and the app got zeros. `requestUIInfo` reads the same numbers and never waits.
 *
 * What can wait uses `callMethod(node, 'boundingClientRect')`, and gets what the coming layout makes of the changes.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { isAndroid } from '../platform';

/** Where an element is on the page, and how large, in the web's pixels. */
export interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const RECT_AND_SIZE = { rect: true, size: true };

/** Where `element` was when the page was last laid out. Undefined when it was not, as for one that is on no page. */
export function placeNow(element: ElementRef): Place | undefined {
  const [method, wanted] = isAndroid() ? ['requestUIInfo', RECT_AND_SIZE] as const : ['boundingClientRect', {}] as const;
  return answerNow(element, method, wanted) as Place | undefined;
}

/** How far a scroll view is scrolled on the screen, and how far it can be at most. */
export interface Scrolled {
  readonly scrollX: number;
  readonly scrollY: number;
  readonly scrollRange: number;
}

/** The same of a scroll view. Its `scroll` events tell of it a little later. Undefined for one that was not laid out. */
export function scrolledNow(element: ElementRef): Scrolled | undefined {
  const answer = answerNow(element, 'getScrollInfo', {}) as Partial<Scrolled> | undefined;
  return typeof answer?.scrollRange === 'number' && typeof answer.scrollX === 'number' && typeof answer.scrollY === 'number' ? answer as Scrolled : undefined;
}

/** What Lynx answers before the call returns. */
function answerNow(element: ElementRef, method: string, wanted: Record<string, unknown>): unknown {
  let answer: unknown;
  if (!isDestroyed()) {
    __InvokeUIMethod(element, method, wanted, ({ code, data }) => {
      if (code === 0) {
        answer = data;
      }
    });
  }
  return answer;
}
