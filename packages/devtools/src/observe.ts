/**
 * Observing the page: one reaction for each thing a person does (`wiki/devtools.md`).
 *
 * A reaction starts at an event the page listens to, or at a change that no event started, and ends once the page has been
 * quiet for a moment and its requests are answered. It tells what happened in the order of cause and effect: what was done,
 * where the page went, what was asked of the server and answered, which state changed and how, and what the page shows
 * differently. Never runs the app's code.
 */
import { markHandle } from '@auwla/runtime';
import { Kept } from './held';
import { followDetails, followPage, handOver, now, type Fact } from './page';
import { rememberPlaces } from './places';
import { changesBetween, elementsIn, grouped, readPage, type Change, type ChangeGroup } from './reading';
import type { LiveUpdate, ServerCall, ServerEvent } from './server';
import { settings } from './settings';
import { fileName, named, placeIn } from './sites';
import { differencesOf, type Difference } from './values';

export interface Changed {
  readonly name: string;
  readonly component: string;
  /** `src/App.auwla:12`. */
  readonly place: string;
  /** `state`, `derived` or `source`. */
  readonly kind: string;
  readonly from: readonly string[];
  /** What is different in it; none when its value reads the same as before. */
  readonly differences: readonly Difference[];
  /** In how many components of that name: a row of a list each. */
  readonly times: number;
}

export interface Reaction {
  readonly id: number;
  /** `click on <button> "Increment 10"`, or that the page updated on its own. */
  readonly trigger: string;
  /** Where the listener is written; empty when nothing listens there, as for a link. */
  readonly place: string;
  /** A line saying more, for a reaction no event started. */
  readonly detail: string | null;
  /** From the event to the end of the last update, in milliseconds; `null` without an event. */
  readonly ms: number | null;
  /** Where the page was and where it went, when its address changed. */
  readonly address: { readonly from: string; readonly to: string } | null;
  /** The calls it made to the server, as each ended (`waiting…` while one has not). */
  readonly server: readonly ServerCall[];
  /** The live updates the server sent during it. */
  readonly live: readonly LiveUpdate[];
  readonly changed: readonly Changed[];
  /** Props that were handed on with another value: `current in DocLinks`. */
  readonly passed: readonly string[];
  /** Components that ran again. */
  readonly reran: readonly string[];
  readonly problems: readonly string[];
  /** Everything the page shows differently, and the same put together for reading. */
  readonly changes: readonly Change[];
  readonly groups: readonly ChangeGroup[];
}

/** Events a page commonly listens to; a reaction starts only where a listener for it is noted, or at a link. */
const EVENTS = ['click', 'dblclick', 'input', 'change', 'submit', 'keydown', 'keyup', 'focusin', 'focusout', 'pointerdown'];

/** How long the page must be quiet: after an event that changed nothing yet, after an update, after the server's answers. */
const QUIET_AFTER_EVENT = 300;
const QUIET_AFTER_UPDATE = 80;
const QUIET_AFTER_ANSWER = 150;
/** A page that never rests, such as one with a clock: a reaction ends after this long, unless the server is asked. */
const LONGEST = 3000;

interface Pending {
  readonly trigger: string;
  readonly place: string;
  /** An event started it, at this time; `null` for a change of the page's own. */
  readonly started: number | null;
  readonly since: number;
  readonly address: string;
  /** How long it waits for more after an update. The pages behind a link may still have to load. */
  readonly patience: number;
  /** The names written, by the component's id. */
  readonly written: Map<string, Set<string>>;
  readonly reran: Set<string>;
  readonly problems: string[];
  readonly server: Map<number, ServerCall>;
  readonly live: LiveUpdate[];
  /** Calls not answered yet: the reaction waits for them, and for the update their answers make. */
  readonly waiting: Set<number>;
  timer: ReturnType<typeof setTimeout> | null;
  /** When the page last finished an update in it: where its time ends. */
  updated: number | null;
}

function addressNow(): string {
  const { pathname, search, hash } = settings.document.defaultView?.location ?? { pathname: '', search: '', hash: '' };
  return pathname + search + hash;
}

function detailOf(reaction: Pending): string | null {
  if (reaction.started !== null) return null;
  if (reaction.live.some((update) => !update.first)) return 'The server sent a new value to a live read.';
  if (reaction.live.length > 0) return 'The page started following a live read, and the server sent its value.';
  if (reaction.server.size > 0) return 'No click or key started it: the page asked the server by itself.';
  return 'No click or key started it: a timer, a promise or an effect.';
}

/** The written names as what changed in them: a name of a component's own, or a prop that was handed on. */
function changedBy(reaction: Pending, kept: Kept): { changed: Changed[]; passed: string[] } {
  const { inspector } = settings;
  const changed = new Map<string, { entry: Changed; times: number }>();
  const passed = new Set<string>();

  for (const [id, names] of reaction.written) {
    const component = inspector.inspectComponent(id);
    // It left the page during the reaction.
    if (component === null) continue;
    const notes = inspector.statesOf(id);

    for (const name of names) {
      const note = notes.find((held) => held.name === name);
      if (note === undefined) {
        passed.add(`${name} in ${component.name}`);
        continue;
      }

      const { before, after } = kept.take(id, note);
      const differences = before === undefined ? [] : differencesOf(before, after);
      // Computed again, with the same result.
      if (note.kind !== 'state' && before !== undefined && differences.length === 0) continue;

      const place = placeIn(component.file, note.line);
      const key = [place, name, ...differences.map(({ path, before, after }) => `${path} ${before} ${after}`)].join('\n');
      const same = changed.get(key);
      if (same !== undefined) {
        same.times++;
        continue;
      }
      changed.set(key, { times: 1, entry: { name, place, differences, component: component.name, kind: note.kind, from: note.from, times: 1 } });
    }
  }

  return {
    passed: [...passed],
    changed: [...changed.values()]
      .map(({ entry, times }) => markHandle({ ...entry, times }))
      .sort((left, right) => rank(left) - rank(right)),
  };
}

/** State first, then what was derived from it, and last what was written and reads the same. */
function rank({ kind, differences }: Changed): number {
  return differences.length === 0 ? 2 : kind === 'derived' ? 1 : 0;
}

/** Start observing; `onReaction` receives each finished reaction. Returns the way to stop. */
export function observe(onReaction: (reaction: Reaction) => void): () => void {
  const { document, inspector } = settings;
  const kept = new Kept();
  kept.follow();
  let count = 0;
  let pending: Pending | null = null;
  let shown = readPage();
  let address = addressNow();
  let stopMeasuring = rememberPlaces(elementsIn(shown));

  const begin = (trigger: string, { place = '', started = null, patience = QUIET_AFTER_UPDATE }: {
    place?: string; started?: number | null; patience?: number;
  } = {}): Pending => {
    pending = {
      trigger, place, started, patience, address, since: now(),
      written: new Map(), reran: new Set(), problems: [], server: new Map(), live: [], waiting: new Set(), timer: null, updated: null,
    };
    return pending;
  };
  // An update the page made on its own: a timer, a promise settling.
  const ongoing = (): Pending => pending ?? begin('The page updated on its own');

  /** End the reaction: what the page shows now, against what it showed before. */
  const finish = () => {
    const reaction = pending;
    if (reaction === null) return;
    pending = null;
    if (reaction.timer !== null) clearTimeout(reaction.timer);

    const after = readPage();
    const changes = changesBetween(shown, after);
    const { changed, passed } = changedBy(reaction, kept);
    shown = after;
    address = addressNow();
    kept.follow();
    stopMeasuring();
    stopMeasuring = rememberPlaces(elementsIn(shown));

    const happened = changes.length + changed.length + reaction.server.size + reaction.live.length + reaction.problems.length > 0;
    if (reaction.started === null && !happened && reaction.address === address) return;

    onReaction(markHandle({
      id: ++count,
      trigger: reaction.trigger,
      place: reaction.place,
      detail: detailOf(reaction),
      ms: reaction.started === null ? null : Math.round(((reaction.updated ?? now()) - reaction.started) * 10) / 10,
      address: reaction.address === address ? null : markHandle({ from: reaction.address, to: address }),
      server: markHandle([...reaction.server.values()]),
      live: markHandle(reaction.live),
      changed: markHandle(changed),
      passed: markHandle(passed),
      reran: markHandle([...reaction.reran]),
      problems: markHandle(reaction.problems),
      changes: markHandle(changes),
      groups: markHandle(grouped(changes)),
    }));
  };

  /** Ends the reaction once nothing more happened for `quiet`. What an answer starts is part of it, so it waits for the server. */
  const endAfter = (reaction: Pending, quiet: number) => {
    if (reaction.timer !== null) clearTimeout(reaction.timer);
    reaction.timer = setTimeout(() => {
      if (pending === reaction && reaction.waiting.size === 0) finish();
    }, quiet);
  };

  const onEvent = (event: Event) => {
    if (event.composedPath().includes(settings.host)) return;
    // The nearest element on the event's path that listens to it, as the compiler noted it, or a link, which the router hears.
    for (const node of event.composedPath()) {
      if (!(node instanceof document.defaultView!.Element)) continue;
      const element: Element = node;
      const listener = inspector.sitesOn(element).find((note) => note.kind === 'event' && note.name === event.type);
      const isLink = event.type === 'click' && element.matches('a[href]');
      if (listener === undefined && !isLink) continue;
      // What came before belongs to the reaction before, and the page is read before this event changes it.
      handOver();
      finish();
      const reaction = begin(`${event.type} on ${named(element)}`, {
        place: listener === undefined ? '' : fileName(listener.place),
        started: now(),
        patience: isLink ? QUIET_AFTER_EVENT : QUIET_AFTER_UPDATE,
      });
      endAfter(reaction, QUIET_AFTER_EVENT);
      return;
    }
  };

  const onServerEvent = (event: ServerEvent) => {
    if (event.type === 'live') {
      (pending ?? begin(event.first ? 'First value from the server' : 'Live update from the server')).live.push(event);
      return;
    }
    // The live channel's own requests and streamed reads stay open: not a reaction's calls.
    if (event.transport !== 'call') return;
    if (event.status === null && !event.failed) {
      const reaction = pending ?? begin(`The page asked for ${event.name}`);
      reaction.server.set(event.id, event);
      reaction.waiting.add(event.id);
      return;
    }
    if (pending === null || !pending.server.has(event.id)) return;
    pending.server.set(event.id, event);
    pending.waiting.delete(event.id);
  };

  /** What happened since the last picture of the page. */
  const onFacts = (facts: readonly Fact[]) => {
    for (const fact of facts) {
      if (fact.kind === 'server') {
        onServerEvent(fact.event);
      } else if (fact.kind === 'render') {
        ongoing().reran.add(fact.component);
      } else if (fact.kind === 'problem') {
        (pending ?? begin('An error on the page')).problems.push(fact.text);
      } else if (fact.kind === 'write') {
        const { written } = ongoing();
        const names = written.get(fact.id) ?? new Set<string>();
        names.add(fact.name);
        written.set(fact.id, names);
      } else if (pending !== null) {
        pending.updated = fact.at;
      }
    }

    if (pending === null) return;
    if (pending.waiting.size === 0 && now() - pending.since > LONGEST) finish();
    else endAfter(pending, pending.server.size > 0 ? Math.max(pending.patience, QUIET_AFTER_ANSWER) : pending.patience);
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
