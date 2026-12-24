/**
 * A layer of the page's own that lies over everything until the person answers: the options of a `<select>`
 * (`fields.ts`), and the question of a `confirm()` (`ask.ts`). There is one at a time, and the phone's back button
 * closes it.
 *
 * What an app itself lays over the page is a `<Dialog>` or an HTML `<dialog>` (`modal.ts`).
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { flushPage, removeOnceEmptied } from '../../lynx/tree/flush';
import { listen, silence } from '../../lynx/tree/listeners';

/** Lynx's word for "take the event here, on its way up": what is around the element does not get it too. */
const BUBBLE_CATCH = 4;

/**
 * Have a layer over the page take every touch on it. Android gives a finger to what is under a view that has no
 * use for it, so the page scrolled behind an open dialog.
 */
export function keepTouches(layer: ElementRef): void {
  __SetAttribute(layer, 'native-interaction-enabled', true);
}

/** Whether a press was on `element` itself, and not on something in it. */
export function isPressOn(element: ElementRef, event: ElementEvent): boolean {
  return (event.target as { readonly uid?: number } | undefined)?.uid === __GetElementUniqueID(element);
}

/** Run `pressed` when the person presses `element`, and nothing around it. */
export function onPress(element: ElementRef, pressed: (event: ElementEvent) => void): void {
  listen(element, 'tap', pressed, { bind_type: BUBBLE_CATCH });
}

/** Closes the layer that is open. */
let closeOpen: (() => void) | null = null;

/**
 * Open a layer with these classes over `page`, holding `content`. Pressing beside the content closes it, as `close`
 * and the back button do; `closed` hears of each of them.
 */
export function openLayer(
  { page, pageId, classes, content, closed = () => {} }: {
    readonly page: ElementRef;
    readonly pageId: number;
    readonly classes: string;
    readonly content: ElementRef;
    readonly closed?: () => void;
  },
): { close(): void } {
  closeOpen?.();
  const layer = __CreateView(pageId);
  __SetClasses(layer, classes);
  keepTouches(layer);

  const close = () => {
    // It may be asked to close twice, as by two quick presses.
    if (closeOpen !== close) {
      return;
    }
    closeOpen = null;
    silence(layer);
    removeOnceEmptied(page, layer);
    flushPage();
    closed();
  };
  closeOpen = close;
  onPress(layer, (event) => {
    if (isPressOn(layer, event)) {
      close();
    }
  });

  __AppendElement(layer, content);
  __AppendElement(page, layer);
  return { close };
}

/** Close the layer that is open, for the phone's back button. False when none is. */
export function closeLayer(): boolean {
  const close = closeOpen;
  close?.();
  return close !== null;
}
