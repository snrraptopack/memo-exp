/**
 * `ease`, which a browser takes for a transition or an animation that says no easing. Lynx takes `ease` and nothing alike as
 * `linear`, and `ease` in `element.animate()` as `ease-in-out`. So it is said as the curve that it is.
 *
 * The build does it for the rules of an app (`src/css/css-values.ts`), and the page for an element's own `style`.
 */
import { commaParts, words } from './value-parts.ts';

/** https://developer.mozilla.org/en-US/docs/Web/CSS/easing-function/cubic-bezier#ease */
export const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

const EASING = /^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|(?:cubic-bezier|steps)\(.*\))$/;

export function isEasing(word: string): boolean {
  return EASING.test(word);
}

/** A `transition` or an `animation` with its easing. `known` gives what a variable holds, where that is sure. */
export function withEase(value: string, known: (name: string) => string | undefined = () => undefined): string {
  return commaParts(value).map((part) => {
    const said = words(part);
    if (said.includes('ease')) {
      return said.map((word) => (word === 'ease' ? EASE : word)).join(' ');
    }
    const mayEase = said.some((word) => {
      const held = /^var\(\s*(--[\w-]+)/.exec(word)?.[1];
      const inside = held === undefined ? word : known(held);
      return inside === undefined || inside.includes('var(') || (held !== undefined && inside.includes(',')) || words(inside).some(isEasing);
    });
    return mayEase || /^(?:none|inherit|initial|unset|revert)$/.test(part) ? part : `${part} ${EASE}`;
  }).join(', ');
}

/** `ease` by itself, or in a variable that holds a part of a transition: `--quick: 200ms ease`. */
export function withEaseNamed(value: string): string {
  return /(?<![\w-])ease(?![\w-])/.test(value) && commaParts(value).flatMap(words).every((word) => isEasing(word) || /^[-\w.]+$/.test(word))
    ? commaParts(value).map((part) => words(part).map((word) => (word === 'ease' ? EASE : word)).join(' ')).join(', ')
    : value;
}

/** An element's own `style` with them. */
export function withEaseInStyle(style: string): string {
  return /\b(?:transition|animation)/.test(style)
    ? style.replace(/((?:^|[;\s])(?:transition|animation)(-timing-function)?\s*:\s*)([^;]*)/g, (_whole, name: string, isEasing: string | undefined, value: string) => (
      name + (isEasing === undefined ? withEase(value.trim()) : withEaseNamed(value.trim()))
    ))
    : style;
}
