/**
 * `getComputedStyle(element)`: how an element looks, whatever rule or class it has that from.
 *
 * Three have a say, in this order:
 *
 * 1. **What the element's own `style` sets**, when that is plain, such as `10px`. Lynx takes a change in at the next frame, and
 *    a browser has it at once.
 * 2. **Lynx**, which knows what came of all the rules. It answers for the styles in `ANSWERED` alone. For the others it gives an
 *    empty text (`display`), or something else than CSS means (`top` is the place on the screen).
 * 3. **What a browser says when nothing sets it**, for those that Lynx leaves empty then (`UNSET`).
 *
 * A style that none of them knows is an empty text, and not a guess.
 *
 * **Never ask Lynx for `transform-origin`**: the whole app closes when the element has none of its own.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { cssName } from './style-names';
import { readTransform, writeMatrix } from './transforms';

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

/** What Lynx answers as a browser does. */
const ANSWERED: ReadonlySet<string> = new Set([
  'transform', 'opacity', 'width', 'height', 'color', 'background-color', 'filter', 'direction',
  'padding', 'margin', 'border-width', 'border-radius',
  ...SIDES.flatMap((side) => [`padding-${side}`, `margin-${side}`, `border-${side}-width`, `border-${side}-color`]),
  ...CORNERS.map((corner) => `border-${corner}-radius`),
]);

const UNSET: Readonly<Record<string, string>> = { transform: 'none', filter: 'none', translate: 'none', rotate: 'none', scale: 'none' };

/** What a browser moves an element with beside its `transform`. */
const MOVES_ALONE: ReadonlySet<string> = new Set(['translate', 'rotate', 'scale']);

/** A value that says the same wherever it stands. `50%`, `2em`, `auto` and `var(--x)` depend on what is around. */
const IS_PLAIN = /^(?!auto|inherit|initial|unset|revert)[^%()]*$/;
const DEPENDS_ON_LETTERS = /[\d.](?:r?em|ch|ex|v[wh]|v?min|v?max|fr|rpx)\b/;

/** What is asked of an element here. */
export interface StyledElement {
  /** What stands for it in Lynx. */
  readonly element?: ElementRef | undefined;
  readonly style: { getPropertyValue(name: string): string };
  readonly offsetWidth: number;
  readonly offsetHeight: number;
}

function plainColor(red: string, green: string, blue: string, alpha: string): string {
  // Lynx names its numbers wrong here, and cuts the last down to a whole one. So half of a color is as none of it, and
  // only what is all zeros is surely one that is not there.
  return [red, green, blue, alpha].every((part) => Number(part) === 0) ? 'rgba(0, 0, 0, 0)' : '';
}

/** What Lynx says, in a browser's words. */
function askLynx(element: ElementRef, name: string): string {
  const said = typeof __GetComputedStyleByKey === 'function' ? __GetComputedStyleByKey(element, name) : '';
  if (typeof said !== 'string') {
    return '';
  }
  return said
    .replace(/argb\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)/, (_all, ...parts: string[]) => plainColor(parts[0]!, parts[1]!, parts[2]!, parts[3]!))
    // 7.999998px
    .replace(/-?\d+\.\d{4,}/g, (number) => String(Math.round(Number(number) * 1000) / 1000));
}

/** One style of `element`, by the name CSS has for it. */
export function computedStyle(element: StyledElement, name: string): string {
  const own = element.style.getPropertyValue(name);
  if (own !== '') {
    if (name === 'transform') {
      const matrix = readTransform(own, element.offsetWidth, element.offsetHeight);
      if (matrix !== undefined) {
        return own.trim() === 'none' ? 'none' : writeMatrix(matrix);
      }
    } else if (IS_PLAIN.test(own) && !DEPENDS_ON_LETTERS.test(own)) {
      return own;
    }
  }
  if (name === 'transform-origin') {
    return own === '' ? `${element.offsetWidth / 2}px ${element.offsetHeight / 2}px` : own;
  }
  if (MOVES_ALONE.has(name)) {
    // One that a class sets is a part of the `transform` that Lynx knows.
    return own || UNSET[name]!;
  }
  if (name === 'transform' && own === '' && [...MOVES_ALONE].some((move) => element.style.getPropertyValue(move) !== '')) {
    // Lynx would give what those do, which a browser does not count to it.
    return 'none';
  }
  if (element.element === undefined || !(ANSWERED.has(name) || name.startsWith('--'))) {
    return own;
  }
  return askLynx(element.element, name) || own || (UNSET[name] ?? '');
}

/** What `getComputedStyle` gives: each style by its field, `backgroundColor`, or by `getPropertyValue('background-color')`. */
export type ComputedStyle = Readonly<Record<string, string>> & { getPropertyValue(name: string): string };

/**
 * It is asked for again each time one of its fields is read, as in a browser. Boxes that a style adds, `::before`, are not known.
 */
export function getComputedStyle(element: StyledElement, box?: string | null): ComputedStyle {
  const read = (name: string) => (box?.startsWith(':') === true ? '' : computedStyle(element, name));
  return new Proxy({} as ComputedStyle, {
    get: (_target, field) => {
      if (field === 'getPropertyValue') {
        return read;
      }
      return typeof field === 'string' ? read(cssName(field)) : undefined;
    },
  });
}
