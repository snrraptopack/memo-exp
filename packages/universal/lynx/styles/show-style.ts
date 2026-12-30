/** Giving a Lynx element its own styles. */
import type { ElementRef } from '@lynx-js/type-element-api';

/** Those that have something with `!important` in their own style. */
const withImportant = new WeakSet<ElementRef>();

/** For an element that leaves, whatever its classes say. */
export const HIDDEN = 'display: none !important;';

/** A style that means nothing. */
const NOTHING = '--aw-none: 0;';

/**
 * Give `element` these styles of its own, and no others.
 *
 * Lynx forgets to take away what was there with `!important` when nothing at all comes after it: a box kept the width that its
 * `style` no longer said. It does so when something comes, whatever that is.
 */
export function showOwnStyle(element: ElementRef, style: string): void {
  if (style.includes('!')) {
    withImportant.add(element);
  } else if (withImportant.delete(element) && style.trim() === '') {
    __SetInlineStyles(element, NOTHING);
    return;
  }
  __SetInlineStyles(element, style);
}
