import { AsyncLocalStorage } from 'node:async_hooks';
import { encodeLiveFrame as frame, LivePatchEncoder } from './live-patch';
import { liveDiagnosticsEnabled, reportLiveDiagnostic, liveDiagnosticName } from '@auwla/data/internal';
import { isServerPageUpdates, type ServerPageUpdates } from './page-definition';
import { isPageContent, type PageContent } from '@auwla/runtime';
import { resolveLiveHeartbeatInterval } from './live-heartbeat';
import { errorReference } from './handler-results';
import { inDevelopment } from './json-check';
import type { LiveRefreshScope, RefreshSample, RefreshValue } from './live-refresh';
import type { LiveAccessCheck } from './live-access';

/** Internal invalidation and delivery protocol; no authored SSE endpoints. */
export type LiveKey = readonly (string | number | boolean | null)[];
export interface LiveStamp {
  epoch: string;
  key: string;
  revision: number;
  /** With a bus: other instances' revisions this read includes, by epoch (`LiveHub.covers`). */
  covers?: Readonly<Record<string, number>>;
}
type StreamErrorReporter = (error: unknown) => void | Promise<void>;

export async function reportStreamError(error: unknown, request: Request, report?: StreamErrorReporter): Promise<void> {
  if (report === undefined) {
    console.error(`[auwla] Stream failed: ${request.method} ${new URL(request.url).pathname} (reference ${errorReference(error)})`, error);
    return;
  }
  try { await report(error); }
  catch (reportError) {
    console.error('[auwla] Stream error reporter failed', reportError);
    console.error('[auwla] Original stream failure', error);
  }
}

/** How often to check a live read whose data changes where the server isn't told: `'30s'`, `'5m'`. */
export type LiveRefresh = `${number}s` | `${number}m`;

/** A function's `refresh`: fixed milliseconds, or the author's callback choosing from each result. */
export type LiveRefreshPlan = number | ((result: unknown) => unknown);

/** `'30s'` → 30000. At least a second, so a typo can't turn into a request storm. */
export function liveRefreshMilliseconds(value: unknown): number {
  const match = typeof value === 'string' ? /^(\d+(?:\.\d+)?)(s|m)$/.exec(value) : null;
  const milliseconds = match === null ? NaN : Number(match[1]) * (match[2] === 'm' ? 60_000 : 1000);
  if (!(milliseconds >= 1000)) {
    throw new TypeError(`auwla: refresh takes a duration like '30s' or '5m', at least '1s' (got ${JSON.stringify(value)})`);
  }
  return milliseconds;
}

// The native host and generated routes can load separate module instances, so a brand on
// the error, not `instanceof`, recognizes a rejection.
const REJECTION = Symbol.for('auwla:live-query-rejection');

/** What an `error()` returned by a live read tells its reader, as a plain GET would. */
export interface LiveRejection { readonly message: string; readonly status: number; readonly data: unknown }

/**
 * A live read answered with an error response, such as `error({ message }, { status: 503 })`.
 * Its status and body are public, exactly as on a plain GET, and it isn't a server failure, so
 * it isn't reported as one.
 */
export async function liveQueryRejection(response: Response): Promise<Error> {
  const data: unknown = response.headers.get('content-type')?.includes('json')
    ? await response.json().catch(() => undefined)
    : await response.text().then(text => text === '' ? undefined : text, () => undefined);
  const explained = data !== null && typeof data === 'object' &&
    typeof (data as { message?: unknown }).message === 'string' &&
    (data as { message: string }).message.trim() !== ''
    ? (data as { message: string }).message : null;
  const rejection: LiveRejection = {
    message: explained ?? `Request failed with status ${response.status}`,
    status: response.status,
    data,
  };
  return Object.defineProperty(new Error(rejection.message), REJECTION, { value: rejection });
}

/** The public fields of a rejection, or undefined for an ordinary failure, which stays private. */
export function liveRejection(error: unknown): LiveRejection | undefined {
  return error !== null && typeof error === 'object'
    ? Reflect.get(error, REJECTION) as LiveRejection | undefined
    : undefined;
}

/**
 * An error frame's fields: a rejection's public status, message and body; for any other failure, the
 * reference of its line in the server's log, and in development only, the failure's own message.
 */
export function liveErrorFields(error: unknown): Record<string, unknown> {
  const rejection = liveRejection(error);
  if (rejection !== undefined) return { message: rejection.message, status: rejection.status, data: rejection.data };
  return {
    message: 'Live query failed',
    reference: errorReference(error),
    ...(inDevelopment() ? { cause: error instanceof Error ? error.message : String(error) } : {}),
  };
}

/** Internal sentinel prefix separating tenant/workspace partitions inside a shared `LiveHub`. */
export const LIVE_PARTITION_SENTINEL = '__aw_p';

/**
 * Active Durable Object host name (e.g. `p:acme:0` vs `p:acme:1`) on Cloudflare Workers.
 * Multiple sharded DO instances can share one Worker isolate and `LiveHub`, so each DO's
 * `publish()` only wakes listeners registered in that same DO's I/O context.
 */
const activeLiveHost = new AsyncLocalStorage<string | undefined>();

export function runWithLiveHost<T>(host: string | undefined, work: () => T): T {
  return activeLiveHost.getStore() === host ? work() : activeLiveHost.run(host, work);
}

export function currentLiveHost(): string | undefined {
  return activeLiveHost.getStore();
}

/** Scope a live key to a partition when set, keeping unpartitioned keys untouched. */
export function scopedLiveKey(key: LiveKey, partition: string | undefined): LiveKey {
  return partition === undefined ? key : [LIVE_PARTITION_SENTINEL, partition, ...key];
}

/** A live key as text, checked: a nonempty array of finite JSON primitives. */
export function liveKeyText(key: LiveKey): string {
  if (!Array.isArray(key) || key.length === 0 || key.some(part =>
    part !== null && typeof part !== 'string' && typeof part !== 'boolean' &&
    (typeof part !== 'number' || !Number.isFinite(part)))) {
    throw new TypeError('Live keys must be nonempty arrays of finite JSON primitives');
  }
  return JSON.stringify(key);
}

/** At most this many other instances' revisions are kept for one read (`LiveHub.covers`). */
const MAX_COVERED_INSTANCES = 16;

export class LiveHub {
  readonly epoch = crypto.randomUUID();
  private readonly revisions = new Map<string, number>();
  private readonly listeners = new Map<string, Set<() => void>>();
  /** DO host identity for each listener on Cloudflare Workers so sharded DOs stay I/O-isolated. */
  private readonly listenerHosts = new WeakMap<() => void, string>();
  /** Active query keys below each structural prefix; unrelated families are never scanned. */
  private readonly descendants = new Map<string, Set<string>>();
  /** Active partitions with at least one subscribed key, for global invalidations without a partition. */
  private readonly partitions = new Map<string, number>();
  /**
   * For each read, the latest revision of each other instance whose change it has taken in, by that
   * instance's epoch (`live-bus.ts`). A page that changed data through another instance confirms its
   * change against these, since that instance's stamps don't compare with this one's.
   */
  private readonly covers = new Map<string, Map<string, number>>();
  private revision = 0;
  /** Set when the app has a bus: stamps then say which other instances' changes a read includes. */
  sharesChanges = false;
  onActivity: ((active: boolean) => void) | undefined;
  onPartitionActivity: ((partition: string, active: boolean) => void) | undefined;

  key(key: LiveKey): string {
    return liveKeyText(key);
  }
  stamp(key: string): LiveStamp {
    const stamp: LiveStamp = { epoch: this.epoch, key, revision: this.revisions.get(key) ?? this.revision };
    if (!this.sharesChanges) return stamp;
    return { ...stamp, covers: Object.fromEntries(this.covers.get(key) ?? []) };
  }
  private prefixes(key: LiveKey): string[] {
    // As `JSON.stringify(key.slice(0, length))` writes each, without a slice for every one.
    const prefixes: string[] = [];
    let parts = '';
    for (const part of key) {
      parts = parts === '' ? JSON.stringify(part) : `${parts},${JSON.stringify(part)}`;
      prefixes.push(`[${parts}]`);
    }
    return prefixes;
  }
  /** `from`: the stamp another instance gave this change, when it came over the bus. */
  invalidate(
    input: LiveKey,
    from?: { readonly epoch: string; readonly revision: number },
    partition?: string,
  ): LiveStamp {
    const scoped = scopedLiveKey(input, partition);
    const key = this.key(scoped);
    const revision = ++this.revision;
    // Nobody reads anything live: no query to find, and none to wake.
    if (this.listeners.size === 0 && !liveDiagnosticsEnabled()) return { epoch: this.epoch, key, revision };
    const affected = new Set<string>();
    const collect = (target: LiveKey, targetText: string) => {
      for (const descendant of this.descendants.get(targetText) ?? []) affected.add(descendant);
      for (const prefix of this.prefixes(target)) {
        if (this.listeners.has(prefix)) affected.add(prefix);
      }
    };
    collect(scoped, key);
    // A global invalidation (no partition) also reaches every active partition on this hub.
    if (partition === undefined && input[0] !== LIVE_PARTITION_SENTINEL && this.partitions.size > 0) {
      for (const activePartition of this.partitions.keys()) {
        const partitioned = scopedLiveKey(input, activePartition);
        collect(partitioned, this.key(partitioned));
      }
    }
    // Advance every affected query before waking any of them. One mutation
    // cursor covers its ancestors and descendants without an expanding header.
    for (const query of affected) this.revisions.set(query, revision);
    // A read started from here on includes the other instance's change.
    if (from !== undefined) for (const query of affected) this.cover(query, from.epoch, from.revision);
    if (liveDiagnosticsEnabled()) reportLiveDiagnostic('invalidate', {
      key, revision, epoch: this.epoch, matchedKeys: [...affected],
      subscribers: [...affected].reduce((count, query) => count + (this.listeners.get(query)?.size ?? 0), 0),
      // An empty match can be legitimate: no query may be mounted yet.
      reason: affected.size === 0 ? 'no-active-match' : 'matched',
    });
    const activeHost = currentLiveHost();
    for (const query of affected) {
      for (const listener of [...this.listeners.get(query) ?? []]) {
        const listenerHost = this.listenerHosts.get(listener);
        if (activeHost !== undefined && listenerHost !== undefined && listenerHost !== activeHost) continue;
        listener();
      }
    }
    return { epoch: this.epoch, key, revision };
  }
  private cover(query: string, epoch: string, revision: number): void {
    let covered = this.covers.get(query);
    if (covered === undefined) this.covers.set(query, covered = new Map());
    if ((covered.get(epoch) ?? -1) >= revision) return;
    // Most recent last, so the oldest instance (one long replaced, usually) is the one dropped.
    covered.delete(epoch);
    covered.set(epoch, revision);
    if (covered.size > MAX_COVERED_INSTANCES) covered.delete(covered.keys().next().value!);
  }
  subscribe(key: string, listener: () => void, parsed = JSON.parse(key) as LiveKey): () => void {
    const prefixes = this.prefixes(parsed);
    const keyPartition = parsed[0] === LIVE_PARTITION_SENTINEL && typeof parsed[1] === 'string' ? parsed[1] : undefined;
    let listeners = this.listeners.get(key);
    if (listeners === undefined) {
      const activate = this.listeners.size === 0;
      this.listeners.set(key, listeners = new Set());
      this.revisions.set(key, this.revision);
      if (keyPartition !== undefined) {
        const previous = this.partitions.get(keyPartition) ?? 0;
        this.partitions.set(keyPartition, previous + 1);
        if (previous === 0) this.onPartitionActivity?.(keyPartition, true);
      }
      for (const prefix of prefixes) {
        let queries = this.descendants.get(prefix);
        if (queries === undefined) this.descendants.set(prefix, queries = new Set());
        queries.add(key);
      }
      if (activate) this.onActivity?.(true);
    }
    listeners.add(listener);
    const host = currentLiveHost();
    if (host !== undefined) this.listenerHosts.set(listener, host);
    if (liveDiagnosticsEnabled()) reportLiveDiagnostic('subscribe', { key, subscribers: listeners.size, epoch: this.epoch });
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners!.delete(listener);
      if (liveDiagnosticsEnabled()) reportLiveDiagnostic('unsubscribe', { key, subscribers: listeners!.size, epoch: this.epoch });
      if (listeners!.size === 0) {
        this.listeners.delete(key); this.revisions.delete(key); this.covers.delete(key);
        if (keyPartition !== undefined) {
          const remaining = (this.partitions.get(keyPartition) ?? 1) - 1;
          if (remaining <= 0) {
            this.partitions.delete(keyPartition);
            this.onPartitionActivity?.(keyPartition, false);
          } else {
            this.partitions.set(keyPartition, remaining);
          }
        }
        for (const prefix of prefixes) {
          const queries = this.descendants.get(prefix)!;
          queries.delete(key);
          if (queries.size === 0) this.descendants.delete(prefix);
        }
        if (this.listeners.size === 0) this.onActivity?.(false);
      }
    };
  }
}

const hubs = new WeakMap<object, LiveHub>();
export function liveHub(services: object): LiveHub {
  let hub = hubs.get(services);
  if (hub === undefined) hubs.set(services, hub = new LiveHub());
  return hub;
}

const encoder = new TextEncoder();

export interface LiveQueryValue { value: unknown; stamp: LiveStamp }
export interface LiveSubscription {
  next(): Promise<IteratorResult<LiveQueryValue>>;
  cancel(): void;
  fail(error:unknown):void;
}

/** Transport-independent query lifetime: one pending read, no heartbeat or wire queue. */
export function createLiveSubscription(
  hub: LiveHub,
  key: string,
  request: Request,
  /** Runs the function. `shared`: for every reader of a refresh group, in the scope that group gives it. */
  query: (signal: AbortSignal, shared?: boolean) => Promise<unknown>,
  onError?: StreamErrorReporter,
  /** The function's `refresh`: how often to check a source that can't say it changed. */
  refresh?: LiveRefreshPlan,
  sharedRefresh?: LiveRefreshScope,
  /** The reader's middleware, run again before each read after the first (`live-access.ts`). */
  access?: LiveAccessCheck,
): LiveSubscription {
  const abort = new AbortController();
  // The first read's middleware ran when the stream opened. Every later value this reader is sent,
  // its own read or one shared with others, is checked first: a session that ended ends the read.
  let opened = false;
  const admit = async (): Promise<void> => {
    if (access === undefined) return;
    const refused = await access(abort.signal);
    if (refused !== undefined) throw await liveQueryRejection(refused);
  };
  let dirty = true;
  let wake: (() => void) | undefined;
  let rendering: { updates: ServerPageUpdates; iterator: AsyncIterator<PageContent>; stamp: LiveStamp } | undefined;
  let committed = false;
  // A refresh check reruns the read without a change being announced. Its reader gets a value
  // only when the result differs from the last one it was sent, so nothing re-renders for nothing.
  let recheck = false;
  let delivered: string | undefined;
  // The next check is scheduled after each result, never on a fixed clock, so checks can't
  // overlap and a callback can change the pace, or pause it with `false`.
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let interval: number | undefined;
  let leaveRefresh: (() => void) | undefined;
  let sharedValue: RefreshValue | undefined;
  let sharedFailure: { error: unknown } | undefined;
  // After a first read that gave data, the read a change asks for can be shared with the readers
  // whose identity is the same. The first read stays this reader's own: its middleware ran for it.
  let shareable = false;
  const readAfterChange = (revision: number): Promise<unknown> => {
    const identity = shareable && sharedRefresh !== undefined ? sharedRefresh.identity() : undefined;
    if (sharedRefresh === undefined || identity === undefined) return query(abort.signal);
    return sharedRefresh.pool.read(hub, identity, revision, signal => sharedRefresh.run(() => query(signal, true)), abort.signal);
  };
  const armCheck = () => {
    clearTimeout(checkTimer); checkTimer = undefined;
    if (interval === undefined || abort.signal.aborted) return;
    checkTimer = setTimeout(() => { checkTimer = undefined; recheck = true; wake?.(); }, interval);
  };
  /**
   * When to check again after a result the reader has: the fixed interval, or what the
   * author's callback chooses from that result. A callback that throws, or returns something
   * that isn't a duration or `false`, fails the read like any other server error.
   */
  const intervalAfter = (value: unknown): number | undefined => {
    if (typeof refresh !== 'function') return refresh;
    const choice = refresh(value);
    return choice === false ? undefined : liveRefreshMilliseconds(choice);
  };
  const releaseRefresh = () => {
    leaveRefresh?.();
    leaveRefresh = undefined;
    sharedValue = undefined;
    recheck = false;
    clearTimeout(checkTimer);
    checkTimer = undefined;
  };
  const releaseRender = () => {
    const previous = rendering; rendering = undefined;
    previous?.updates.cancel();
    void previous?.iterator.return?.().catch(() => {});
  };
  const stop = () => {
    if (abort.signal.aborted) return;
    abort.abort();
    releaseRefresh();
    disconnect();
    request.signal.removeEventListener('abort', stop);
    releaseRender();
    wake?.();
  };
  /**
   * Rerun the read for `refresh`, for this reader or for its whole group. There's nothing to
   * deliver (`retry`) when a real change arrived meanwhile (its full read runs next) or the
   * check failed. A failed check keeps the last value: the source is outside, and the
   * next check tries again, so one bad answer from it doesn't end the read.
   */
  const check = async (signal: AbortSignal, shared: boolean): Promise<RefreshSample> => {
    const stamp = hub.stamp(key);
    let value: unknown;
    try { value = await query(signal, shared); }
    catch (error) {
      if (!signal.aborted && liveRejection(error) === undefined) void reportStreamError(error, request, onError);
      return { kind: 'retry' };
    }
    if (isServerPageUpdates(value)) {
      value.cancel();
      if (shared) return { kind: 'separate' };
      dirty = true;
      return { kind: 'retry' };
    }
    // A real change arrived meanwhile: its full read runs next and schedules from its result.
    if (signal.aborted || (!shared && dirty) || stamp.revision !== hub.stamp(key).revision) return { kind: 'retry' };
    if (shared && isPageContent(value)) return { kind: 'separate' };
    return { kind: 'value', frame: { value, stamp }, json: JSON.stringify(value), interval: intervalAfter(value) };
  };

  /**
   * Wait for the next check after a result: with the readers it can be shared with, or alone.
   * A reader its group let go joins again here, with whatever its own check has read by then.
   */
  const schedule = (value: unknown, next: number | undefined) => {
    interval = next;
    const identity = sharedRefresh !== undefined && !isPageContent(value) ? sharedRefresh.identity() : undefined;
    if (sharedRefresh === undefined || identity === undefined) {
      armCheck();
      return;
    }
    leaveRefresh = sharedRefresh.pool.join(hub, identity, interval, {
      identity: sharedRefresh.identity,
      check: signal => sharedRefresh.run(() => check(signal, true)),
      receive(sample) {
        interval = sample.interval;
        sharedValue = sample;
        wake?.();
      },
      fail(error) {
        sharedFailure = { error };
        wake?.();
      },
      separate(checked) {
        leaveRefresh = undefined;
        if (checked !== undefined) {
          schedule(checked.frame.value, checked.interval);
        } else {
          recheck = true;
          wake?.();
        }
      },
    });
  };
  const disconnect = hub.subscribe(key, () => {
    dirty = true;
    releaseRefresh();
    rendering?.updates.cancel();
    wake?.();
  });
  request.signal.addEventListener('abort', stop, { once: true });
  if (request.signal.aborted) stop();
  return {
    cancel: stop,
    fail(error){stop();void reportStreamError(error,request,onError);},
    async next() {
      try {
        const deliver = (value: unknown, stamp: LiveStamp): IteratorResult<LiveQueryValue> => {
          if (liveDiagnosticsEnabled()) reportLiveDiagnostic('query-delivered', { source: liveDiagnosticName(request.url), stamp });
          return {done:false,value:{value,stamp}};
        };
        while (!abort.signal.aborted) {
          if (sharedFailure !== undefined) throw sharedFailure.error;
          if (dirty) {
            // A full read supersedes a pending refresh check.
            releaseRender(); dirty = false; recheck = false;
            const stamp = hub.stamp(key);
            if (liveDiagnosticsEnabled()) reportLiveDiagnostic('query-started', { source: liveDiagnosticName(request.url), stamp });
            const sharing = shareable;
            if (opened) await admit();
            opened = true;
            if (abort.signal.aborted) break;
            const value = await readAfterChange(stamp.revision);
            if (abort.signal.aborted) { if (isServerPageUpdates(value) && !sharing) value.cancel(); break; }
            if (sharing && (isServerPageUpdates(value) || isPageContent(value))) {
              // A page can't be shared: each reader renders its own.
              shareable = false;
              dirty = true;
              continue;
            }
            if (dirty || stamp.revision !== hub.stamp(key).revision) {
              if (isServerPageUpdates(value)) value.cancel();
              if (liveDiagnosticsEnabled()) reportLiveDiagnostic('query-discarded', {
                reason: 'invalidated-during-read', source: liveDiagnosticName(request.url), stamp, current: hub.stamp(key),
              });
              continue;
            }
            if (isServerPageUpdates(value)) {
              rendering = { updates: value, iterator: value[Symbol.asyncIterator](), stamp };
              // A page has no data result for a callback to read; only a fixed interval applies.
              if (typeof refresh === 'number') { interval = refresh; armCheck(); }
            } else {
              committed = true;
              shareable = !isPageContent(value);
              if (refresh !== undefined) {
                delivered = JSON.stringify(value);
                schedule(value, intervalAfter(value));
              }
              return deliver(value, stamp);
            }
          }
          if (sharedValue !== undefined) {
            const sample = sharedValue;
            sharedValue = undefined;
            if (sample.json === delivered) continue;
            // Read for the group: this reader may no longer see it.
            await admit();
            if (abort.signal.aborted) break;
            delivered = sample.json;
            return deliver(sample.frame.value, sample.frame.stamp);
          }
          if (recheck && !rendering) {
            recheck = false;
            // A scheduled check also checks access, so a session that ended is noticed then too.
            await admit();
            if (abort.signal.aborted) break;
            const sample = await check(abort.signal, false);
            if (dirty || abort.signal.aborted) continue;
            if (sample.kind === 'value') schedule(sample.frame.value, sample.interval);
            else armCheck(); // Same pace: only a result the reader has can change it.
            if (sample.kind === 'value' && sample.json !== delivered) {
              delivered = sample.json;
              return deliver(sample.frame.value, sample.frame.stamp);
            }
            continue;
          }
          if (rendering) {
            const current = rendering;
            let next: IteratorResult<PageContent>;
            try { next = await current.iterator.next(); }
            catch (error) { if (dirty && !abort.signal.aborted) { releaseRender(); continue; } throw error; }
            if (abort.signal.aborted) break;
            if (dirty || current.stamp.revision !== hub.stamp(key).revision) { dirty = true; releaseRender(); continue; }
            if (next.done) { releaseRender(); continue; }
            // First visits reveal ready regions; revalidations retain the last
            // complete result instead of flashing nested loading fallbacks.
            if (committed && next.value.progress?.complete === false) continue;
            if (next.value.progress?.complete !== false) committed = true;
            return deliver(next.value, current.stamp);
          }
          await new Promise<void>(resolve => { wake = resolve; });
          wake = undefined;
        }
        return {done:true,value:undefined};
      } catch (error) {
        const failed = !abort.signal.aborted;
        stop();
        if (!failed) return {done:true,value:undefined};
        if (liveRejection(error) === undefined) void reportStreamError(error,request,onError);
        throw error;
      }
    },
  };
}

/** Direct SSE remains a supported transport over the same subscription engine. */
export function liveResponse(hub: LiveHub, key: string, request: Request,
  query: (signal: AbortSignal, shared?: boolean) => Promise<unknown>, onError?: StreamErrorReporter,
  heartbeatInterval?: number,
  refresh?: LiveRefreshPlan,
  sharedRefresh?: LiveRefreshScope,
  access?: LiveAccessCheck,
): Response {
  const interval = resolveLiveHeartbeatInterval(heartbeatInterval);
  const subscription=createLiveSubscription(hub,key,request,query,onError,refresh,sharedRefresh,access);
  const version=request.headers.get('x-aw-live-patches');
  const patches=version==='1'||version==='2'?new LivePatchEncoder(version==='2'):undefined;
  let pending:Promise<IteratorResult<LiveQueryValue>>|undefined;
  let heartbeat:ReturnType<typeof setTimeout>|undefined;
  let wake:(()=>void)|undefined;
  let stopped=false;
  const stop=()=>{if(stopped)return;stopped=true;subscription.cancel();clearTimeout(heartbeat);wake?.();request.signal.removeEventListener('abort',stop);};
  request.signal.addEventListener('abort',stop,{once:true});
  if(request.signal.aborted)stop();
  const body=new ReadableStream<Uint8Array>({
    async pull(controller){
      try{
        if(stopped){controller.close();return;}
        pending??=subscription.next();
        const next=await Promise.race([pending,new Promise<null>(resolve=>{wake=()=>resolve(null);heartbeat=setTimeout(wake,interval);})]);
        clearTimeout(heartbeat);wake=undefined;
        if(stopped){controller.close();return;}
        if(next===null){try{controller.enqueue(encoder.encode(': heartbeat\n\n'));}catch{stop();}return;}
        pending=undefined;
        if(next.done){controller.close();stop();return;}
        const {value,stamp}=next.value;
        try{controller.enqueue(patches?patches.encode(value,stamp):frame('value',{value,stamp}));}
        catch(error){subscription.fail(error);throw error;}
      }catch(error){
        if(!stopped){controller.enqueue(frame('error',liveErrorFields(error)));controller.close();}
        stop();
      }
    },cancel:stop,
  }, { highWaterMark: 1 });
  return new Response(body, { headers: {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
    // The longest the stream stays quiet: a browser that hears nothing for longer knows it is gone.
    'x-aw-heartbeat': String(interval),
  } });
}

/** Finite generator transport: completion is explicit, and disconnect never restarts it. */
export function generatorResponse(
  request: Request,
  iterator: AsyncIterator<unknown>,
  cancel: () => void,
  onComplete: () => LiveStamp[] = () => [],
  onError?: StreamErrorReporter,
): Response {
  let active = true;
  let delivered = false;
  let last: unknown;
  const stop = () => {
    if (!active) return;
    active = false;
    request.signal.removeEventListener('abort', stop);
    cancel();
    void iterator.return?.().catch(() => {});
  };
  request.signal.addEventListener('abort', stop, { once: true });
  if (request.signal.aborted) stop();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!active) { controller.close(); return; }
      try {
        const next = await iterator.next();
        if (!active) { controller.close(); return; }
        if (!next.done) {
          delivered = true;
          last = next.value;
          controller.enqueue(frame('value', { value: last }));
        } else {
          if (!delivered) throw new Error('A streaming function must yield at least one value');
          // A return value is control flow, not another published payload.
          controller.enqueue(frame('done', { updates: onComplete() }));
          controller.close();
          stop();
        }
      } catch (error) {
        const failed = active;
        try {
          if (failed) controller.enqueue(frame('error', { message: 'Streaming function failed' }));
          controller.close();
        } finally {
          stop();
          if (failed) void reportStreamError(error, request, onError);
        }
      }
    },
    cancel: stop,
  }, { highWaterMark: 1 }), { headers: {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  } });
}
