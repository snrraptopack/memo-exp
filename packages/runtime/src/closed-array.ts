import { advanceWriteEpoch } from './write-epoch';

/**
 * Native array edit on a closed list (`compiler/src/optimize/closed-lists.ts`), whose
 * array has no aliases or foreign observers: skips reachability and alias tracking while
 * preserving exact no-op suppression and write-epoch advancement.
 */
export function editClosedArray(receiver: any, method: string, args: unknown[], notify: () => void): unknown {
  const array = Array.isArray(receiver);
  // Deleting-only `splice(start, count)` changes the array iff length changes, avoiding an O(n) copy.
  const resizes = method === 'push' || method === 'pop' || method === 'shift' || method === 'unshift'
    || (method === 'splice' && args.length <= 2);
  const length = array ? receiver.length : 0;
  const before: unknown[] | null = array && !resizes ? receiver.slice() : null;
  const result = receiver[method](...args);
  if (array && (before === null ? receiver.length === length : !arrayChanged(before, receiver))) return result;
  advanceWriteEpoch();
  notify();
  return result;
}

function arrayChanged(before: readonly unknown[], after: readonly unknown[]): boolean {
  if (before.length !== after.length) return true;
  for (let i = 0; i < before.length; i++) {
    if (!Object.is(before[i], after[i])) return true;
  }
  return false;
}
