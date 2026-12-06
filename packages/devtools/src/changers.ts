/**
 * What can change a part of the page (`wiki4/plan.md`, slice 6): the controls on the page whose
 * listeners write the state the part reads, or what that state is derived from. The compiler notes,
 * with each listener, the state its code writes (`SiteNote.writes`). Read from the notes only: no
 * code of the app runs to find them.
 */
import type { SiteRead } from '@auwla/runtime/hot';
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

/** The controls that can change what `element` and the parts inside it show. `frame`: read again. */
export function changersOf(element: Element | null, _frame: number): Changer[] {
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
  const changers: Changer[] = [];
  for (const note of page) {
    if (note.kind !== 'event') continue;
    const changes = note.writes.filter((name) => wanted.has(name));
    const control = elementOf(note);
    if (changes.length === 0 || control === null) continue;
    const same = changers.find((other) => other.element === control && other.event === note.name);
    if (same !== undefined) continue;
    changers.push({ element: control, event: note.name, label: named(control), changes, doable: DOABLE.has(note.name) });
  }
  return changers;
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
