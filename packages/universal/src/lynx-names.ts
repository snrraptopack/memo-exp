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
