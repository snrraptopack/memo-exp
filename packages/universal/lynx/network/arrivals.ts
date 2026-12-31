/**
 * What comes from the network while a page moves into its place waits until it is there.
 *
 * On Android the page's script, its layout and its drawing share one thread (`pages/still.ts`). A page that asks its server
 * as it opens gets the answer after a tenth of a second or two, in the middle of its own slide. Making twenty short messages
 * from it took a phone 185 ms there, and 139 ms more a moment later: the page stood still half way, twice (2026-12-31). Now
 * it slides in with its loading sign, and shows them once it stands.
 *
 * All that comes keeps its order, over every request and socket: the parts of a stream, and what a socket says after an
 * answer.
 */
import { isPageMoving, whenStill } from '../pages/still';

/** Nothing waits longer than this, in milliseconds: an app may have its pages move for seconds. */
const LONGEST = 600;

const held: (() => void)[] = [];
let limit: ReturnType<typeof setTimeout> | undefined;

/** Have `tell` tell the page what has come: now, or once no page is moving. */
export function onceStill(tell: () => void): void {
  if (held.length === 0 && !isPageMoving()) {
    tell();
    return;
  }
  held.push(tell);
  if (held.length === 1) {
    limit = setTimeout(tellAll, LONGEST);
    whenStill(tellAll);
  }
}

function tellAll(): void {
  clearTimeout(limit);
  try {
    // One that comes meanwhile has gone to the end of them.
    while (held.length > 0) {
      held.shift()!();
    }
  } finally {
    if (held.length > 0) {
      // One of them failed, and the others are still to be told.
      limit = setTimeout(tellAll, 0);
    }
  }
}
