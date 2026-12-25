import type { ServerSocketSession } from './definition';
import type { LiveAccessCheck } from '../live-access';
import type { LiveBusConnection } from '../live-bus';

// Native listeners and generated routes can be in different bundles. The
// capability is on the in-memory request and cannot be set by an HTTP client.
const UPGRADE = Symbol.for('auwla:socket-upgrade');
const ROOM_PROBE = Symbol.for('auwla:socket-room-probe');
/** A live session's WebSocket handshake (`live-session.ts`, `prepareLiveSocket`). */
export const LIVE_SOCKET_PREPARE = Symbol.for('auwla:live-socket-prepare');

/** Every mark a request being upgraded carries, which a request derived from it keeps. */
const MARKS = [UPGRADE, ROOM_PROBE, LIVE_SOCKET_PREPARE] as const;

export interface PreparedSocket {
  readonly room: string;
  readonly session: ServerSocketSession<unknown>;
  readonly bus?: LiveBusConnection;
  /** The upgrade's middleware, run again before each message the socket sends, and for what it hears (`room.ts`, `live-access.ts`). */
  readonly access?: LiveAccessCheck;
}

interface UpgradeCapture {
  prepared?: PreparedSocket;
}

interface RoomProbeCapture {
  room?: string;
  /** Set when `live()` depends on middleware-populated state and cannot be evaluated before the DO. */
  fallback?: boolean;
}

export function socketUpgrade(request: Request): UpgradeCapture | undefined {
  return Reflect.get(request, UPGRADE) as UpgradeCapture | undefined;
}

export function socketRoomProbe(request: Request): RoomProbeCapture | undefined {
  return Reflect.get(request, ROOM_PROBE) as RoomProbeCapture | undefined;
}

/**
 * A request the server derived from one being upgraded (`forwarded.ts`, `base-path.ts`) is
 * upgraded too: it keeps each of its marks, so a live handshake below a base or behind a proxy
 * still reaches its session.
 */
export function carrySocketUpgrade(from: Request, to: Request): Request {
  for (const mark of MARKS) {
    const value = Reflect.get(from, mark) as unknown;
    if (value !== undefined) Object.defineProperty(to, mark, { value, configurable: true });
  }
  return to;
}

/**
 * Resolve the server-defined `live()` room key for a WebSocket upgrade without running route
 * middleware or invoking the socket's session handler. Used by Cloudflare `socketHost: 'per-room'`
 * so peers that share one `live()` room (e.g. `join('lobby', 'alice')` and `join('lobby', 'bob')`)
 * land on the same DO while middleware still runs exactly once inside that DO.
 */
export async function probeSocketRoom(
  request: Request,
  dispatch: (request: Request) => Promise<Response>,
): Promise<{ readonly room: string } | { readonly fallback: true } | { readonly response: Response }> {
  const capture: RoomProbeCapture = {};
  Object.defineProperty(request, ROOM_PROBE, { value: capture, configurable: true });
  const response = await Promise.resolve().then(() => dispatch(request)).finally(() => {
    Reflect.deleteProperty(request, ROOM_PROBE);
  });
  if (capture.fallback === true) {
    await response.body?.cancel();
    return { fallback: true };
  }
  if (!response.ok || capture.room === undefined) {
    return { response };
  }
  await response.body?.cancel();
  return { room: capture.room };
}

/** Release a session when middleware or the native listener rejects its upgrade. */
export async function discardPreparedSocket(prepared: PreparedSocket | undefined): Promise<void> {
  try {
    await prepared?.session.close?.();
  } catch (error) {
    console.error('[auwla] Rejected WebSocket cleanup failed', error);
  }
}

/** The router refuses an upgrade from another origin's page, as it knows the origins the app trusts. */
export async function prepareSocket(
  request: Request,
  dispatch: (request: Request) => Promise<Response>,
): Promise<{ prepared: PreparedSocket; headers: Headers }> {
  const capture: UpgradeCapture = {};
  Object.defineProperty(request, UPGRADE, { value: capture, configurable: true });
  const response = await Promise.resolve().then(() => dispatch(request)).finally(() => {
    Reflect.deleteProperty(request, UPGRADE);
  });

  if (!response.ok || capture.prepared === undefined) {
    await discardPreparedSocket(capture.prepared);
    throw response;
  }

  await response.body?.cancel();
  return { prepared: capture.prepared, headers: response.headers };
}
