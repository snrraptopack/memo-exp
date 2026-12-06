/**
 * What can change a part of the page (`wiki4/plan.md`, slice 6): the controls on the page whose
 * listeners write the state the part reads, or what that state is derived from. The compiler notes,
 * with each listener, the state its code writes (`SiteNote.writes`). Read from the notes only: no
 * code of the app runs to find them.
 */
import type { SiteRead } from '@auwla/runtime/hot';
import type { ServerEvent } from './server';
import { settings } from './settings';
import { elementOf, named } from './sites';

export interface Changer {
  /** The control a person would use. */
  readonly element: Element;
  /** The event it listens to: `click`, `submit`, `input`. */
  readonly event: string;
  /** `<button> "Increment 10"`. */
  readonly label: string;
  /** The state it changes that the part reads, or derives what it reads from. */
  readonly changes: readonly string[];
  /** Whether "Do it for me" can fire it: a click, a double click or a submit, not typing. */
  readonly doable: boolean;
}

const DOABLE = new Set(['click', 'dblclick', 'submit']);

/** A read from the server the part shows: `getNotes`, and whether it gets live updates. */
export interface ServerRead {
  readonly name: string;
  /** The keys the server sent it updates for, as seen so far (`notes`). */
  readonly live: readonly string[];
}

/**
 * The controls that can change what `element` and the parts inside it show. `frame`: read again.
 * A control that calls a server function counts once the devtools saw that function update a key
 * a live read the part shows gets updates for (`traffic`: what the Server tab lists).
 */
export function changersOf(element: Element | null, _frame: number, traffic: readonly ServerEvent[] = []): Changer[] {
  if (element === null) return [];
  const page = settings.inspector.sitesUnder(settings.document.body);
  const kinds = new Map<string, SiteRead>();
  for (const note of page) for (const read of note.reads) if (read.kind !== '') kinds.set(read.name.split('.')[0]!, read);
  // The names it reads, and what each derived one is computed from, all the way down.
  const wanted = new Set<string>();
  const want = (name: string): void => {
    const root = name.split('.')[0]!;
    if (wanted.has(root)) return;
    wanted.add(root);
    for (const from of kinds.get(root)?.from ?? []) want(from);
  };
  for (const note of settings.inspector.sitesWithin(element)) {
    if (note.kind !== 'event') for (const read of note.reads) want(read.name);
  }
  const live = liveKeys(traffic);
  const updated = new Map<string, Set<string>>();
  for (const event of traffic) {
    if (event.type === 'call' && event.updates.length > 0) for (const key of event.updates) {
      updated.set(event.name, (updated.get(event.name) ?? new Set()).add(key));
    }
  }
  const reads = serverReadsOf(wanted, kinds, live);
  const changers: Changer[] = [];
  for (const note of page) {
    if (note.kind !== 'event') continue;
    const changes = note.writes.filter((name) => wanted.has(name));
    // Through the server: the call updates a key a read the part shows is live for.
    for (const call of note.calls) {
      for (const read of reads) {
        if (read.live.some((key) => updated.get(call)?.has(key) === true)) changes.push(`${read.name} (${call} on the server)`);
      }
    }
    const control = elementOf(note);
    if (changes.length === 0 || control === null) continue;
    const same = changers.find((other) => other.element === control && other.event === note.name);
    if (same !== undefined) continue;
    changers.push({ element: control, event: note.name, label: named(control), changes, doable: DOABLE.has(note.name) });
  }
  return changers;
}

/** The reads from the server what `element` shows comes from (`const notes = getNotes()`). */
export function serverReadsOf(wanted: ReadonlySet<string>, kinds: ReadonlyMap<string, SiteRead>, live: ReadonlyMap<string, readonly string[]>): ServerRead[] {
  const reads: ServerRead[] = [];
  for (const name of wanted) {
    const kind = kinds.get(name);
    const source = kind?.kind === 'source' ? kind.from[0] : undefined;
    // `$forms` is the page's own form, not a read.
    if (source === undefined || source === '$forms' || reads.some((read) => read.name === source)) continue;
    reads.push({ name: source, live: live.get(source) ?? [] });
  }
  return reads;
}

/** The keys each read got live updates for, as seen so far. */
function liveKeys(traffic: readonly ServerEvent[]): Map<string, string[]> {
  const live = new Map<string, string[]>();
  for (const event of traffic) {
    if (event.type !== 'live') continue;
    const keys = live.get(event.name) ?? [];
    if (!keys.includes(event.key)) keys.push(event.key);
    live.set(event.name, keys);
  }
  return live;
}

/** What the part shows that comes from the server. */
export function serverReadsFor(element: Element | null, _frame: number, traffic: readonly ServerEvent[] = []): ServerRead[] {
  if (element === null) return [];
  const page = settings.inspector.sitesUnder(settings.document.body);
  const kinds = new Map<string, SiteRead>();
  for (const note of page) for (const read of note.reads) if (read.kind !== '') kinds.set(read.name.split('.')[0]!, read);
  const wanted = new Set<string>();
  const want = (name: string): void => {
    const root = name.split('.')[0]!;
    if (wanted.has(root)) return;
    wanted.add(root);
    for (const from of kinds.get(root)?.from ?? []) want(from);
  };
  for (const note of settings.inspector.sitesWithin(element)) if (note.kind !== 'event') for (const read of note.reads) want(read.name);
  return serverReadsOf(wanted, kinds, liveKeys(traffic));
}

/** Use a control as a person would: click it, double-click it, submit it, or put the cursor in it. */
export function act(changer: { readonly element: Element; readonly event: string }): void {
  const view = settings.document.defaultView!;
  const element = changer.element as HTMLElement;
  if (changer.event === 'click') element.click();
  else if (changer.event === 'dblclick') element.dispatchEvent(new view.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  else if (changer.event === 'submit' && typeof (element as HTMLFormElement).requestSubmit === 'function') (element as HTMLFormElement).requestSubmit();
  else element.focus();
}

/** Whether `act` can do it for the person: a click, a double click or a submit, not typing. */
export function doable(event: string): boolean {
  return DOABLE.has(event);
}
