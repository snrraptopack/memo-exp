/** Puts what was just made in its place, or leaves it there when a server had already put it in the page. */

/** What a server's page needs while the program takes it over (`in-place.ts`). */
export interface InPlace {
  /** `nodes` with each fragment replaced by what it holds or stands for. */
  expand(nodes: readonly Node[]): readonly Node[];
  /** What a fragment holds or stands for, for who only looks: it stands for them still. */
  look(fragment: Node): Node[];
  /** Brings the anchors to nodes that are in the page already. False when the nodes must be put in place. */
  place(parent: Node, nodes: readonly Node[], before: Node | null): boolean;
  /** Hears of a node that is taken out of its place. */
  beforeLeaving(node: Node): void;
}

/** Null unless a server's page is being taken over. */
export let inPlace: InPlace | null = null;

export function setInPlace(next: InPlace | null): InPlace | null {
  const previous = inPlace;
  inPlace = next;
  return previous;
}

/** Puts a compiled leaf component's `node` in place of its `anchor` (`compiler/src/core/emit/sites.ts`). */
export function placeLeaf(anchor: ChildNode, node: Node): void {
  if (inPlace === null) {
    anchor.replaceWith(node);
    return;
  }
  placeNodes(anchor.parentNode!, [node], anchor);
  anchor.remove();
}

/** Inserts `nodes` before the anchor `before`, or at the end of `parent`. */
export function placeNodes(parent: Node, nodes: readonly Node[], before: Node | null): void {
  if (inPlace !== null) {
    nodes = inPlace.expand(nodes);
    if (nodes.length === 0 || inPlace.place(parent, nodes, before)) return;
  }
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    if (inPlace !== null && node.parentNode !== null) inPlace.beforeLeaving(node);
    parent.insertBefore(node, before);
  }
}
