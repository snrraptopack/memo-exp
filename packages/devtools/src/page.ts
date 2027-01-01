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

export type Fact =
  /** A state of a component changed. */
  | { readonly kind: 'write'; readonly name: string; readonly component: string }
  /** A component ran again. */
  | { readonly kind: 'render'; readonly component: string }
  /** The page finished an update, at this time (`performance.now()`). */
  | { readonly kind: 'update'; readonly at: number }
  | { readonly kind: 'server'; readonly event: ServerEvent };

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

    stopListening = () => {
      stopUpdates();
      stopServer();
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

/** From here on, the page also tells which state changed and which components ran: for a recording. */
export function followDetails(): () => void {
  const { inspector } = settings;
  const nameOf = (id: string) => inspector.inspectComponent(id)?.name ?? null;
  const stopWrites = inspector.onWrite((id, name) => keep({ kind: 'write', name, component: nameOf(id) ?? id }));
  const stopRenders = inspector.onRender((id) => {
    const component = nameOf(id);
    if (component !== null) keep({ kind: 'render', component });
  });

  return () => {
    stopWrites();
    stopRenders();
  };
}
