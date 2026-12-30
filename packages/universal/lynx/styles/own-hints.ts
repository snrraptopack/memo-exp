/**
 * What an element's own `style` says of how it is built, as the build notes it for the rules (`src/css/css-hints.ts`):
 * `style="overflow-y: auto"` makes a list that scrolls, as a class with that does. It counts over the rules (`hintsOf`).
 */
import { isBoxBy, scrollsBy, shownAs } from '../../src/shared/built-styles';
import type { Hints } from './style-notes';

/** Most styles say nothing of it, and this runs each time one changes, as for something that follows a finger. */
const SAYS_SOMETHING = /(?:^|[;\s])(?:display|overflow|(?:-webkit-)?backdrop-filter|flex-(?:direction|flow|wrap)|padding|border|margin|aspect-ratio|(?:min-)?(?:width|height))\b/;

/** What moves or shades an element says nothing new of how it is built each time it changes. */
const ONLY_LOOKS = /^(?:transform|box-shadow|background-image)$/;

/** Each different one once, so that an element whose `style` changes in something else has the same object. */
const known = new Map<string, Hints>();

/** What `style`, an element's own, says of how it is built. Undefined where it says nothing of that. */
export function ownHintsIn(style: string): Hints | undefined {
  if (!SAYS_SOMETHING.test(style)) {
    return undefined;
  }
  const hints: { -readonly [Key in keyof Hints]: Hints[Key] } = {};
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).replace(/!\s*important\s*$/, '').trim().toLowerCase();
    if (colon === -1 || value === '' || value.includes('var(')) {
      continue;
    }
    if (property === 'display') {
      Object.assign(hints, shownAs(value));
    } else if (property === 'flex-direction' || property === 'flex-flow') {
      hints.column = value.includes('column');
      hints.reverse = value.includes('reverse');
    }
    if (property === 'flex-wrap' || property === 'flex-flow') {
      hints.wraps = /(?:^|\s)wrap/.test(value);
    }
    const scroll = scrollsBy(property, value);
    if (scroll !== undefined) {
      hints.scroll = scroll;
    }
    if (/^(?:-webkit-)?backdrop-filter$/.test(property)) {
      hints.blur = /\bblur\(\s*([^()]+?)\s*\)/.exec(value)?.[1] ?? '';
    }
    if (!ONLY_LOOKS.test(property) && isBoxBy(property, value)) {
      hints.boxed = true;
    }
  }
  const written = JSON.stringify(hints);
  if (written === '{}') {
    return undefined;
  }
  let same = known.get(written);
  if (same === undefined) {
    known.set(written, same = hints);
  }
  return same;
}
