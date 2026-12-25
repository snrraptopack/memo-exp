/**
 * `<input type="range">` on a native page, which Lynx has no element for: a line, the part of it up to the value, and
 * a thumb that follows the finger, or the mouse. `html.css` draws them, in the app's `accent-color` if it has one.
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../../lynx/platform';
import { flushPage } from '../../lynx/tree/flush';
import { listen } from '../../lynx/tree/listeners';
import { holdMouse } from '../../lynx/tree/mouse';
import { touchOf } from '../../lynx/tree/native-events';

/** What the slider reads of its `<input>`: as text, as attributes are. */
export interface RangeLimits {
  readonly min: string | null;
  readonly max: string | null;
  readonly step: string | null;
}

/** Slides across the slider are its own, and those along the page still scroll it. */
const ACROSS = [[-45, 45], [135, 180], [-180, -135]];

/** A number written in an attribute, or `otherwise`. */
function numberIn(text: string | null, otherwise: number): number {
  const number = text === null || text.trim() === '' ? Number.NaN : Number(text);
  return Number.isFinite(number) ? number : otherwise;
}

/** `value` as the slider may have it: within its limits, on one of its steps. */
export function valueInRange(value: number, limits: RangeLimits): number {
  const min = numberIn(limits.min, 0);
  const max = Math.max(min, numberIn(limits.max, 100));
  const step = limits.step === 'any' ? 0 : numberIn(limits.step, 1);
  const within = Math.min(max, Math.max(min, value));
  if (step <= 0) {
    return within;
  }
  const last = min + Math.floor((max - min) / step + 1e-9) * step;
  // Steps of 0.1 add up to 0.30000000000000004.
  return Number(Math.min(last, min + Math.round((within - min) / step) * step).toFixed(10));
}

/** The value a browser starts with: the middle. */
export function middleOf(limits: RangeLimits): number {
  const min = numberIn(limits.min, 0);
  return (min + Math.max(min, numberIn(limits.max, 100))) / 2;
}

export class Range {
  private readonly fill: ElementRef;
  private readonly thumb: ElementRef;
  /** Where the slider is on the page, from when the finger came down. */
  private place: { readonly left: number; readonly width: number } | undefined;

  /**
   * Draw the slider in `element`. `moved` gets where the finger is, from 0 to 1, and `left` runs when it is lifted.
   */
  constructor(private readonly element: ElementRef, pageId: number, moved: (share: number) => void, left: () => void) {
    const part = (classes: string) => {
      const view = __CreateView(pageId);
      __SetClasses(view, classes);
      __AppendElement(element, view);
      return view;
    };
    part('aw-range-line');
    this.fill = part('aw-range-fill');
    this.thumb = part('aw-range-thumb');
    __SetAttribute(element, 'consume-slide-event', ACROSS);

    const follow = (event: ElementEvent) => {
      const { clientX, pageX } = touchOf(event);
      const x = clientX ?? pageX;
      if (this.place !== undefined && this.place.width > 0 && x !== undefined) {
        moved(Math.min(1, Math.max(0, (x - this.place.left) / this.place.width)));
      }
    };
    const pressed = (event: ElementEvent) => {
      this.place = undefined;
      __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
        if (code === 0) {
          this.place = data as { left: number; width: number };
          follow(event);
          flushPage();
        }
      });
    };
    listen(element, 'touchstart', pressed);
    listen(element, 'touchmove', follow);
    for (const end of ['touchend', 'touchcancel']) {
      listen(element, end, left);
    }
    if (!isPhone()) {
      listen(element, 'mousedown', (event) => {
        holdMouse({ moved: follow, left });
        pressed(event);
      });
    }
  }

  /** Stand at `value`. */
  show(value: number, limits: RangeLimits): void {
    const min = numberIn(limits.min, 0);
    const max = numberIn(limits.max, 100);
    const share = max > min ? ((value - min) / (max - min)) * 100 : 0;
    __SetInlineStyles(this.fill, `width: ${share}%;`);
    __SetInlineStyles(this.thumb, `left: ${share}%;`);
    __SetAttribute(this.element, 'accessibility-value', String(value));
  }
}
