/**
 * Asking the app around the page for something only it can do, and getting its answer: what the
 * clipboard holds, or that a share sheet opened.
 *
 *     main thread             background thread          the host
 *     callHost() ── host-call ──▶ serveHostCalls() ──▶ the Android app (HostCalls.java),
 *               ◀── host-answer ──                      or the desktop's (hosts/host-calls.js)
 *
 * Each call carries a number, and the answer carries it back. Everything passed is plain data.
 * The files beside this one make the web's own APIs of it (`clipboard.ts`, `share.ts`).
 */
/** What the page asks: a method of one of the host's APIs, with its value. */
export interface HostCall {
  readonly id: number;
  /** The API, as `src/native-apis.ts` names it: `clipboard`. */
  readonly api: string;
  readonly method: string;
  readonly value: unknown;
}

/** What the host answers: the value, or why there is none. */
export interface HostAnswer {
  readonly id: number;
  readonly value?: unknown;
  readonly error?: {
    /** The name of the `DOMException` a browser would give: `NotAllowedError`. */
    readonly name: string;
    readonly message: string;
  };
}

/** The calls not answered yet, by number. */
const waiting = new Map<number, (answer: HostAnswer) => void>();
let lastId = 0;

/** The way to the host and back, which the page gives as it starts (`page.ts`). */
export interface HostCallChannel {
  send(call: HostCall): void;
  onAnswer(receive: (answer: HostAnswer) => void): void;
}

let channel: HostCallChannel | null = null;

/** Send the page's calls on `to`, and hear their answers from it. */
export function connectHostCalls(to: HostCallChannel): void {
  channel = to;
  to.onAnswer((answer) => {
    const settle = waiting.get(answer.id);
    waiting.delete(answer.id);
    settle?.(answer);
  });
}

/** Ask the host, and wait for its answer. An error rejects as the web's do, with its name. */
export function callHost(api: string, method: string, value: unknown = null): Promise<unknown> {
  const host = channel;
  if (host === null) {
    return Promise.reject(new DOMException('this page has no host to ask.', 'NotSupportedError'));
  }

  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, ({ error, value }) => {
      // The bridge delivers a missing value as null.
      if (error === undefined || error === null) {
        resolve(value);
      } else {
        reject(new DOMException(error.message, error.name));
      }
    });
    host.send({ id, api, method, value });
  });
}
