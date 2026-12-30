/**
 * What an element's styles take from around it: a theme's variables on `<html>`, a `.dark` on the app's own `<div>`, the
 * window's size.
 *
 * Lynx works the styles of an element out again when something around it changes, but only for what is in its tree. A
 * page that rests (`kept-pages.ts`) is not, and Lynx does not look again as it comes back. So someone who changed the theme in
 * the settings and went back found the page before in its old colors, with only the words in it in the new one, as a
 * color that is inherited does follow.
 *
 * So the page notes what was around a page as it left, and compares as another swap begins. This gives it as one text.
 * The build says which classes matter (`noteSurroundings` in `src/css/css-themes.ts`): an app gives its elements many more, and
 * styling a page anew for `.menu-open` would cost each time what is hardly ever needed.
 */
import type { NativeNode } from '../tree/native-tree';
import { pageStyle } from '../layout/safe-area';
import { classesForThoseWithin, pageClassesForThoseWithin } from './style-notes';

/** How often the window became one that `@media` answers for otherwise: it was turned, or went past a width. */
let windows = 0;

/** The window became another as far as the styles go (`page.ts`). */
export function windowStylesChanged(): void {
  windows += 1;
}

/**
 * All around the children of `node` that their styles may depend on. `above` gives what a node without a parent stands in,
 * if there is something: the page it is in may be out of the tree itself.
 */
export function surroundingsOf(node: NativeNode | null, above: (top: NativeNode) => NativeNode | null): string {
  const found = [String(windows), isDarkPhone() ? 'dark' : 'light', pageClassesForThoseWithin(), pageStyle()];
  for (let around = node; around !== null; around = around.parentNode ?? above(around)) {
    const classes = classesForThoseWithin(around.shownClasses);
    const style = around.getAttribute('style');
    const variables = style !== null && style.includes('--') ? style : '';
    if (classes !== '' || variables !== '') {
      found.push(classes, variables);
    }
  }
  return found.join('\n');
}

function isDarkPhone(): boolean {
  const { matchMedia } = globalThis as unknown as { matchMedia?(query: string): { readonly matches: boolean } };
  return matchMedia?.('(prefers-color-scheme: dark)').matches === true;
}
