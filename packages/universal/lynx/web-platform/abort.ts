/**
 * `AbortController` and `AbortSignal`: how a request, or any work, is told it is no longer wanted.
 *
 * Auwla's data layer and router stop requests and preparations with them: a page left behind, a
 * newer request for the same data, a component that unmounts. `fetch` (`fetch.ts`) listens to its
 * request's signal and tells the network to stop.
 *
 * https://dom.spec.whatwg.org/#interface-abortcontroller
 * https://dom.spec.whatwg.org/#interface-AbortSignal
 */
import { Event, EventTarget } from './events';

/**
 * Lets `AbortController` make the one signal it controls, and abort it. Kept here rather than as
 * a public method, so code holding only the signal cannot abort it.
 */
const ABORT = Symbol('abort');

export class AbortSignal extends EventTarget {
  /** Called on abort, before the listeners added with `addEventListener`'s turn ends. */
  onabort: ((event: Event) => unknown) | null = null;

  private abortedFlag = false;
  private abortReason: unknown = undefined;

  /** Use `new AbortController().signal`, or one of the static methods, to get a signal. */
  constructor(key?: typeof ABORT) {
    super();
    if (key !== ABORT) {
      throw new TypeError('auwla: an AbortSignal comes from new AbortController().signal, or AbortSignal.abort().');
    }
  }

  /** A signal aborted already, with `reason` (an `AbortError` when not given). */
  static abort(reason?: unknown): AbortSignal {
    const signal = new AbortSignal(ABORT);
    signal[ABORT](reason);
    return signal;
  }

  /** A signal that aborts after `milliseconds`, with a `TimeoutError`. */
  static timeout(milliseconds: number): AbortSignal {
    const signal = new AbortSignal(ABORT);
    setTimeout(() => {
      signal[ABORT](new DOMException('The operation timed out.', 'TimeoutError'));
    }, milliseconds);
    return signal;
  }

  /** A signal that aborts as soon as any of `signals` does, with that signal's reason. */
  static any(signals: Iterable<AbortSignal>): AbortSignal {
    const combined = new AbortSignal(ABORT);
    const sources = [...signals];

    const aborted = sources.find((signal) => signal.aborted);
    if (aborted !== undefined) {
      combined[ABORT](aborted.reason);
      return combined;
    }

    for (const signal of sources) {
      signal.addEventListener('abort', () => {
        combined[ABORT](signal.reason);
      }, { once: true });
    }

    return combined;
  }

  get aborted(): boolean {
    return this.abortedFlag;
  }

  /** Why the signal aborted: what `abort(reason)` was given, or an `AbortError`. */
  get reason(): unknown {
    return this.abortReason;
  }

  /** Throw the signal's reason when it has aborted, so work can stop where it is. */
  throwIfAborted(): void {
    if (this.abortedFlag) {
      throw this.abortReason;
    }
  }

  /** @internal Abort the signal: once only, then `onabort` and the `abort` listeners run. */
  [ABORT](reason: unknown): void {
    if (this.abortedFlag) {
      return;
    }

    this.abortedFlag = true;
    this.abortReason = reason === undefined
      ? new DOMException('This operation was aborted.', 'AbortError')
      : reason;

    const event = new Event('abort');
    if (this.onabort !== null) {
      this.onabort.call(this, event);
    }
    this.dispatchEvent(event);
  }
}

export class AbortController {
  /** The signal the controller aborts. Hand it to the work it should stop. */
  readonly signal = new AbortSignal(ABORT);

  /** Abort the signal with `reason`, or with an `AbortError` when there is none. */
  abort(reason?: unknown): void {
    this.signal[ABORT](reason);
  }
}
