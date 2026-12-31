/** Names that the build gives in the CSS, and the native tree on its elements. */

/** The two boxes a style adds to an element: `::before`, first in it, and `::after`, last. */
export type GeneratedPlace = 'before' | 'after' | 'marker';

/**
 * The class of a box that a style adds to an element, or lays behind a dialog, for one of that element's classes:
 * `.card::before` is `.card--before`.
 */
export function generatedClass(name: string, place: GeneratedPlace | 'backdrop'): string {
  return `${name}--${place}`;
}

/** The class of an element that the mouse is over, on the desktop. */
export const HOVER_CLASS = 'aw-hover';

/** The class every HTML element has on a native page, for the first styles a browser gives them (`lynx/styles/html.css`). */
export const HTML_CLASS = 'aw-html';

/** The two boxes that make a `<progress>` or a `<meter>`: all of its bar, and in it as much as is full (`elements/progress/`). */
export const BAR_CLASS = 'aw-bar';
export const FILL_CLASS = 'aw-bar-fill';
/** Beside `FILL_CLASS` in a `<meter>`, with `good`, `fair` or `poor` behind it. */
export const VERDICT_CLASS_PREFIX = 'aw-bar-';

/** What the class of a component's own styles begins with. */
export const SCOPE_CLASS_PREFIX = 'aw-s-';

/** The variable with the color of the words, where an app draws something else in it (`css-companions.ts`). */
export const COLOR_VARIABLE = '--aw-color';

/** The variable with the color under a desktop's page: the app's `background`. */
export const GROUND_VARIABLE = '--aw-ground';

/** The first part of the variables for `env(titlebar-area-x)` and the three others. */
export const TITLE_BAR_VARIABLE = '--aw-titlebar-area';

/** The properties that an element takes from around it, as CSS has it. */
export const INHERITED = [
  'color',
  'direction',
  'font-family',
  'font-size',
  'font-style',
  'font-variation-settings',
  'font-weight',
  'letter-spacing',
  'line-height',
  'text-align',
  'text-shadow',
  'white-space',
] as const;

/**
 * One more that is passed on, for Lynx to make its copy of the others anew (`lynx/styles/inherited.ts`). Lynx knows its
 * name and does nothing with it: it says itself that this is only a placeholder.
 */
export const RENEWAL_PROPERTY = 'implicit-animation';

/** An edge of the safe area, and the pixels it is to be at least: `max(16px, env(safe-area-inset-top))`. */
export interface LeastInset {
  readonly edge: 'top' | 'right' | 'bottom' | 'left';
  readonly least: number;
}

/** The variable with that size (`css-insets.ts`, `lynx/layout/safe-area.ts`). */
export function insetVariable({ edge, least }: LeastInset): string {
  return `--auwla-safe-area-inset-${edge}${least === 0 ? '' : `-least-${String(least).replace('.', '_')}`}`;
}

/**
 * What `max-width: none` and `max-height: none` are here. Lynx has no `none` for them: it leaves the declaration out, and
 * the limit that a class gives stays.
 */
export const NO_LIMIT = '10000000px';

/** `:focus` and `:focus-visible`: the field the person types in. Lynx tells of no other focus. */
export const FOCUS_CLASS = 'aw-focus';

/** `:focus-within`: that field, and everything it stands in. */
export const FOCUS_WITHIN_CLASS = 'aw-focus-within';
