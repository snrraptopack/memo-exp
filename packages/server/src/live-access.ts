/**
 * A live read's access, checked again (FINALIZE G1.22). Middleware runs when a live stream opens;
 * before this, nothing ran it again, so a stream kept sending data after the person's session ended
 * (signed out in another tab, or ended on the server). The router gives a live server function's
 * context a check that runs the same middleware again, as a new request with the same headers and a
 * fresh `state` (`http-router.ts`), and the subscription calls it before each read after the first,
 * whether that read is the reader's own or shared (`live.ts`). A refusal ends the read with it.
 */

/** Carried on the server-created context, never in a header. Native hosts may load several copies. */
export const LIVE_ACCESS = Symbol.for('auwla:live-access');

/** `undefined` when the middleware lets the request through; otherwise what it answered. */
export type LiveAccessCheck = (signal: AbortSignal) => Promise<Response | undefined>;

export function liveAccessOf(context: object): LiveAccessCheck | undefined {
  return Reflect.get(context, LIVE_ACCESS) as LiveAccessCheck | undefined;
}
