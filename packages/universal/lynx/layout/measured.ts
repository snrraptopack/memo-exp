/**
 * What the page works out from the size that Lynx laid a box out with: a grid's columns where its style asks for as many
 * as fit, and the height of a box in a grid that has an `aspect-ratio`. And telling an app of an element's size
 * (`window/observers/resize-observer.ts`).
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { commit, runWithApplicationRuntime } from '@auwla/runtime/client';
import { hintsOf, type Hints } from '../styles/style-notes';
import { ancestorsOf } from '../tree/ancestors';
import { callMethod } from '../tree/call-method';
import { dropEntry, withEntry } from '../tree/entries';
import { listenFor, unbind } from '../tree/event-delivery';
import { afterFlush, afterLayout, flushPage, isFlushing } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';

/** A size as Lynx gives it. */
interface GivenSize {
  readonly width?: unknown;
  readonly height?: unknown;
}

/** How many watchers of a size there were, for a name for each. */
let sizeWatchers = 0;

/**
 * Hear of each size that Lynx lays `node` out with. `heard` may change the page: it runs when Lynx is done with
 * that layout, and before the page is drawn (`afterLayout`). Gives how to stop.
 */
export function hearSize(node: NativeNode, heard: (size: GivenSize) => void): () => void {
  // Kept with the element's other listeners, so it stays when the element behind this node becomes another.
  const native = (event: ElementEvent) => afterLayout(() => heard((event.detail ?? {}) as GivenSize));
  const key = `layoutchange ${++sizeWatchers}`;
  const binding = { listeners: new Set<never>(), native, heard: [{ name: 'layoutchange', options: {} }] };
  node.events = withEntry(node.events, key, binding);
  listenFor(node.element!, binding);
  return () => unbind(node, key, binding);
}

/** Tell an app of a node's size: the one it has, and each new one. Gives how to stop. */
export function watchSize(node: NativeNode, listener: (size: { readonly width: number; readonly height: number }) => void): () => void {
  if (node.element === undefined) {
    return () => {};
  }
  let lastWidth = -1;
  let lastHeight = -1;
  const tell = (size: GivenSize): void => {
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
    runWithApplicationRuntime(node.runtime!, () => {
      listener({ width, height });
      commit();
    });
    flushPage();
  };
  const stop = hearSize(node, tell);
  callMethod(node, 'boundingClientRect', {}, tell);
  return stop;
}

// ---- The height of a box in a grid ---------------------------------------------------------------

/** A box in a grid whose height comes from its `aspect-ratio`. */
export interface RatioBox {
  ratio: number;
  /** How wide it was laid out, 0 before that. */
  width: number;
  /** Hear of its size no more. */
  readonly stop: () => void;
}

/**
 * Have the height that the box's `aspect-ratio` gives it, in pixels.
 *
 * Lynx's grid works out how tall its rows are before it knows how wide its columns are, so a box like this has no
 * height there yet, and what is below it was cut off. A height in pixels it counts right.
 */
export function keepRatio(node: NativeNode, { ratio }: Hints): void {
  const inGrid = typeof ratio === 'number' && ancestorsOf(node).some((around) => around !== node && around.allClasses !== '' && hintsOf(around).grid === true);
  if (!inGrid) {
    if (node.ratioBox !== undefined) {
      node.ratioBox.stop();
      node.ratioBox = undefined;
      node.showStyle();
    }
    return;
  }
  if (node.ratioBox !== undefined) {
    if (node.ratioBox.ratio !== ratio) {
      node.ratioBox.ratio = ratio;
      node.showStyle();
    }
    return;
  }
  const stop = hearSize(node, ({ width }) => {
    const box = node.ratioBox;
    if (box !== undefined && typeof width === 'number' && Math.abs(width - box.width) >= 0.5) {
      box.width = width;
      node.showStyle();
    }
  });
  node.ratioBox = { ratio, width: 0, stop };
}

/** The style of that height. */
export function ratioStyle({ width, ratio }: RatioBox): string {
  return width === 0 ? '' : `height: ${Math.round((width / ratio) * 100) / 100}px; `;
}

// ---- The stops of a gradient that are so many pixels along it ------------------------------------

/** A box with such a gradient: its stops, and how large it was laid out, 0 before that. */
export interface MeasuredGradient {
  stops: NonNullable<Hints['stops']>;
  width: number;
  height: number;
  /** Hear of its size no more. */
  readonly stop: () => void;
}

/**
 * Have each stop at its place in percent: Lynx takes no lengths there. The style has a variable for each
 * (`stopsByBox`, `src/css/css-values.ts`), which this gives its value.
 */
export function placeStops(node: NativeNode, { stops }: Hints): void {
  const before = node.gradient;
  if (stops === before?.stops) {
    return;
  }
  if (stops === undefined) {
    before!.stop();
    node.gradient = undefined;
  } else if (before !== undefined) {
    before.stops = stops;
  } else {
    const stop = hearSize(node, ({ width, height }) => {
      const { gradient } = node;
      if (gradient !== undefined && typeof width === 'number' && typeof height === 'number' && (width !== gradient.width || height !== gradient.height)) {
        gradient.width = width;
        gradient.height = height;
        node.showStyle();
      }
    });
    node.gradient = { stops, width: 0, height: 0, stop };
    // It has no size yet, so there is nothing to say.
    return;
  }
  node.showStyle();
}

/** The variables with those places. */
export function stopsStyle({ stops, width, height }: MeasuredGradient): string {
  return stops.map(({ name, pixels, across, down }) => {
    const length = across * width + down * height;
    return length === 0 ? '' : `${name}: ${Math.round((pixels / length) * 1e5) / 1e3}%; `;
  }).join('');
}

// ---- As many columns as fit ----------------------------------------------------------------------

/** A grid with as many columns as fit (`repeat(auto-fill, minmax(84px, 1fr))`): what it asks for, and what it has. */
export interface FilledGrid {
  readonly columns: NonNullable<Hints['columns']>;
  readonly gap: number;
  readonly children: number;
  width: number | undefined;
  count: number;
  /** Hear of its size no more. */
  readonly stop: () => void;
}

/**
 * Have as many columns as fit. Lynx cannot count them itself, so the page does as the grid is laid out. Until then
 * it takes the grid to be as wide as the page.
 */
export function fillColumns(node: NativeNode, { columns, gap = 0 }: Hints, children: number): void {
  if (columns === undefined || columns === null) {
    if (node.filledGrid !== undefined) {
      node.filledGrid.stop();
      node.filledGrid = undefined;
      node.showStyle();
    }
    return;
  }
  const before = node.filledGrid;
  const stop = before?.stop ?? hearSize(node, ({ width }) => {
    const grid = node.filledGrid;
    if (grid !== undefined && typeof width === 'number' && width !== grid.width && width !== 0) {
      grid.width = width;
      countColumns(node, grid);
    }
  });
  node.filledGrid = { columns, gap, children, width: before?.width, count: before?.count ?? 0, stop };
  countColumns(node, node.filledGrid);
}

/** Count the columns, and show them if they are others than before. */
function countColumns(node: NativeNode, grid: FilledGrid): void {
  const { columns, gap, children, count } = grid;
  const width = grid.width ?? (globalThis as { readonly innerWidth?: number }).innerWidth ?? 0;
  const fitting = Math.max(1, Math.floor((width + gap) / (columns.least + gap)));
  grid.count = columns.stretch === true ? Math.max(1, Math.min(fitting, children)) : fitting;
  if (grid.count !== count) {
    node.showStyle();
  }
}
