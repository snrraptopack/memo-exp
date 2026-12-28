/**
 * How the pictures of a mask go together, `mask-composite`, for Android. Lynx has that on the desktop only: on Android it
 * leaves the property out, and tells the element nothing of it. So it is said once more in one that Android does get, and in
 * a way that changes nothing for the desktop.
 *
 * `mask-clip` has a box for each picture, and any behind those are for no picture. So the boxes are written out to eight,
 * and behind them stand two for each picture, which say how it goes with those below it:
 *
 *     mask-composite: exclude, add
 *     →  mask-clip: border-box ×8, content-box border-box, border-box border-box
 *
 * `Mask.java` reads them (`joinOf`). A mask of more than eight pictures has them added.
 */
import { commaParts } from './value-parts.ts';

/** Also in `Mask.java`. */
const BOXES = 8;

const JOINS: Readonly<Record<string, string>> = {
  add: 'border-box, border-box',
  subtract: 'border-box, padding-box',
  intersect: 'border-box, content-box',
  exclude: 'content-box, border-box',
};

/** The words for it, as one stands in a `mask`. */
export const COMPOSITE = /^(?:add|subtract|intersect|exclude)$/;

/** The `mask-clip` that says `composite` too, beside the boxes of `clip`. Undefined where one is not known here, `var(--how)`. */
export function clipWithJoins(clip: string | undefined, composite: string): string | undefined {
  const joins = commaParts(composite).map((word) => JOINS[word.trim()]);
  if (joins.some((join) => join === undefined)) {
    return undefined;
  }
  const boxes = commaParts(clip ?? 'border-box');
  return [...Array.from({ length: BOXES }, (_, index) => boxes[index % boxes.length]!), ...joins].join(', ');
}
