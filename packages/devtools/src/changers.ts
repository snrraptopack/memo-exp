/**
 * What can change a part of the page (`wiki/devtools.md`): the controls on the page whose listeners write the state the
 * part reads, or what that state is made from (`relations.ts`). Read from the compiler's notes only: no code of the app
 * runs to find them.
 */
import { markHandle } from '@auwla/runtime';
import { relationsOf } from './relations';
import type { ServerEvent } from './server';
import { settings } from './settings';
import { elementOf, fileName, named } from './sites';

export interface Changer {
  /** The control a person would use. */
  readonly element: Element;
  /** The event it listens to: `click`, `submit`, `input`. */
  readonly event: string;
  /** `<button> "Increment 10"`. */
  readonly label: string;
  /** The state it changes that the part reads, or derives what it reads from. */
  readonly changes: readonly string[];
  /** Where its listener is written: `src/App.auwla:20`. */
  readonly place: string;
  /** How many more controls have this same listener: those of the other rows of a list. */
  readonly others: number;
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

export interface Selection {
  readonly changers: readonly Changer[];
  readonly serverReads: readonly ServerRead[];
}

const NOTHING: Selection = markHandle({ changers: [], serverReads: [] });

/** How many elements are around both: the more, the nearer they are to each other. */
function nearness(element: Element, other: Element): number {
  let shared: Element | null = element;
  while (shared !== null && !shared.contains(other)) shared = shared.parentElement;
  let depth = 0;
  for (; shared !== null; shared = shared.parentElement) depth++;
  return depth;
}

/** Controls and server reads for a selection. Looks at the whole page: ask when it updated, not when it was scrolled. */
export function selectionFor(element: Element | null, traffic: readonly ServerEvent[] = []): Selection {
  if (element === null) return NOTHING;

  const { inspector, document } = settings;
  const { listeners, sources } = relationsOf(inspector.sitesWithin(element), () => inspector.sitesUnder(document.body));
  const live = sources.length > 0 ? liveKeys(traffic) : new Map<string, string[]>();
  const serverReads: ServerRead[] = sources.map((name) => ({ name, live: live.get(name) ?? [] }));
  const updated = serverReads.length > 0 ? updatedKeys(traffic) : new Map<string, Set<string>>();

  /** The controls with the same listener, as in the rows of a list: the nearest to the part, and how many there are. */
  interface Found { note: (typeof listeners)[number]['note']; control: Element; near: number; readonly changes: Set<string>; readonly controls: Set<Element> }
  const found = new Map<string, Found>();
  for (const { note, writes } of listeners) {
    const changes = [...writes];
    // Through the server: the call updates a key a read the part shows is live for.
    for (const call of note.calls) {
      for (const read of serverReads) {
        if (read.live.some((key) => updated.get(call)?.has(key) === true)) changes.push(`${read.name} (${call} on the server)`);
      }
    }
    const control = elementOf(note);
    if (changes.length === 0 || control === null) continue;

    const key = `${note.name} ${note.place} ${note.code}`;
    const near = nearness(element, control);
    const same = found.get(key);
    if (same === undefined) {
      found.set(key, { note, control, near, changes: new Set(changes), controls: new Set([control]) });
      continue;
    }
    same.controls.add(control);
    for (const change of changes) same.changes.add(change);
    if (near > same.near) Object.assign(same, { note, control, near });
  }

  const changers = [...found.values()].map(({ note, control, changes, controls }): Changer => markHandle({
    element: control, event: note.name, label: named(control), changes: [...changes], place: fileName(note.place),
    others: controls.size - 1, doable: DOABLE.has(note.name),
  }));
  return markHandle({ changers, serverReads });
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

/** The keys each called function updated, as seen so far. */
function updatedKeys(traffic: readonly ServerEvent[]): Map<string, Set<string>> {
  const updated = new Map<string, Set<string>>();
  for (const event of traffic) {
    if (event.type !== 'call' || event.updates.length === 0) continue;
    const keys = updated.get(event.name) ?? new Set<string>();
    for (const key of event.updates) keys.add(key);
    updated.set(event.name, keys);
  }
  return updated;
}

/** Use a control as a person would: click it, double-click it, submit it, or put the cursor in it. */
export function act(changer: Changer): void {
  const view = settings.document.defaultView!;
  const element = changer.element as HTMLElement;
  if (changer.event === 'click') element.click();
  else if (changer.event === 'dblclick') element.dispatchEvent(new view.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  else if (changer.event === 'submit' && typeof (element as HTMLFormElement).requestSubmit === 'function') (element as HTMLFormElement).requestSubmit();
  else element.focus();
}
