/** The corner of the window that the card is in: it is dragged to another, and stays there on the next page. */
import { settings } from './settings';

export interface Corner {
  readonly right: boolean;
  readonly bottom: boolean;
}

const KEY = 'auwla-devtools-corner';

const USUAL: Corner = { right: true, bottom: true };

function storage(): Storage | null {
  try {
    return settings.document.defaultView?.localStorage ?? null;
  } catch {
    // A page that may keep nothing.
    return null;
  }
}

export function inCorner({ right, bottom }: Corner): string {
  return `${bottom ? 'bottom' : 'top'} ${right ? 'right' : 'left'}`;
}

export function rememberedCorner(): Corner {
  const kept = storage()?.getItem(KEY)?.split(' ');
  return kept === undefined || kept.length !== 2 ? USUAL : { bottom: kept[0] === 'bottom', right: kept[1] === 'right' };
}

/** The corner nearest to where the card was let go, kept for the next time. */
export function rememberCorner(
  card: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  view: { readonly width: number; readonly height: number },
): Corner {
  const corner = { right: card.left + card.width / 2 > view.width / 2, bottom: card.top + card.height / 2 > view.height / 2 };
  try {
    storage()?.setItem(KEY, inCorner(corner));
  } catch {
    // Nothing more may be kept: it is in this corner until the page is left.
  }
  return corner;
}

/** How wide the card is, with its distance from the edge (`theme.ts`). */
const CARD_WIDTH = 416;

/** The other side of the window, when the card would lie over most of `part` here and not there. */
export function otherSide(corner: Corner, part: { readonly left: number; readonly right: number }, viewWidth: number): Corner {
  const width = part.right - part.left;
  const coveredOn = (right: boolean) => {
    const from = right ? viewWidth - CARD_WIDTH : 0;
    return Math.max(0, Math.min(part.right, from + CARD_WIDTH) - Math.max(part.left, from));
  };
  const isCovered = coveredOn(corner.right) > width / 2;
  return isCovered && coveredOn(!corner.right) <= width / 2 ? { ...corner, right: !corner.right } : corner;
}
