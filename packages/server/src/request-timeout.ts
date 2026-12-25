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
import { isPending, type Answer } from './answer';
import { IN_WORKER } from './live-refresh-identity';
import { requestPath } from './request-path';
import { warn } from './warning';

/** One minute: a 10 MB body (the default `maxBodySize`) still arrives over a slow connection. */
export const DEFAULT_REQUEST_TIMEOUT = 60_000;

/** How many times the shared timer ticks within the limit. */
const TICKS = 16;

/** The limit in milliseconds, `0` for none. Anything else fails when the server starts. */
export function resolveRequestTimeout(value: number | undefined): number {
  if (value === undefined) return DEFAULT_REQUEST_TIMEOUT;
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`auwla: requestTimeout takes milliseconds, or 0 for no limit (got ${String(value)})`);
  }
  return value;
}

/** A request that is waited for, in the order they came: each knows its neighbours, so any can leave. */
interface Waiting {
  readonly request: Request;
  readonly resolve: (response: Response) => void;
  readonly reject: (error: unknown) => void;
  /** The tick at which its time is up. */
  readonly deadline: number;
  /** Answered 504 already: what comes now goes nowhere. */
  expired: boolean;
  previous: Waiting | undefined;
  next: Waiting | undefined;
}

/**
 * An answer within the limit. `finish` and `fail` are the last steps of answering, run on what comes:
 * here, since a promise of their own for each would cost as much as the limit does. They are within
 * the limit too, as an `onError` that stalls holds the connection just as a handler does. What comes
 * needn't be a response yet, when `finish` makes one of it.
 */
export type AnswerLimit = <TValue = Response>(
  request: Request,
  answer: Promise<TValue>,
  finish?: (value: TValue) => Answer,
  fail?: (error: unknown) => Answer,
) => Promise<Response>;

/** Without a `finish`, what comes is a response already. */
const asItIs = (response: unknown): Response => response as Response;
const asItFailed = (error: unknown): never => { throw error; };

/** Bun's and Node's timers can be told not to keep the process running; a browser's or a Worker's is a number. */
type Timer = ReturnType<typeof setTimeout> & { unref?(): unknown };

/** Answers 504 for a request whose time is up. */
function expire(request: Request, timeout: number, resolve: (response: Response) => void): void {
  warn({
    what: `${request.method} ${requestPath(request)} took longer than ${timeout} ms, so it was answered 504`,
    why: 'The server answers a request that hasn\'t started its response within `requestTimeout`, so a stuck handler can\'t hold the connection open.',
    fix: 'Find what the handler waits on (a query, a fetch without a timeout), or raise the limit for slow work.',
    example: { before: 'serve({ define })', after: 'serve({ define, requestTimeout: 120_000 })' },
    code: 'AW-W009',
  });
  resolve(timedOut());
}

/** An answer that came after its 504: nobody reads it, so its body must not go on. */
function discard(response: Response): void {
  response.body?.cancel().catch(() => {});
}

/**
 * The limit for one server: each answer, or a 504 when it hasn't started within `timeout`
 * milliseconds.
 *
 * Every request waits equally long, so they run out in the order they came, and one timer, which
 * ticks while any waits, serves them all. A timer of its own for each request was a tenth of what a
 * short answer costs, and reading the clock for each a fiftieth (`bench/server`), so ticks are the
 * time. A request comes somewhere within one, which doesn't count: it waits at least the limit, and a
 * sixteenth longer at most. A process that was busy for a while ticks late, never early.
 */
export function createAnswerLimit(timeout: number, shared = !IN_WORKER): AnswerLimit {
  if (timeout === 0) return (_request, answer, finish = asItIs, fail = asItFailed) => answer.then(finish, fail);
  // A Worker may not touch one request's work from another's, a timer included.
  if (!shared) {
    return (request, answer, finish = asItIs, fail = asItFailed) => new Promise<Response>((resolve, reject) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        expire(request, timeout, resolve);
      }, timeout);
      answer.then(finish, fail).then(
        (response) => {
          clearTimeout(timer);
          if (late) discard(response);
          else resolve(response);
        },
        (error: unknown) => {
          clearTimeout(timer);
          // After the 504 this does nothing: a failure was the handler's to report.
          reject(error);
        },
      );
    });
  }
  let oldest: Waiting | undefined;
  let newest: Waiting | undefined;
  let timer: Timer | undefined;
  const tick = Math.ceil(timeout / TICKS);
  let ticks = 0;

  const leave = (entry: Waiting): void => {
    if (entry.previous === undefined) {
      // Not the first in line either: it ran out before its answer came.
      if (oldest !== entry) return;
      oldest = entry.next;
    } else {
      entry.previous.next = entry.next;
    }
    if (entry.next === undefined) newest = entry.previous;
    else entry.next.previous = entry.previous;
    entry.previous = entry.next = undefined;
  };

  // The timer never keeps a process running: a server's own connections do while it answers. It stops
  // at the first tick that finds nobody waiting, and the next request starts it again.
  const watch = (): void => {
    timer = setTimeout(watchOldest, tick);
    timer.unref?.();
  };

  const watchOldest = (): void => {
    timer = undefined;
    if (oldest === undefined) return;
    ticks++;
    watch();
    while (oldest !== undefined && oldest.deadline <= ticks) {
      const entry: Waiting = oldest;
      leave(entry);
      entry.expired = true;
      expire(entry.request, timeout, entry.resolve);
    }
  };

  const send = (entry: Waiting, response: Response): void => {
    leave(entry);
    if (entry.expired) discard(response);
    else entry.resolve(response);
  };
  const refuse = (entry: Waiting, error: unknown): void => {
    leave(entry);
    // After the 504 this does nothing: a failure was the handler's to report.
    entry.reject(error);
  };
  /** Runs a last step. Most are done at once; one that waits stays in line until it is. */
  const settle = <TValue>(entry: Waiting, step: (value: TValue) => Answer, value: TValue): void => {
    let last: Answer;
    try {
      last = step(value);
    } catch (error) {
      refuse(entry, error);
      return;
    }
    if (isPending(last)) last.then(response => send(entry, response), (error: unknown) => refuse(entry, error));
    else send(entry, last);
  };

  return (request, answer, finish = asItIs, fail = asItFailed) => new Promise<Response>((resolve, reject) => {
    if (timer === undefined) watch();
    const entry: Waiting = {
      request, resolve, reject, deadline: ticks + TICKS + 1, expired: false, previous: newest, next: undefined,
    };
    if (newest === undefined) oldest = entry;
    else newest.next = entry;
    newest = entry;
    answer.then(
      response => settle(entry, finish, response),
      (error: unknown) => settle(entry, fail, error),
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
