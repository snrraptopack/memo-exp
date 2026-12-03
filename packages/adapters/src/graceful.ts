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
export function isLiveStream(request: Request, response: Response): boolean {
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
    async drain(timeout) {
      draining = true;
      for (const end of [...liveStreams]) end();
      const deadline = Date.now() + timeout;
      const requestsDone = running === 0 || await new Promise<boolean>((resolve) => {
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
      return requestsDone && await afterWorkDone(deadline - Date.now());
    },
  };
}

/** `after()`'s work on Bun and Node (`@auwla/server`, `after.ts`), shared through this symbol. */
const AFTER_WORK = Symbol.for('auwla.after-work');

/**
 * Wait for the work requests asked to run after their answers, within what is left of the timeout.
 * Work started by other work is waited for too.
 */
async function afterWorkDone(timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const running = Reflect.get(globalThis, AFTER_WORK) as Set<Promise<void>> | undefined;
    if (running === undefined || running.size === 0) return true;
    const left = deadline - Date.now();
    if (left <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finished = await Promise.race([
      Promise.allSettled([...running]).then(() => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), left); }),
    ]);
    clearTimeout(timer);
    if (!finished) return false;
    // Let each finished piece leave the set before looking again.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** How long a server waits for running requests on `SIGTERM`, unless its entry sets `shutdownTimeout`: inside Docker's 10 seconds. */
export const DEFAULT_SHUTDOWN_TIMEOUT = 8_000;

/** A terminal can signal the host at the same time its launcher closes IPC. Drain only once. */
export function stopWithProcess(shutdown: () => Promise<unknown>): void {
  let stopping = false;
  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    void shutdown().then(() => process.exit(0), (error: unknown) => {
      console.error(error);
      process.exit(1);
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.send !== undefined) {
    process.on('disconnect', stop);
    if (!process.connected) {
      stop();
    }
  }
}
