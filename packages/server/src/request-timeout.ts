/**
 * How long a request may take to be answered: `serve({ requestTimeout })` (FINALIZE P3).
 *
 * A handler that waits on something that never answers (a database gone away, a call with no
 * timeout of its own) would hold the browser and its connection for as long as the host keeps it
 * open. Past the limit the server answers 504 instead.
 *
 * The limit is on the answer's start, its status and headers, not its body: a live read, a streamed
 * page or a download is answered at once and then streams for as long as it needs. The handler isn't
 * stopped; what it answers later is thrown away. Its request isn't wrapped to abort its signal, which
 * would cost every request more than the limit itself does.
 */
import { IN_WORKER } from './live-refresh-identity';
import { requestPath } from './request-path';
import { warn } from './warning';

/** One minute: a 10 MB body (the default `maxBodySize`) still arrives over a slow connection. */
export const DEFAULT_REQUEST_TIMEOUT = 60_000;

/** The limit in milliseconds, `0` for none. Anything else fails when the server starts. */
export function resolveRequestTimeout(value: number | undefined): number {
  if (value === undefined) return DEFAULT_REQUEST_TIMEOUT;
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`auwla: requestTimeout takes milliseconds, or 0 for no limit (got ${String(value)})`);
  }
  return value;
}

interface Waiting {
  readonly request: Request;
  readonly answer: Promise<Response>;
  readonly resolve: (response: Response) => void;
  readonly deadline: number;
}

/** Bun's and Node's timers can be told not to keep the process running; a browser's or a Worker's is a number. */
type Timer = ReturnType<typeof setTimeout> & { ref?(): unknown; unref?(): unknown };

function expired(request: Request, answer: Promise<Response>, timeout: number, resolve: (response: Response) => void): void {
  warn({
    what: `${request.method} ${requestPath(request)} took longer than ${timeout} ms, so it was answered 504`,
    why: 'The server answers a request that hasn\'t started its response within `requestTimeout`, so a stuck handler can\'t hold the connection open.',
    fix: 'Find what the handler waits on (a query, a fetch without a timeout), or raise the limit for slow work.',
    example: { before: 'serve({ define })', after: 'serve({ define, requestTimeout: 120_000 })' },
    code: 'AW-W009',
  });
  resolve(timedOut());
  // Its answer, when it comes, goes nowhere; a failure was the handler's to report.
  answer.then((response) => response.body?.cancel(), () => {});
}

/**
 * The limit for one server: each answer, or a 504 when it hasn't started within `timeout`
 * milliseconds.
 *
 * Every request waits equally long, so they run out in the order they came, and one timer, set for
 * the oldest, serves them all. A timer of its own for each request was a tenth of what a short
 * answer costs (`bench/server`).
 */
export function createAnswerLimit(timeout: number, shared = !IN_WORKER): (request: Request, answer: Promise<Response>) => Promise<Response> {
  if (timeout === 0) return (_request, answer) => answer;
  // A Worker may not touch one request's work from another's, a timer included.
  if (!shared) {
    return (request, answer) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => expired(request, answer, timeout, resolve), timeout);
      answer.then(resolve, reject);
      const finish = (): void => clearTimeout(timer);
      answer.then(finish, finish);
    });
  }
  // In the order they came, as a `Set` keeps them.
  const waiting = new Set<Waiting>();
  let timer: Timer | undefined;

  const watchOldest = (): void => {
    timer = undefined;
    const now = performance.now();
    for (const entry of waiting) {
      if (entry.deadline > now) {
        timer = setTimeout(watchOldest, Math.ceil(entry.deadline - now));
        return;
      }
      waiting.delete(entry);
      expired(entry.request, entry.answer, timeout, entry.resolve);
    }
  };

  const finish = (entry: Waiting): void => {
    waiting.delete(entry);
    // With nothing waiting, the timer keeps no process running. It isn't cleared: a server whose
    // requests come one at a time would make one for each again.
    if (waiting.size === 0) timer?.unref?.();
  };

  return (request, answer) => new Promise<Response>((resolve, reject) => {
    const entry: Waiting = { request, answer, resolve, deadline: performance.now() + timeout };
    if (timer === undefined) timer = setTimeout(watchOldest, timeout);
    else if (waiting.size === 0) timer.ref?.();
    waiting.add(entry);
    answer.then(
      (response) => {
        finish(entry);
        resolve(response);
      },
      (error: unknown) => {
        finish(entry);
        reject(error);
      },
    );
  });
}

/** The message is for the person who sent the request: a form shows it. */
function timedOut(): Response {
  return Response.json({
    error: 'request_timeout',
    message: 'The server took too long to answer. Try again.',
  }, { status: 504 });
}
