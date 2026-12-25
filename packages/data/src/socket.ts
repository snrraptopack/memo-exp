import {
  currentBuildFrame,
  getActiveApplicationRuntime,
  getActiveEnvironment,
  isEffectInvocation,
  publishVersions,
  runWithApplicationRuntime,
  trackRead,
  type BuildFrame,
} from '@auwla/runtime';
import { serverRequestURL } from './server-base';
import {
  registerSocketTracker,
  trackSocketConnection,
  type SocketConnection,
  type SocketTracker,
} from './socket-tracker';

export { trackSocketConnection, type SocketConnection, type SocketTracker };

interface PendingMessage {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface QueuedMessage {
  readonly value: unknown;
  readonly request: PendingMessage;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface RetainedSocket {
  readonly url: string;
  readonly connection: SocketConnection<unknown, unknown, unknown>;
  isClosed(): boolean;
}

type ServerFrame =
  | { type: 'ready'; value?: unknown }
  | { type: 'message'; value: unknown }
  | { type: 'result'; id: number; value?: unknown }
  | { type: 'error'; id: number; message: string };

/** Retain active sockets per component build scope (`frame.owner`) so prop identity churn with equal arguments keeps the existing connection open. */
const retainedByScope = new WeakMap<object, Map<string, RetainedSocket>>();
const slotCountsByFrame = new WeakMap<BuildFrame, { pass: number; counts: Map<string, number> }>();
const MAX_PENDING = 64;
const MAX_RETRY_DELAY = 30_000;
const MAX_INITIAL_RETRIES = 5;
const READY_TIMEOUT = 10_000;
const CONNECT_SEND_TIMEOUT = 5_000;

function buildSocketUrl(path: string, query: Record<string, string | undefined>): URL {
  // Below the application's base, as every call to the server's own endpoints (`server-base.ts`).
  const url = serverRequestURL(new URL(path, location.href));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return url;
}

function activeRetentionSlot(path: string): { scope: Map<string, RetainedSocket>; key: string } | null {
  const frame = currentBuildFrame();
  if (frame === null || isEffectInvocation()) {
    return null;
  }

  // Calls to the same endpoint occupy separate slots within a pass. A reused
  // frame starts counting at zero again so each call finds its previous socket.
  let slots = slotCountsByFrame.get(frame);
  if (slots === undefined) {
    slots = { pass: frame.pass, counts: new Map() };
    slotCountsByFrame.set(frame, slots);
  } else if (slots.pass !== frame.pass) {
    slots.pass = frame.pass;
    slots.counts.clear();
  }
  const { counts } = slots;
  const index = counts.get(path) ?? 0;
  counts.set(path, index + 1);

  let scope = retainedByScope.get(frame.owner);
  if (scope === undefined) {
    scope = new Map();
    retainedByScope.set(frame.owner, scope);
  }

  return { scope, key: `${path}#${index}` };
}

/** Used by generated client facades. A socket belongs to the caller until close(). */
export function createSocketConnection(path: string, query: Record<string, string | undefined>): SocketConnection<unknown, unknown, unknown> {
  const isServer = getActiveEnvironment().mode.startsWith('server-') || typeof location === 'undefined';
  const url = isServer ? undefined : buildSocketUrl(path, query);
  const slot = isServer ? null : activeRetentionSlot(path);

  if (slot !== null && url !== undefined) {
    const existing = slot.scope.get(slot.key);
    if (existing !== undefined && !existing.isClosed()) {
      if (existing.url === url.href) {
        return existing.connection;
      }
      // Arguments genuinely changed: close the superseded socket before opening the new one.
      existing.connection.close();
    }
  }

  const runtime = getActiveApplicationRuntime();
  const key = {};
  const listeners = new Set<(value: unknown) => void>();
  const pending = new Map<number, PendingMessage>();
  const queued: QueuedMessage[] = [];
  let version = 0;
  const readVersion = () => version;
  let snapshot: SocketTracker = { status: 'connecting', error: null };
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let handshake: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let nextId = 0;
  let ended = false;
  let opened = false;
  let initialValue: unknown = undefined;
  let hasInitial = false;
  let initialDelivered = false;
  const ready = Promise.withResolvers<unknown>();
  // Callers can use onMessage and $track without awaiting ready.
  void ready.promise.catch(() => {});

  function state(status: SocketTracker['status'], error: Error | null = null): void {
    snapshot = { status, error };
    version++;
    runWithApplicationRuntime(runtime, () => publishVersions([key]));
  }

  function failQueued(error: Error): void {
    for (const item of queued.splice(0)) {
      clearTimeout(item.timer);
      item.request.reject(error);
    }
  }

  function failPending(error: Error): void {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  function deliverOne(listener: (value: unknown) => void, value: unknown): void {
    runWithApplicationRuntime(runtime, () => {
      try {
        listener(value);
      } catch (error) {
        if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
        else console.error(error);
      }
    });
  }

  function deliver(value: unknown): void {
    runWithApplicationRuntime(runtime, () => {
      for (const listener of [...listeners]) {
        try {
          listener(value);
        } catch (error) {
          if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
          else console.error(error);
        }
      }
    });
  }

  function dispatchNow(value: unknown, request: PendingMessage): void {
    if (socket === undefined || snapshot.status !== 'open') {
      request.reject(new Error('WebSocket is not connected'));
      return;
    }

    const id = ++nextId;
    try {
      socket.send(JSON.stringify({ id, value }));
      pending.set(id, request);
    } catch (error) {
      request.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  function flushQueued(): void {
    if (queued.length === 0 || socket === undefined || snapshot.status !== 'open') {
      return;
    }
    for (const item of queued.splice(0)) {
      clearTimeout(item.timer);
      dispatchNow(item.value, item.request);
    }
  }

  function receive(event: MessageEvent): void {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(event.data);
    } catch {
      socket?.close(1000, 'Invalid WebSocket response');
      return;
    }
    if (frame?.type === 'ready') {
      clearTimeout(handshake);
      opened = true;
      retries = 0;
      state('open');
      ready.resolve(frame.value);
      flushQueued();
      if (frame.value !== undefined) {
        initialValue = frame.value;
        hasInitial = true;
        if (listeners.size > 0) {
          initialDelivered = true;
          deliver(frame.value);
        } else {
          // Buffer the initial snapshot until the first `onMessage` listener attaches
          // (for example, inside `$effect` after a fast localhost handshake).
          initialDelivered = false;
        }
      }
    } else if (frame?.type === 'message') {
      deliver(frame.value);
    } else if (frame?.type === 'result' || frame?.type === 'error') {
      const request = pending.get(frame.id);
      pending.delete(frame.id);
      if (frame.type === 'error') request?.reject(new Error(frame.message));
      else request?.resolve(frame.value);
    }
  }

  function connect(target: URL): void {
    if (ended) return;
    const current = new WebSocket(target);
    socket = current;

    // The browser can open the transport without ever receiving a room snapshot.
    // Allow slower initial reads more time on subsequent attempts.
    handshake = setTimeout(() => {
      if (socket !== current) return;
      disconnected(1006, 'WebSocket timed out waiting for the room');
      current.close();
    }, Math.min(READY_TIMEOUT * 2 ** retries, 60_000));

    current.addEventListener('message', (event) => {
      if (socket === current) receive(event);
    });
    current.addEventListener('close', (event) => {
      if (socket !== current) return;
      disconnected(event.code, event.reason);
    });

    function disconnected(code: number, reason: string): void {
      clearTimeout(handshake);
      socket = undefined;
      const error = new Error(reason || 'WebSocket disconnected');
      failPending(error);
      // A browser can report both an unavailable server and a rejected HTTP upgrade
      // as 1006. Bound retries until the first snapshot so ready can still reject.
      if (!ended && code !== 1000 && code !== 1008 && (opened || retries < MAX_INITIAL_RETRIES)) {
        retry = setTimeout(() => connect(target), Math.min(250 * 2 ** retries++, MAX_RETRY_DELAY));
        if (snapshot.status !== 'connecting') state('connecting');
        return;
      }
      failQueued(error);
      ready.reject(error);
      state(code === 1000 ? 'closed' : 'error', code === 1000 ? null : error);
    }
  }

  const connection: SocketConnection<unknown, unknown, unknown> = {
    ready: ready.promise,
    send(value) {
      if (pending.size + queued.length >= MAX_PENDING) {
        return Promise.reject(new Error('Too many pending WebSocket messages'));
      }

      if (socket !== undefined && snapshot.status === 'open') {
        const request = Promise.withResolvers<unknown>();
        dispatchNow(value, request);
        return request.promise;
      }

      // While connecting (initial handshake or brief reconnect), wait briefly for `ready`
      // instead of failing immediately with a transient disconnect error.
      if (!ended && snapshot.status === 'connecting') {
        const request = Promise.withResolvers<unknown>();
        const entry: QueuedMessage = {
          value,
          request,
          timer: setTimeout(() => {
            const index = queued.indexOf(entry);
            if (index !== -1) queued.splice(index, 1);
            request.reject(new Error('WebSocket is not connected'));
          }, CONNECT_SEND_TIMEOUT),
        };
        queued.push(entry);
        return request.promise;
      }

      return Promise.reject(new Error('WebSocket is not connected'));
    },
    onMessage(listener) {
      listeners.add(listener);
      if (hasInitial && !initialDelivered && !ended) {
        initialDelivered = true;
        deliverOne(listener, initialValue);
      }
      return () => { listeners.delete(listener); };
    },
    close() {
      ended = true;
      clearTimeout(retry);
      clearTimeout(handshake);
      const current = socket;
      socket = undefined;
      current?.close();
      const error = new Error('WebSocket closed');
      failQueued(error);
      ready.reject(error);
      failPending(error);
      listeners.clear();
      state('closed');
    },
  };
  registerSocketTracker(connection, () => trackRead(readVersion, snapshot, key));

  if (isServer || url === undefined) {
    connection.close();
    return connection;
  }

  if (slot !== null) {
    slot.scope.set(slot.key, { url: url.href, connection, isClosed: () => ended });
  }

  connect(url);
  return connection;
}
