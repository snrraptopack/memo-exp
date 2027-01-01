const DIAGNOSTICS_SINK = Symbol.for('auwla:diagnostics:v1');
const DIAGNOSTIC_COUNTER = Symbol.for('auwla:diagnostic-counter:v1');
const DIAGNOSTIC_PROVIDERS = Symbol.for('auwla:diagnostic-providers:v1');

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
  /** What only the devtools get, and the console does not: the value itself. */
  forTools: Readonly<Record<string, unknown>> = {},
): void {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return;
  if (!liveDiagnosticsEnabled()) return;
  try {
    const sink = (globalThis as typeof globalThis & { [key: symbol]: { emit?: (domain: string, event: string, details: unknown) => void } | undefined })[DIAGNOSTICS_SINK];
    sink?.emit?.('live', event, { ...details, ...forTools });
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
    return kind + '-' + (realm[DIAGNOSTIC_COUNTER] = (realm[DIAGNOSTIC_COUNTER] ?? 0) + 1);
  } catch { return; }
}

/** Active facts only, no event history or payload copies. Dispose with the owning source. */
export function observeLiveDiagnostic(replay: () => void): () => void {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return () => {};
  if (!liveDiagnosticsEnabled() || typeof window === 'undefined') return () => {};
  try {
    const realm = globalThis as typeof globalThis & { [key: symbol]: Set<() => void> | undefined };
    const providers = realm[DIAGNOSTIC_PROVIDERS] ??= new Set();
    if (providers.size >= 512) return () => {};
    providers.add(replay);
    return () => { try { providers.delete(replay); if (!providers.size && realm[DIAGNOSTIC_PROVIDERS] === providers) delete realm[DIAGNOSTIC_PROVIDERS]; } catch { /* Ignore tooling tampering. */ } };
  } catch { return () => {}; }
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type Sink = { emit?: (domain: string, event: string, details: unknown) => void };

function diagnosticsSink(): Sink | undefined {
  try {
    return (globalThis as typeof globalThis & { [key: symbol]: Sink | undefined })[DIAGNOSTICS_SINK];
  } catch { return undefined; }
}

/** What a request sends: its body when that is text or fields, else what its address asks for (`{ search }`). */
function sentWith(url: string, body: BodyInit | null | undefined): unknown {
  if (typeof body === 'string') return body;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return [...body].map(([name, value]) => [name, typeof value === 'string' ? value : `file ${value.name}`]);
  }
  try {
    const { search } = new URL(url, 'http://memoized.invalid');
    return search === '' ? undefined : { search };
  } catch { return undefined; }
}

/** The most of an answer that the devtools get, in characters. */
const MOST_OF_AN_ANSWER = 200_000;

/** Gives the text of an answer, read from a copy: the app reads its own. Only text and JSON, and no stream. */
function readAnswer(response: Response, tell: (answer: string) => void): void {
  try {
    const type = response.headers.get('content-type') ?? '';
    if (response.body === null || !/json|^text\/(?!event-stream)/.test(type)) return;
    response.clone().text().then((text) => tell(text.slice(0, MOST_OF_AN_ANSWER)), () => { /* The request was dropped. */ });
  } catch { /* A response of a test or a shim, that cannot be copied. */ }
}

let requestSequence = 0;

/**
 * In development, with a diagnostics sink installed (the devtools), each request the data runtime
 * makes is reported to it as `server` events: `request-started` and `request-finished` (or
 * `request-failed`), with the function's name, the method, the status, the time it took and the
 * keys the response says it updated (`x-aw-updates`). A call also tells what was sent (`sent`), and, in
 * `request-answered`, the text that came back. No console output, and nothing at all without a sink or in
 * production: the request goes as it came.
 */
export function withServerDiagnostics<T extends Fetch>(implementation: T): T {
  if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env !== undefined && (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV === false) return implementation;
  // Check the global devtools sink first: reading `process.env.NODE_ENV` on Node invokes a C++ env
  // lookup, and without an attached sink diagnostics are always a no-op.
  if (diagnosticsSink()?.emit === undefined || !liveDiagnosticsEnabled()) return implementation;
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
    emit('request-started', transport === 'call' ? { sent: sentWith(url, init?.body) } : {});
    return implementation(input, init).then((response) => {
      if (transport === 'call') readAnswer(response, (answer) => emit('request-answered', { answer }));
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
