import type { ElementRef } from '@lynx-js/type-element-api';
import type { NativeNode } from './native-tree';

/**
 * Every native element by its Lynx unique id, so an event can name the element it happened on
 * (`event.target`). Held weakly where the engine has `WeakRef`, so a node the app dropped can go.
 * Where it has none, an event's target is the nearest element listening for it.
 */
const nodesById = typeof WeakRef === 'function' ? new Map<number, WeakRef<NativeNode>>() : null;

/** Know `node` by its Lynx element, which is new. */
export function noteElement(node: NativeNode, element: ElementRef): void {
  nodesById?.set(__GetElementUniqueID(element), new WeakRef(node));
}

/** The node with Lynx unique id `id`, if it is still known. */
export function nodeWithId(id: unknown): NativeNode | undefined {
  return typeof id === 'number' ? nodesById?.get(id)?.deref() : undefined;
}
