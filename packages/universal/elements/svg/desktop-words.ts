/**
 * `<text>` in an `<svg>`, on the desktop, whose Lynx shows no words in a drawing at all. They are made of the letters that a
 * canvas there has (`../canvas/words.ts`). A drawing whose letters are not here yet is shown without its words first, and
 * drawn again once they are.
 *
 * Only a desktop's page has this file, and only of an app with such words (`src/build/native-build.ts`). A phone's has
 * `phone-words.ts`.
 */
import { isPhone } from '../../lynx/platform';
import { fontPending, outlinesOf } from '../canvas/words';
import { written, type Step } from '../canvas/path';
import { rewriteDrawingsBy } from './redraw';
import { withWords, type Outlines } from './words';

/** Paths as text. The same words have the same steps wherever they stand. */
const known = new WeakMap<readonly Step[], string>();

const outlines: Outlines = {
  of(words, font) {
    const found = outlinesOf(words, font);
    if (found === undefined) {
      return undefined;
    }
    let path = known.get(found.steps);
    if (path === undefined) {
      path = written(found.steps);
      known.set(found.steps, path);
    }
    return { width: found.width, reach: found.reach, path };
  },
  pending: (words, font) => fontPending(font, words),
};

// The name is also how the build knows that the host has to have the letters (`apis/letters/about.ts`).
rewriteDrawingsBy('desktop words in drawings', (text, drawing, after) => (
  !text.includes('<text') || isPhone() ? text : withWords(text, drawing, after, outlines)
));
