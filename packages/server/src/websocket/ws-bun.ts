import { answerOf, fetchOf, type Answer } from '../answer';
import { matchesSocket } from './host';
import { createSocketRooms, MAX_MESSAGE_BYTES, type Connection, type RoomDelivery } from './room';
import { discardPreparedSocket, prepareSocket, type PreparedSocket } from './upgrade';
import {
  isLiveSocketUpgrade,
  LIVE_SESSION_PATH,
  prepareLiveSocket,
  type LiveSocketAttach,
  type LiveSocketController,
} from '../live-session';

type NativeServer = Bun.Server<BunSocketData>;
type NativeSocket = Bun.ServerWebSocket<BunSocketData>;

type BunSocketData =
  | {
    readonly kind: 'room';
    readonly listener: NativeServer;
    readonly owner: SocketOwner;
    prepared?: PreparedSocket;
    connection?: Connection<NativeSocket>;
  }
  | {
    readonly kind: 'live';
    readonly listener: NativeServer;
    readonly owner: SocketOwner;
    attach?: LiveSocketAttach;
    controller?: LiveSocketController;
  };

interface SocketOwner {
  readonly rooms: ReturnType<typeof createSocketRooms<NativeSocket>>;
  readonly sockets: Set<NativeSocket>;
}

interface Application {
  fetch(request: Request, options?: DispatchOptions): Promise<Response>;
}

interface DispatchOptions {
  platform?: unknown;
  /** The path the host matched, if it did (`ServerDispatchOptions`). */
  path?: string;
  nativeSocketServer?: NativeServer;
  nativeSocketRequest?: Request;
}

interface BunSocketApplication {
  fetch(request: Request, options?: NativeServer | DispatchOptions): Promise<Response | undefined>;
  readonly websocket: Bun.WebSocketHandler<BunSocketData>;
  closeSockets(): Promise<void>;
}

function isNativeServer(platform: unknown): platform is NativeServer {
  return typeof platform === 'object' && platform !== null
    && typeof Reflect.get(platform, 'upgrade') === 'function';
}

function bunRoomDelivery(topic: string, sockets: ReadonlySet<NativeSocket>): RoomDelivery<NativeSocket> {
  // One application can serve a room through several native listeners. Bun's
  // topic registry belongs to each listener, so publish once through each one.
  const listeners = new Map<NativeServer, number>();
  return {
    join(socket) {
      const { listener } = socket.data;
      socket.subscribe(topic);
      listeners.set(listener, (listeners.get(listener) ?? 0) + 1);
    },
    leave(socket) {
      const { listener } = socket.data;
      socket.unsubscribe(topic);
      const remaining = listeners.get(listener)! - 1;
      if (remaining === 0) listeners.delete(listener);
      else listeners.set(listener, remaining);
    },
    send(socket, text) {
      if (socket.send(text) === 0) socket.terminate();
    },
    publish(text) {
      for (const listener of listeners.keys()) {
        if (listener.publish(topic, text, false) === 0) disconnectSlowPeers(listener);
      }
    },
  };

  function disconnectSlowPeers(listener: NativeServer): void {
    // Bun can leave a subscriber open after dropping a frame. Restore its
    // baseline on reconnect. Only walk sockets when native delivery drops data.
    for (const socket of sockets) {
      if (socket.data.listener === listener && socket.isSubscribed(topic)
        && socket.getBufferedAmount() > MAX_MESSAGE_BYTES) {
        socket.terminate();
      }
    }
  }
}

// A reloaded listener can receive events for the previous application's
// sockets. Use their saved owner for delivery and teardown.
const websocket: Bun.WebSocketHandler<BunSocketData> = {
  idleTimeout: 120,
  sendPings: true,
  maxPayloadLength: MAX_MESSAGE_BYTES,
  backpressureLimit: MAX_MESSAGE_BYTES,
  closeOnBackpressureLimit: true,
  open(socket) {
    const data = socket.data;
    data.owner.sockets.add(socket);
    if (data.kind === 'live') {
      const attach = data.attach!;
      data.attach = undefined;
      data.controller = attach({
        send: (text) => {
          if (socket.send(text) === 0) socket.terminate();
        },
        close: (code, reason) => socket.close(code, reason),
      });
      return;
    }
    const prepared = data.prepared!;
    data.prepared = undefined;
    data.connection = data.owner.rooms.open(prepared, socket, prepared.bus);
  },
  message(socket, message) {
    const data = socket.data;
    if (data.kind === 'live') {
      if (data.controller === undefined) return;
      if (typeof message === 'string') data.controller.onMessage(message);
      else socket.close(1003, 'Live messages must be JSON text');
      return;
    }
    const { owner, connection } = data;
    if (connection === undefined) return;

    if (typeof message === 'string') owner.rooms.message(connection, message);
    else socket.close(1003, 'WebSocket messages must be JSON text');
  },
  close(socket) {
    const data = socket.data;
    data.owner.sockets.delete(socket);
    if (data.kind === 'live') {
      if (data.attach !== undefined) {
        data.attach.cancel();
        data.attach = undefined;
      }
      data.controller?.onClose();
      data.controller = undefined;
      return;
    }
    if (data.prepared !== undefined) {
      void discardPreparedSocket(data.prepared);
      data.prepared = undefined;
    }
    if (data.connection !== undefined) {
      data.owner.rooms.close(data.connection);
      data.connection = undefined;
    }
  },
};

/** Keep Bun's native listener options on the generated serve() application. */
export function attachBunSockets<T extends Application>(application: T, endpoints: readonly string[]): Omit<T, 'fetch'> & BunSocketApplication {
  const answer = answerOf<DispatchOptions>(application.fetch, application);
  const dispatch = application.fetch.bind(application);
  const paths = new Set(endpoints);
  const topicPrefix = `memoized:${crypto.randomUUID()}:`;
  let nextTopic = 0;
  const sockets = new Set<NativeSocket>();
  const owner: SocketOwner = {
    rooms: createSocketRooms<NativeSocket>(() => bunRoomDelivery(`${topicPrefix}${++nextTopic}`, sockets)),
    sockets,
  };
  let generation = 0;

  /** Every request but an upgrade is the application's, answered as it answers. */
  function answerOrUpgrade(request: Request, options?: NativeServer | DispatchOptions): Answer | Promise<Response | undefined> {
    const dispatchOptions = isNativeServer(options) ? { platform: options } : options;
    // Only these are upgraded. By the address first: reading a request's headers makes them on Bun.
    const address = dispatchOptions?.path ?? request.url;
    if (!address.includes('/_fn/') && !address.includes(LIVE_SESSION_PATH)) return answer(request, dispatchOptions);
    if (request.headers.get('upgrade') === null) return answer(request, dispatchOptions);
    const platform = dispatchOptions?.platform;
    const listener = dispatchOptions?.nativeSocketServer ?? (isNativeServer(platform) ? platform : undefined);
    return listener === undefined ? answer(request, dispatchOptions) : upgradeOrAnswer(request, dispatchOptions, listener);
  }

  async function upgradeOrAnswer(request: Request, dispatchOptions: DispatchOptions | undefined, listener: NativeServer): Promise<Response | undefined> {

    if (isLiveSocketUpgrade(request)) {
      const openingGeneration = generation;
      let attach: Awaited<ReturnType<typeof prepareLiveSocket>> | undefined;
      try {
        attach = await prepareLiveSocket(request, incoming => dispatch(incoming, dispatchOptions));
        if (openingGeneration === generation && listener.upgrade(dispatchOptions?.nativeSocketRequest ?? request, {
          data: { kind: 'live', owner, listener, attach } satisfies BunSocketData,
        })) {
          return undefined;
        }
        attach.cancel();
      } catch (error) {
        attach?.cancel();
        if (error instanceof Response) return error;
        console.error('[auwla] Live WebSocket upgrade failed', error);
      }
      return new Response('Live WebSocket upgrade failed', { status: openingGeneration === generation ? 500 : 503 });
    }

    if (!matchesSocket(request, paths)) {
      return dispatch(request, dispatchOptions);
    }

    const openingGeneration = generation;
    let prepared: PreparedSocket | undefined;
    try {
      const upgrade = await prepareSocket(request, incoming => dispatch(incoming, dispatchOptions));
      prepared = upgrade.prepared;
      // The native listener must upgrade its own Request, even if the app saw a proxy-normalized URL.
      if (openingGeneration === generation && listener.upgrade(dispatchOptions?.nativeSocketRequest ?? request, {
        headers: upgrade.headers,
        data: { kind: 'room', owner, listener, prepared } satisfies BunSocketData,
      })) {
        return undefined;
      }
    } catch (error) {
      if (error instanceof Response) return error;
      console.error('[auwla] WebSocket upgrade failed', error);
    }

    await discardPreparedSocket(prepared);
    return new Response('WebSocket upgrade failed', { status: openingGeneration === generation ? 500 : 503 });
  }

  async function closeSockets(): Promise<void> {
    generation++;
    for (const socket of owner.sockets) socket.close(1012, 'Server reloaded');
  }

  // `undefined` is an upgrade Bun has taken over.
  const fetch = fetchOf(answerOrUpgrade as (request: Request, options?: NativeServer | DispatchOptions) => Answer);
  return Object.assign(application, { fetch, websocket, closeSockets });
}
