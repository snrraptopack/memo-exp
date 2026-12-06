/**
 * Recording turns (`wiki4/plan.md`, slice 5). A turn starts at an event the page listens to, or at
 * a change no event started (a server's answer, a timer), and ends when the page's update finishes.
 * It holds what started it, the state that changed, the components that ran again, and what the
 * page shows differently: every noted site is read before and after (`sites.ts`), so a property
 * such as an input's value counts too, which a DOM observer would miss. Never runs the app's code.
 */
import type { SiteNote, SiteRead } from '@auwla/runtime/hot';
import { callHint, callKind, callText, listenServer, liveText, type LiveUpdate, type ServerCall } from './server';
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
  /** The element to light up; for a removed part, the element it was in, now off the page. */
  readonly element: Element | null;
  /**
   * Where it was on the page when it was last seen, in page coordinates (scroll included): where to
   * point once it is gone (a note removed, or added and removed later). `null` when not shown.
   */
  readonly was: Place | null;
}

/** A box in page coordinates: a viewport box plus the scroll at the time. */
export interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Changed {
  readonly name: string;
  readonly component: string;
  /** `state`, `derived`, `prop` or `source`, as the compiler noted it where the page reads it. */
  readonly kind: string;
  readonly from: readonly string[];
}

export interface Turn {
  readonly id: number;
  /** `click on <button> "Increment 10"`, or that the page updated on its own. */
  readonly trigger: string;
  /** A line saying more, for an update no event started. */
  readonly detail: string | null;
  /** From the event to the end of the update, in milliseconds; `null` without an event. */
  readonly ms: number | null;
  /** State that changed: `count` (state) in `App`; `double` (derived, from `count`). */
  readonly changed: readonly Changed[];
  /** Components that ran again. */
  readonly reran: readonly string[];
  /** The calls it made to the server, as each ended (`waiting…` while one has not). */
  readonly server: readonly ServerCall[];
  /** The live updates the server sent during it. */
  readonly live: readonly LiveUpdate[];
  readonly changes: readonly Change[];
}

/** Events a page commonly listens to; a turn starts only where a listener for it is noted. */
const EVENTS = ['click', 'dblclick', 'input', 'change', 'submit', 'keydown', 'keyup', 'focusin', 'focusout', 'pointerdown'];

/** How long an event may wait for an update before its turn ends with nothing changed. */
const QUIET_MS = 300;

interface Shown {
  readonly note: SiteNote;
  readonly where: string;
  readonly value: string;
  readonly element: Element | null;
  readonly was: Place | null;
}

/** Where `element` is on the page now, scroll included; `null` when it takes no room. */
function placeOf(element: Element | null): Place | null {
  if (element === null) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const view = element.ownerDocument.defaultView!;
  return { left: rect.left + view.scrollX, top: rect.top + view.scrollY, width: rect.width, height: rect.height };
}

interface Pending {
  trigger: string;
  /** Whether an event the page listens to started it. */
  event: boolean;
  started: number | null;
  changed: { name: string; component: string }[];
  reran: string[];
  quiet: ReturnType<typeof setTimeout> | null;
  server: Map<number, ServerCall>;
  live: LiveUpdate[];
  /** Calls not answered yet: the turn waits for them, and for the update their answers make. */
  waiting: Set<number>;
  /** When the page last finished an update in this turn: where its time ends. */
  updated: number | null;
}

/** How long, after its last call is answered, a turn waits for the update the answer makes. */
const ANSWER_MS = 150;

/** Start recording; `onTurn` receives each finished turn. Returns the way to stop. */
export function record(onTurn: (turn: Turn) => void): () => void {
  const document = settings.document;
  const inspector = settings.inspector;
  const now = () => document.defaultView?.performance.now() ?? Date.now();
  let turns = 0;
  let pending: Pending | null = null;
  // What each name the page reads is (`count`: state; `double`: derived from `count`).
  const kinds = new Map<string, SiteRead>();
  let shown = read();

  /**
   * What each noted site on the page shows now, by its node and what it writes there: an element
   * the runtime builds from props gets new notes at each update, which are still the same site
   * (the Add button was "removed" and "added" on every turn).
   */
  function read(): Map<Node, Map<string, Shown>> {
    const values = new Map<Node, Map<string, Shown>>();
    for (const note of inspector.sitesUnder(document.body)) {
      if (note.kind === 'event') continue;
      for (const read of note.reads) if (read.kind !== '') kinds.set(read.name.split('.')[0]!, read);
      let sites = values.get(note.node);
      if (sites === undefined) values.set(note.node, sites = new Map());
      const element = elementOf(note);
      sites.set(`${note.kind}:${note.name}`, { note, where: where(note), value: current(note), element, was: placeOf(element) });
    }
    return values;
  }

  const begin = (trigger: string, event: boolean, started: number | null): Pending => {
    pending = { trigger, event, started, changed: [], reran: [], quiet: null, server: new Map(), live: [], waiting: new Set(), updated: null };
    return pending;
  };
  // An update the page made on its own: a server's answer, a timer, a promise settling.
  const ongoing = (): Pending => pending ?? begin('The page updated on its own', false, null);

  /** End the turn: what the page shows now, against what it showed before. */
  const finish = () => {
    const turn = pending;
    if (turn === null) return;
    pending = null;
    if (turn.quiet !== null) clearTimeout(turn.quiet);
    const after = read();
    const changes: Change[] = [];
    const label = (note: SiteNote) => note.reads.length === 0 ? note.code : note.reads.map((read) => read.name).join(', ');
    for (const [node, sites] of after) {
      for (const [site, now] of sites) {
        const before = shown.get(node)?.get(site);
        const { note } = now;
        if (before === undefined) {
          // An empty text node a list or a slot adds to mark its place shows nothing.
          if (now.value === '""') continue;
          changes.push({ kind: 'added', reads: label(note), where: now.where, before: '', after: now.value, element: now.element, was: now.was });
        } else if (before.value !== now.value) {
          changes.push({ kind: 'changed', reads: label(note), where: now.where, before: before.value, after: now.value, element: now.element, was: now.was });
        }
      }
    }
    for (const [node, sites] of shown) {
      for (const [site, before] of sites) {
        if (after.get(node)?.has(site) !== true && before.value !== '""') {
          changes.push({ kind: 'removed', reads: label(before.note), where: before.where, before: before.value, after: '', element: before.element, was: before.was });
        }
      }
    }
    shown = after;
    if (!turn.event && changes.length === 0 && turn.changed.length === 0 && turn.server.size === 0 && turn.live.length === 0) return;
    onTurn({
      id: ++turns,
      trigger: turn.trigger,
      detail: turn.event ? null : turn.live.some((update) => !update.first) ? 'The server sent a new value to a live read.'
        : turn.live.length > 0 ? 'The page started following a live read, and the server sent its value.'
        : 'No click or key started it: a reply from the server, a timer or a promise.',
      server: [...turn.server.values()],
      live: turn.live,
      ms: turn.started === null ? null : Math.round(((turn.updated ?? now()) - turn.started) * 10) / 10,
      // State first, then what was derived from it.
      changed: turn.changed
        .map((entry) => ({ ...entry, kind: kinds.get(entry.name)?.kind ?? '', from: kinds.get(entry.name)?.from ?? [] }))
        .sort((left, right) => Number(left.kind === 'derived') - Number(right.kind === 'derived')),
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
      const turn = begin(`${event.type} on ${named(elementOf(listener))}`, true, now());
      // A listener that changes nothing ends its turn without an update, unless it waits for the server.
      turn.quiet = setTimeout(() => {
        if (pending === turn && turn.waiting.size === 0) finish();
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
  /**
   * A turn that called the server ends once the page goes quiet after the answers: what an answer
   * starts (a live update, the rest of a form's action after its `await`) is part of it. The
   * submit of a note ended at the live update, and the action's `text = ''` made a turn of its own.
   */
  const settleAfterServer = (turn: Pending) => {
    if (turn.quiet !== null) clearTimeout(turn.quiet);
    turn.quiet = setTimeout(() => {
      if (pending === turn && turn.waiting.size === 0) finish();
    }, ANSWER_MS);
  };
  const stopCommits = inspector.onCommit((application) => {
    if (application === settings.application) return;
    if (pending !== null) pending.updated = now();
    if (pending !== null && pending.server.size > 0) settleAfterServer(pending);
    else finish();
  });
  const stopServer = listenServer((event) => {
    if (event.type === 'live') {
      (pending ?? begin(event.first ? 'First value from the server' : 'Live update from the server', false, null)).live.push(event);
      return;
    }
    // The live channel's own requests and streamed reads stay open: not a turn's calls.
    if (event.transport !== 'call') return;
    if (event.status === null && !event.failed) {
      const turn = ongoing();
      turn.server.set(event.id, event);
      turn.waiting.add(event.id);
      return;
    }
    const turn = pending;
    if (turn === null || !turn.server.has(event.id)) return;
    turn.server.set(event.id, event);
    turn.waiting.delete(event.id);
    if (turn.waiting.size === 0) settleAfterServer(turn);
  });
  for (const type of EVENTS) document.addEventListener(type, onEvent, true);

  return () => {
    finish();
    stopWrites();
    stopRenders();
    stopCommits();
    stopServer();
    for (const type of EVENTS) document.removeEventListener(type, onEvent, true);
  };
}

/** The recording as text to paste into an issue: oldest first, values as the page showed them. */
export function report(turns: readonly Turn[]): string {
  const lines = [`Auwla devtools recording: ${turns.length === 1 ? '1 turn' : `${turns.length} turns`}, oldest first`, ''];
  [...turns].reverse().forEach((turn, index) => {
    lines.push(`${index + 1}. ${turn.trigger}${turn.ms === null ? '' : ` (${turn.ms} ms)`}`);
    if (turn.detail !== null) lines.push(`   ${turn.detail}`);
    // The same words as the panel: the kind of server function, its call, why it may leave the page stale.
    for (const call of turn.server) {
      const hint = callHint(call);
      lines.push(`   - ${callKind(call, turn.live)}: ${callText(call)}${call.updates.length === 0 ? '' : `, changed ${call.updates.join(', ')}`}${hint === null ? '' : ` (${hint})`}`);
    }
    for (const update of turn.live) lines.push(`   - live: ${liveText(update)}`);
    for (const entry of turn.changed) {
      lines.push(`   - ${entry.kind === '' ? 'changed' : entry.kind}: ${entry.name}${entry.from.length === 0 ? '' : ` ← ${entry.from.join(', ')}`} (${entry.component})`);
    }
    if (turn.reran.length > 0) lines.push(`   - ran: ${turn.reran.join(', ')}`);
    for (const change of turn.changes) {
      const values = change.kind === 'added' ? `added ${change.after}` : change.kind === 'removed' ? `removed (was ${change.before})` : `${change.before} → ${change.after}`;
      lines.push(`   - page: ${change.where} (${change.reads}): ${values}`);
    }
    if (turn.changes.length === 0) lines.push('   - page: nothing changed');
    lines.push('');
  });
  return lines.join('\n');
}
