/**
 * What the page and its server say to each other (`wiki4/plan.md`, slice 7), as the framework
 * reports it in development to a diagnostics sink (`Symbol.for('auwla:diagnostics:v1')`): each
 * request the data runtime makes (`@auwla/data`, `withServerDiagnostics`) and each live update a
 * read applies (`live-protocol.ts`, `snapshot-applied`). The devtools install the sink while they
 * run, and pass on what they receive to a sink that was there before. No payloads are reported.
 */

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
}

/** A live update a read applied: the server sent it a new value. */
export interface LiveUpdate {
  readonly type: 'live';
  readonly id: number;
  /** The read it came to: `getNotes`. */
  readonly name: string;
  /** What changed on the server: `notes`. */
  readonly key: string;
  readonly revision: number | null;
  /** A made-up value the devtools sent this page ("Simulate message"), not the server. */
  readonly simulated: boolean;
}

/** What the server itself did, as the dev server passes it on: a key changed, a read ran again. */
export interface ServerSide {
  readonly type: 'server';
  readonly id: number;
  /** `subscribe`, `unsubscribe`, `invalidate`, `query-started`, `query-delivered`, `query-discarded`. */
  readonly event: string;
  /** In words: `notes changed → revision 2 (1 page follows it)`. */
  readonly text: string;
  readonly key: string;
  /** How many times in a row the server did the same: once for each page following a key. */
  readonly count: number;
}

export type ServerEvent = ServerCall | LiveUpdate | ServerSide;

type Sink = { emit?: (domain: string, event: string, details: unknown) => void };
type Listener = (event: ServerEvent) => void;

const SINK = Symbol.for('auwla:diagnostics:v1');
const listeners = new Set<Listener>();
let installed: { previous: Sink | undefined; sink: Sink } | null = null;
let liveSequence = 0;
let serverSequence = 0;

function pages(count: unknown): string {
  return count === 1 ? '1 page follows it' : `${typeof count === 'number' ? count : 0} pages follow it`;
}

/** What the server did, in words, from what it reports (`server/src/live.ts`). */
function serverText(event: string, facts: Record<string, unknown>): { text: string; key: string } | null {
  const stamp = (facts.stamp ?? {}) as { key?: unknown; revision?: unknown };
  const key = keyText(facts.key ?? stamp.key);
  const revision = facts.revision ?? stamp.revision;
  const source = String(facts.source ?? '');
  if (event === 'subscribe') return { key, text: `a page started following ${key} (${pages(facts.subscribers)})` };
  if (event === 'unsubscribe') return { key, text: `a page stopped following ${key} (${pages(facts.subscribers)})` };
  if (event === 'invalidate') {
    return { key, text: facts.reason === 'no-active-match'
      ? `${key} changed → revision ${String(revision)}, no page follows it`
      : `${key} changed → revision ${String(revision)} (${pages(facts.subscribers)})` };
  }
  if (event === 'query-started') return { key, text: `ran ${source} again for ${key} revision ${String(revision)}` };
  if (event === 'query-delivered') return { key, text: `sent ${source} for ${key} revision ${String(revision)}` };
  if (event === 'query-discarded') return { key, text: `dropped a ${source} result older than ${key} revision ${String(revision)}` };
  return null;
}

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

function receive(domain: string, event: string, details: unknown): void {
  const facts = (details ?? {}) as Record<string, unknown>;
  let reported: ServerEvent | null = null;
  if (domain === 'server' && (event === 'request-started' || event === 'request-finished' || event === 'request-failed')) {
    reported = {
      type: 'call',
      id: Number(facts.id),
      name: String(facts.name ?? ''),
      method: String(facts.method ?? 'GET'),
      transport: String(facts.transport ?? 'call'),
      status: typeof facts.status === 'number' ? facts.status : null,
      ms: typeof facts.ms === 'number' ? facts.ms : null,
      failed: event === 'request-failed',
      updates: updatedKeys(facts.updates),
    };
  } else if (domain === 'live' && event === 'snapshot-simulated') {
    reported = { type: 'live', id: ++liveSequence, name: String(facts.source ?? ''), key: '', revision: null, simulated: true };
  } else if (domain === 'live' && event === 'snapshot-applied') {
    const stamp = (facts.stamp ?? {}) as { key?: unknown; revision?: unknown };
    reported = {
      type: 'live',
      id: ++liveSequence,
      name: String(facts.source ?? ''),
      key: keyText(stamp.key),
      revision: typeof stamp.revision === 'number' ? stamp.revision : null,
      simulated: false,
    };
  } else if (domain === 'live-server') {
    const words = serverText(event, facts);
    if (words !== null) reported = { type: 'server', id: ++serverSequence, event, ...words, count: 1 };
  }
  if (reported === null) return;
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

/** A call as the panel words it: `POST addNote · 200 · 12 ms`. */
export function callText(call: ServerCall): string {
  const status = call.failed ? 'failed' : call.status === null ? 'waiting…' : String(call.status);
  return [`${call.method} ${call.name}`, status, call.ms === null ? null : `${call.ms} ms`].filter((part) => part !== null).join(' · ');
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
  return 'announced no keys: no live read refreshes (no `updates` on it)';
}

/** The same step again (one for each page following a key) counts on the step before. */
export function addStep(steps: readonly ServerSide[], step: ServerSide): ServerSide[] {
  const last = steps.at(-1);
  if (last !== undefined && last.text === step.text) return [...steps.slice(0, -1), { ...last, count: last.count + step.count }];
  return [...steps, step];
}

/** A server step as the panel words it: `ran getNotes again for notes revision 2 (×2)`. */
export function stepText(step: ServerSide): string {
  return step.count === 1 ? step.text : `${step.text} (×${step.count})`;
}

/** A live read in this page the devtools can hand a made-up value (`@auwla/data`, `offerLiveSimulation`). */
export interface LiveRead {
  readonly name: string;
  value(): unknown;
  apply(value: unknown): void;
}

/** The live reads in this page now, one per name. */
export function liveReads(): LiveRead[] {
  const reads = (globalThis as typeof globalThis & { [key: symbol]: Set<LiveRead> | undefined })[Symbol.for('auwla:live-reads:v1')];
  const found: LiveRead[] = [];
  for (const read of reads ?? []) if (!found.some((other) => other.name === read.name)) found.push(read);
  return found;
}

/** A live read's value as text to edit, or why it can't be. */
export function draftOf(read: LiveRead): string {
  try {
    return JSON.stringify(read.value(), null, 2) ?? 'null';
  } catch {
    return 'null';
  }
}

/** Send `text`, as JSON, to the live read named `name` in this page. Returns what went wrong, if anything. */
export function simulate(name: string, text: string): string | null {
  const read = liveReads().find((candidate) => candidate.name === name);
  if (read === undefined) return `${name} is not on this page any more.`;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return `Not JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
  read.apply(value);
  return null;
}
