/**
 * `ResizeObserver`, from what Lynx says of each layout: an element's new size, whenever it has one.
 *
 * https://drafts.csswg.org/resize-observer/#resize-observer-interface
 */
import type { NativeNode } from '../tree/native-tree';

/** An element's size, as an observer is told of it. */
interface ResizeEntry {
  readonly target: NativeNode;
  readonly contentRect: { readonly x: 0; readonly y: 0; readonly width: number; readonly height: number };
}

type Callback = (entries: ResizeEntry[], observer: ResizeObserver) => void;

export class ResizeObserver {
  /** What each element observed takes to be left alone again. */
  private readonly observed = new Map<NativeNode, () => void>();

  constructor(private readonly callback: Callback) {}

  observe(target: NativeNode): void {
    if (this.observed.has(target)) {
      return;
    }
    let width = -1;
    let height = -1;
    this.observed.set(target, target.watchSize((size) => {
      if (size.width !== width || size.height !== height) {
        ({ width, height } = size);
        this.callback([{ target, contentRect: { x: 0, y: 0, width, height } }], this);
      }
    }));
  }

  unobserve(target: NativeNode): void {
    this.observed.get(target)?.();
    this.observed.delete(target);
  }

  disconnect(): void {
    this.observed.forEach((stop) => stop());
    this.observed.clear();
  }
}
