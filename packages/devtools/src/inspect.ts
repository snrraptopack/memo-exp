/**
 * What the Inspect panel says of a part of the page: its component, what it reads, what it listens to
 * (`wiki/devtools.md`). Read anew when the page updates, never by running the app's code.
 */
import { markHandle } from '@auwla/runtime';
import type { InspectedComponent, SiteNote } from '@auwla/runtime/hot';
import { fields } from './describe';
import { settings } from './settings';
import { current, elementOf, named, where } from './sites';

/** The component that made a part. */
export interface Part {
  readonly name: string;
  /** `./src/App.tsx:12`, or the file alone when the line is not known. */
  readonly location: string;
  readonly file: string;
  readonly line: number | null;
  /** The names from the root component down to this one. */
  readonly names: readonly string[];
  readonly props: readonly { readonly name: string; readonly text: string }[];
  /** Its root nodes. */
  readonly nodes: readonly Node[];
}

/** The component that made `element`, as it is now. */
export function partAt(element: Element | null): Part | null {
  const component = element === null ? null : settings.inspector.componentAt(element);
  if (component === null) return null;
  const { name, file, line, nodes } = component;
  return markHandle({
    name, file, line, nodes,
    location: line === null ? file : `${file}:${line}`,
    names: lineage(component),
    props: fields(component.props),
  });
}

function lineage(component: InspectedComponent): string[] {
  const names: string[] = [];
  for (let current: InspectedComponent | null = component; current !== null && names.length < 12;) {
    names.unshift(current.name);
    current = current.parent === null ? null : settings.inspector.inspectComponent(current.parent);
  }
  return names;
}

interface Target { readonly where: string; readonly now: string; readonly code: string }
interface Read { readonly name: string; readonly kind: string; readonly from: readonly string[]; readonly targets: Target[] }
interface Listen { readonly on: string; readonly events: string[] }

/** What a part reads and listens to. */
export interface Notes {
  readonly reads: readonly Read[];
  readonly listens: readonly Listen[];
}

export function notesWithin(element: Element): Notes {
  const notes = settings.inspector.sitesWithin(element);
  return markHandle({ reads: readsIn(notes), listens: listensIn(notes) });
}

/**
 * The state the sites read, one row per name (`count`, `form.pending`), each with where it shows
 * and what is there now. A site whose reads were not noted is listed by its code.
 */
function readsIn(notes: readonly SiteNote[]): Read[] {
  const byName = new Map<string, Read>();
  for (const note of notes) {
    if (note.kind === 'event') continue;
    const target = { where: where(note), now: current(note), code: note.code };
    for (const read of note.reads.length === 0 ? [{ name: note.code, kind: '', from: [] }] : note.reads) {
      let entry = byName.get(read.name);
      if (entry === undefined) byName.set(read.name, entry = { name: read.name, kind: read.kind, from: read.from, targets: [] });
      if (!entry.targets.some((other) => other.where === target.where && other.code === target.code)) entry.targets.push(target);
    }
  }
  return [...byName.values()];
}

/** The elements that listen, each with the events it listens to (not the code a listener runs). */
function listensIn(notes: readonly SiteNote[]): Listen[] {
  const listens = new Map<Element | null, Listen>();
  for (const note of notes) {
    if (note.kind !== 'event') continue;
    const element = elementOf(note);
    let entry = listens.get(element);
    if (entry === undefined) listens.set(element, entry = { on: named(element), events: [] });
    if (!entry.events.includes(note.name)) entry.events.push(note.name);
  }
  return [...listens.values()];
}
