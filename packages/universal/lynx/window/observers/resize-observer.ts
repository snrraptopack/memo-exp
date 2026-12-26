/**
 * `ResizeObserver`, from what Lynx says of each layout: an element's new size, whenever it has one.
 *
 * https://drafts.csswg.org/resize-observer/#resize-observer-interface
 */
import { getActiveApplicationRuntime } from '@auwla/runtime/client';
import { hearSize, type GivenSize } from '../../layout/measured';
import { callMethod } from '../../tree/call-method';
import { afterFlush, flushPage, isFlushing } from '../../tree/flush';
import type { NativeNode } from '../../tree/native-tree';
import { computedStyle } from '../computed-style';
import { nodeOf } from '../html-element';
import { tellObserver } from './tell';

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

/** Hear of a node's size: the one it has, and each new one. Gives how to stop, after which nothing is told any more. */
function watchSize(node: NativeNode, listener: (width: number, height: number) => void): () => void {
  let isOver = false;
  let lastWidth = -1;
  let lastHeight = -1;
  const tell = (size: GivenSize): void => {
    if (isOver) {
      // What Lynx was asked for before comes all the same.
      return;
    }
    if (isFlushing()) {
      // The app may change the page here, and that must not go into a half-done update. It is still before the drawing.
      afterFlush(() => tell(size));
      return;
    }
    const { width, height } = size;
    if (typeof width !== 'number' || typeof height !== 'number' || !node.isConnected || (width === lastWidth && height === lastHeight)) {
      return;
    }
    lastWidth = width;
    lastHeight = height;
    listener(width, height);
    flushPage();
  };
  const stop = hearSize(node, tell);
  callMethod(node, 'boundingClientRect', {}, tell);
  return () => {
    isOver = true;
    stop();
  };
}

export class ResizeObserver {
  private readonly runtime = getActiveApplicationRuntime();
  /** What each element observed takes to be left alone again. */
  private readonly observed = new Map<NativeNode, () => void>();

  constructor(private readonly callback: Callback) {}

  observe(target: NativeNode): void {
    if (this.observed.has(target)) {
      return;
    }
    const node = nodeOf(target);
    this.observed.set(target, node?.element === undefined ? () => {} : watchSize(node, (width, height) => {
      tellObserver(this.runtime ?? node.runtime, () => this.callback.call(this, [entryOf(target, width, height)], this));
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
