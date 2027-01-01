/**
 * A holder for what a program shows through a value slot, for programs that are not compiled: an
 * opaque component (`components.ts`) and a data presentation (`@auwla/data`, `source-presentation.ts`).
 *
 * In a browser it is a fragment holding the slot's text, and the program's nodes are the fragment's
 * children once the slot has written. On a server it is a view of that text holding the slot as a
 * region (`viewContent`), which takes the fragment's and the text's numbers in the same order.
 */
import { rootNodes } from './jsx-dom';
import { getActiveEnvironment } from './kernel';
import { createValueSlot, type RenderOwner, type ValueSlot } from './render-value';
import { rendersViews } from './view';
import { serverViews } from './view-bridge';

/** A tuple its callers take apart, so a browser's bundle carries no member names for it. */
export type ContentHolder = readonly [
  /** The slot for what the holder shows. */
  content: ValueSlot,
  /** The program's nodes: read after the slot wrote, as a browser's are the fragment's children. */
  nodes: () => Node[],
];

export function createContentHolder(owner: RenderOwner): ContentHolder {
  if (rendersViews()) {
    const { node, content } = serverViews().content(owner);
    return [content, () => [node]];
  }
  const document = getActiveEnvironment().document;
  const fragment = document.createDocumentFragment();
  const anchor = document.createTextNode('');
  fragment.appendChild(anchor);
  return [createValueSlot(anchor, owner), () => rootNodes(fragment)];
}
