/**
 * Asking the app around the page for something only it can do, and getting its answer: what the
 * clipboard holds, or that a share sheet opened.
 *
 *     main thread             background thread          the host
 *     callHost() ── host-call ──▶ serveHostCalls() ──▶ the Android app (HostCalls.java),
 *               ◀── host-answer ──                      or the desktop's (desktop/host-calls.js)
 *
 * Each call carries a number, and the answer carries it back. Everything passed is plain data.
 * The host also tells of what the page did not just ask for, such as a new place while the phone moves
 * (`host-event`, `onHostEvent`).
 *
 * The files beside this one make the web's own APIs of it (`clipboard.ts`, `share.ts`).
 */
/** What the page asks: a method of one of the host's APIs, with its value. */
export interface HostCall {
  readonly id: number;
  /** The API, by the name of its folder in `apis/`: `clipboard`. */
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

/** What the host tells of by itself. */
export interface HostEvent {
  /** The API it belongs to, likewise. */
  readonly api: string;
  readonly value: unknown;
}

/** Who hears of each API's events. */
const listeners = new Map<string, (value: unknown) => void>();

/** Hear of what the host tells of `api`. Each API's page side has one listener. */
export function onHostEvent(api: string, listener: (value: unknown) => void): void {
  listeners.set(api, listener);
}

/** The calls not answered yet, by number. */
const waiting = new Map<number, (answer: HostAnswer) => void>();
let lastId = 0;

/** The way to the host and back, which the page gives as it starts (`page.ts`). */
export interface HostCallChannel {
  send(call: HostCall): void;
  onAnswer(receive: (answer: HostAnswer) => void): void;
  onEvent(receive: (event: HostEvent) => void): void;
}

let channel: HostCallChannel | null = null;

/**
 * `value` from the host as JavaScript's own objects and lists. The phone's bridge gives tables of Lynx's own, which only look like
 * them: `list.sort()` throws, `Object.defineProperty` does nothing, and a `WeakRef` or a `Proxy` refuses one. An app may do all of that
 * with what it is given, and Auwla itself does, to see what a library changes.
 */
function ownData(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return value;
  }
  // `fromEntries` makes a field of every name, `__proto__` too, which an assignment would take for something else.
  return Array.isArray(value)
    ? Array.from(value, ownData)
    : Object.fromEntries(Object.entries(value).map(([name, held]) => [name, ownData(held)]));
}

/** Send the page's calls on `to`, and hear their answers from it. */
export function connectHostCalls(to: HostCallChannel): void {
  channel = to;
  to.onAnswer((answer) => {
    const settle = waiting.get(answer.id);
    waiting.delete(answer.id);
    settle?.({ ...answer, value: ownData(answer.value) });
  });
  to.onEvent(({ api, value }) => {
    listeners.get(api)?.(ownData(value));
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
