/** Names that the build gives in the CSS, and the native tree on its elements. */

/** The two boxes a style adds to an element: `::before`, first in it, and `::after`, last. */
export type GeneratedPlace = 'before' | 'after';

/**
 * The class of a box that a style adds to an element, or lays behind a dialog, for one of that element's classes:
 * `.card::before` is `.card--before`.
 */
export function generatedClass(name: string, place: GeneratedPlace | 'backdrop'): string {
  return `${name}--${place}`;
}

/** The class every HTML element has on a native page, for the first styles a browser gives them (`lynx/styles/html.css`). */
export const HTML_CLASS = 'aw-html';

/** The class of the page itself, which `:root` selects (`rootAsClass`, `src/css/css-classes.ts`). */
export const PAGE_CLASS = 'aw-page';

/** What the class of a component's own styles begins with. */
export const SCOPE_CLASS_PREFIX = 'aw-s-';

/** The variable with the color of the words, where an app draws something else in it (`css-companions.ts`). */
export const COLOR_VARIABLE = '--aw-color';

/** The variable with the height of the lines, for what has letters of a size of its own (`css-companions.ts`). */
export const LINE_HEIGHT_VARIABLE = '--aw-line-height';

/** The height of the lines where it is asked for: as high as the letters need where no style says it, as in a browser. */
export const LINE_HEIGHT_HERE = `var(${LINE_HEIGHT_VARIABLE}, normal)`;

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
export const NO_LIMIT = '100000px';

/** `:focus` and `:focus-visible`: the field the person types in. Lynx tells of no other focus. */
export const FOCUS_CLASS = 'aw-focus';

/** `:focus-within`: that field, and everything it stands in. */
export const FOCUS_WITHIN_CLASS = 'aw-focus-within';
