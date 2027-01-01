/**
 * What each site of a component shows, noted on its node in a development build: the compiler
 * calls `noteSite` from a component's mount when it builds with `hot` (`compiler/src/core/emit/sites.ts`).
 * The devtools say from them what a part shows (`wiki/devtools.md`). A production build never calls it.
 */

import { markHandle } from './handles';

/** One site: what it writes (`text`, `attribute`, `property`, `event`, `conditional`), the name it writes, and its code. */
export interface SiteNote {
  readonly kind: string;
  readonly name: string;
  readonly code: string;
  /** What its code reads, by name (`form.pending`), with what each is (none for a listener). */
  readonly reads: readonly SiteRead[];
  /** For a listener: the state its code writes, by name (`count`), so the devtools can say what changes what. */
  readonly writes: readonly string[];
  /** For a listener: the imported functions its code calls (a server function: `addNote`). */
  readonly calls: readonly string[];
  /** Where its code is written, `./src/App.tsx:12`: in the file that has the markup, not that of a component it is handed to. */
  readonly place: string;
  /** The node it writes: the element, or the text or comment node marking its place. */
  readonly node: Node;
}

const notes = new WeakMap<Node, SiteNote[]>();

/** Symbol keys travel through host props without becoming DOM attributes. */
export const hostSiteNotes = Symbol('auwla:host-site-notes');

/**
 * A name a site reads: `count` is `state`; `double` is `derived` from `count`; `form.pending` is a
 * data `source`'s; a `prop`. The kind is empty where the compiler could not tell.
 */
export interface SiteRead {
  readonly name: string;
  readonly kind: string;
  readonly from: readonly string[];
}

/** As the compiler writes a read: `["double", "derived", "count"]`, or the name alone. */
type NotedRead = string | readonly string[];

function readOf(noted: NotedRead): SiteRead {
  if (typeof noted === 'string') return markHandle({ name: noted, kind: '', from: markHandle([]) });
  const [name = '', kind = '', ...from] = noted;
  return markHandle({ name, kind, from: markHandle(from) });
}

type HostNote = readonly [
  kind: string, name: string, code: string, reads?: readonly NotedRead[], writes?: readonly string[], calls?: readonly string[], place?: string,
];

/** Host programs reuse an element across values of the same tag, so replace its notes. */
export function updateHostSiteNotes(element: Element, anchor: Text, props: Record<PropertyKey, unknown>): void {
  notes.delete(element);
  notes.delete(anchor);

  const entries = props[hostSiteNotes] as readonly HostNote[] | undefined;
  if (entries === undefined) {
    return;
  }

  for (const [kind, name, code, reads = [], writes = [], calls = [], place = ''] of entries) {
    const node = kind === 'text' ? anchor : element;
    let own = notes.get(node);
    if (own === undefined) {
      own = markHandle([]);
      notes.set(node, own);
    }
    own.push(note({ node, kind, name, code, reads: reads.map(readOf), writes, calls, place }));
  }
}

export function noteSite(
  node: Node, kind: string, name: string, code: string,
  reads: readonly NotedRead[] = [], writes: readonly string[] = [], calls: readonly string[] = [], place = '',
): void {
  let list = notes.get(node);
  if (list === undefined) notes.set(node, list = markHandle([]));
  // A node mounted again keeps one note per thing it writes.
  if (list.some((note) => note.kind === kind && note.name === name)) return;
  list.push(note({ kind, name, code, reads: reads.map(readOf), writes, calls, place, node }));
}

/** One thing a mounted component holds: a state, a derived value, or what a data source gave it. */
export interface StateNote {
  readonly name: string;
  /** `state`, `derived` or `source`. */
  readonly kind: string;
  /** The line it is declared on, in the file as its author wrote it. */
  readonly line: number;
  /** Its value now: only looks at the variable, and runs no code of the app. */
  readonly read: () => unknown;
  /** What a derived value is computed from, and the function that a data source calls. */
  readonly from: readonly string[];
}

type NotedState = readonly [name: string, kind: string, line: number, read: () => unknown, from: readonly string[]];

/** What each mounted component holds, by its id. The hot runtime forgets a component's when it leaves. */
const states = new Map<string, readonly StateNote[]>();

/** Called by a component as it mounts, in a development build, for the devtools. */
export function noteStates(id: string, noted: readonly NotedState[]): void {
  states.set(id, markHandle(noted.map(([name, kind, line, read, from]) => markHandle({ name, kind, line, read, from: markHandle(from) }))));
}

export function statesOf(id: string): readonly StateNote[] {
  return states.get(id) ?? [];
}

export function forgetStates(id: string): void {
  states.delete(id);
}

/**
 * A note is the framework's development record, made once and never changed, and so are its
 * lists: a handle (`handles.ts`), which no mutation walk follows. The devtools read every note on
 * the page, and in a program with foreign code each one came back from the runtime as something
 * foreign code could change: every boundary of the app's code compared thousands of them, and the
 * page slowed down while the devtools were on (2026-12-06).
 */
function note(value: { -readonly [K in keyof SiteNote]: SiteNote[K] }): SiteNote {
  markHandle(value.reads as SiteRead[]);
  markHandle(value.writes as string[]);
  markHandle(value.calls as string[]);
  return markHandle(value);
}

/** The sites noted on `node` itself. */
export function notesOf(node: Node): readonly SiteNote[] {
  return notes.get(node) ?? [];
}

/**
 * A state binding of component `id` changed (an assignment, an edit of its data, or a derived value
 * computed again): a development build calls this from each version update
 * (`compiler/src/core/emit/dom.ts`, `noteStateChanges`). The devtools record it while recording.
 */
let writeListener: ((id: string, name: string) => void) | null = null;

export function noteWrite(id: string, name: string): void {
  if (writeListener !== null) writeListener(id, name);
}

/** Listen to `noteWrite`; one listener at a time (`hot.ts`, `onWrite`). Returns a function that stops. */
export function listenWrites(listener: (id: string, name: string) => void): () => void {
  writeListener = listener;
  return () => {
    if (writeListener === listener) writeListener = null;
  };
}
