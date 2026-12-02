import type { ServerSocketSession } from './definition';
import type { LiveAccessCheck } from '../live-access';
import type { LiveBusConnection } from '../live-bus';

// Native listeners and generated routes can be in different bundles. The
// capability is on the in-memory request and cannot be set by an HTTP client.
const UPGRADE = Symbol.for('auwla:socket-upgrade');

export interface PreparedSocket {
  readonly room: string;
  readonly session: ServerSocketSession<unknown>;
  readonly bus?: LiveBusConnection;
  /** The upgrade's middleware, run again before each message the socket sends (`live-access.ts`). */
  readonly access?: LiveAccessCheck;
}

interface UpgradeCapture {
  prepared?: PreparedSocket;
}

export function socketUpgrade(request: Request): UpgradeCapture | undefined {
  return Reflect.get(request, UPGRADE) as UpgradeCapture | undefined;
}

/** A request the server derived from one being upgraded (`forwarded.ts`) is upgraded too. */
export function carrySocketUpgrade(from: Request, to: Request): Request {
  const capture = socketUpgrade(from);
  if (capture !== undefined) Object.defineProperty(to, UPGRADE, { value: capture, configurable: true });
  return to;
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
