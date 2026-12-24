/** The page everything is shown on, for the parts that lay something over it themselves. */
import type { ElementRef } from '@lynx-js/type-element-api';
import type { NativeNode } from './native-tree';

let attached: NativeNode | undefined;

/** What waits for the page: an app may set a theme on `<html>` before there is one (`document.ts`). */
const waiting = new Set<() => void>();

/** The page is there (`NativeNode.page`). */
export function attachPage(page: NativeNode): void {
  attached = page;
  waiting.forEach((call) => call());
}

/** Run `call` each time the page is there anew. */
export function onPage(call: () => void): void {
  waiting.add(call);
}

export function attachedPage(): NativeNode | undefined {
  return attached;
}

/** The page's Lynx element and its id. */
export function nativePage(): { readonly element: ElementRef; readonly pageId: number } {
  const element = attached?.element;
  if (element === undefined) {
    throw new Error('auwla: the page is not there yet.');
  }
  return { element, pageId: __GetElementUniqueID(element) };
}
