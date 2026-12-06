/**
 * What each site of a component shows, noted on its node in a development build: the compiler
 * calls `noteSite` from a component's mount when it builds with `hot` (`compiler/src/core/emit/sites.ts`).
 * The devtools list them as "What this part reads" (`wiki4/`). A production build never calls it.
 */

/** One site: what it writes (`text`, `attribute`, `property`, `event`, `conditional`), the name it writes, and its code. */
export interface SiteNote {
  readonly kind: string;
  readonly name: string;
  readonly code: string;
  /** The node it writes: the element, or the text or comment node marking its place. */
  readonly node: Node;
}

const notes = new WeakMap<Node, SiteNote[]>();

export function noteSite(node: Node, kind: string, name: string, code: string): void {
  let list = notes.get(node);
  if (list === undefined) notes.set(node, list = []);
  // A node mounted again keeps one note per thing it writes.
  if (list.some((note) => note.kind === kind && note.name === name)) return;
  list.push({ kind, name, code, node });
}

/** The sites noted on `node` itself. */
export function notesOf(node: Node): readonly SiteNote[] {
  return notes.get(node) ?? [];
}
