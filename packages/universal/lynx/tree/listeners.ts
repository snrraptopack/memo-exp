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
import { hearLate, leaveLate } from './late-layouts';

type ListenerOptions = Parameters<typeof __AddEventListener>[3];

/** One listener on an element. */
export interface Listening {
  readonly name: string;
  readonly listener: (event: ElementEvent) => void;
  readonly options: ListenerOptions;
  /** What Lynx was given for it. */
  readonly given: (event: ElementEvent) => void;
}

/** The listeners of each element that may be heard. */
const listening = new WeakMap<ElementRef, Listening[]>();

/** What was told to hear no more while its element was away. It does not come back with the element (`listenAgain`). */
const droppedAway = new WeakMap<ElementRef, Set<Listening['listener']>>();

/** Have `listener` hear of Lynx's event `name` on `element`. */
export function listen(element: ElementRef, name: string, listener: (event: ElementEvent) => void, options: ListenerOptions = {}): void {
  const given = name === 'layoutchange' ? hearLate(element, listener) : listener;
  __AddEventListener(element, name, given, options);
  const all = listening.get(element);
  if (all === undefined) {
    listening.set(element, [{ name, listener, options, given }]);
  } else {
    all.push({ name, listener, options, given });
  }
}

/** Take what stands for a listener off its element. */
function drop(element: ElementRef, { name, listener, options, given }: Listening): void {
  leaveLate(element, listener);
  if (!isDestroyed()) {
    __RemoveEventListener(element, name, given, options);
  }
}

/** Have it hear no more. */
export function unlisten(element: ElementRef, name: string, listener: (event: ElementEvent) => void): void {
  const all = listening.get(element) ?? [];
  const index = all.findIndex((one) => one.name === name && one.listener === listener);
  if (index !== -1) {
    drop(element, all.splice(index, 1)[0]!);
  } else {
    droppedAway.get(element)?.add(listener);
  }
}

const NO_LISTENERS: readonly Listening[] = [];

/** Take every listener off `element`, and give them. */
export function silence(element: ElementRef): readonly Listening[] {
  const all = listening.get(element);
  if (all === undefined) {
    return NO_LISTENERS;
  }
  listening.delete(element);
  droppedAway.set(element, new Set());
  for (let i = 0; i < all.length; i++) {
    drop(element, all[i]!);
  }
  return all;
}

/** Put listeners back that `silence` gave. */
export function listenAgain(element: ElementRef, all: readonly Listening[]): void {
  const dropped = droppedAway.get(element);
  droppedAway.delete(element);
  for (const { name, listener, options } of all) {
    if (dropped?.has(listener) !== true) {
      listen(element, name, listener, options);
    }
  }
}
