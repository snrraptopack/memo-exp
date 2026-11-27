/**
 * Stopping a built server cleanly (FINALIZE P1): on `SIGTERM`, as a container platform or a process
 * manager sends before a deploy or a scale-down, the server refuses new requests, lets the running
 * ones finish, and ends its live streams so their browsers reconnect, to the next process.
 *
 * The generated host (`compiler/src/server/delivery.ts`, `hostEntryModule`) wraps the backend's
 * `fetch` with `track`, and its signal handler calls `drain`. A live stream ends with a clean end of
 * stream, which the browser's live client answers by reconnecting at once, as the development server
 * does when the backend reloads (`packages/vite/src/dev.ts`). A request that arrives while draining,
 * on a connection kept alive, answers 503, which the live client also retries.
 */

export interface ServerDrain {
  /** Run one request, counting it until its response body ends. */
  track(request: Request, run: () => Promise<Response | undefined> | Response | undefined): Promise<Response | undefined>;
  /**
   * Refuse new requests, end the live streams, and wait for the running requests, at most
   * `timeout` milliseconds. Resolves `true` when every request finished in time.
   */
  drain(timeout: number): Promise<boolean>;
  readonly draining: boolean;
  /** Requests whose response hasn't finished, live streams included. */
  readonly running: number;
}

/** A live read's stream: one read's own (`x-aw-stream: live`) or the shared one (`x-aw-multiplex`). */
function isLiveStream(request: Request, response: Response): boolean {
  return (response.headers.get('content-type') ?? '').includes('text/event-stream')
    && (response.headers.get('x-aw-multiplex') === '1' || request.headers.get('x-aw-stream') === 'live');
}

export function createServerDrain(): ServerDrain {
  let draining = false;
  let running = 0;
  const liveStreams = new Set<() => void>();
  const idle = new Set<() => void>();

  const finished = () => {
    running--;
    if (running === 0) for (const resolve of [...idle]) resolve();
  };

  /** The response, with its body counted until it ends, and a live one endable by `drain`. */
  const counted = (request: Request, response: Response): Response => {
    const body = response.body;
    if (body === null) {
      finished();
      return response;
    }
    const reader = body.getReader();
    let done = false;
    const finish = (reason?: unknown): void => {
      if (done) return;
      done = true;
      liveStreams.delete(end);
      void reader.cancel(reason).catch(() => {});
      finished();
    };
    let end = (): void => {};
    const live = isLiveStream(request, response);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (!live) return;
        end = () => {
          if (done) return;
          // A clean end: the browser's live client reconnects at once.
          controller.close();
          finish();
        };
        liveStreams.add(end);
      },
      async pull(controller) {
        const next = await reader.read().catch((error: unknown) => {
          if (!done) controller.error(error);
          finish(error);
          return undefined;
        });
        if (next === undefined || done) return;
        if (next.done) {
          controller.close();
          finish();
        } else {
          controller.enqueue(next.value);
        }
      },
      cancel: finish,
    });
    return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
  };

  return {
    get draining() { return draining; },
    get running() { return running; },
    async track(request, run) {
      if (draining) {
        return new Response('Server is restarting', {
          status: 503,
          headers: { connection: 'close', 'retry-after': '1' },
        });
      }
      running++;
      const response = await Promise.resolve().then(run).catch((error: unknown) => {
        finished();
        throw error;
      });
      if (response === undefined) {
        finished();
        return undefined;
      }
      return counted(request, response);
    },
    drain(timeout) {
      draining = true;
      for (const end of [...liveStreams]) end();
      if (running === 0) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          idle.delete(done);
          resolve(false);
        }, timeout);
        const done = () => {
          clearTimeout(timer);
          idle.delete(done);
          resolve(true);
        };
        idle.add(done);
      });
    },
  };
}

/** How long a server waits for running requests on `SIGTERM`, unless its entry sets `shutdownTimeout`: inside Docker's 10 seconds. */
export const DEFAULT_SHUTDOWN_TIMEOUT = 8_000;
