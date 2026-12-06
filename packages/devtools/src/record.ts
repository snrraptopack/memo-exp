/**
 * Recording turns (`wiki4/plan.md`, slice 5). A turn starts at an event the page listens to, or at
 * a change no event started (a server's answer, a timer), and ends when the page's update finishes.
 * It holds what started it, the state that changed, the components that ran again, and what the
 * page shows differently: every noted site is read before and after (`sites.ts`), so a property
 * such as an input's value counts too, which a DOM observer would miss. Never runs the app's code.
 */
import type { SiteNote } from '@auwla/runtime/hot';
import { settings } from './settings';
import { current, elementOf, named, where } from './sites';

/** What the page shows differently after a turn. */
export interface Change {
  readonly kind: 'changed' | 'added' | 'removed';
  /** The state the site reads, by name (`count`), or its code when not noted. */
  readonly reads: string;
  readonly where: string;
  readonly before: string;
  readonly after: string;
  /** The element to light up; `null` once it left the page. */
  readonly element: Element | null;
}

export interface Turn {
  readonly id: number;
  /** `click on <button> "Increment 10"`, or that no event started it. */
  readonly trigger: string;
  /** The listener's code, when an event started it. */
  readonly runs: string | null;
  /** From the event to the end of the update, in milliseconds; `null` without an event. */
  readonly ms: number | null;
  /** State that changed: `count` in `App`. */
  readonly changed: readonly { readonly name: string; readonly component: string }[];
  /** Components that ran again. */
  readonly reran: readonly string[];
  readonly changes: readonly Change[];
}

/** Events a page commonly listens to; a turn starts only where a listener for it is noted. */
const EVENTS = ['click', 'dblclick', 'input', 'change', 'submit', 'keydown', 'keyup', 'focusin', 'focusout', 'pointerdown'];

/** How long an event may wait for an update before its turn ends with nothing changed. */
const QUIET_MS = 300;

interface Pending {
  trigger: string;
  runs: string | null;
  started: number | null;
  changed: { name: string; component: string }[];
  reran: string[];
  quiet: ReturnType<typeof setTimeout> | null;
}

/** Start recording; `onTurn` receives each finished turn. Returns the way to stop. */
export function record(onTurn: (turn: Turn) => void): () => void {
  const document = settings.document;
  const inspector = settings.inspector;
  const now = () => document.defaultView?.performance.now() ?? Date.now();
  let turns = 0;
  let pending: Pending | null = null;
  let shown = read();

  /** What each noted site on the page shows now. */
  function read(): Map<SiteNote, { where: string; value: string }> {
    const values = new Map<SiteNote, { where: string; value: string }>();
    for (const note of inspector.sitesUnder(document.body)) {
      if (note.kind === 'event') continue;
      values.set(note, { where: where(note), value: current(note) });
    }
    return values;
  }

  const begin = (trigger: string, runs: string | null, started: number | null): Pending => {
    pending = { trigger, runs, started, changed: [], reran: [], quiet: null };
    return pending;
  };
  const ongoing = (): Pending => pending ?? begin('A change no event started (a server answer or a timer)', null, null);

  /** End the turn: what the page shows now, against what it showed before. */
  const finish = () => {
    const turn = pending;
    if (turn === null) return;
    pending = null;
    if (turn.quiet !== null) clearTimeout(turn.quiet);
    const after = read();
    const changes: Change[] = [];
    const label = (note: SiteNote) => note.reads.length === 0 ? note.code : note.reads.join(', ');
    for (const [note, now] of after) {
      const before = shown.get(note);
      if (before === undefined) {
        changes.push({ kind: 'added', reads: label(note), where: now.where, before: '', after: now.value, element: elementOf(note) });
      } else if (before.value !== now.value) {
        changes.push({ kind: 'changed', reads: label(note), where: now.where, before: before.value, after: now.value, element: elementOf(note) });
      }
    }
    for (const [note, before] of shown) {
      if (!after.has(note)) changes.push({ kind: 'removed', reads: label(note), where: before.where, before: before.value, after: '', element: null });
    }
    shown = after;
    if (turn.runs === null && changes.length === 0 && turn.changed.length === 0) return;
    onTurn({
      id: ++turns,
      trigger: turn.trigger,
      runs: turn.runs,
      ms: turn.started === null ? null : Math.round((now() - turn.started) * 10) / 10,
      changed: turn.changed,
      reran: turn.reran,
      changes,
    });
  };

  const onEvent = (event: Event) => {
    if (event.composedPath().includes(settings.host)) return;
    // The nearest element on the event's path that listens to it, as the compiler noted it.
    for (const node of event.composedPath()) {
      if (!(node instanceof document.defaultView!.Node)) continue;
      const listener = inspector.sitesOn(node as Node).find((note) => note.kind === 'event' && note.name === event.type);
      if (listener === undefined) continue;
      finish();
      const turn = begin(`${event.type} on ${named(elementOf(listener))}`, listener.code, now());
      // A listener that changes nothing ends its turn without an update.
      turn.quiet = setTimeout(() => {
        if (pending === turn) finish();
      }, QUIET_MS);
      return;
    }
  };

  const component = (id: string) => inspector.inspectComponent(id)?.name ?? null;
  const stopWrites = inspector.onWrite((id, name, application) => {
    if (application === settings.application) return;
    const turn = ongoing();
    const owner = component(id) ?? id;
    if (!turn.changed.some((entry) => entry.name === name && entry.component === owner)) turn.changed.push({ name, component: owner });
  });
  const stopRenders = inspector.onRender((id, application) => {
    if (application === settings.application) return;
    const name = component(id);
    if (name === null) return;
    const turn = ongoing();
    if (!turn.reran.includes(name)) turn.reran.push(name);
  });
  const stopCommits = inspector.onCommit((application) => {
    if (application !== settings.application) finish();
  });
  for (const type of EVENTS) document.addEventListener(type, onEvent, true);

  return () => {
    finish();
    stopWrites();
    stopRenders();
    stopCommits();
    for (const type of EVENTS) document.removeEventListener(type, onEvent, true);
  };
}
