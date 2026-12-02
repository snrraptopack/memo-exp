/**
 * Live data when one app runs as several instances (FINALIZE L7): several processes behind a load
 * balancer, a cluster, replicas, or isolates.
 *
 * A live reader is a stream held by one instance, and a change is a signal in that instance's memory
 * (`LiveHub`). With several instances, a change made on one never reaches a reader on another. A bus
 * is a service every instance reaches, Redis or Postgres for example: an instance that changes data
 * (a server function's `updates`, `define.invalidate`) tells its own readers, then publishes the
 * keys; every other instance receives them and tells its readers. Each instance still reads for its
 * own readers, so nothing is read twice for one reader.
 *
 *   serve({ define, bus: redisBus({ publisher, subscriber }) })
 *
 * Messages are fire and forget. A reader that missed one (its instance was down) reads again when it
 * reconnects, as it does after any lost connection.
 */
import { liveKeyText, type LiveHub, type LiveKey } from './live';
import { after } from './application-handler';

/**
 * What the app needs from the service its instances share: send a text message to every instance,
 * and receive the others' messages. `publish` and `subscribe` may return promises.
 */
export interface LiveBus {
  publish(message: string): unknown;
  subscribe(receive: (message: string) => void): unknown;
}

/**
 * Postgres refuses a `NOTIFY` payload of 8,000 bytes or more. Every message stays under this,
 * whatever the bus, so one app can move from one bus to another without a new limit.
 */
export const LIVE_BUS_MESSAGE_LIMIT = 7_500;

/** The stamp the sending instance gave a change: the receiver's reads say they include it (`LiveHub.covers`). */
export interface LiveBusStamp {
  readonly epoch: string;
  readonly revision: number;
}

/** One changed key, and the stamp its instance gave it when a page waits to confirm it. */
export interface LiveBusChange {
  readonly key: LiveKey;
  readonly stamp?: LiveBusStamp;
}

interface LiveBusMessage {
  readonly aw: 1;
  /** The connection that sent it, which ignores its own messages when the bus echoes them. */
  readonly origin: string;
  readonly keys: readonly LiveKey[];
  /** Beside `keys`, one for each: its stamp, or null. */
  readonly stamps?: readonly (LiveBusStamp | null)[];
  /** A broadcast already framed by the socket host. Replies and snapshots stay on their socket. */
  readonly room?: string;
  readonly socket?: string;
}

function busStamp(value: unknown): LiveBusStamp | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const { epoch, revision } = value as Partial<LiveBusStamp>;
  return typeof epoch === 'string' && epoch.length <= 128 && Number.isSafeInteger(revision) && revision! >= 0
    ? { epoch, revision: revision! }
    : undefined;
}

function report(error: unknown): void {
  console.error('[auwla] The live bus failed: readers on the app\'s other instances may not see this change until they read again', error);
}

/** One app's connection to its bus: the hubs it tells, and the keys it publishes. */
export class LiveBusConnection {
  /**
   * Made on the first publish: `serve()` runs at a Worker's global scope, where random values aren't
   * allowed. A connection that hasn't published can't receive its own message.
   */
  #origin: string | undefined;
  readonly #hubs = new Set<LiveHub>();
  readonly #rooms = new Map<string, Set<(frame: string) => void>>();
  #subscription: Promise<boolean> | undefined;

  get origin(): string {
    return this.#origin ??= crypto.randomUUID();
  }

  constructor(private readonly bus: LiveBus) {
    void this.#subscribe();
  }

  #subscribe(): Promise<boolean> {
    return this.#subscription ??= this.#startSubscription().then(() => true, (error: unknown) => {
      this.#subscription = undefined;
      report(error);
      return false;
    });
  }

  async #startSubscription(): Promise<void> {
    await this.bus.subscribe((message) => this.#receive(message));
  }

  /** The app's hub, told of the keys other instances publish. */
  attach(hub: LiveHub): void {
    this.#hubs.add(hub);
    hub.sharesChanges = true;
    busByHub.set(hub, this);
  }

  /** Sends the changes to the app's other instances; the request keeps running until they are sent. */
  publish(changes: readonly LiveBusChange[]): void {
    for (const message of liveBusMessages(this.origin, changes)) {
      const sent = Promise.resolve().then(() => this.bus.publish(message)).then(undefined, report);
      after(() => sent);
    }
  }

  listenRoom(room: string, receive: (frame: string) => void): { ready: Promise<boolean>; stop(): void } {
    let listeners = this.#rooms.get(room);
    if (listeners === undefined) {
      listeners = new Set();
      this.#rooms.set(room, listeners);
    }
    const active = listeners;
    active.add(receive);
    return {
      ready: this.#subscribe(),
      stop: () => {
        active.delete(receive);
        if (active.size === 0 && this.#rooms.get(room) === active) {
          this.#rooms.delete(room);
        }
      },
    };
  }

  async publishRoom(room: string, frame: string): Promise<void> {
    const message = JSON.stringify({ aw: 1, origin: this.origin, room, socket: frame });
    if (new TextEncoder().encode(message).byteLength > LIVE_BUS_MESSAGE_LIMIT) {
      console.error('[auwla] The WebSocket room broadcast exceeds the shared bus limit of 7,500 bytes');
      return;
    }
    await Promise.resolve().then(() => this.bus.publish(message)).catch((error: unknown) => {
      console.error('[auwla] The shared bus could not publish a WebSocket room broadcast', error);
    });
  }

  #receive(message: string): void {
    let parsed: Partial<LiveBusMessage>;
    try {
      parsed = JSON.parse(message) as Partial<LiveBusMessage>;
    } catch {
      return;
    }
    // Ignore other protocols and the sending connection's echo.
    if (parsed?.aw !== 1 || typeof parsed.origin !== 'string' || parsed.origin === this.#origin) {
      return;
    }
    if (typeof parsed.room === 'string' && typeof parsed.socket === 'string') {
      if (parsed.socket.startsWith('{"type":"message"')) {
        for (const receive of this.#rooms.get(parsed.room) ?? []) {
          receive(parsed.socket);
        }
      }
      return;
    }
    if (!Array.isArray(parsed.keys)) {
      return;
    }
    const stamps = Array.isArray(parsed.stamps) ? parsed.stamps : [];
    parsed.keys.forEach((key, index) => {
      try {
        liveKeyText(key);
      } catch {
        return;
      }
      const from = busStamp(stamps[index]);
      for (const hub of this.#hubs) hub.invalidate(key, from);
    });
  }
}

const busByHub = new WeakMap<LiveHub, LiveBusConnection>();

/** The bus a hub's changes are published on, when its app has one. */
export function busOf(hub: LiveHub): LiveBusConnection | undefined {
  return busByHub.get(hub);
}

/**
 * The changes as messages, each under `LIVE_BUS_MESSAGE_LIMIT` bytes, a key and its stamp always in
 * the same one. A key too long for a message is left out, and said.
 */
export function liveBusMessages(origin: string, changes: readonly LiveBusChange[]): string[] {
  const encoder = new TextEncoder();
  const empty = encoder.encode(JSON.stringify({ aw: 1, origin, keys: [], stamps: [] })).length;
  const messages: string[] = [];
  let keys: string[] = [];
  let stamps: string[] = [];
  let size = empty;
  const flush = () => {
    if (keys.length === 0) return;
    messages.push(`{"aw":1,"origin":${JSON.stringify(origin)},"keys":[${keys.join(',')}],"stamps":[${stamps.join(',')}]}`);
    keys = [];
    stamps = [];
    size = empty;
  };
  for (const change of changes) {
    const key = liveKeyText(change.key);
    const stamp = change.stamp === undefined ? 'null' : JSON.stringify({ epoch: change.stamp.epoch, revision: change.stamp.revision });
    // Two commas: one after the key, one after its stamp.
    const length = encoder.encode(key).length + encoder.encode(stamp).length + 2;
    if (empty + length > LIVE_BUS_MESSAGE_LIMIT) {
      console.error(`[auwla] The live key ${key.slice(0, 80)}… is too long to send to the app's other instances (over ${LIVE_BUS_MESSAGE_LIMIT} bytes); use a shorter key`);
      continue;
    }
    if (size + length > LIVE_BUS_MESSAGE_LIMIT) flush();
    keys.push(key);
    stamps.push(stamp);
    size += length;
  }
  flush();
  return messages;
}

/**
 * A bus inside one process: several apps in one process, and tests. Each `memoryBus()` is its own
 * channel; every app given the same one hears the others.
 */
export function memoryBus(): LiveBus {
  const receivers = new Set<(message: string) => void>();
  return {
    publish(message) {
      for (const receive of [...receivers]) queueMicrotask(() => receive(message));
    },
    subscribe(receive) {
      receivers.add(receive);
      return () => receivers.delete(receive);
    },
  };
}

/** A Redis client as both Bun's `RedisClient` and node-redis give it. */
interface RedisLike {
  publish(channel: string, message: string): unknown;
  subscribe(channel: string, listener: (message: string, channel: string) => void): unknown;
}

/**
 * A bus over Redis publish and subscribe, with the app's own clients: Bun's `RedisClient` or
 * node-redis. A client that subscribes can do nothing else, so it takes two: `subscriber` is a
 * second connection (`publisher.duplicate()`).
 */
export function redisBus(options: { publisher: RedisLike; subscriber: RedisLike; channel?: string }): LiveBus {
  const channel = options.channel ?? 'auwla:live';
  return {
    publish: (message) => options.publisher.publish(channel, message),
    subscribe: (receive) => options.subscriber.subscribe(channel, (message) => receive(message)),
  };
}

/** A Postgres client as postgres.js gives it. */
interface PostgresLike {
  listen(channel: string, listener: (payload: string) => void): unknown;
  notify(channel: string, payload: string): unknown;
}

/**
 * A bus over Postgres `LISTEN` and `NOTIFY`, with the app's own postgres.js client (`sql`), so an app
 * with a database needs no other service. postgres.js keeps one connection listening.
 */
export function postgresBus(sql: PostgresLike, options: { channel?: string } = {}): LiveBus {
  const channel = options.channel ?? 'auwla_live';
  return {
    publish: (message) => sql.notify(channel, message),
    subscribe: (receive) => sql.listen(channel, receive),
  };
}
