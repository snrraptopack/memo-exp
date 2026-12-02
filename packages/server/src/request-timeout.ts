/**
 * How long a request may take to be answered: `serve({ requestTimeout })` (FINALIZE P3).
 *
 * A handler that waits on something that never answers (a database gone away, a call with no
 * timeout of its own) would hold the browser and its connection for as long as the host keeps it
 * open. Past the limit the server answers 504 instead.
 *
 * The limit is on the answer's start, its status and headers, not its body: a live read, a streamed
 * page or a download is answered at once and then streams for as long as it needs. The handler isn't
 * stopped; what it answers later is thrown away. Only a timer is added to each request: wrapping the
 * request to abort its signal would cost every request more than the timer does.
 */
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

/** The answer, or a 504 when it hasn't started within `timeout` milliseconds. */
export function answerInTime(request: Request, answer: Promise<Response>, timeout: number): Promise<Response> {
  if (timeout === 0) return answer;
  return new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => {
      warn({
        what: `${request.method} ${new URL(request.url).pathname} took longer than ${timeout} ms, so it was answered 504`,
        why: 'The server answers a request that hasn\'t started its response within `requestTimeout`, so a stuck handler can\'t hold the connection open.',
        fix: 'Find what the handler waits on (a query, a fetch without a timeout), or raise the limit for slow work.',
        example: { before: 'serve({ define })', after: 'serve({ define, requestTimeout: 120_000 })' },
        code: 'AW-W009',
      });
      resolve(timedOut());
      // Its answer, when it comes, goes nowhere; a failure was the handler's to report.
      answer.then((response) => response.body?.cancel(), () => {});
    }, timeout);
    answer.then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      (error: unknown) => {
        clearTimeout(timer);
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
