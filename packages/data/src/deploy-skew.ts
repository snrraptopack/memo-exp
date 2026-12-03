/**
 * Deploy skew (FINALIZE I6). A page loaded before a deploy still holds the code it was built
 * with, and may call a server function the new server no longer has: one renamed, moved or
 * removed. The server marks its answer for such a call (`x-aw-function: missing`, from
 * `@auwla/server`'s router and live session), and the page reloads once to get the code that
 * matches the server. Every server function answer passes through `decodeResponse`, and the live
 * connection's controls through `live-multiplex.ts`, so those two places are the only ones that
 * ask.
 *
 * Once: the time of the reload is kept in `sessionStorage`. A call that is still missing within
 * `RELOAD_WINDOW_MS` of it is not skew but a page that calls a function its server never had, and
 * fails like any other call instead of reloading again and again. Without `sessionStorage`
 * (storage blocked), there is no way to know, so the call fails rather than risk that loop.
 */
import { getActiveEnvironment } from '@auwla/runtime';

const RELOADED_AT = 'aw:deploy-reload';
const RELOAD_WINDOW_MS = 30_000;

/** Whether the server answered that it has no server function at the address called. */
export function missingFunction(response: Response): boolean {
  return response.headers.get('x-aw-function') === 'missing';
}

/**
 * Reload the page for a call the server has no function for, once: a promise that never settles
 * while the page goes, so nothing shows the call's failure first. `null` when the call should fail
 * as usual: on a server, where page and server are one build, or right after such a reload.
 */
export function reloadForMissingFunction(): Promise<never> | null {
  if (getActiveEnvironment().mode.startsWith('server-')) return null;
  if (typeof location === 'undefined') return null;
  try {
    // Reading `sessionStorage` itself throws a `SecurityError` where the browser blocks storage.
    if (typeof sessionStorage === 'undefined') return null;
    const last = Number(sessionStorage.getItem(RELOADED_AT));
    if (Number.isFinite(last) && Date.now() - last < RELOAD_WINDOW_MS) return null;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    return null;
  }
  location.reload();
  return new Promise<never>(() => {});
}
