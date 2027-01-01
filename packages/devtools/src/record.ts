/**
 * Recording turns (`wiki/devtools.md`). A turn starts at an event the page listens to, or at
 * a change no event started (a server's answer, a timer), and ends when the page's update finishes.
 * It holds what started it, the state that changed, the components that ran again, and what the
 * page shows differently: every noted site is read before and after (`sites.ts`), so a property
 * such as an input's value counts too, which a DOM observer would miss. Never runs the app's code.
 */
import { markHandle } from '@auwla/runtime';
import type { SiteNote, SiteRead } from '@auwla/runtime/hot';
import { followDetails, followPage, handOver, now, type Fact } from './page';
import { callHint, callKind, callText, liveText, type LiveUpdate, type ServerCall, type ServerEvent } from './server';
import { settings } from './settings';
import { rememberPlaces } from './places';
import { elementOf, held, inWords, named, where, type Held } from './sites';

/** What the page shows differently after a turn. */
export interface Change {
  readonly kind: 'changed' | 'added' | 'removed';
  /** The state the site reads, by name (`count`), or its code when not noted. */
  readonly reads: string;
  readonly where: string;
  readonly before: string;
  readonly after: string;
  /** The element to light up; for a removed part, the element it was in, now off the page (`places.ts` knows where it was). */
  readonly element: Element | null;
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

/** A noted site, and what the page held there. Only what a turn changed is put into words. */
interface Shown {
  readonly note: SiteNote;
  readonly value: Held;
  readonly element: Element | null;
}

/**
 * What the page shows at each node with noted sites. Most nodes have one or two, so they are a plain list: a page has
 * thousands, and is read at each turn.
 */
type Reading = Map<Node, Shown[]>;

/** Whether two notes of one node are of one place: the kind and the name of what is written there. */
function isSameSite(one: SiteNote, other: SiteNote): boolean {
  return one.kind === other.kind && one.name === other.name;
}

function siteIn(sites: readonly Shown[] | undefined, note: SiteNote): Shown | undefined {
  return sites?.find((site) => isSameSite(site.note, note));
}

/** An empty text node a list or a slot adds to mark its place shows nothing. */
function showsNothing({ note, value }: Shown): boolean {
  return value !== undefined && inWords(value, note) === '""';
}

/** `shown`: the site as it is now, or as it was last seen where it left the page. */
function change(kind: Change['kind'], { note, element }: Shown, before: string, after: string): Change {
  const reads = note.reads.length === 0 ? note.code : note.reads.map((read) => read.name).join(', ');
  return markHandle({ kind, reads, where: where(note, element), before, after, element });
}

function elementsIn(reading: Reading): Set<Element> {
  const elements = new Set<Element>();
  for (const sites of reading.values()) {
    for (const { element } of sites) {
      if (element !== null) elements.add(element);
    }
  }
  return elements;
}

/** What `after` shows differently from `before`. */
function differences(before: Reading, after: Reading): Change[] {
  const changes: Change[] = [];

  for (const [node, sites] of after) {
    const earlier = before.get(node);

    for (const site of sites) {
      const was = siteIn(earlier, site.note);

      if (was === undefined) {
        if (!showsNothing(site)) changes.push(change('added', site, '', inWords(site.value, site.note)));
        continue;
      }

      if (Object.is(was.value, site.value)) continue;

      const words = inWords(was.value, was.note);
      const nowWords = inWords(site.value, site.note);
      // Spaces that the page does not show are no change.
      if (words !== nowWords) changes.push(change('changed', site, words, nowWords));
    }
  }

  for (const [node, sites] of before) {
    const later = after.get(node);

    for (const site of sites) {
      if (siteIn(later, site.note) !== undefined || showsNothing(site)) continue;
      changes.push(change('removed', site, inWords(site.value, site.note), ''));
    }
  }

  return changes;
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
  const { document, inspector } = settings;
  let turns = 0;
  let pending: Pending | null = null;
  // What the names of earlier turns are: a later page may no longer read them (`learnKinds`).
  const kinds = new Map<string, SiteRead>();
  let shown = read();
  let stopMeasuring = rememberPlaces(elementsIn(shown));

  /**
   * What each noted site on the page shows now, by its node and what it writes there: an element
   * the runtime builds from props gets new notes at each update, which are still the same site
   * (the Add button was "removed" and "added" on every turn).
   */
  function read(): Reading {
    const reading: Reading = new Map();
    for (const note of inspector.sitesUnder(document.body)) {
      if (note.kind === 'event') continue;
      const site: Shown = { note, value: held(note), element: elementOf(note) };
      const sites = reading.get(note.node);
      if (sites === undefined) {
        reading.set(note.node, [site]);
        continue;
      }
      // Two notes of one place: the later one counts.
      const at = sites.findIndex((earlier) => isSameSite(earlier.note, note));
      if (at === -1) sites.push(site);
      else sites[at] = site;
    }
    return reading;
  }

  /** What each of these names is (`count`: state; `double`: derived from `count`), as the sites that read it say. */
  const learnKinds = (names: ReadonlySet<string>, ...readings: Reading[]) => {
    for (const reading of readings) {
      for (const sites of reading.values()) {
        for (const { note } of sites) {
          for (const read of note.reads) {
            const name = read.kind === '' ? '' : read.name.split('.')[0]!;
            if (names.has(name)) kinds.set(name, read);
          }
        }
      }
    }
  };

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
    const changes = differences(shown, after);
    if (turn.changed.length > 0) learnKinds(new Set(turn.changed.map((entry) => entry.name)), shown, after);
    shown = after;
    stopMeasuring();
    stopMeasuring = rememberPlaces(elementsIn(shown));
    if (!turn.event && changes.length === 0 && turn.changed.length === 0 && turn.server.size === 0 && turn.live.length === 0) return;
    onTurn(markHandle({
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
    }));
  };

  const onEvent = (event: Event) => {
    if (event.composedPath().includes(settings.host)) return;
    // The nearest element on the event's path that listens to it, as the compiler noted it.
    for (const node of event.composedPath()) {
      if (!(node instanceof document.defaultView!.Node)) continue;
      const listener = inspector.sitesOn(node as Node).find((note) => note.kind === 'event' && note.name === event.type);
      if (listener === undefined) continue;
      // What came before belongs to the turn before, and the page is read before this event changes it.
      handOver();
      finish();
      const turn = begin(`${event.type} on ${named(elementOf(listener))}`, true, now());
      // A listener that changes nothing ends its turn without an update, unless it waits for the server.
      turn.quiet = setTimeout(() => {
        if (pending === turn && turn.waiting.size === 0) finish();
      }, QUIET_MS);
      return;
    }
  };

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
  const onServerEvent = (event: ServerEvent) => {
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
  };

  /** What happened since the last picture of the page. Its updates end the turn, once the page shows all of them. */
  const onFacts = (facts: readonly Fact[]) => {
    let updated: number | null = null;
    for (const fact of facts) {
      if (fact.kind === 'server') {
        onServerEvent(fact.event);
      } else if (fact.kind === 'update') {
        updated = fact.at;
      } else if (fact.kind === 'render') {
        const { reran } = ongoing();
        if (!reran.includes(fact.component)) reran.push(fact.component);
      } else {
        const { changed } = ongoing();
        const known = changed.some((entry) => entry.name === fact.name && entry.component === fact.component);
        if (!known) changed.push({ name: fact.name, component: fact.component });
      }
    }
    if (updated === null || pending === null) return;
    pending.updated = updated;
    if (pending.server.size > 0) settleAfterServer(pending);
    else finish();
  };

  const stopDetails = followDetails();
  const stopFollowing = followPage(onFacts);
  for (const type of EVENTS) document.addEventListener(type, onEvent, true);

  return () => {
    handOver();
    finish();
    stopMeasuring();
    stopDetails();
    stopFollowing();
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
