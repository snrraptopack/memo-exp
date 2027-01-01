/**
 * What the devtools say of a part of the page: its component, what that holds, what the part shows, what it listens to
 * (`wiki/devtools.md`). Read anew when the page updates, never by running the app's code.
 */
import { markHandle } from '@auwla/runtime';
import type { InspectedComponent, SiteNote } from '@auwla/runtime/hot';
import { heldBy, type HeldRow } from './held';
import { settings } from './settings';
import { current, elementOf, fileName, named, placeIn, quoted, where } from './sites';
import { copyOf, inFull, inShort, type Copy } from './values';

/** A value under its name, in one line and whole. */
export interface Row {
  readonly name: string;
  readonly value: Copy;
  readonly short: string;
  readonly full: string;
}

/** The component that made a part. */
export interface Part {
  readonly name: string;
  /** `src/App.tsx:12`, or the file alone when the line is not known. */
  readonly place: string;
  /** The components it is in, from the root down. */
  readonly around: readonly { readonly name: string; readonly place: string }[];
  readonly props: readonly Row[];
  /** Its state, derived values and data sources. */
  readonly holds: readonly HeldRow[];
  /** Its root nodes. */
  readonly nodes: readonly Node[];
}

/** The component that made `element`, as it is now. */
export function partAt(element: Element | null): Part | null {
  const component = element === null ? null : settings.inspector.componentAt(element);
  if (component === null) return null;
  return markHandle({
    name: component.name,
    nodes: component.nodes,
    place: placeIn(component.file, component.line),
    around: componentsAround(component),
    props: rowsOf(component.props),
    holds: heldBy(component.id),
  });
}

/** Each own field of a component's props, but those of the compiler's own, such as `$slot_default`. */
function rowsOf(props: unknown): Row[] {
  const copy = copyOf(props);
  if (copy === null || typeof copy !== 'object' || copy.type !== 'fields') return [];
  return [...copy.fields]
    .filter(([name]) => !name.startsWith('$'))
    .map(([name, value]) => markHandle({ name, value, short: inShort(value), full: inFull(value) }));
}

const MOST_AROUND = 12;

function componentsAround(component: InspectedComponent): Part['around'] {
  const { inspector } = settings;
  const parentOf = ({ parent }: InspectedComponent) => parent === null ? null : inspector.inspectComponent(parent);

  const around: { readonly name: string; readonly place: string }[] = [];
  for (let at = parentOf(component); at !== null && around.length < MOST_AROUND; at = parentOf(at)) {
    around.unshift({ name: at.name, place: placeIn(at.file, at.line) });
  }
  return around;
}

/** A place on the page that shows what was read: `text of <p>`, what is there now, and where its code is written. */
export interface Target { readonly where: string; readonly now: string; readonly code: string; readonly place: string }
export interface Read { readonly name: string; readonly kind: string; readonly from: readonly string[]; readonly targets: Target[] }
export interface Listen { readonly on: string; readonly events: string[]; readonly place: string }

/** What a part shows and listens to. */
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
    const target = { where: where(note), now: current(note), code: note.code, place: fileName(note.place) };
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
    if (entry === undefined) listens.set(element, entry = { on: named(element), events: [], place: fileName(note.place) });
    if (!entry.events.includes(note.name)) entry.events.push(note.name);
  }
  return [...listens.values()];
}

/** Attributes that only the framework needs, which nobody wrote. */
const OWN_ATTRIBUTE = /^data-aw-/;

const LONGEST_HTML_TEXT = 120;

/** The element as it is on the page, without what is inside it: `<h2 class="title">Start here</h2>`. */
export function htmlOf(element: Element): string {
  const attributes = [...element.attributes]
    .filter(({ name }) => !OWN_ATTRIBUTE.test(name))
    .map(({ name, value }) => value === '' ? ` ${name}` : ` ${name}=${quoted(value, 100)}`);
  const inside = element.children.length > 0 ? '…' : (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const text = inside.length > LONGEST_HTML_TEXT ? `${inside.slice(0, LONGEST_HTML_TEXT - 1)}…` : inside;
  return `<${element.localName}${attributes.join('')}>${text}</${element.localName}>`;
}

/** How it looks: what a request such as "make it bigger" starts from. */
export function looksOf(element: Element): { readonly name: string; readonly value: string }[] {
  const view = settings.document.defaultView!;
  const box = element.getBoundingClientRect();
  const style = view.getComputedStyle(element);
  const px = (value: string) => value.replace(/(\.\d)\d+px/g, '$1px');
  const isSet = (value: string) => value !== '' && value !== 'none' && value !== 'normal' && !/^(0px ?)+$/.test(value) && value !== 'rgba(0, 0, 0, 0)';
  const looks = [
    { name: 'size', value: `${Math.round(box.width)} × ${Math.round(box.height)}` },
    { name: 'font', value: style.fontSize === '' ? '' : `${px(style.fontSize)} / ${px(style.lineHeight)}, ${style.fontWeight}, ${style.fontFamily.split(',')[0]!.trim()}` },
    { name: 'color', value: style.color },
    { name: 'background', value: style.backgroundColor },
    { name: 'padding', value: px(style.padding) },
    { name: 'margin', value: px(style.margin) },
    { name: 'gap', value: px(style.gap) },
    { name: 'display', value: style.display },
  ];
  return looks.filter(({ value }) => isSet(value));
}
