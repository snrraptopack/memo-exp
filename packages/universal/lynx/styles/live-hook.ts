/**
 * Where the native tree asks for the styles that the page works out itself (`live-styles.ts`). Most apps have none, and that
 * file is only in the pages of those that do: it says so here as it loads.
 */
import type { Size } from '../../src/shared/gradients';
import type { Move, Moves } from '../../src/shared/moves';
import type { Frames } from '../tree/animate';
import type { NativeNode } from '../tree/native-tree';

/** What is kept for an element that has any of it. */
export interface LiveStyle {
  /** What was put before and in place of its own `style`. */
  shown: string;
  /** The moves that its rules took from it, by their group: Lynx keeps the last value of a variable that is taken away. */
  readonly moved: Map<number, Set<Move>>;
  /** How large the element is, for the gradients that depend on it (`gradients.ts`). */
  box?: { size: Size | undefined; readonly stop: () => void } | undefined;
}

interface LiveStyles {
  /** An element's own `style` as Lynx takes it, with what its rules take from it before it. */
  style(node: NativeNode, own: string): string;
  /** `node` has other classes, another `style`, or stands in something else: work it out before the next flush. */
  changed(node: NativeNode): void;
  /** `node` was put in something. `isMoved` is for one that stood in something else until now. */
  arrived(node: NativeNode, isMoved: boolean): void;
  /** It left the page. It has to be asked for again as it returns. */
  left(node: NativeNode): void;
  /** The theme or the size of the page changed, or a variable on it. */
  renew(): void;
  /** The classes or the own `style` of `node` changed, by which it may set a variable for what is in it. */
  renewWithin(node: NativeNode): void;
  /** An element's own `style` went from one to another: whether some variable changed that a sum here takes. */
  tellVariables(node: NativeNode, before: string, now: string): void;
  /** How its classes move an element, for an animation that says nothing of it. */
  movesBeside(node: NativeNode): Moves;
  /** The frames of `element.animate()` with what their variables are at `node`: Lynx knows none in them. */
  framesAt(node: NativeNode, frames: Frames): Frames;
}

export let liveStyles: LiveStyles | undefined;

export function workOutStylesBy(given: LiveStyles): void {
  liveStyles = given;
}
