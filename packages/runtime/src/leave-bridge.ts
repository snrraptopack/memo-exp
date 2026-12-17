/**
 * Lightweight bridge for `leave` transitions (`leave.ts`). Apps that never attach a `leave`
 * attribute never pull `leave.ts` into their bundle and take the fast direct DOM removal path.
 * Calling `setLeave()` installs the full leave implementation before any node can leave.
 */
export interface LeaveRuntime {
  removeNode(parent: Node, node: Node): void;
  disposeBeforeRemoving(nodes: readonly Node[], dispose: (() => void) | undefined, remove?: () => void): void;
  removeUnlessEnclosed(anchor: Node, remove: () => void): void;
  nextStaying(node: Node): Node | null;
  leaveInUse(): boolean;
  removedWithEnclosing(node: Node): boolean;
  staysToLeave(node: Node): boolean;
}

let active: LeaveRuntime | null = null;
/** Flat `[anchor, remove, ...]` pairs queued during the outermost connected bulk removal without `leave`. */
let deferring = false;
const deferredQueue: (Node | (() => void))[] = [];

export function installLeaveRuntime(runtime: LeaveRuntime): void {
  active = runtime;
}

/**
 * Open a zero-allocation deferred removal frame for the outermost connected node when
 * `leave` is not installed. Callers that receive `true` must call `takeDeferredRemovals()`
 * before removing the outer node and `flushDeferredRemovals(waiting)` in `finally`.
 */
export function beginDeferredRemoval(node: Node): boolean {
  if (active !== null || deferring || !node.isConnected) return false;
  deferring = true;
  return true;
}

/** Close the deferral frame before removing the outer node; allocates nothing if no nested removals queued. */
export function takeDeferredRemovals(): (Node | (() => void))[] | null {
  deferring = false;
  if (deferredQueue.length === 0) return null;
  const waiting = deferredQueue.slice();
  deferredQueue.length = 0;
  return waiting;
}

/** Run any deferred nested removals whose anchors remained connected (e.g. moved out during cleanup). */
export function flushDeferredRemovals(waiting: (Node | (() => void))[] | null): void {
  if (waiting === null) return;
  for (let i = 0; i < waiting.length; i += 2) {
    if ((waiting[i] as Node).isConnected) (waiting[i + 1] as () => void)();
  }
}

export function removeNode(parent: Node, node: Node): void {
  if (active !== null) {
    active.removeNode(parent, node);
    return;
  }
  if (node.parentNode === parent) parent.removeChild(node);
}

/** Cleanup may have moved the row or its anchor. Read their current
 * parents once, after disposal, including when disposal enabled leave. */
export function removeOwnedNode(anchor: Node, node: Node): void {
  const parent = anchor.parentNode;
  if (parent === null || node.parentNode !== parent) return;
  if (active === null) parent.removeChild(node);
  else active.removeNode(parent, node);
}

export function disposeBeforeRemoving(nodes: readonly Node[], dispose: (() => void) | undefined, remove?: () => void): void {
  if (active !== null) {
    active.disposeBeforeRemoving(nodes, dispose, remove);
    return;
  }
  const ownFrame = nodes.length > 0 && beginDeferredRemoval(nodes[0]!);
  try {
    dispose?.();
  } finally {
    if (ownFrame) {
      const waiting = takeDeferredRemovals();
      try {
        remove?.();
      } finally {
        flushDeferredRemovals(waiting);
      }
    } else {
      remove?.();
    }
  }
}

export function removeUnlessEnclosed(anchor: Node, remove: () => void): void {
  if (active !== null) {
    active.removeUnlessEnclosed(anchor, remove);
    return;
  }
  if (deferring) {
    deferredQueue.push(anchor, remove);
    return;
  }
  remove();
}

export function nextStaying(node: Node): Node | null {
  return active !== null ? active.nextStaying(node) : node.nextSibling;
}

export function leaveInUse(): boolean {
  return active !== null && active.leaveInUse();
}

export function removedWithEnclosing(node: Node): boolean {
  if (active !== null) return active.removedWithEnclosing(node);
  return deferring && node.isConnected;
}

export function staysToLeave(node: Node): boolean {
  return active !== null && active.staysToLeave(node);
}
