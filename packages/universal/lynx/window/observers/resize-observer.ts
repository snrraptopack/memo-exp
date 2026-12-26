/**
 * `ResizeObserver`, from what Lynx says of each layout: an element's new size, whenever it has one.
 *
 * https://drafts.csswg.org/resize-observer/#resize-observer-interface
 */
import { watchSize } from '../../layout/measured';
import type { NativeNode } from '../../tree/native-tree';
import { computedStyle } from '../computed-style';

interface Size {
  readonly inlineSize: number;
  readonly blockSize: number;
}

/** An element's size, as an observer is told of it. */
interface ResizeEntry {
  readonly target: NativeNode;
  /** The room for what is in it: its size without its padding and its edge. */
  readonly contentRect: { readonly x: number; readonly y: number; readonly top: number; readonly left: number; readonly width: number; readonly height: number };
  readonly contentBoxSize: readonly [Size];
  /** With both. */
  readonly borderBoxSize: readonly [Size];
}

type Callback = (entries: ResizeEntry[], observer: ResizeObserver) => void;

/** How thick the padding and the edge of `target` are at one side: what it is by CSS's name, such as `padding-top`. */
function thickness(target: NativeNode, ...names: readonly string[]): number {
  return names.reduce((sum, name) => sum + (parseFloat(computedStyle(target, name)) || 0), 0);
}

function entryOf(target: NativeNode, width: number, height: number): ResizeEntry {
  const [top, right, bottom, left] = ['top', 'right', 'bottom', 'left'].map((side) => thickness(target, `padding-${side}`, `border-${side}-width`)) as [number, number, number, number];
  const inner = { width: Math.max(0, width - left - right), height: Math.max(0, height - top - bottom) };
  // Its place counts from the inside of the edge.
  const [x, y] = [thickness(target, 'padding-left'), thickness(target, 'padding-top')];
  return {
    target,
    contentRect: { x, y, left: x, top: y, ...inner },
    contentBoxSize: [{ inlineSize: inner.width, blockSize: inner.height }],
    borderBoxSize: [{ inlineSize: width, blockSize: height }],
  };
}

export class ResizeObserver {
  /** What each element observed takes to be left alone again. */
  private readonly observed = new Map<NativeNode, () => void>();

  constructor(private readonly callback: Callback) {}

  observe(target: NativeNode): void {
    if (this.observed.has(target)) {
      return;
    }
    this.observed.set(target, watchSize(target, ({ width, height }) => this.callback([entryOf(target, width, height)], this)));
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
