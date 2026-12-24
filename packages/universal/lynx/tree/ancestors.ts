import type { NativeNode } from './native-tree';

/** `node`, then its parent, and so on up to the page. */
export function ancestorsOf(node: NativeNode): NativeNode[] {
  const path: NativeNode[] = [];
  for (let current: NativeNode | null = node; current !== null; current = current.parentNode) {
    path.push(current);
  }
  return path;
}
