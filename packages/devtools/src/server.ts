/**
 * What the page and its server say to each other (`wiki/devtools.md`), as the framework
 * reports it in development to a diagnostics sink (`Symbol.for('auwla:diagnostics:v1')`): each
 * request the data runtime makes (`@auwla/data`, `withServerDiagnostics`) and each live update a
 * read applies (`live-protocol.ts`, `snapshot-applied`), with what was sent and what came back. The devtools install
 * the sink while they run, and pass on what they receive to a sink that was there before.
 */
import { markHandle } from '@auwla/runtime';
import { copyOf, inShort, type Copy } from './values';

/** One request to the server: a server function's call, a read, the live channel. */
export interface ServerCall {
  readonly type: 'call';
  readonly id: number;
  readonly name: string;
  readonly method: string;
  /** `call`, the live `channel`'s own requests, or a `stream`ed read. */
  readonly transport: string;
  /** `null` while waiting. */
  readonly status: number | null;
  readonly ms: number | null;
  readonly failed: boolean;
  /** The keys the server says the call updated (`notes`). */
  readonly updates: readonly string[];
  /** What it was called with, by name; `null` when with nothing, or with what cannot be shown. */
  readonly sent: Copy;
  /** What the server answered; `undefined` until it is read. */
  readonly answer: Copy | undefined;
}

/** A live update a read applied: the server sent it a new value. */
export interface LiveUpdate {
  readonly type: 'live';
  readonly id: number;
  /** The read it came to: `getNotes`. */
  readonly name: string;
  /** What changed on the server: `notes`. */
  readonly key: string;
  /** The server's count of changes to the key since it started: not this page's. */
  readonly revision: number | null;
  /**
   * The first value this page got from the read: what the server sends when a page starts
   * following a key, not a change (opening the page showed "revision 2" as if notes had changed).
   */
  readonly first: boolean;
  /** The value the server sent. */
  readonly value: Copy | undefined;
}

export type ServerEvent = ServerCall | LiveUpdate;

type Sink = { emit?: (domain: string, event: string, details: unknown) => void };
type Listener = (event: ServerEvent) => void;

const SINK = Symbol.for('auwla:diagnostics:v1');
const listeners = new Set<Listener>();
let installed: { previous: Sink | undefined; sink: Sink } | null = null;
let liveSequence = 0;
/** The live reads this page got a value from already. */
const followed = new Set<string>();
/** `["notes"]` as the framework writes a key, as words: `notes`. */
function keyText(key: unknown): string {
  if (typeof key !== 'string') return '';
  try {
    const parsed = JSON.parse(key) as unknown;
    return Array.isArray(parsed) ? parsed.map(String).join(' · ') : key;
  } catch {
    return key;
  }
}

/** The keys an `x-aw-updates` header names. */
function updatedKeys(header: unknown): string[] {
  if (typeof header !== 'string' || header === '') return [];
  try {
    const parsed = JSON.parse(header) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.map((entry) => {
      const key = typeof entry === 'object' && entry !== null && 'key' in entry ? (entry as { key: unknown }).key : entry;
      return typeof key === 'string' ? keyText(key) : Array.isArray(key) ? key.map(String).join(' · ') : String(key);
    });
  } catch {
    return [header];
  }
}

/** What a call was made with: `?page=1`, a JSON text, or a form's fields. */
function sentValue(sent: unknown): Copy {
  if (typeof sent === 'string') return parsed(sent);
  if (Array.isArray(sent)) return copyOf(Object.fromEntries(sent as [string, string][]));
  const search = (sent as { search?: unknown } | undefined)?.search;
  return typeof search === 'string' ? copyOf(Object.fromEntries(new URLSearchParams(search))) : null;
}

function parsed(text: string): Copy {
  try {
    return copyOf(JSON.parse(text));
  } catch {
    return copyOf(text);
  }
}

/** The calls not finished yet, or whose answer is not read yet: each of their events tells only what is new. */
const open = new Map<number, ServerCall>();

const MOST_OPEN = 100;

function callAfter(event: string, facts: Record<string, unknown>): ServerCall | null {
  const id = Number(facts.id);
  const known = open.get(id);

  if (event === 'request-answered') {
    if (known === undefined) return null;
    open.delete(id);
    return { ...known, answer: parsed(String(facts.answer ?? '')) };
  }

  const call: ServerCall = {
    type: 'call',
    id,
    name: String(facts.name ?? ''),
    method: String(facts.method ?? 'GET'),
    transport: String(facts.transport ?? 'call'),
    status: typeof facts.status === 'number' ? facts.status : null,
    ms: typeof facts.ms === 'number' ? facts.ms : null,
    failed: event === 'request-failed',
    updates: updatedKeys(facts.updates),
    sent: known?.sent ?? sentValue(facts.sent),
    answer: undefined,
  };

  if (call.failed) open.delete(id);
  else open.set(id, call);
  if (open.size > MOST_OPEN) open.delete(open.keys().next().value!);
  return call;
}

const CALL_EVENTS = new Set(['request-started', 'request-finished', 'request-failed', 'request-answered']);

function receive(domain: string, event: string, details: unknown): void {
  const facts = (details ?? {}) as Record<string, unknown>;
  let reported: ServerEvent | null = null;
  if (domain === 'server' && CALL_EVENTS.has(event)) {
    reported = callAfter(event, facts);
  } else if (domain === 'live' && event === 'snapshot-applied') {
    const stamp = (facts.stamp ?? {}) as { key?: unknown; revision?: unknown };
    const name = String(facts.source ?? '');
    // The data runtime says whether it is the read's first frame; the devtools may have started
    // after it, so their own count of reads seen is only a fallback.
    const first = typeof facts.first === 'boolean' ? facts.first : !followed.has(name);
    followed.add(name);
    reported = {
      type: 'live',
      id: ++liveSequence,
      name,
      key: keyText(stamp.key),
      revision: typeof stamp.revision === 'number' ? stamp.revision : null,
      first,
      // Now, as the app may edit it in place later.
      value: 'value' in facts ? copyOf(facts.value) : undefined,
    };
  }
  if (reported === null) return;
  markHandle(reported);
  for (const listener of listeners) {
    try { listener(reported); } catch { /* One listener must not stop the others. */ }
  }
}

/** Receive what the framework reports, until the returned function is called. */
export function listenServer(listener: Listener): () => void {
  listeners.add(listener);
  if (installed === null) {
    const realm = globalThis as typeof globalThis & { [key: symbol]: Sink | undefined };
    const previous = realm[SINK];
    const sink: Sink = {
      emit(domain, event, details) {
        receive(domain, event, details);
        previous?.emit?.(domain, event, details);
      },
    };
    realm[SINK] = sink;
    installed = { previous, sink };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || installed === null) return;
    const realm = globalThis as typeof globalThis & { [key: symbol]: Sink | undefined };
    if (realm[SINK] === installed.sink) realm[SINK] = installed.previous;
    installed = null;
  };
}

/** A call as an author writes one: `addNote({ text: "Milk" })`. */
export function callText(call: ServerCall): string {
  return `${call.name}(${call.sent === null ? '' : inShort(call.sent, 60)})`;
}

/** How it went: `200 · 12 ms`. */
export function callOutcome(call: ServerCall): string {
  const status = call.failed ? 'failed' : call.status === null ? 'waiting…' : String(call.status);
  return call.ms === null ? status : `${status} · ${call.ms} ms`;
}

export function callIsBroken(call: ServerCall): boolean {
  return call.failed || (call.status !== null && call.status >= 400);
}

/**
 * What kind of server function a call was, as the browser can tell: an `update` names the keys it
 * changed in its answer; a `live` read gets live updates; anything else is a plain `call`.
 */
export function callKind(call: ServerCall, traffic: readonly ServerEvent[]): 'update' | 'live' | 'call' {
  if (call.updates.length > 0) return 'update';
  if (traffic.some((event) => event.type === 'live' && event.name === call.name)) return 'live';
  return 'call';
}

/**
 * Why a call may leave the page stale: a write that announced no keys refreshes no live read
 * (a server function without `updates`).
 */
export function callHint(call: ServerCall): string | null {
  if (call.transport !== 'call' || call.method === 'GET' || call.status === null || call.failed || call.updates.length > 0) return null;
  return 'No live read refreshes after it: the function has no `updates`.';
}

/** The newest value a read got from the server: what its last call answered, or a live update brought. */
export function lastValueOf(name: string, traffic: readonly ServerEvent[]): Copy | undefined {
  for (const event of traffic) {
    if (event.name !== name) continue;
    const value = event.type === 'live' ? event.value : event.answer;
    if (value !== undefined) return value;
  }
  return undefined;
}

/** A live update as the panel words it: `getNotes loaded notes`, `getNotes got the new notes`. */
export function liveText(update: LiveUpdate): string {
  return update.first ? `${update.name} loaded ${update.key}` : `${update.name} got the new ${update.key}`;
}

/** One thing that happened with the server, and what followed from it. */
export interface Exchange {
  readonly lead: ServerEvent;
  /** The live reads an update refreshed. */
  readonly follow: readonly LiveUpdate[];
}

/**
 * What happened with the server, one exchange per action, newest first: an update and the live
 * reads it refreshed; a live read loading or refreshed from elsewhere; a plain call. `traffic` is
 * newest first, as the Server tab keeps it.
 */
export function exchanges(traffic: readonly ServerEvent[]): Exchange[] {
  const found: { lead: ServerEvent; follow: LiveUpdate[] }[] = [];
  for (const event of [...traffic].reverse()) {
    if (event.type === 'call') {
      // The live channel's own requests and streamed reads are how live updates travel: not actions.
      if (event.transport === 'call') found.push({ lead: event, follow: [] });
      continue;
    }
    // A refresh follows the newest update that changed its key and has not refreshed this read yet.
    const cause = event.first ? undefined : [...found].reverse().find((exchange) => exchange.lead.type === 'call'
      && exchange.lead.updates.includes(event.key) && !exchange.follow.some((update) => update.name === event.name));
    if (cause !== undefined) cause.follow.push(event);
    else found.push({ lead: event, follow: [] });
  }
  return found.reverse().map(markHandle);
}

/** `traffic` with what was reported since, newest first. An answer takes the place of its request. */
export function withEvents(traffic: readonly ServerEvent[], events: readonly ServerEvent[]): readonly ServerEvent[] {
  const calls = new Map<number, number>();
  const oldestFirst = [...traffic].reverse();
  oldestFirst.forEach((event, at) => {
    if (event.type === 'call') calls.set(event.id, at);
  });
  for (const event of events) {
    const at = event.type === 'call' ? calls.get(event.id) : undefined;
    if (at !== undefined) {
      oldestFirst[at] = event;
      continue;
    }
    if (event.type === 'call') calls.set(event.id, oldestFirst.length);
    oldestFirst.push(event);
  }
  return oldestFirst.slice(-MOST_TRAFFIC).reverse();
}

/** How much of what the page and its server said is kept. */
const MOST_TRAFFIC = 200;
