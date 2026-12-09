/** Lightweight socket tracking registry kept separate from the browser WebSocket client. */

export interface SocketTracker {
  readonly status: 'connecting' | 'open' | 'closed' | 'error';
  readonly error: Error | null;
}

export interface SocketConnection<Input, Event, Result, Initial = Event> {
  /** The first room read. Reconnects deliver a fresh read through onMessage. */
  readonly ready: Promise<Initial>;
  send(value: Input): Promise<Result>;
  onMessage(listener: (value: Event) => void): () => void;
  close(): void;
}

const trackers = new WeakMap<object, () => SocketTracker>();

export function registerSocketTracker(connection: object, read: () => SocketTracker): void {
  trackers.set(connection, read);
}

export function trackSocketConnection(value: unknown): SocketTracker | undefined {
  if (typeof value === 'object' && value !== null) {
    return trackers.get(value)?.();
  }
  return undefined;
}
