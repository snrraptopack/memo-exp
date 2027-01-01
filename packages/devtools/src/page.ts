/**
 * What the page tells of itself as it runs: a state that changed, a component that ran again, an update that ended, a
 * request (`wiki/devtools.md`).
 *
 * The page tells it in the middle of its own work: between two assignments of a listener, or while it builds a row. So here
 * it is only kept. The devtools look at it, and at the page, in the next frame, when the page is done.
 */
import { markHandle } from '@auwla/runtime';
import { listenServer, type ServerEvent } from './server';
import { settings } from './settings';
import { copyOf, inShort } from './values';

export type Fact =
  /** A state of a component changed. */
  | { readonly kind: 'write'; readonly name: string; readonly id: string }
  /** A component ran again. */
  | { readonly kind: 'render'; readonly component: string }
  /** The page finished an update, at this time (`performance.now()`). */
  | { readonly kind: 'update'; readonly at: number }
  | { readonly kind: 'server'; readonly event: ServerEvent }
  /** An error that nothing caught, or that was written to the console. */
  | { readonly kind: 'problem'; readonly text: string };

type Listener = (facts: readonly Fact[]) => void;

const listeners = new Set<Listener>();
let kept: Fact[] = [];
let stopListening: (() => void) | null = null;
let cancelFrame: (() => void) | null = null;

export function now(): number {
  return settings.document.defaultView?.performance.now() ?? Date.now();
}

/** Runs `work` before the next picture of the page. A page that nobody sees draws none. */
function nextFrame(work: () => void): () => void {
  const view = settings.document.defaultView;

  if (view === null || settings.document.hidden) {
    const timer = setTimeout(work, 50);
    return () => clearTimeout(timer);
  }

  const frame = view.requestAnimationFrame(work);
  return () => view.cancelAnimationFrame(frame);
}

function keep(fact: Fact): void {
  kept.push(markHandle(fact));
  cancelFrame ??= nextFrame(handOver);
}

/** Hands over what was kept, now: an event is about to change the page again. */
export function handOver(): void {
  cancelFrame?.();
  cancelFrame = null;

  if (kept.length === 0) return;

  const facts = markHandle(kept);
  kept = [];

  for (const listener of [...listeners]) listener(facts);
}

/** Calls `listener` with what happened on the page since the last time, at most once for each picture of it. */
export function followPage(listener: Listener): () => void {
  listeners.add(listener);

  if (stopListening === null) {
    const stopUpdates = settings.inspector.onCommit(() => keep({ kind: 'update', at: now() }));
    const stopServer = listenServer((event) => keep({ kind: 'server', event }));
    const stopErrors = listenErrors((text) => keep({ kind: 'problem', text }));

    stopListening = () => {
      stopUpdates();
      stopServer();
      stopErrors();
    };
  }

  return () => {
    listeners.delete(listener);

    if (listeners.size > 0) return;

    stopListening?.();
    stopListening = null;
    cancelFrame?.();
    cancelFrame = null;
    kept = [];
  };
}

const MOST_OF_A_STACK = 4;

/** An error in words, with the first places it came through: the addresses say which file. */
function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const places = (error.stack ?? '').split('\n').filter((line) => /^\s*at |@/.test(line)).slice(0, MOST_OF_A_STACK);
  return [`${error.name}: ${error.message}`, ...places.map((line) => `  ${line.trim()}`)].join('\n');
}

/** The errors that nothing caught. */
function listenErrors(listener: (text: string) => void): () => void {
  const view = settings.document.defaultView;
  if (view === null) return () => {};
  const onError = (event: ErrorEvent) => listener(errorText(event.error ?? event.message));
  const onRejection = (event: PromiseRejectionEvent) => listener(`Not caught: ${errorText(event.reason)}`);
  view.addEventListener('error', onError);
  view.addEventListener('unhandledrejection', onRejection);
  return () => {
    view.removeEventListener('error', onError);
    view.removeEventListener('unhandledrejection', onRejection);
  };
}

/** What is written to the console as an error, which still goes there. */
function listenConsole(listener: (text: string) => void): () => void {
  const console = settings.document.defaultView?.console;
  if (console === undefined) return () => {};
  const original = console.error;
  const error = (...written: unknown[]) => {
    original.apply(console, written);
    listener(written.map((part) => part instanceof Error ? errorText(part) : typeof part === 'string' ? part : inShort(copyOf(part))).join(' '));
  };
  console.error = error;
  return () => {
    if (console.error === error) console.error = original;
  };
}

/** From here on, the page also tells which state changed, which components ran and what the console got: while it is observed. */
export function followDetails(): () => void {
  const { inspector } = settings;
  const nameOf = (id: string) => inspector.inspectComponent(id)?.name ?? null;
  const stopWrites = inspector.onWrite((id, name) => {
    // A name of the compiler's own, such as `$slot_default` for what stands between a component's tags.
    if (!name.startsWith('$')) keep({ kind: 'write', name, id });
  });
  const stopRenders = inspector.onRender((id) => {
    const component = nameOf(id);
    if (component !== null) keep({ kind: 'render', component });
  });

  const stopConsole = listenConsole((text) => keep({ kind: 'problem', text }));

  return () => {
    stopWrites();
    stopRenders();
    stopConsole();
  };
}
