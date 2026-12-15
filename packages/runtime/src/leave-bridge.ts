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
  try {
    dispose?.();
  } finally {
    remove?.();
  }
}

export function removeUnlessEnclosed(anchor: Node, remove: () => void): void {
  if (active !== null) {
    active.removeUnlessEnclosed(anchor, remove);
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
  return active !== null && active.removedWithEnclosing(node);
}

export function staysToLeave(node: Node): boolean {
  return active !== null && active.staysToLeave(node);
}
