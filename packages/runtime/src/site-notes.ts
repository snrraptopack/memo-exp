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
  /** What its code reads, by name: `form.pending`, `todo.text` (none for a listener). */
  readonly reads: readonly string[];
  /** The node it writes: the element, or the text or comment node marking its place. */
  readonly node: Node;
}

const notes = new WeakMap<Node, SiteNote[]>();

/** Symbol keys travel through host props without becoming DOM attributes. */
export const hostSiteNotes = Symbol('auwla:host-site-notes');

type HostNote = readonly [kind: string, name: string, code: string, reads?: readonly string[]];

/** Host programs reuse an element across values of the same tag, so replace its notes. */
export function updateHostSiteNotes(element: Element, anchor: Text, props: Record<PropertyKey, unknown>): void {
  notes.delete(element);
  notes.delete(anchor);

  const entries = props[hostSiteNotes] as readonly HostNote[] | undefined;
  if (entries === undefined) {
    return;
  }

  for (const [kind, name, code, reads = []] of entries) {
    const node = kind === 'text' ? anchor : element;
    let own = notes.get(node);
    if (own === undefined) {
      own = [];
      notes.set(node, own);
    }
    own.push({ node, kind, name, code, reads });
  }
}

export function noteSite(node: Node, kind: string, name: string, code: string, reads: readonly string[] = []): void {
  let list = notes.get(node);
  if (list === undefined) notes.set(node, list = []);
  // A node mounted again keeps one note per thing it writes.
  if (list.some((note) => note.kind === kind && note.name === name)) return;
  list.push({ kind, name, code, reads, node });
}

/** The sites noted on `node` itself. */
export function notesOf(node: Node): readonly SiteNote[] {
  return notes.get(node) ?? [];
}
