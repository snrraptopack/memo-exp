/**
 * The shared live connection: every live read of one origin and one set of request headers
 * shares a single stream (`/_aw/live`), and adds or removes itself through control
 * requests. Only the transport is pooled here; each read's cache, readiness and optimistic state
 * stay with its `FetchEntry`. A read the server can't serve on the shared stream, or an origin
 * without it, falls back to its own direct stream (`direct`).
 */
import { getActiveEnvironment } from '@auwla/runtime';
import { missingFunction, reloadForMissingFunction } from './deploy-skew';
import { RequestError, canHeal, liveFrameError, networkError, rejectedTransport } from './errors';
import { abortable } from './request-exec';
import { liveStamp } from './live-stamps';
import { LiveBaseline } from './live-baseline';
import { readStreamFrames, StreamProtocolError, LivePatchBaselineError } from './stream-frames';
import { reconnectDelay, waitToReconnect, watchHeartbeatSilence, watchSilence } from './live-reconnect';
import { serverRequestURL } from './server-base';
import { validateValue } from './schema';
import { responseStreamDecoder } from './response-decoder';
import { notifyDataRuntimeProgress, registerDataRuntimeProvider } from './runtime-lifetime';
import { liveDiagnosticsEnabled, liveDiagnosticId, liveDiagnosticName, observeLiveDiagnostic, reportLiveDiagnostic } from './live-diagnostics';
import type { CoreDataRuntime } from './runtime-core';
import type { FetchEnvironment, StreamDelivery } from './resource';

type Transport = NonNullable<FetchEnvironment['stream']>;
type Descriptor = Parameters<Transport>[0];

/** One live read on the shared connection. */
interface Slot {
  /** Its subscription id on the connection; a recovery gives it a new one. */
  id: string;
  descriptor: Descriptor;
  signal: AbortSignal;
  delivery: StreamDelivery;
  /** Settles with the first value, or the failure before it. */
  first: ReturnType<typeof Promise.withResolvers<unknown>>;
  baseline: LiveBaseline;
  /** Baseline recoveries since the last frame that followed on in sequence. */
  recoveries: number;
  /** Failures that can heal since its last value: each waits twice as long before asking again. */
  failures: number;
  /** Bytes received and not yet handled, against the per-read limit. */
  bytes: number;
  /** Frames are handled one after another, in order. */
  chain: Promise<void>;
  remove: () => void;
}

class SessionExpired extends Error {}

/**
 * A control reached a server that doesn't know the session while its stream is still open: the app
 * runs as several instances, and the load balancer sent the control to another one (FINALIZE L8).
 */
class SessionElsewhere extends Error {}

const endpoint = '/_aw/live';
/** Per-read and per-connection limits on frames received and not yet handled. */
const SLOT_BYTES = 2_097_152;
const CONNECTION_BYTES = 8_388_608;

let nextId = 1;
const identity = () => `q${nextId++}`;


/** Pool only transport; FetchEntry retains cache, readiness and optimistic ownership. */
export function multiplexTransport(environment: FetchEnvironment, runtime: CoreDataRuntime, direct: Transport): Transport {
  const channels = new Map<string, Channel>();
  /** Origins that answered the shared endpoint with 404 or 405: every read there goes direct. */
  const unsupported = new Set<string>();
  /** Origins whose `/_aw/live` WebSocket upgrade didn't open: use SSE `POST /_aw/live` there. */
  const wsUnsupported = new Set<string>();
  /** Paths the server sent to their own stream (`fallback`): later reads of them go direct too. */
  const bypass = new Set<string>();

  const resolveSocket = (): typeof WebSocket | undefined => {
    if (environment.webSocket !== undefined) return environment.webSocket;
    if (environment.nativeFetch === true && typeof location !== 'undefined' && typeof WebSocket === 'function') {
      return WebSocket;
    }
    return undefined;
  };

  class Channel {
    readonly slots = new Map<string, Slot>();
    /** Reads waiting to ask again (`retry`): the channel stays for them, with or without a connection. */
    readonly retrying = new Set<Slot>();
    readonly lifetime = new AbortController();
    controller?: AbortController;
    /** Active WebSocket when connected over WS `/_aw/live`; undefined on SSE transport. */
    socket?: WebSocket;
    /** The session id the server gave this connection, once its first frame arrives. */
    token?: string;
    /** Subscription ids the server has been told about. */
    remote = new Set<string>();
    revision = 1;
    /** Counts connections: frames and controls of an older one are ignored. */
    generation = 0;
    bytes = 0;
    scheduled = false;
    running = false;
    controlling = false;
    reconnectReason: unknown;
    /** The least wait before reconnecting, from the server's last `retry:` field. */
    retryAfter = 0;
    /** The connection was closed to open another at once, as the reader signed in now (`renew`). */
    renewing = false;
    private readonly diagnosticId = liveDiagnosticId('multiplex');
    private diagnosticState = 'connecting';
    private diagnosticAttempt = 0;
    private readonly releaseDiagnostic: () => void;

    constructor(readonly key: string, readonly origin: string, readonly headers: Headers) {
      this.releaseDiagnostic = observeLiveDiagnostic(() => {
        this.connectionDiagnostic(this.diagnosticState, this.diagnosticAttempt);
        for (const slot of this.slots.values()) this.diagnostic('subscription-opened', slot, { sequence: slot.baseline.sequence });
      });
    }

    diagnostic(event: string, slot: Slot, details: Record<string, unknown> = {}): void {
      if (!this.diagnosticId || !liveDiagnosticsEnabled()) return;
      reportLiveDiagnostic(event, {
        source: liveDiagnosticName(slot.descriptor.url),
        method: slot.descriptor.method,
        sourceId: slot.delivery.diagnosticSourceId,
        connectionId: this.diagnosticId,
        subscriptionId: slot.id,
        transport: 'multiplexed',
        ...details,
      });
    }

    connectionDiagnostic(state: string, attempt = 0): void {
      this.diagnosticState = state;
      this.diagnosticAttempt = attempt;
      if (!this.diagnosticId || !liveDiagnosticsEnabled()) return;
      reportLiveDiagnostic('connection-state', { connectionId: this.diagnosticId, transport: 'multiplexed', state, attempt });
    }

    subscribe(descriptor: Descriptor, signal: AbortSignal, delivery: StreamDelivery): Promise<unknown> {
      const slot: Slot = {
        id: identity(), descriptor, signal, delivery, first: Promise.withResolvers<unknown>(),
        baseline: new LiveBaseline(), recoveries: 0, failures: 0, bytes: 0, chain: Promise.resolve(), remove: () => {},
      };
      slot.first.promise.catch(() => {});
      slot.remove = () => {
        if (this.slots.get(slot.id) !== slot) return;
        this.slots.delete(slot.id);
        signal.removeEventListener('abort', slot.remove);
        this.diagnostic('subscription-closed', slot);
        slot.first.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        this.schedule();
      };
      this.slots.set(slot.id, slot);
      signal.addEventListener('abort', slot.remove, { once: true });
      this.diagnostic('subscription-opened', slot);
      if (signal.aborted) {
        slot.remove();
      } else {
        if (this.running) delivery.state(true);
        this.schedule();
      }
      return slot.first.promise;
    }

    fail(slot: Slot, error: unknown): void {
      if (this.slots.get(slot.id) !== slot) return;
      this.slots.delete(slot.id);
      slot.signal.removeEventListener('abort', slot.remove);
      const reason = error instanceof StreamProtocolError ? 'protocol-error'
        : error instanceof RequestError ? 'request-error' : 'stream-error';
      this.diagnostic('subscription-error', slot, { reason });
      if (!slot.signal.aborted) slot.delivery.state(false, error);
      slot.first.reject(error);
      this.schedule();
    }

    /**
     * A read whose function failed in a way that can heal (`canHeal`): its last value stays, with the
     * error beside it, and it is asked for again under a new id, after a wait (`reconnectDelay`).
     */
    retry(slot: Slot, error: unknown): void {
      if (this.slots.get(slot.id) !== slot) return;
      this.slots.delete(slot.id);
      this.diagnostic('subscription-error', slot, { reason: 'retrying', attempt: slot.failures + 1 });
      slot.delivery.state(true, error);
      this.retrying.add(slot);
      const resubscribe = () => {
        slot.signal.removeEventListener('abort', cancel);
        this.retrying.delete(slot);
        if (slot.signal.aborted) return;
        slot.id = identity();
        slot.baseline.reset();
        this.slots.set(slot.id, slot);
        this.schedule();
      };
      const timer = setTimeout(resubscribe, reconnectDelay(slot.failures++));
      const cancel = () => {
        clearTimeout(timer);
        this.retrying.delete(slot);
        slot.first.reject(slot.signal.reason ?? new DOMException('Aborted', 'AbortError'));
        this.schedule();
      };
      slot.signal.addEventListener('abort', cancel, { once: true });
      this.schedule();
    }

    /** Move a read to its own direct stream, and send later reads of its path there too. */
    fallback(slot: Slot, reason = 'response-requires-direct-transport'): void {
      if (this.slots.get(slot.id) !== slot) return;
      this.diagnostic('subscription-fallback', slot, { reason });
      bypass.add(new URL(slot.descriptor.url, this.origin).pathname);
      this.slots.delete(slot.id);
      slot.signal.removeEventListener('abort', slot.remove);
      this.schedule();
      void direct(slot.descriptor, slot.signal, slot.delivery).then(slot.first.resolve, slot.first.reject);
    }

    /**
     * Open a new connection now (`reloadData`, after signing in or out). The server keeps a session
     * for the credentials that opened it, and would refuse this one's next control with 403; a new
     * connection is opened as the reader signed in now, with no backoff.
     */
    renew(): void {
      if (!this.running || this.controller === undefined || this.controller.signal.aborted) return;
      this.renewing = true;
      this.controller.abort();
    }

    /** Once per microtask: close an empty connection, open one, or send the changed subscriptions. */
    schedule(): void {
      if (this.scheduled) return;
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        if (!this.slots.size && this.retrying.size) {
          // Nothing to read until a retry comes due: the connection closes when the server hears
          // the failed read is gone, and the retry opens the next one.
          if (this.running && this.token) void this.controls();
          return;
        }
        if (!this.slots.size) {
          this.releaseDiagnostic();
          this.connectionDiagnostic('closed');
          this.lifetime.abort();
          this.controller?.abort();
          channels.delete(this.key);
          return;
        }
        if (!this.running) {
          this.running = true;
          void this.run();
        } else if (this.token) {
          void this.controls();
        }
      });
    }

    descriptors(ids: Iterable<string>): { id: string; url: string; page: boolean }[] {
      return [...ids].flatMap((id) => {
        const slot = this.slots.get(id);
        if (!slot) return [];
        const url = new URL(slot.descriptor.url, this.origin);
        return [{ id, url: url.pathname + url.search, page: !!responseStreamDecoder(slot.descriptor.schema) }];
      });
    }

    /** Tell the server which reads joined or left, until it knows them all. */
    async controls(): Promise<void> {
      if (this.controlling || !this.token || !this.controller) return;
      if (this.socket !== undefined) {
        if (this.socket.readyState !== 1) return;
        const subscribe = this.descriptors([...this.slots.keys()].filter((id) => !this.remote.has(id)));
        const unsubscribe = [...this.remote].filter((id) => !this.slots.has(id));
        if (!subscribe.length && !unsubscribe.length) return;
        try {
          this.revision++;
          this.socket.send(JSON.stringify({ version: 1, revision: this.revision, subscribe, unsubscribe }));
          for (const id of unsubscribe) this.remote.delete(id);
          for (const item of subscribe) this.remote.add(item.id);
        } catch (error) {
          this.reconnectReason = error;
          this.controller.abort();
        }
        return;
      }
      this.controlling = true;
      const controller = this.controller;
      const generation = this.generation;
      try {
        while (this.token && !controller.signal.aborted && generation === this.generation) {
          const subscribe = this.descriptors([...this.slots.keys()].filter((id) => !this.remote.has(id)));
          const unsubscribe = [...this.remote].filter((id) => !this.slots.has(id));
          if (!subscribe.length && !unsubscribe.length) return;
          const headers = this.requestHeaders();
          headers.set('x-aw-session', this.token);
          const response = await environment.fetch()(this.origin + endpoint, {
            method: 'POST', headers, signal: controller.signal,
            body: JSON.stringify({ version: 1, session: this.token, revision: this.revision + 1, subscribe, unsubscribe }),
          }).then(undefined, rejectedTransport);
          await response.body?.cancel();
          if (response.status === 409 && response.headers.get('x-aw-session') === 'unknown' && !controller.signal.aborted) {
            throw new SessionElsewhere('Live session is on another instance');
          }
          if (response.status === 409) throw new SessionExpired('Live session expired');
          // A session belongs to the credentials that opened it; after sign-in
          // or sign-out the server refuses it. Reopen as the current reader.
          if (response.status === 403) throw new SessionExpired('Live session credentials changed');
          if (missingFunction(response)) await reloadForMissingFunction();
          if (response.status !== 204) throw new RequestError('Live subscription control rejected', { kind: 'http', status: response.status });
          this.revision++;
          for (const id of unsubscribe) this.remote.delete(id);
          for (const item of subscribe) this.remote.add(item.id);
        }
      } catch (error) {
        if (error instanceof SessionElsewhere && generation === this.generation) {
          // Each read gets a stream of its own, which any instance can serve: the app's bus brings
          // changes made on the others (`serve({ bus })`). Later reads from this origin go direct too.
          unsupported.add(this.origin);
          for (const slot of Array.from(this.slots.values())) this.fallback(slot, 'session-on-another-instance');
          controller.abort();
        } else if (generation === this.generation && !controller.signal.aborted) {
          this.reconnectReason = error;
          controller.abort();
        }
      } finally {
        this.controlling = false;
        if (this.controller !== controller) this.schedule();
      }
    }

    requestHeaders(): Headers {
      const headers = new Headers(this.headers);
      headers.set('content-type', 'application/json');
      headers.set('x-aw-multiplex', '1');
      return headers;
    }

    /** One frame from the shared stream. Each read's frames are handled in order, on its chain. */
    receive(event: string, frame: Record<string, unknown>, size: number, generation: number, signal: AbortSignal): void {
      if (event === 'session') {
        if (this.token || frame.version !== 1 || typeof frame.session !== 'string' || !/^[-\w]{1,128}$/.test(frame.session)) {
          throw new StreamProtocolError('Invalid live session');
        }
        this.token = frame.session;
        this.schedule();
        return;
      }
      if (event === 'session-error') {
        throw new StreamProtocolError(typeof frame.message === 'string' ? frame.message : 'Live session failed');
      }
      if (!this.token || typeof frame.sub !== 'string' || !/^[-\w]{1,80}$/.test(frame.sub)) {
        throw new StreamProtocolError('Missing live subscription identity');
      }
      const slot = this.slots.get(frame.sub);
      if (!slot) return; // Late frames for retired subscriptions are inert.
      const id = slot.id;
      if (slot.bytes + size > SLOT_BYTES || this.bytes + size > CONNECTION_BYTES) {
        this.fail(slot, new StreamProtocolError('Live subscription delivery capacity exceeded'));
        return;
      }
      slot.bytes += size;
      this.bytes += size;
      const current = () => this.generation === generation && this.slots.get(id) === slot && slot.id === id && !signal.aborted;

      slot.chain = slot.chain.then(async () => {
        if (!current()) return;
        if (event === 'fallback') {
          this.fallback(slot);
          return;
        }
        if (event === 'error') throw liveFrameError(frame, 'Live query failed', slot.descriptor.url);
        const stamp = liveStamp(frame.stamp);
        if (!stamp) throw new StreamProtocolError('Missing live query cursor');
        if (event === 'value') {
          if (!Object.hasOwn(frame, 'value')) throw new StreamProtocolError('Missing streaming value');
          if (slot.baseline.replace(frame.value, frame.seq)) slot.recoveries = 0;
          slot.failures = 0;
        } else if (event === 'patch') {
          slot.baseline.patch(frame.base, frame.seq, frame.patch);
          slot.recoveries = 0;
        } else {
          throw new StreamProtocolError(`Unknown streaming event '${event}'`);
        }
        const input = slot.baseline.current();
        this.diagnostic(event === 'patch' ? 'patch-received' : 'frame-received', slot, { stamp, sequence: slot.baseline.sequence });
        const schema = slot.descriptor.schema;
        const value = schema ? await abortable(() => validateValue(schema, input), signal) : input;
        if (generation !== this.generation || this.slots.get(id) !== slot || slot.signal.aborted || signal.aborted) return;
        slot.delivery.value(value, stamp);
        notifyDataRuntimeProgress(runtime);
        slot.first.resolve(value);
      }).catch((error) => {
        if (this.generation !== generation || this.slots.get(id) !== slot || signal.aborted) return;
        // A patch that doesn't fit: subscribe again under a new id, for a fresh full value. Once.
        if (error instanceof LivePatchBaselineError && ++slot.recoveries <= 1) {
          this.diagnostic('baseline-recovery', slot, { reason: 'patch-baseline-mismatch' });
          this.slots.delete(id);
          slot.id = identity();
          slot.baseline.reset();
          this.slots.set(slot.id, slot);
          this.schedule();
        } else if (canHeal(error)) {
          this.retry(slot, error);
        } else {
          this.fail(slot, error);
        }
      }).finally(() => {
        if (generation === this.generation) {
          slot.bytes -= size;
          this.bytes -= size;
        }
      });
    }

    /** Run one WebSocket-backed `/_aw/live` connection; returns `'fallback'` if upgrade fails before handshake. */
    runWebSocket(
      Socket: typeof WebSocket,
      controller: AbortController,
      generation: number,
      subscribe: { id: string; url: string; page: boolean }[],
    ): Promise<'fallback' | 'rotate' | 'closed'> {
      return new Promise((resolve, reject) => {
        const httpUrl = serverRequestURL(new URL(endpoint, this.origin));
        const wsUrl = `${httpUrl.protocol === 'https:' ? 'wss:' : 'ws:'}//${httpUrl.host}${httpUrl.pathname}${httpUrl.search}`;
        let ws: WebSocket;
        try {
          ws = new Socket(wsUrl);
        } catch {
          resolve('fallback');
          return;
        }
        let settled = false;
        let receivedSession = false;
        let planned = false;
        let silence: { heard(): void; stop(): void } | undefined;
        let pingTimer: ReturnType<typeof setInterval> | undefined;

        const cleanup = () => {
          if (pingTimer !== undefined) {
            clearInterval(pingTimer);
            pingTimer = undefined;
          }
          silence?.stop();
          silence = undefined;
          controller.signal.removeEventListener('abort', onAbort);
          if (this.socket === ws) this.socket = undefined;
        };
        const done = (outcome: 'fallback' | 'rotate' | 'closed') => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(outcome);
        };
        const failWith = (error: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          try { ws.close(); } catch {}
          reject(error);
        };
        const onAbort = () => {
          try { ws.close(1000, 'Live session closed'); } catch {}
          done(planned ? 'rotate' : 'closed');
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });

        ws.addEventListener('open', () => {
          if (settled || controller.signal.aborted) {
            try { ws.close(); } catch {}
            return;
          }
          this.socket = ws;
          try {
            ws.send(JSON.stringify({
              version: 1,
              revision: 1,
              subscribe,
              unsubscribe: [],
              contentType: this.headers.get('content-type') ?? undefined,
            }));
          } catch {
            if (!receivedSession) done('fallback');
            else done('closed');
          }
        });

        ws.addEventListener('message', (event) => {
          if (settled || controller.signal.aborted) return;
          silence?.heard();
          const raw = typeof event.data === 'string' ? event.data : '';
          if (raw === '') return;
          let parsed: { event?: unknown; data?: unknown };
          try {
            parsed = JSON.parse(raw) as { event?: unknown; data?: unknown };
          } catch (error) {
            failWith(error);
            return;
          }
          const name = typeof parsed.event === 'string' ? parsed.event : '';
          if (name === 'heartbeat' || name === 'ack' || name === 'pong') return;
          if (name === 'reconnect') {
            planned = true;
            try { ws.close(1000, 'Reconnecting live session'); } catch {}
            done('rotate');
            return;
          }
          const data = parsed.data && typeof parsed.data === 'object' ? parsed.data as Record<string, unknown> : {};
          if (name === 'session-error' && data.code === 'missing-function') {
            void reloadForMissingFunction()?.catch(() => {});
            failWith(new RequestError('Live session rejected', { kind: 'http', status: 400 }));
            return;
          }
          if (name === 'session') {
            receivedSession = true;
            this.connectionDiagnostic('connected');
            const heartbeat = typeof data.heartbeat === 'number' ? data.heartbeat : 0;
            if (heartbeat > 0) {
              silence = watchHeartbeatSilence(heartbeat, controller);
              if (data.clientPing === true) {
                pingTimer = setInterval(() => {
                  if (ws.readyState === 1) {
                    try { ws.send('{"event":"ping"}'); } catch {}
                  }
                }, heartbeat);
              }
            }
          }
          try {
            this.receive(name, data, raw.length, generation, controller.signal);
          } catch (error) {
            failWith(error);
          }
        });

        ws.addEventListener('error', () => {
          if (!receivedSession) done('fallback');
        });

        ws.addEventListener('close', () => {
          if (!receivedSession) {
            done('fallback');
            return;
          }
          done(planned ? 'rotate' : 'closed');
        });
      });
    }

    /** Hold the connection open, reconnecting with backoff, while any read is subscribed. */
    async run(): Promise<void> {
      let failures = 0;
      try {
        while (this.slots.size && !this.lifetime.signal.aborted) {
          const controller = new AbortController();
          this.controller = controller;
          this.socket = undefined;
          this.token = undefined;
          this.reconnectReason = undefined;
          this.generation++;
          this.bytes = 0;
          this.revision = 1;
          const generation = this.generation;
          const subscribe = this.descriptors(this.slots.keys());
          this.remote = new Set(subscribe.map((item) => item.id));
          this.connectionDiagnostic('connecting', failures);
          // A new connection starts every read from a full value.
          for (const slot of this.slots.values()) {
            slot.baseline.reset();
            slot.bytes = 0;
            slot.delivery.state(true);
          }
          let failure: unknown;
          let rotate = false;
          try {
            const Socket = resolveSocket();
            let usedWebSocket = false;
            if (Socket !== undefined && !wsUnsupported.has(this.origin) && [...this.headers].length === 0) {
              const outcome = await this.runWebSocket(Socket, controller, generation, subscribe);
              if (outcome === 'fallback') {
                wsUnsupported.add(this.origin);
              } else {
                usedWebSocket = true;
                rotate = outcome === 'rotate' && this.token !== undefined;
                failure = new Error('Live connection disconnected');
              }
            }
            if (!usedWebSocket) {
              const response = await environment.fetch()(this.origin + endpoint, {
                method: 'POST', headers: this.requestHeaders(), signal: controller.signal,
                body: JSON.stringify({ version: 1, revision: 1, subscribe, unsubscribe: [], contentType: this.headers.get('content-type') ?? undefined }),
              }).then(undefined, rejectedTransport);
              if ([404, 405].includes(response.status)) {
                await response.body?.cancel();
                unsupported.add(this.origin);
                for (const slot of Array.from(this.slots.values())) this.fallback(slot, 'multiplex-unavailable');
                return;
              }
              if (!response.ok) {
                await response.body?.cancel();
                // A read of a live function the server no longer has (`deploy-skew.ts`).
                if (missingFunction(response)) await reloadForMissingFunction();
                throw new RequestError('Live session rejected', { kind: 'http', status: response.status });
              }
              if (response.headers.get('x-aw-multiplex') !== '1') {
                await response.body?.cancel();
                throw new StreamProtocolError('Unsupported live multiplex protocol');
              }
              this.connectionDiagnostic('connected');
              const silence = watchSilence(response, controller);
              let planned = false;
              await readStreamFrames(response, controller.signal, (event, frame, size) => this.receive(event, frame, size, generation, controller.signal), {
                heard: silence.heard,
                retry: (milliseconds) => { this.retryAfter = milliseconds; },
                reconnect: () => { planned = true; },
              }).finally(silence.stop);
              rotate = planned && this.token !== undefined;
              failure = new Error('Live connection disconnected');
            }
          } catch (error) {
            failure = this.reconnectReason ?? error;
          } finally {
            // A connection that worked and then dropped starts the backoff over. One closed here, because
            // its controls were refused, keeps it: the next one may be refused as well.
            if (this.token !== undefined && this.reconnectReason === undefined) failures = 0;
            controller.abort();
            this.socket = undefined;
            this.token = undefined;
          }
          if (!this.slots.size || this.lifetime.signal.aborted) return;
          if (this.renewing || rotate) {
            this.renewing = false;
            failures = 0;
            continue;
          }
          // A refusal or a broken protocol won't heal by reconnecting: fail every read. A server that
          // failed or was busy (a 502 from a proxy during a deploy, a 429 when it's full) may recover.
          if ((failure instanceof RequestError && !canHeal(failure)) || failure instanceof StreamProtocolError || failure instanceof SyntaxError) {
            for (const slot of Array.from(this.slots.values())) this.fail(slot, failure);
            return;
          }
          // The last values stay. A server that answered with a failure, or that can't be reached,
          // is also an error until it answers again; a connection that just closed is not.
          // A connection that dropped mid-stream fails with the platform's `TypeError`.
          const shown = failure instanceof RequestError || failure instanceof TypeError ? networkError(failure) : undefined;
          for (const slot of this.slots.values()) slot.delivery.state(true, shown);
          this.connectionDiagnostic('reconnecting', failures + 1);
          await waitToReconnect(reconnectDelay(failures++, this.retryAfter), this.lifetime.signal);
        }
      } catch (error) {
        if (!this.lifetime.signal.aborted) {
          for (const slot of Array.from(this.slots.values())) this.fail(slot, error);
        }
      } finally {
        this.running = false;
        this.controller?.abort();
        if (!this.slots.size && !this.retrying.size) channels.delete(this.key);
      }
    }
  }

  registerDataRuntimeProvider(runtime, {
    settleTimeoutMs: 0,
    pending: () => [],
    clear: () => {},
    reload: () => {
      for (const channel of channels.values()) channel.renew();
    },
  });

  return (descriptor, signal, delivery) => {
    let url: URL;
    let origin: string;
    try {
      url = new URL(descriptor.url, environment.baseURL);
      origin = new URL(String(environment.baseURL)).origin;
    } catch {
      return direct(descriptor, signal, delivery);
    }
    // Only a browser's live GET of its own server functions shares the connection.
    const shared = !getActiveEnvironment().mode.startsWith('server-')
      && descriptor.stream === 'live' && descriptor.method === 'GET' && url.origin === origin
      && !(typeof location !== 'undefined' && location.origin !== url.origin)
      && url.pathname.startsWith('/_fn/') && !unsupported.has(origin) && !bypass.has(url.pathname);
    if (!shared) return direct(descriptor, signal, delivery);
    const headers = new Headers(descriptor.headers);
    const key = origin + '|' + JSON.stringify([...headers].sort(([a], [b]) => a.localeCompare(b)));
    let channel = channels.get(key);
    if (!channel) {
      channel = new Channel(key, origin, headers);
      channels.set(key, channel);
    }
    return channel.subscribe(descriptor, signal, delivery);
  };
}
