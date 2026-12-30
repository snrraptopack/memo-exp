/**
 * What the page itself sets on an element, and has to win with.
 *
 * Some of an element's styles are worked out by the page: where one stands that sticks or is out of the line, how a list that
 * scrolls is put together, how round a corner may be. They go into the element's own `style`, which counts over its classes,
 * but not over what a class says with `!important`. So these say it too: an element's own `style` with `!important` counts over
 * everything.
 */

/** `style`, a text of declarations that ends with one or with a `;`, each to count over all that the app says. */
export function overAll(style: string): string {
  return style.split(';').map((declaration) => (declaration.trim() === '' ? declaration : `${declaration} !important`)).join(';');
}
