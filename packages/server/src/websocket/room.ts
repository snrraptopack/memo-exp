import { Buffer } from 'node:buffer';
import type { LiveBusConnection } from '../live-bus';
import { isSocketReply, type ServerSocketSession } from './definition';
import type { PreparedSocket } from './upgrade';

export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_QUEUED_MESSAGES = 64;

/**
 * How long a listener's access stands, in milliseconds. A room can carry many messages a second, so
 * looking up every listener's session for each would cost far more than the messages do.
 */
const ACCESS_STANDS = 5_000;
/** How long a room waits to hear whether a listener may still listen. */
const ACCESS_TIMEOUT = 5_000;

export interface SocketPeer {
  send(text: string): unknown;
  close(code: number, reason: string): void;
  readonly bufferedAmount?: number;
}

/** Native hosts can subscribe their peers without retaining a second peer list in JS. */
export interface RoomDelivery<Peer extends SocketPeer> {
  join(peer: Peer): void;
  leave(peer: Peer): void;
  send(peer: Peer, text: string): void;
  publish(text: string): void;
}

interface Room<Peer extends SocketPeer> {
  readonly key: string;
  readonly delivery: RoomDelivery<Peer>;
  relay?: ReturnType<LiveBusConnection['listenRoom']>;
  readonly bus?: LiveBusConnection;
  tail: Promise<void>;
  jobs: number;
  members: number;
  /** Its open connections that have middleware to ask again, and when the first of them is due. */
  readonly guarded: Set<Connection<Peer>>;
  checkDue: number;
}

export interface Connection<Peer extends SocketPeer = SocketPeer> {
  readonly session: ServerSocketSession<unknown>;
  readonly peer: Peer;
  readonly room: Room<Peer>;
  state: 'opening' | 'open' | 'closed';
  pending: number;
  /** The upgrade's middleware, run again before what it sends and what it hears (`PreparedSocket.access`). */
  readonly access?: PreparedSocket['access'];
  /** When its middleware last let it through. */
  checkedAt: number;
}

function encode(frame: object): string {
  return sizedFrame(JSON.stringify(frame));
}

function sizedFrame(text: string): string {
  if (Buffer.byteLength(text) > MAX_MESSAGE_BYTES) {
    throw new RangeError('WebSocket message exceeds limit');
  }
  return text;
}

function write(peer: SocketPeer, text: string): void {
  if ((peer.bufferedAmount ?? 0) > MAX_MESSAGE_BYTES) {
    peer.close(1013, 'Client is receiving messages too slowly');
    return;
  }

  try {
    peer.send(text);
  } catch {
    peer.close(1011, 'WebSocket send failed');
  }
}

function perPeerDelivery<Peer extends SocketPeer>(): RoomDelivery<Peer> {
  const peers = new Set<Peer>();
  return {
    join(peer) {
      peers.add(peer);
    },
    leave(peer) {
      peers.delete(peer);
    },
    send: write,
    publish(text) {
      for (const peer of peers) write(peer, text);
    },
  };
}

/** Whether a handler's result goes to the room, not only to who sent the message. */
function isForRoom(result: unknown): boolean {
  return result !== undefined && !isSocketReply(result);
}

/**
 * The code a refused socket is closed with. The browser leaves one closed with 1008 closed. A
 * middleware that failed refused nobody (its database was away), so that one connects again, and
 * reads the room afresh.
 */
function closeCode(status: number): 1008 | 1013 {
  return status >= 500 || status === 429 || status === 408 ? 1013 : 1008;
}

function deliverResult<Peer extends SocketPeer>(connection: Connection<Peer>, id: number, result: unknown): Promise<void> | undefined {
  const { room, peer } = connection;
  const privateReply = isSocketReply(result);
  const value = privateReply ? result.value : result;

  // Keep the field name "value" for toJSON(key). Both frames use that same
  // serialized field, and the longer acknowledgement bounds both frame sizes.
  const field = JSON.stringify({ value }).slice(1, -1);
  const body = field.length > 0 ? `,${field}` : '';
  const reply = sizedFrame(`{"type":"result","id":${id}${body}}`);

  let sent: Promise<void> | undefined;
  if (!privateReply && value !== undefined) {
    sent = broadcast(room, `{"type":"message"${body}}`);
  }
  if (connection.state === 'open') {
    room.delivery.send(peer, reply);
  }
  return sent;
}

function broadcast<Peer extends SocketPeer>(room: Room<Peer>, frame: string): Promise<void> | undefined {
  if (room.members > 0) {
    room.delivery.publish(frame);
  }
  // The last local peer may have left while its handler was writing. Peers on other hosts still need the event.
  return room.bus?.publishRoom(room.key, frame);
}

function incoming(text: string): { id: number; value: unknown } | undefined {
  if (Buffer.byteLength(text) > MAX_MESSAGE_BYTES) return undefined;
  try {
    const frame: unknown = JSON.parse(text);
    if (typeof frame !== 'object' || frame === null || !('id' in frame)
      || typeof frame.id !== 'number' || !Number.isSafeInteger(frame.id) || frame.id < 1) {
      return undefined;
    }
    return { id: frame.id, value: 'value' in frame ? frame.value : undefined };
  } catch {
    return undefined;
  }
}

/** Initial reads and edits share a queue so a new peer never misses an intervening edit. */
export function createSocketRooms<Peer extends SocketPeer = SocketPeer>(
  delivery: () => RoomDelivery<Peer> = perPeerDelivery,
) {
  /**
   * Called before a message goes to a room: whoever only listens is asked for again once their
   * access is `ACCESS_STANDS` old, and a refused one leaves before the message is sent. A room
   * nobody is due in, which is nearly every message, waits for nothing.
   */
  function checkListeners(room: Room<Peer>): Promise<void> | undefined {
    const now = performance.now();
    if (room.guarded.size === 0 || now < room.checkDue) return undefined;
    const due = [...room.guarded].filter(connection => connection.checkedAt + ACCESS_STANDS <= now);
    return Promise.all(due.map(checkListener)).then(() => {
      room.checkDue = Infinity;
      for (const { checkedAt } of room.guarded) room.checkDue = Math.min(room.checkDue, checkedAt + ACCESS_STANDS);
    });
  }

  async function checkListener(connection: Connection<Peer>): Promise<void> {
    const status = await refusalOf(connection);
    if (status === undefined || connection.state !== 'open') return;
    // Out of the room first: a host tells of the closed socket later, and the message is waiting.
    close(connection);
    connection.peer.close(closeCode(status), 'Access ended');
  }

  /** The status a connection's middleware now refuses it with. One that throws or hangs can't vouch for it. */
  async function refusalOf(connection: Connection<Peer>): Promise<number | undefined> {
    const asked = performance.now();
    const cancellation = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<number>((resolve) => {
      timer = setTimeout(() => {
        cancellation.abort();
        resolve(503);
      }, ACCESS_TIMEOUT);
    });
    const answer = connection.access!(cancellation.signal).then((refused) => {
      if (refused === undefined) {
        connection.checkedAt = asked;
        return undefined;
      }
      void refused.body?.cancel().catch(() => {});
      return refused.status;
    }).catch((error: unknown) => {
      if (!cancellation.signal.aborted) console.error('[auwla] WebSocket access check failed', error);
      return 500;
    });
    return Promise.race([answer, late]).finally(() => clearTimeout(timer));
  }

  const rooms = new Map<string, Room<Peer>>();

  function releaseRoom(room: Room<Peer>): void {
    if (room.jobs === 0 && room.members === 0 && rooms.get(room.key) === room) {
      rooms.delete(room.key);
      room.relay?.stop();
    }
  }

  function enqueue(room: Room<Peer>, work: () => Promise<void>): Promise<void> {
    room.jobs++;
    const result = room.tail.then(work);
    room.tail = result.then(finish, finish);
    return result;

    function finish(): void {
      room.jobs--;
      releaseRoom(room);
    }
  }

  function open({ room: key, session, access }: PreparedSocket, peer: Peer, bus?: LiveBusConnection): Connection<Peer> {
    let room = rooms.get(key);
    if (room === undefined) {
      const opened: Room<Peer> = { key, delivery: delivery(), bus, tail: Promise.resolve(), jobs: 0, members: 0, guarded: new Set(), checkDue: Infinity };
      opened.relay = bus?.listenRoom(key, (frame) => {
        // Hold remote frames behind any initial read already in the queue. Only local results go back to the bus.
        void enqueue(opened, async () => {
          await checkListeners(opened);
          if (opened.members > 0) {
            opened.delivery.publish(frame);
          }
        }).catch(error => console.error('[auwla] WebSocket room delivery failed', error));
      });
      room = opened;
      rooms.set(key, room);
    }

    const connection: Connection<Peer> = { session, peer, room, state: 'opening', pending: 0, checkedAt: performance.now(), ...(access === undefined ? {} : { access }) };
    void enqueue(room, async () => {
      if (connection.state !== 'opening') return;

      if (room.relay !== undefined && !await room.relay.ready) {
        peer.close(1013, 'WebSocket room bus unavailable');
        return;
      }
      if (connection.state !== 'opening') {
        return;
      }
      const initial = session.initial;
      const value = await (typeof initial === 'function' ? initial() : initial);
      if (connection.state !== 'opening') return;

      const ready = encode({ type: 'ready', value });
      room.delivery.join(peer);
      room.members++;
      if (access !== undefined) {
        room.guarded.add(connection);
        room.checkDue = Math.min(room.checkDue, connection.checkedAt + ACCESS_STANDS);
      }
      connection.state = 'open';
      room.delivery.send(peer, ready);
    }).catch(error => {
      console.error('[auwla] WebSocket initial read failed', error);
      peer.close(1011, 'WebSocket initial read failed');
    });
    return connection;
  }

  function message(connection: Connection<Peer>, text: string): void {
    if (connection.state !== 'open') return;

    const frame = incoming(text);
    if (frame === undefined || connection.pending >= MAX_QUEUED_MESSAGES) {
      connection.peer.close(1008, 'Invalid or excessive WebSocket messages');
      return;
    }

    connection.pending++;
    void enqueue(connection.room, async () => {
      if (connection.state !== 'open') return;

      // Access checked again, as the upgrade's middleware did: a session that ended since the
      // socket opened (signed out elsewhere, or ended on the server) closes it, as a refused
      // upgrade would (`closeCode`).
      if (connection.access !== undefined) {
        const status = await refusalOf(connection);
        if (connection.state !== 'open') return;
        if (status !== undefined) {
          connection.room.delivery.send(connection.peer, encode({ type: 'error', id: frame.id, message: 'Access ended', status }));
          connection.peer.close(closeCode(status), 'Access ended');
          return;
        }
      }

      const result = await connection.session.message(frame.value);
      if (isForRoom(result)) await checkListeners(connection.room);
      await deliverResult(connection, frame.id, result);
    }).catch(error => {
      console.error('[auwla] WebSocket message failed', error);
      if (connection.state === 'open') {
        const failure = encode({ type: 'error', id: frame.id, message: 'WebSocket message failed' });
        connection.room.delivery.send(connection.peer, failure);
      }
    }).finally(() => {
      connection.pending--;
    });
  }

  function close(connection: Connection<Peer>): void {
    const { state, peer, room, session } = connection;
    if (state === 'closed') return;

    connection.state = 'closed';
    if (state === 'open') {
      room.delivery.leave(peer);
      room.members--;
      room.guarded.delete(connection);
    }
    if (session.close === undefined) {
      releaseRoom(room);
      return;
    }

    void enqueue(room, async () => {
      const value = await session.close?.();
      if (value !== undefined && !isSocketReply(value) && (room.members > 0 || room.bus !== undefined)) {
        await checkListeners(room);
        await broadcast(room, encode({ type: 'message', value }));
      }
    }).catch(error => console.error('[auwla] WebSocket close handler failed', error));
  }

  return { open, message, close };
}
