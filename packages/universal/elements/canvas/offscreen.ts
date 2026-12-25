/**
 * Having the desktop's Lynx draw something where nobody sees it, and give it back as a picture: a WebP that only Lynx can
 * read (`pictures.ts`), or a drawing that is to become one picture (`still.ts`).
 *
 * It draws as it does on the screen, on the graphics card's side, which takes a fraction of what the page's own code would.
 * But it answers later, and never within the call.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { callHost } from '../../lynx/host/host-calls';
import { nativePage } from '../../lynx/tree/attached-page';

/** How often a new element is asked, which may not be on the screen yet, and how long to wait in between, in milliseconds. */
const MOST_TRIES = 20;
const NEXT_TRY = 16;

/** How much wider or higher than it is a drawing may become so that it fills whole pixels. */
const MOST_ROOM = 200;

/** How many of the screen's pixels there are for one of the page's. */
export function pixelRatio(): number {
  const { pixelRatio: ratio } = (globalThis as { readonly SystemInfo?: { readonly pixelRatio?: number } }).SystemInfo ?? {};
  return typeof ratio === 'number' && ratio > 0 ? ratio : 1;
}

/** `size`, or a little more, so that `isRight`: one that fills whole pixels of the screen. Undefined where there is none near. */
export function roomFor(size: number, isRight: (size: number) => boolean): number | undefined {
  for (let room = size; room <= size + MOST_ROOM; room++) {
    if (isRight(room)) {
      return room;
    }
  }
  return undefined;
}

export function isWhole(value: number): boolean {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

/** Names that Lynx finds the elements by, others than an app's own `id`s. */
let lastShot = 0;

/**
 * The PNG of an `<svg>`, as an address. Its size is in the page's own pixels.
 *
 * The files that it shows are in it. A shot of an `<image>` of Lynx may come before the file is painted, even after the
 * element's `load`, and is empty then; so a file is drawn through an `<svg>` as well.
 */
export async function drawnSvg(svg: string, width: number, height: number): Promise<string | undefined> {
  // Not in the middle of what the app changes just now.
  await undefined;
  const { element: page, pageId } = nativePage();
  const element = __CreateElement('svg', pageId);
  const name = `auwla-shot-${++lastShot}`;
  __SetID(element, name);
  __SetInlineStyles(element, `position: absolute; left: -10000px; top: 0px; width: ${width}px; height: ${height}px;`);
  __SetAttribute(element, 'content', svg);
  __AppendElement(page, element);
  __FlushElementTree();
  try {
    for (let tries = 0; tries < MOST_TRIES; tries++) {
      // The background thread asks Lynx for it (`shots.ts`).
      const picture = await callHost('shots', 'take', { name }) as string | undefined;
      if ((picture !== undefined && picture !== null) || isDestroyed()) {
        return picture;
      }
      await pause(NEXT_TRY);
    }
    return undefined;
  } finally {
    if (!isDestroyed()) {
      __RemoveElement(page, element);
      __FlushElementTree();
    }
  }
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, milliseconds); });
}
