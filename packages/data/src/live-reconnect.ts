/**
 * When a live connection comes back (`live-multiplex.ts`, `streaming.ts`): how long it waits, what
 * cuts the wait short, and how it notices a connection that went quiet without closing.
 */

/**
 * The wait before the next attempt: doubling from 1 s to 30 s, and a random part of it, so that the
 * tabs a deploy disconnects at once don't all come back at the same moment. Never less than what
 * the server asked for with an SSE `retry:` field.
 */
export function reconnectDelay(failures: number, retry = 0): number {
  const longest = Math.min(1000 * 2 ** Math.min(failures, 5), 30_000);
  return Math.max(longest / 2 + Math.random() * (longest / 2), retry);
}

/** A host ending a healthy stream before its invocation expires. Older clients ignore this comment. */
export const LIVE_RECONNECT_COMMENT = ': aw-reconnect';

/** What `retry: 5000` asks for, in milliseconds, or undefined. An hour at most. */
export function retryField(line: string): number | undefined {
  if (!line.startsWith('retry:')) return undefined;
  const value = line.slice(6).trim();
  return /^\d+$/.test(value) ? Math.min(Number(value), 3_600_000) : undefined;
}

/**
 * What says whether the page is in front: the browser's document or, in a native app, which has no
 * document, the stand-in its host keeps (`universal/lynx/web-platform/device.ts`).
 */
function shownPage(): Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | undefined {
  return typeof document === 'undefined'
    ? (globalThis as { __auwlaDocument?: Document }).__auwlaDocument
    : document;
}

/**
 * Waits, but stops waiting when the browser is back online or the tab is shown again: a laptop that
 * wakes reconnects at once, not after its last 30 s wait. Rejects when `signal` aborts.
 */
export function waitToReconnect(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const target = globalThis as Partial<Pick<Window, 'addEventListener' | 'removeEventListener'>>;
    const page = shownPage();
    const finish = (): void => {
      clearTimeout(timer);
      target.removeEventListener?.('online', finish);
      page?.removeEventListener('visibilitychange', shown);
      signal.removeEventListener('abort', abort);
    };
    const done = (): void => {
      finish();
      resolve();
    };
    const shown = (): void => {
      if (page?.visibilityState === 'visible') done();
    };
    const abort = (): void => {
      finish();
      reject(signal.reason);
    };
    const timer = setTimeout(done, milliseconds);
    target.addEventListener?.('online', done);
    page?.addEventListener('visibilitychange', shown);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** The error a connection that went quiet ends with. It reconnects like any other drop. */
export class LiveConnectionSilent extends Error {}

/**
 * Ends a connection that hears nothing for three heartbeats: one the network lost without closing,
 * like a laptop's after sleep or a phone's that changed network. A server that says nothing of its
 * heartbeat (`x-aw-heartbeat`) isn't watched. A tab shown again checks at once.
 */
export function watchHeartbeatSilence(heartbeat: number, controller: AbortController): { heard(): void; stop(): void } {
  if (!Number.isSafeInteger(heartbeat) || heartbeat < 1) return { heard() {}, stop() {} };
  const limit = heartbeat * 3;
  const page = shownPage();
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = (): void => {
    stop();
    controller.abort(new LiveConnectionSilent('Live connection went silent'));
  };
  const check = (): void => {
    clearTimeout(timer);
    const left = last + limit - Date.now();
    if (left <= 0) silent();
    else timer = setTimeout(check, left);
  };
  const shown = (): void => {
    if (page?.visibilityState === 'visible') check();
  };
  const stop = (): void => {
    clearTimeout(timer);
    page?.removeEventListener('visibilitychange', shown);
    controller.signal.removeEventListener('abort', stop);
  };
  page?.addEventListener('visibilitychange', shown);
  controller.signal.addEventListener('abort', stop, { once: true });
  timer = setTimeout(check, limit);
  return {
    heard() {
      last = Date.now();
    },
    stop,
  };
}

export function watchSilence(response: Response, controller: AbortController): { heard(): void; stop(): void } {
  return watchHeartbeatSilence(Number(response.headers.get('x-aw-heartbeat')), controller);
}
