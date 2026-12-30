/**
 * Lightweight ref queue and DOM ref-node marker.
 *
 * Kept separate from `refs.ts` so `effect.ts` and `mutation.ts` do not pull in
 * `mountRef` / `assignRef` / `refreshRef` when an application uses no DOM refs.
 */
import {
  getActiveApplicationRuntime,
  getExtensionStore,
  peekExtensionStore,
  runWithApplicationRuntime,
} from './kernel';

export interface RefQueue {
  pending: Set<object>;
  ready: Set<() => void>;
}

const refNodes = new WeakSet<object>();

export function markRefNode(node: object): void {
  refNodes.add(node);
}

/** Mounted ref nodes are imperative DOM handles, not traversable state roots. */
export function isRefNode(value: unknown): boolean {
  return value !== null && (typeof value === 'object' || typeof value === 'function') && refNodes.has(value);
}

export function refQueue(): RefQueue {
  return getExtensionStore('aw:pending-refs', () => ({ pending: new Set<object>(), ready: new Set<() => void>() }));
}

/** Effects wait for authored ref callbacks, including refs installed by an update. */
export function hasPendingRefs(): boolean {
  const queue = peekExtensionStore<RefQueue>('aw:pending-refs');
  return queue !== undefined && queue.pending.size > 0;
}

/** Queue once after the current creation stack and its deferred ref callbacks. */
export function afterRefs(callback: () => void): () => void {
  const queue = refQueue();
  const runtime = getActiveApplicationRuntime();
  let active = true;
  const run = () => {
    if (active) runWithApplicationRuntime(runtime, callback);
  };
  queue.ready.add(run);
  queueMicrotask(() => {
    if (queue.pending.size === 0 && queue.ready.delete(run)) run();
  });
  return () => { active = false; queue.ready.delete(run); };
}

export function finishRef(queue: RefQueue, ticket: object): void {
  queue.pending.delete(ticket);
  if (queue.pending.size > 0) return;
  const ready = [...queue.ready];
  queue.ready.clear();
  for (const run of ready) queueMicrotask(run);
}
