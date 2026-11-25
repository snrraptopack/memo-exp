// Native hosts and generated routes may load separate server module instances.
// Carry the policy on the server-created context, never in an HTTP header.
export const LIVE_HEARTBEAT_INTERVAL = Symbol.for('memoized-dom:live-heartbeat-interval');

/**
 * Seconds a Bun server lets a connection stay quiet: more than the heartbeat, which keeps a live
 * connection from being quiet that long. Bun counts to 255, so a longer heartbeat turns it off.
 */
export function bunIdleTimeout(heartbeatInterval: number): number {
  const heartbeatSeconds = Math.ceil(heartbeatInterval / 1000);
  return heartbeatSeconds < 100 ? 120 : 0;
}

/** One idle keep-alive policy shared by direct and multiplexed live SSE. */
export function resolveLiveHeartbeatInterval(value: number = 15_000): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new RangeError('liveHeartbeatInterval must be an integer from 1 to 2147483647 milliseconds');
  }
  return value;
}
