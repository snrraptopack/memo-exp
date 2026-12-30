/** What a `<select>` opens: the list of its options. */
import type { ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../../lynx/platform';
import { flushPage } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { onPress, openLayer } from '../dialog/layer';
import { rootOf } from './forms';

/** The room between a `<select>` and its options, and at the edges of the window, in pixels. */
const MENU_GAP = 4;

/** The least height that options are shown in below their `<select>`, when there is more above it. */
const MENU_LEAST = 200;

/**
 * Show the options of `select`: from the bottom of the page on a phone, and right below it in a window, as browsers do.
 * `choose` gets the one the person presses. A list that `takesMore` than one stays open until they press beside it, and
 * has a mark behind each that is chosen.
 */
export async function openOptions(select: NativeNode, options: readonly NativeNode[], takesMore: boolean, choose: (option: NativeNode) => void): Promise<void> {
  const page = rootOf(select);
  if (!page.isPage || options.length === 0) {
    return;
  }

  const menu = isPhone() ? undefined : await menuPlace(select.element!, page.element!);
  const place = menu?.style;
  const kind = place === undefined ? '' : ' aw-menu';
  const pageId = select.pageId!;
  const sheet = __CreateScrollView(pageId);
  __SetAttribute(sheet, 'scroll-orientation', 'vertical');
  __SetClasses(sheet, `aw-sheet${kind}`);
  if (place !== undefined) {
    __SetInlineStyles(sheet, place);
  }
  const layer = openLayer({ page: page.element!, pageId, classes: `aw-sheet-layer${place === undefined ? '' : ' aw-menu-layer'}`, content: sheet });

  const chosen = new Set(select.field!.chosenOptions);
  for (const option of options) {
    const row = __CreateView(pageId);
    const off = option.hasAttribute('disabled');
    const mark = takesMore ? __CreateText(pageId) : undefined;
    const show = (isChosen: boolean) => {
      __SetClasses(row, `aw-sheet-row${place === undefined ? '' : ' aw-menu-row'}${isChosen ? ' aw-sheet-current' : ''}${off ? ' aw-sheet-off' : ''}`);
      __SetAttribute(row, 'accessibility-status', isChosen ? 'selected' : '');
      if (mark !== undefined) {
        __SetClasses(mark, `aw-sheet-mark${isChosen ? ' aw-sheet-marked' : ''}`);
      }
    };
    show(chosen.has(option));
    if (menu !== undefined) {
      // As wide as the list, so that the one chosen now is marked from side to side.
      __SetInlineStyles(row, `min-width: ${menu.width}px;`);
    }
    __SetAttribute(row, 'accessibility-element', true);
    __SetAttribute(row, 'accessibility-label', option.textContent);
    const words = __CreateText(pageId);
    __SetClasses(words, `aw-sheet-words${place === undefined ? '' : ' aw-menu-words'}`);
    __AppendElement(words, __CreateRawText(option.textContent));
    __AppendElement(row, words);
    if (mark !== undefined) {
      __AppendElement(mark, __CreateRawText('✓'));
      __AppendElement(row, mark);
    }
    onPress(row, () => {
      if (off) {
        return;
      }
      if (!takesMore) {
        layer.close();
      }
      choose(option);
      if (takesMore) {
        show(option.field!.selected);
        flushPage();
      }
    });
    __AppendElement(sheet, row);
  }
  // In a window it opens once Lynx has said where the `<select>` is, and by then nothing else flushes.
  flushPage();
}

/** Where the options of a `<select>` go in a window, as a style, and how wide they are at least: below it, or above it when there is more room. */
async function menuPlace(select: ElementRef, page: ElementRef): Promise<{ readonly style: string; readonly width: number } | undefined> {
  const [box, all] = await Promise.all([select, page].map(boxOf));
  if (box === undefined || all === undefined) {
    return undefined;
  }
  const below = all.height - (box.top + box.height) - 2 * MENU_GAP;
  const above = box.top - 2 * MENU_GAP;
  const vertical = below >= MENU_LEAST || below >= above
    ? `top: ${box.top + box.height + MENU_GAP}px; max-height: ${below}px;`
    : `bottom: ${all.height - box.top + MENU_GAP}px; max-height: ${above}px;`;
  return {
    style: `${vertical} left: ${box.left}px; min-width: ${box.width}px; max-width: ${Math.max(box.width, all.width - box.left - MENU_GAP)}px;`,
    // Without the line around the list.
    width: box.width - 2,
  };
}

/** Where Lynx has laid out an element, or nothing when it is gone. */
function boxOf(element: ElementRef): Promise<{ readonly left: number; readonly top: number; readonly width: number; readonly height: number } | undefined> {
  return new Promise((resolve) => {
    __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
      resolve(code === 0 ? data as { left: number; top: number; width: number; height: number } : undefined);
    });
  });
}
