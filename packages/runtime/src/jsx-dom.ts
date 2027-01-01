/**
 * jsx-dom.ts - DOM structure helpers required by compiled JSX.
 *
 * DocumentFragment nodes disappear into their parent when inserted. Keyed
 * reconciliation snapshots their children beforehand so removal and movement
 * retain the same multi-node ownership semantics as a single element root.
 */
import { inPlace } from './place-nodes';

/**
 * The nodes of a root, for who places them: itself, or what a fragment holds or, while a server's page is taken over,
 * stands for. The fragment stands for them no longer, so who only looks at them asks `lookAtNodes` (`hot.ts`).
 */
export function rootNodes(root: Node): Node[] {
  if (root.nodeType !== 11 /* DOCUMENT_FRAGMENT */) return [root];
  return Array.from(inPlace === null ? root.childNodes : inPlace.expand([root]));
}
