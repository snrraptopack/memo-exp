/**
 * The first look at a long list: about a screenful comes first, and all the rest in one go right after it.
 *
 * Lynx lays out everything it is given before the page shows any of it, and most of that time goes to texts. A panel of
 * two hundred emoji stayed away for more than a second after its button was pressed, so the person pressed again, which
 * closed it. Now the panel opens with what fits in it, and the others follow while the person looks (`flow.ts`).
 *
 * In one go, and not a few at a time: Lynx lays out the whole page again for each step, so many steps take longer than
 * the list does (`wiki/native/speed.md`).
 *
 * The nodes of the page are all there from the start. Only their Lynx elements are not in the page yet, so whoever
 * scrolls or measures has the rest put in first (`placeRest`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { afterFlush, flushPage } from '../tree/flush';
import { whenStill } from '../pages/still';

/** A box whose children are not all in the page yet. */
export interface GrowingBox {
  placeAll(): void;
}

/** How many texts the first look has: about what a phone's screen shows. */
const SCREENFUL = 60;

/** How long after the first look the rest comes, in milliseconds: the screen is drawn in between. */
const REST_AFTER = 32;

/** How many texts there is room for still, in the flush being made now. */
let room = SCREENFUL;

const growing = new Set<GrowingBox>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** How many of a box's new children come with the first look, by how many texts are in each. */
export function countForFirstLook(texts: Iterable<number>): number {
  if (room === SCREENFUL) {
    afterFlush(() => {
      room = SCREENFUL;
    });
  }
  let count = 0;
  for (const inChild of texts) {
    if (room <= 0) {
      break;
    }
    // One without texts, such as a picture, takes room as well.
    room -= Math.max(1, inChild);
    count += 1;
  }
  return count;
}

/** This box has only its first children: have it place the others in a moment. */
export function placeRestOf(box: GrowingBox): void {
  growing.add(box);
  timer ??= setTimeout(() => {
    timer = undefined;
    whenStill(() => {
      if (growing.size > 0 && !isDestroyed()) {
        placeRest();
        flushPage();
      }
    });
  }, REST_AFTER);
}

/** Whether some of this box's children are still to come. */
export function isGrowing(box: GrowingBox): boolean {
  return growing.has(box);
}

/** This box has all its children. */
export function isWhole(box: GrowingBox): void {
  growing.delete(box);
}

/** Put in everything that is still to come, for one that scrolls or measures. The next flush shows it. */
export function placeRest(): void {
  for (const box of [...growing]) {
    growing.delete(box);
    box.placeAll();
  }
}
