/**
 * What can change a part of the page (`wiki/devtools.md`): the controls on the page whose
 * listeners write the state the part reads, or what that state is derived from. The compiler notes,
 * with each listener, the state its code writes (`SiteNote.writes`). Read from the notes only: no
 * code of the app runs to find them.
 */
import { markHandle } from '@auwla/runtime';
import { siteRelations } from '@auwla/runtime/hot';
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

export interface Selection {
  readonly changers: readonly Changer[];
  readonly serverReads: readonly ServerRead[];
}

const NOTHING: Selection = markHandle({ changers: [], serverReads: [] });

/** Controls and server reads for a selection. Looks at the whole page: ask when it updated, not when it was scrolled. */
export function selectionFor(element: Element | null, traffic: readonly ServerEvent[] = []): Selection {
  if (element === null) {
    return NOTHING;
  }

  const { inspector, document } = settings;
  const { listeners, sources } = siteRelations(inspector.sitesWithin(element), () => inspector.sitesUnder(document.body));
  const live = sources.length > 0 ? liveKeys(traffic) : new Map<string, string[]>();
  const serverReads: ServerRead[] = sources.map((name) => ({ name, live: live.get(name) ?? [] }));
  const updated = new Map<string, Set<string>>();
  if (serverReads.length > 0) {
    for (const event of traffic) {
      if (event.type === 'call' && event.updates.length > 0) {
        const keys = updated.get(event.name) ?? new Set<string>();
        for (const key of event.updates) {
          keys.add(key);
        }
        updated.set(event.name, keys);
      }
    }
  }

  const changers: Changer[] = [];
  for (const { note, writes } of listeners) {
    const changes = [...writes];
    // Through the server: the call updates a key a read the part shows is live for.
    for (const call of note.calls) {
      for (const read of serverReads) {
        if (read.live.some((key) => updated.get(call)?.has(key) === true)) {
          changes.push(`${read.name} (${call} on the server)`);
        }
      }
    }
    const control = elementOf(note);
    if (changes.length === 0 || control === null) continue;
    const same = changers.find((other) => other.element === control && other.event === note.name);
    if (same !== undefined) continue;
    changers.push({ element: control, event: note.name, label: named(control), changes, doable: DOABLE.has(note.name) });
  }
  return markHandle({ changers: changers.map(markHandle), serverReads });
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

/** Use a control as a person would: click it, double-click it, submit it, or put the cursor in it. */
export function act(changer: Changer): void {
  const view = settings.document.defaultView!;
  const element = changer.element as HTMLElement;
  if (changer.event === 'click') element.click();
  else if (changer.event === 'dblclick') element.dispatchEvent(new view.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  else if (changer.event === 'submit' && typeof (element as HTMLFormElement).requestSubmit === 'function') (element as HTMLFormElement).requestSubmit();
  else element.focus();
}
