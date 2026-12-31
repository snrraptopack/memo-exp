/**
 * What a `<progress>` and a `<meter>` say, from their attributes: how much of the bar is full, and whether that is good.
 *
 * https://html.spec.whatwg.org/multipage/form-elements.html#the-progress-element
 * https://html.spec.whatwg.org/multipage/form-elements.html#the-meter-element
 */
import { numberIn } from '../form/number-in';

/** An attribute of the element, or null for one it does not have. */
export type Read = (name: string) => string | null;

export interface Meter {
  readonly min: number;
  readonly max: number;
  readonly value: number;
  readonly low: number;
  readonly high: number;
  readonly optimum: number;
}

/** Whether what a `<meter>` measures is where it is best, beside that, or on the far side of it. */
export type Verdict = 'good' | 'fair' | 'poor';

const between = (least: number, value: number, most: number) => Math.min(most, Math.max(least, value));

/** How much there is to do. */
export function mostOf(read: Read): number {
  const most = numberIn(read('max'), 1);
  return most > 0 ? most : 1;
}

/** How much of it is done. Undefined while nobody knows, for a `<progress>` without a `value`. */
export function doneOf(read: Read): number | undefined {
  return read('value') === null ? undefined : between(0, numberIn(read('value'), 0), mostOf(read));
}

export function meterOf(read: Read): Meter {
  const min = numberIn(read('min'), 0);
  const max = Math.max(min, numberIn(read('max'), 1));
  const low = between(min, numberIn(read('low'), min), max);
  return {
    min,
    max,
    value: between(min, numberIn(read('value'), 0), max),
    low,
    high: between(low, numberIn(read('high'), max), max),
    optimum: between(min, numberIn(read('optimum'), (min + max) / 2), max),
  };
}

/** How much of a meter's bar is full, from 0 to 1. */
export function partOf({ min, max, value }: Meter): number {
  return max > min ? (value - min) / (max - min) : 0;
}

/** `low` and `high` part the bar in three. The part with the `optimum` in it is good, the one beside it fair, and the third poor. */
export function verdictOf({ value, low, high, optimum }: Meter): Verdict {
  if (optimum < low) {
    return value <= low ? 'good' : value <= high ? 'fair' : 'poor';
  }
  if (optimum > high) {
    return value >= high ? 'good' : value >= low ? 'fair' : 'poor';
  }
  return value >= low && value <= high ? 'good' : 'fair';
}
