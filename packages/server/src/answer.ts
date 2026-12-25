/**
 * A request's answer on its way out: at once, or once something was waited for. A handler that
 * returns its value without waiting is answered without a promise from the router to the host, which
 * is most of what such a request used to cost (`bench/server`).
 *
 * `serve().fetch` always gives a promise, as `fetch` does. A host built by the compiler asks for the
 * answer itself, with the function kept on `fetch` under `ANSWER`. It is kept there, and not on the
 * application, so that whoever puts another `fetch` in its place replaces both.
 */
export type Answer = Response | Promise<Response>;

/** Shared through this symbol with the hosts the compiler writes (`compiler/src/server/delivery.ts`). */
export const ANSWER = Symbol.for('auwla.answer');

export function isPending(answer: Answer): answer is Promise<Response> {
  return typeof (answer as { readonly then?: unknown } | undefined)?.then === 'function';
}

/** An answer as a promise, one that failed at once included. */
export function promised(answer: () => Answer): Promise<Response> {
  try {
    return Promise.resolve(answer());
  } catch (error) {
    return Promise.reject(error);
  }
}

/** `fetch` for callers that expect a promise, which carries `answer` for a host that doesn't. */
export function fetchOf<TOptions>(
  answer: (request: Request, options?: TOptions) => Answer,
): (request: Request, options?: TOptions) => Promise<Response> {
  return Object.assign((request: Request, options?: TOptions) => promised(() => answer(request, options)), { [ANSWER]: answer });
}

/** What a `fetch` answers with at once where it can: its own `ANSWER`, or itself. */
export function answerOf<TOptions>(
  fetch: (request: Request, options?: TOptions) => Promise<Response>,
  owner: object,
): (request: Request, options?: TOptions) => Answer {
  return (Reflect.get(fetch, ANSWER) as ((request: Request, options?: TOptions) => Answer) | undefined) ?? fetch.bind(owner);
}
