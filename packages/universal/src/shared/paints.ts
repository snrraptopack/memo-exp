/** Whether a style draws something of a box itself, which a level below 0 lies behind (`lynx/layout/piles.ts`). */
import { partsBy } from './value-parts.ts';

const DRAWS = /^(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left))?(?:-style|-width)?|box-shadow)$/;
const NOTHING = /^(?:none|hidden|transparent|#0000(?:0000)?|0(?:px)?|initial|unset)$/;

/** `border-radius: 12px` draws nothing, and neither does `background: transparent`. */
export function drawsBox(property: string, value: string): boolean {
  if (!DRAWS.test(property)) {
    return false;
  }
  const parts = partsBy(/[\s,]/, value.replace(/!\s*important\s*$/, ''));
  // One part of an edge that is nothing leaves nothing of it: `0 solid red`. Four widths say one for each side.
  const isEdge = /^border(?:-(?:top|right|bottom|left))?$/.test(property);
  return parts.length > 0 && !(isEdge ? parts.some((part) => /^(?:none|hidden|0(?:px)?)$/.test(part)) : false) && !parts.every((part) => NOTHING.test(part));
}
