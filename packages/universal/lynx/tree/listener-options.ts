/**
 * What `element.addEventListener` takes beside a function: `{ once: true }`, `{ capture: true }`, `{ signal }`, and an object
 * with a `handleEvent`. The compiler's own listeners have none of it and never come here.
 */
import { addListener, dropListener, type Listener } from './event-delivery';
import type { NativeNode } from './native-tree';

export type ListenerOrObject = Listener | { handleEvent(event: unknown): unknown };

export type ListenerOptions = boolean | {
  readonly capture?: boolean;
  readonly once?: boolean;
  /** Nothing here waits for a listener, so it says nothing. */
  readonly passive?: boolean;
  readonly signal?: { readonly aborted: boolean; addEventListener(type: 'abort', listener: () => void): void };
};

/** A listener with an option, and the function that listens for it. */
interface Kept {
  readonly event: string;
  readonly given: ListenerOrObject;
  readonly capture: boolean;
  readonly run: Listener;
}

const keptOf = new WeakMap<NativeNode, Kept[]>();

const isCapture = (options: ListenerOptions | undefined) => (typeof options === 'object' ? options.capture === true : options === true);

export function listenWith(node: NativeNode, event: string, given: ListenerOrObject, options: ListenerOptions): void {
  const { once = false, signal } = typeof options === 'object' ? options : {};
  const capture = isCapture(options);
  if (typeof given === 'function' && !once && !capture && signal === undefined) {
    addListener(node, event, given);
    return;
  }
  const kept = keptOf.get(node) ?? [];
  // The same one for the same phase is added once, as in the DOM.
  if (signal?.aborted === true || kept.some((one) => one.event === event && one.given === given && one.capture === capture)) {
    return;
  }
  const stop = () => stopListening(node, event, given, capture);
  const run: Listener = function (argument) {
    if (once) {
      stop();
    }
    if (typeof given === 'function') {
      given.call(this, argument);
    } else {
      given.handleEvent(argument);
    }
  };
  kept.push({ event, given, capture, run });
  keptOf.set(node, kept);
  addListener(node, event, run, capture);
  signal?.addEventListener('abort', stop);
}

export function stopListening(node: NativeNode, event: string, given: ListenerOrObject, options?: ListenerOptions): void {
  const capture = isCapture(options);
  const kept = keptOf.get(node);
  const at = kept?.findIndex((one) => one.event === event && one.given === given && one.capture === capture) ?? -1;
  if (at !== -1) {
    dropListener(node, event, kept!.splice(at, 1)[0]!.run);
  } else if (typeof given === 'function' && !capture) {
    dropListener(node, event, given);
  }
}
