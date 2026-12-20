import type { Hooks, Peer } from 'crossws';
import { createSocketRooms, type Connection } from './room';
import { discardPreparedSocket, prepareSocket, type PreparedSocket } from './upgrade';
import {
  isLiveSocketUpgrade,
  prepareLiveSocket,
  type LiveSocketAttach,
  type LiveSocketController,
} from '../live-session';

export type SocketDispatch<Platform = unknown> = (request: Request, platform?: Platform) => Promise<Response>;

type SocketContext =
  | {
    readonly kind: 'room';
    prepared: PreparedSocket | undefined;
    rooms: ReturnType<typeof createSocketRooms<Peer>>;
    connection?: Connection<Peer>;
  }
  | {
    readonly kind: 'live';
    attach: LiveSocketAttach | undefined;
    controller?: LiveSocketController;
  };

function socketContext(peer: Peer): SocketContext {
  // Crossws shallow-copies upgrade fields into peer.context. Keep the mutable
  // session nested so open() and cancelPending() see the same handoff.
  return peer.context.auwla as SocketContext;
}

export function socketHost<Platform>(dispatch: SocketDispatch<Platform>) {
  const rooms = createSocketRooms<Peer>();
  const platforms = new WeakMap<Request, Platform>();
  const pendingCancels = new WeakMap<Request, () => void | Promise<void>>();
  let generation = 0;
  const hooks: Partial<Hooks> = {
    async upgrade(request) {
      const platform = platforms.get(request);
      platforms.delete(request);
      const openingGeneration = generation;
      if (isLiveSocketUpgrade(request)) {
        const attach = await prepareLiveSocket(request, incoming => dispatch(incoming, platform));
        if (openingGeneration !== generation) {
          attach.cancel();
          throw new Response('Live WebSocket upgrade interrupted by a reload', { status: 503 });
        }
        const context: SocketContext = { kind: 'live', attach };
        pendingCancels.set(request, () => {
          if (context.attach !== undefined) {
            const pendingAttach = context.attach;
            context.attach = undefined;
            pendingAttach.cancel();
          }
        });
        return { context: { auwla: context } };
      }
      const { prepared, headers } = await prepareSocket(request, incoming => dispatch(incoming, platform));
      if (openingGeneration !== generation) {
        await discardPreparedSocket(prepared);
        throw new Response('WebSocket upgrade interrupted by a reload', { status: 503 });
      }
      const context: SocketContext = { kind: 'room', prepared, rooms };
      pendingCancels.set(request, async () => {
        if (context.prepared !== undefined) {
          const pendingPrepared = context.prepared;
          context.prepared = undefined;
          await discardPreparedSocket(pendingPrepared);
        }
      });
      return { context: { auwla: context }, headers };
    },
    open(peer) {
      const context = socketContext(peer);
      if (context.kind === 'live') {
        const attach = context.attach;
        if (attach === undefined) return;
        context.attach = undefined;
        context.controller = attach({
          send: (text) => peer.send(text),
          close: (code, reason) => peer.close(code, reason),
        });
        return;
      }
      const prepared = context.prepared;
      if (prepared === undefined) return;

      context.prepared = undefined;
      context.connection = context.rooms.open(prepared, peer, prepared.bus);
    },
    message(peer, message) {
      const context = socketContext(peer);
      if (context.kind === 'live') {
        if (context.controller === undefined) return;
        if (typeof message.rawData === 'string') context.controller.onMessage(message.rawData);
        else peer.close(1003, 'Live messages must be JSON text');
        return;
      }
      const { connection, rooms } = context;
      if (connection !== undefined) {
        if (typeof message.rawData === 'string') rooms.message(connection, message.rawData);
        else peer.close(1003, 'WebSocket messages must be JSON text');
      }
    },
    close(peer) {
      const context = socketContext(peer);
      if (context.kind === 'live') {
        if (context.attach !== undefined) {
          const pendingAttach = context.attach;
          context.attach = undefined;
          pendingAttach.cancel();
        }
        context.controller?.onClose();
        context.controller = undefined;
        return;
      }
      if (context.prepared !== undefined) {
        const pendingPrepared = context.prepared;
        context.prepared = undefined;
        void discardPreparedSocket(pendingPrepared);
      }
      if (context.connection !== undefined) {
        context.rooms.close(context.connection);
        context.connection = undefined;
      }
    },
    error(peer, error) {
      console.error('[auwla] WebSocket transport failed', error);
      const context = socketContext(peer);
      if (context.kind === 'live') {
        if (context.attach !== undefined) {
          const pendingAttach = context.attach;
          context.attach = undefined;
          pendingAttach.cancel();
        }
        context.controller?.onClose();
        context.controller = undefined;
        return;
      }
      if (context.prepared !== undefined) {
        const pendingPrepared = context.prepared;
        context.prepared = undefined;
        void discardPreparedSocket(pendingPrepared);
      }
      const { connection, rooms } = context;
      if (connection !== undefined) {
        rooms.close(connection);
      }
    },
  };
  return {
    hooks,
    platform(request: Request, platform: Platform): void {
      platforms.set(request, platform);
    },
    async cancelPending(request: Request): Promise<void> {
      platforms.delete(request);
      const cancel = pendingCancels.get(request);
      pendingCancels.delete(request);
      if (cancel !== undefined) await cancel();
    },
    invalidateUpgrades(): void {
      generation++;
    },
  };
}

export function matchesSocket(request: Request, paths: ReadonlySet<string>): boolean {
  return request.headers.get('upgrade')?.toLowerCase() === 'websocket'
    && paths.has(new URL(request.url).pathname);
}
