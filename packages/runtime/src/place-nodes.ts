/** Puts what was just made in the page, or leaves it there when a server had already put it in its place. */
import { getActiveEnvironment } from './kernel';

/** Whether `nodes` follow each other in the page, from `from` to `to`. */
function followEachOther(nodes: readonly Node[], from: number, to: number): boolean {
  for (let index = from; index < to; index++) {
    if (nodes[index]!.nextSibling !== nodes[index + 1]!) return false;
  }
  return true;
}

/**
 * Inserts `nodes` before the anchor `before`. While a server's page is taken over they may be there already:
 * right before it, or after it and the anchors beside it, where `adoption.ts` leaves them. Then they stay, since a
 * node that leaves the page is laid out and painted again, and the anchors move past them instead.
 */
export function placeNodes(parent: Node, nodes: readonly Node[], before: Node): void {
  const first = nodes[0];
  if (first === undefined) return;
  if (first.parentNode === parent && followEachOther(nodes, 0, nodes.length - 1)) {
    const last = nodes[nodes.length - 1]!;
    if (last.nextSibling === before) return;
    const anchors: Node[] = [];
    let node: Node | null = before;
    for (; node !== null && node !== first && node.nodeType !== 1; node = node.nextSibling) anchors.push(node);
    if (node === first) {
      const after = last.nextSibling;
      for (const anchor of anchors) parent.insertBefore(anchor, after);
      return;
    }
  }
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    if (node.parentNode !== null) getActiveEnvironment().creations?.beforeDetach?.(node);
    parent.insertBefore(node, before);
  }
}
