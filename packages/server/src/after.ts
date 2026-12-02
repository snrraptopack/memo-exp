/**
 * Work after the response (FINALIZE P4): `after(() => sendReceipt(order))` in a server function, a
 * route or middleware runs once the request is answered, so the browser doesn't wait for it.
 *
 * Each host keeps going until the work ends:
 *
 * - On Workers, through the request's `executionCtx.waitUntil`, without which a Worker may stop as
 *   soon as its response is sent.
 * - On Vercel, the generated host supplies Vercel's `waitUntil` through the same execution context.
 * - On Bun and Node, the process runs on anyway; the work is kept in a set that the built host's
 *   shutdown waits for (`@auwla/adapters` `createServerDrain`), so a deploy doesn't cut it off.
 *   The set is found under `Symbol.for('auwla.after-work')`, the contract between the two packages.
 *
 * A failure is logged; there's no answer left to carry it. The work still runs inside the request's
 * context, so it can read what the request read, but it can't change the answer: its headers and
 * cookies are sent.
 */

export type AfterWork = () => unknown;

/** The work of one request, started once it is answered (`application-handler.ts`). */
export interface AfterQueue {
  readonly work: AfterWork[];
}

/** The work started on Bun and Node and not yet finished, for a host's shutdown to wait for. */
export const AFTER_WORK = Symbol.for('auwla.after-work');

function runningWork(): Set<Promise<void>> {
  const known = Reflect.get(globalThis, AFTER_WORK) as Set<Promise<void>> | undefined;
  if (known !== undefined) return known;
  const created = new Set<Promise<void>>();
  Reflect.set(globalThis, AFTER_WORK, created);
  return created;
}

interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

/** A Worker's `executionCtx`, or anything else that keeps a host going with `waitUntil`. */
function waitUntilOf(platform: unknown): WaitUntil | undefined {
  if (typeof platform !== 'object' || platform === null) return undefined;
  const context = Reflect.get(platform, 'executionCtx') as Partial<WaitUntil> | undefined;
  return typeof context?.waitUntil === 'function' ? context as WaitUntil : undefined;
}

function report(error: unknown): void {
  console.error('[auwla] Work after the response failed', error);
}

/**
 * Start the work, after the host has had a turn to send the answer, and keep the host going until it
 * ends. The pieces run side by side; one that fails doesn't stop the others.
 */
export function startAfterWork(work: readonly AfterWork[], platform: unknown): void {
  const run = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(async () => {
    await Promise.all(work.map((piece) => Promise.resolve().then(piece).then(undefined, report)));
  });
  const host = waitUntilOf(platform);
  if (host !== undefined) {
    host.waitUntil(run);
    return;
  }
  const running = runningWork();
  running.add(run);
  void run.then(() => running.delete(run));
}
