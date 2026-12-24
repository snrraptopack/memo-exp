/**
 * What listens on the Lynx elements.
 *
 * **An element that has left the page must have no listeners.** Lynx keeps each listener with its element, the
 * listener knows the node it is for, and the node holds the element. The engine that clears the page's memory does not
 * see Lynx's part of that circle, so it never cleared any of it: every page a person had been on stayed in memory
 * whole, and an app became slower with each one they opened.
 *
 * So every listener is added here. An element that leaves gives its listeners back (`silence`), to its node, and has
 * them again should it return (`NativeNode.putAway`, `takeBack`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';

type ListenerOptions = Parameters<typeof __AddEventListener>[3];

/** One listener on an element. */
export interface Listening {
  readonly name: string;
  readonly listener: (event: ElementEvent) => void;
  readonly options: ListenerOptions;
}

/** The listeners of each element that may be heard. */
const listening = new WeakMap<ElementRef, Listening[]>();

/** Have `listener` hear of Lynx's event `name` on `element`. */
export function listen(element: ElementRef, name: string, listener: (event: ElementEvent) => void, options: ListenerOptions = {}): void {
  __AddEventListener(element, name, listener, options);
  const all = listening.get(element);
  if (all === undefined) {
    listening.set(element, [{ name, listener, options }]);
  } else {
    all.push({ name, listener, options });
  }
}

/** Have it hear no more. */
export function unlisten(element: ElementRef, name: string, listener: (event: ElementEvent) => void): void {
  const all = listening.get(element) ?? [];
  const index = all.findIndex((one) => one.name === name && one.listener === listener);
  if (index !== -1) {
    const [{ options }] = all.splice(index, 1) as [Listening];
    if (!isDestroyed()) {
      __RemoveEventListener(element, name, listener, options);
    }
  }
}

/** Take every listener off `element`, and give them. */
export function silence(element: ElementRef): readonly Listening[] {
  const all = listening.get(element) ?? [];
  listening.delete(element);
  if (!isDestroyed()) {
    for (const { name, listener, options } of all) {
      __RemoveEventListener(element, name, listener, options);
    }
  }
  return all;
}

/** Put listeners back that `silence` gave. */
export function listenAgain(element: ElementRef, all: readonly Listening[]): void {
  for (const { name, listener, options } of all) {
    listen(element, name, listener, options);
  }
}
