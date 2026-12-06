/** Internal development diagnostics; no payloads, retained history, or subscriptions. */
export function liveDiagnosticsEnabled(): boolean {
  return (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && typeof (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === 'boolean'
    ? (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === true
    : (typeof process !== 'undefined' && process.env.NODE_ENV === 'development');
}

/** Function/endpoint name only; request URLs remain in the ordinary HTTP log. */
export function liveDiagnosticName(url: string): string {
  try {
    const name = new URL(url, 'http://memoized.invalid').pathname.split('/').filter(Boolean).at(-1) ?? '/';
    try { return decodeURIComponent(name); } catch { return name; }
  } catch { return 'unknown'; }
}

/** Callers guard detail construction so production delivery does not allocate logs. */
export function reportLiveDiagnostic(
  event: string,
  details: Readonly<Record<string, unknown>>,
  level: 'debug' | 'warn' = 'debug',
): void {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return;
  if (!liveDiagnosticsEnabled()) return;
  try {
    const sink = (globalThis as typeof globalThis & { [key: symbol]: { emit?: (domain: string, event: string, details: unknown) => void } | undefined })[Symbol.for('auwla:diagnostics:v1')];
    sink?.emit?.('live', event, details);
  } catch { /* Optional tooling must never change delivery. */ }
  try { console[level](`[auwla:live] ${event}`, details); }
  catch {
    // A console extension must not change request settlement or source cleanup.
  }
}

/** Stable, opaque metadata identities, shared across duplicate development modules. */
export function liveDiagnosticId(kind: string): string | undefined {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return;
  if (!liveDiagnosticsEnabled()) return;
  try {
    const realm = globalThis as typeof globalThis & { [key: symbol]: number | undefined };
    const key = Symbol.for('auwla:diagnostic-counter:v1');
    return kind + '-' + (realm[key] = (realm[key] ?? 0) + 1);
  } catch { return; }
}

/** Active facts only, no event history or payload copies. Dispose with the owning source. */
export function observeLiveDiagnostic(replay: () => void): () => void {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return () => {};
  if (!liveDiagnosticsEnabled() || typeof window === 'undefined') return () => {};
  try {
    const realm = globalThis as typeof globalThis & { [key: symbol]: Set<() => void> | undefined };
    const key = Symbol.for('auwla:diagnostic-providers:v1');
    const providers = realm[key] ??= new Set();
    if (providers.size >= 512) return () => {};
    providers.add(replay);
    return () => { try { providers.delete(replay); if (!providers.size && realm[key] === providers) delete realm[key]; } catch { /* Ignore tooling tampering. */ } };
  } catch { return () => {}; }
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type Sink = { emit?: (domain: string, event: string, details: unknown) => void };

function diagnosticsSink(): Sink | undefined {
  try {
    return (globalThis as typeof globalThis & { [key: symbol]: Sink | undefined })[Symbol.for('auwla:diagnostics:v1')];
  } catch { return undefined; }
}

let requestSequence = 0;

/**
 * In development, with a diagnostics sink installed (the devtools), each request the data runtime
 * makes is reported to it as `server` events: `request-started` and `request-finished` (or
 * `request-failed`), with the function's name, the method, the status, the time it took and the
 * keys the response says it updated (`x-aw-updates`). No payloads, no console output, and nothing
 * at all without a sink or in production: the request goes as it came.
 */
export function withServerDiagnostics<T extends Fetch>(implementation: T): T {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return implementation;
  if (!liveDiagnosticsEnabled() || diagnosticsSink()?.emit === undefined) return implementation;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const sink = diagnosticsSink();
    if (sink?.emit === undefined) return implementation(input, init);
    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const id = ++requestSequence;
    const name = liveDiagnosticName(url);
    const started = typeof performance === 'undefined' ? Date.now() : performance.now();
    const elapsed = () => Math.round(((typeof performance === 'undefined' ? Date.now() : performance.now()) - started) * 10) / 10;
    // The live channel's own requests (`live-multiplex.ts`) and a streamed read (its body stays
    // open after it answers) are named, so tooling can tell them from a call.
    let transport: 'call' | 'channel' | 'stream' = 'call';
    try {
      if (new URL(url, 'http://memoized.invalid').pathname.endsWith('/_aw/live')) transport = 'channel';
      else if (new Headers(init?.headers).has('x-aw-stream')) transport = 'stream';
    } catch { /* Unreadable headers: a call. */ }
    const emit = (event: string, details: Record<string, unknown>) => {
      try { sink.emit?.('server', event, { id, name, method, transport, ...details }); } catch { /* Tooling must never change delivery. */ }
    };
    emit('request-started', {});
    return implementation(input, init).then((response) => {
      let updates: string | null = null;
      try { updates = response.headers.get('x-aw-updates'); } catch { /* A response without headers. */ }
      emit('request-finished', { status: response.status, ms: elapsed(), ...(updates === null ? {} : { updates }) });
      return response;
    }, (error: unknown) => {
      emit('request-failed', { ms: elapsed(), aborted: (error as { name?: unknown } | null)?.name === 'AbortError' });
      throw error;
    });
  }) as T;
}

/** A live read in this page that the devtools can hand a made-up value ("Simulate message"). */
export interface SimulatedLiveRead {
  /** The read's name: `getNotes`. */
  readonly name: string;
  /** What it holds now. */
  value(): unknown;
  /** Apply `value` as if the server had sent it, in this page only. */
  apply(value: unknown): void;
}

/**
 * In development, keep each live read where the devtools find it (`Symbol.for('auwla:live-reads:v1')`):
 * "Simulate message" hands it a made-up value, in this page only. Nothing in production. Returns
 * the way to remove it, when the read is disposed.
 */
export function offerLiveSimulation(read: SimulatedLiveRead): () => void {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return () => {};
  if (!liveDiagnosticsEnabled() || typeof window === 'undefined') return () => {};
  try {
    const realm = globalThis as typeof globalThis & { [key: symbol]: Set<SimulatedLiveRead> | undefined };
    const reads = realm[Symbol.for('auwla:live-reads:v1')] ??= new Set();
    reads.add(read);
    return () => { try { reads.delete(read); } catch { /* Ignore tooling tampering. */ } };
  } catch { return () => {}; }
}
