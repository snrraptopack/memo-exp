/**
 * refs.ts - mount-only DOM ref callbacks with deterministic teardown.
 *
 * Assignable refs are compiled into this callback contract, so the runtime
 * never needs to understand source l-values or allocate JSX/ref objects.
 *
 * Ref invocation is capability-gated (SSR slice 1.2): server environments
 * record ownership without handing over nodes.
 *
 * mountRef runs during element creation — before insertion in create mode
 * and before the document settles during hydration — so callbacks are
 * split into two classes: compiler-emitted assign adapters (`refAssign`)
 * are pure writes and stay synchronous, while authored callbacks defer
 * until the node is connected inside a settled document. Without that
 * deferral connection-dependent work (focus, measurement, scrolling)
 * either no-ops on a detached node or loses the browser's load-time focus
 * processing.
 */

import { getActiveApplicationRuntime, getActiveEnvironment, getExtensionStore, holdScheduling, releaseScheduling, runWithApplicationRuntime } from './kernel';

function refQueue(): { pending: Set<object>; ready: Set<() => void> } {
  return getExtensionStore('aw:pending-refs', () => ({ pending: new Set<object>(), ready: new Set<() => void>() }));
}

/** Effects wait for authored ref callbacks, including refs installed by an update. */
export function hasPendingRefs(): boolean {
  return refQueue().pending.size > 0;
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

function finishRef(queue: ReturnType<typeof refQueue>, ticket: object): void {
  queue.pending.delete(ticket);
  if (queue.pending.size > 0) return;
  const ready = [...queue.ready];
  queue.ready.clear();
  for (const run of ready) queueMicrotask(run);
}

export type RefCallback<T extends Node = Node> = (
  node: T,
) => void | (() => void);
export type RefValue<T extends Node = Node> =
  | RefCallback<T>
  | readonly RefValue<T>[]
  | null
  | undefined
  | false;

/** Flags compiler-emitted assignable-target adapters and eager event refs as creation-time safe. */
const REF_ASSIGN = Symbol.for('auwla.refAssign');
const refNodes = new WeakSet<object>();

/** Mounted ref nodes are imperative DOM handles, not traversable state roots. */
export function isRefNode(value: unknown): boolean {
  return value !== null && (typeof value === 'object' || typeof value === 'function') && refNodes.has(value);
}

/**
 * Mark a compiler-emitted adapter that only assigns its node to a source
 * target. Assignment needs no connected document, so it stays synchronous.
 */
export function refAssign<T extends Node>(
  assign: RefCallback<T>,
): RefCallback<T> {
  (assign as RefCallback<T> & { [REF_ASSIGN]?: true })[REF_ASSIGN] = true;
  return assign;
}

/** A target holding a callback forwards it; other targets receive the mounted node. */
export function assignRef<T extends Node>(read: () => unknown, write: (node: T | undefined) => void): RefCallback<T> {
  return refAssign((node: T) => {
    const current = read();
    if (typeof current === 'function' || Array.isArray(current)) {
      return mountRef(node, current as RefValue<T>);
    }
    write(node);
    return () => {
      // A replacement can mount before the old owner's teardown finishes.
      if (read() === node) write(undefined);
    };
  });
}

/**
 * A ref that takes a later one's place without mounting again, as `@auwla/events`' `on(...)` does:
 * its listener stays, and calls the newer handler.
 */
const REFRESH_REF = Symbol.for('auwla.refRefresh');

/** Give mounted refs the ones the next render made in their place. A plain callback ignores it. */
export function refreshRef(mounted: unknown, next: unknown): void {
  if (mounted === next) return;
  if (Array.isArray(mounted)) {
    if (!Array.isArray(next)) return;
    for (let index = 0; index < mounted.length; index++) refreshRef(mounted[index], next[index]);
    return;
  }
  if (typeof mounted !== 'function') return;
  (mounted as Function & { [REFRESH_REF]?: (next: unknown) => void })[REFRESH_REF]?.(next);
}

/** Mount refs left-to-right and return one idempotent reverse-order disposer. */
export function mountRef<T extends Node>(
  node: T,
  value: RefValue<T>,
): () => void {
  // Server rendering records ownership but never invokes ref callbacks:
  // there is no attached browser node to hand over. 'defer' will replay
  // refs after hydration adoption (Phase 3); until then it behaves as
  // disabled.
  if (getActiveEnvironment().refs !== 'run') {
    return () => {};
  }

  const preparation = getActiveApplicationRuntime().state.preparation;
  if (preparation !== undefined) {
    let active = true;
    let dispose: (() => void) | undefined;
    const cancel = preparation.deferRef(() => {
      if (active) dispose = mountRef(node, value);
    });
    return () => {
      if (!active) return;
      active = false;
      cancel();
      dispose?.();
    };
  }

  if (value == null || value === false) return () => {};
  refNodes.add(node);

  const eager: RefValue<T>[] = [];
  const deferred: RefValue<T>[] = [];
  splitRefs(value, eager, deferred);

  const disposers: Array<() => void> = [];
  let active = true;
  let mounted = false;

  // Eager adapters run while their owner is still creating nodes; the writes
  // they commit must not update that owner before it finishes.
  const run = (entries: RefValue<T>[]): void => {
    const held = holdScheduling();
    try {
      for (const entry of entries) mountValue(node, entry, disposers);
      releaseScheduling(held);
    } catch (error) {
      releaseScheduling(held);
      const rollbackErrors = drain(disposers);
      if (rollbackErrors.length > 0) {
        throw new AggregateError(
          [error, ...rollbackErrors],
          '[auwla] ref setup and rollback failed',
        );
      }
      throw error;
    }
  };

  run(eager);

  if (deferred.length > 0) {
    const runtime = getActiveApplicationRuntime();
    const pending = refQueue();
    const ticket = {};
    pending.pending.add(ticket);
    disposers.push(() => finishRef(pending, ticket));
    const runDeferred = (): void => {
      runWithApplicationRuntime(runtime, () => {
        if (!active || mounted) return;
        mounted = true;
        run(deferred);
        finishRef(pending, ticket);
      });
    };
    if (isLive(node)) {
      runDeferred();
    } else {
      scheduleLive(node, runDeferred, () => finishRef(pending, ticket));
    }
  }

  return () => {
    if (!active) return;
    active = false;
    const errors = drain(disposers);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, '[auwla] multiple ref cleanups failed');
    }
  };
}

/** A live node: connected to a document that has finished loading. */
function isLive(node: Node): boolean {
  return node.isConnected && documentSettled(node.ownerDocument);
}

function documentSettled(document_: Document | null): boolean {
  return document_ === null || document_.readyState === 'complete';
}

/**
 * Invoke `run` once the node is connected inside a settled document.
 * Insertion is synchronous with creation, so a microtask suffices after
 * load; during initial load the browser re-processes focus when the
 * document completes, so callbacks wait for `window.load` first.
 * An element that never enters the page has its ref given up, and `giveUp`
 * says so: the effects of the whole app wait for refs (`hasPendingRefs`).
 */
function scheduleLive(node: Node, run: () => void, giveUp: () => void): void {
  const document_ = node.ownerDocument as Document | null;
  const flush = (): void => {
    if (node.isConnected) {
      run();
      return;
    }
    // Insertion normally completes in the same task; allow one frame of
    // slack for callers that defer it, then give up on the element.
    const view = document_?.defaultView;
    const raf = view?.requestAnimationFrame;
    if (raf === undefined) {
      giveUp();
      return;
    }
    raf.call(view, () => {
      if (node.isConnected) run();
      else giveUp();
    });
  };
  if (documentSettled(document_)) {
    queueMicrotask(flush);
    return;
  }
  const view = document_?.defaultView;
  if (view === null || view === undefined) {
    queueMicrotask(flush);
    return;
  }
  const onLoad = (): void => queueMicrotask(flush);
  view.addEventListener('load', onLoad, { once: true });
  // The document may have settled between the check and the listener.
  if (documentSettled(document_)) {
    view.removeEventListener('load', onLoad);
    queueMicrotask(flush);
  }
}

function splitRefs<T extends Node>(
  value: RefValue<T>,
  eager: RefValue<T>[],
  deferred: RefValue<T>[],
): void {
  if (value == null || value === false) return;
  if (Array.isArray(value)) {
    for (const entry of value) splitRefs(entry, eager, deferred);
    return;
  }
  if (
    typeof value === 'function' &&
    (value as { [REF_ASSIGN]?: true })[REF_ASSIGN] === true
  ) {
    eager.push(value);
  } else {
    deferred.push(value);
  }
}

function mountValue<T extends Node>(
  node: T,
  value: RefValue<T>,
  disposers: Array<() => void>,
): void {
  if (value == null || value === false) return;
  if (Array.isArray(value)) {
    for (const entry of value) mountValue(node, entry, disposers);
    return;
  }
  if (typeof value !== 'function') {
    throw new TypeError(
      '[auwla] ref value must be a callback, an assignable JSX target, or an array of refs',
    );
  }
  const disposer = (value as RefCallback<T>)(node);
  if (disposer == null) return;
  if (typeof disposer !== 'function') {
    throw new TypeError(
      '[auwla] ref callback must return a cleanup function or nothing',
    );
  }
  disposers.push(disposer);
}

function drain(disposers: Array<() => void>): unknown[] {
  const errors: unknown[] = [];
  for (let index = disposers.length - 1; index >= 0; index--) {
    try {
      disposers[index]!();
    } catch (error) {
      errors.push(error);
    }
  }
  disposers.length = 0;
  return errors;
}
