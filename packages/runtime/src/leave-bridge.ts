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
/** Flat `[anchor, remove, ...]` pairs deferred during the outermost connected bulk removal without `leave`. */
let deferredRemovals: (Node | (() => void))[] | null = null;

export function installLeaveRuntime(runtime: LeaveRuntime): void {
  active = runtime;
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
  // When detaching a connected subtree without `leave`, defer nested DOM removals until the
  // outermost parent removal runs, then skip any nested anchor already disconnected from the document.
  const ownFrame = deferredRemovals === null && nodes.length > 0 && nodes[0]!.isConnected;
  if (ownFrame) deferredRemovals = [];
  try {
    dispose?.();
  } finally {
    if (ownFrame) {
      const waiting = deferredRemovals!;
      deferredRemovals = null;
      try {
        remove?.();
      } finally {
        for (let i = 0; i < waiting.length; i += 2) {
          if ((waiting[i] as Node).isConnected) (waiting[i + 1] as () => void)();
        }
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
  if (deferredRemovals !== null) {
    deferredRemovals.push(anchor, remove);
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
  return deferredRemovals !== null && node.isConnected;
}

export function staysToLeave(node: Node): boolean {
  return active !== null && active.staysToLeave(node);
}
