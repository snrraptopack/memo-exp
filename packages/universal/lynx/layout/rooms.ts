/**
 * A size of so many percent in a box that scrolls.
 *
 *     .photos { display: flex; overflow-x: auto }
 *     .photo  { flex: 0 0 80% }
 *
 * In a browser each photo is 80% as wide as what is seen of the box. Here the photos stand in a box of their own within
 * Lynx's scroll view, which is as wide as all of them together (`flow.ts`), and 80% of that means nothing: Lynx made each as
 * wide as its words. So the page writes such a size in pixels, by what Lynx laid the box out with. It is written before the
 * first frame shows it (`hearSize`), and again when the box has another size.
 *
 * The same goes for what stands in a row or a grid of its own in such a box, and down for a box that comes to rest at
 * something in it (`scroll-snap-type: y`), whose parts are as tall as what is seen.
 */
import { hasRooms, hintsOf, importantHintsOf, valueAt, type Hints } from '../styles/style-notes';
import { afterLayout } from '../tree/flush';
import { placeNow } from '../tree/measure';
import type { NativeNode } from '../tree/native-tree';
import { computedStyle } from '../window/computed-style';
import { goesAlong, isOfTracks, partsAsPixels, snapsAs, withPartsAsPixels, type Axis } from '../../src/shared/scrolled-styles';
import { withSumsWorkedOut } from '../../src/shared/sums';
import { isApart } from './apart';
import { hearSize } from './measured';

/** So many boxes may stand between the one that scrolls and what has a part of it. */
const MOST_BETWEEN = 3;

/** Two sizes that differ by less are the same. */
const SAME = 0.5;

const SIDES = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;

/** What a box that scrolls, or one in it, has room for: what is in it takes parts of that. */
export class Room {
  /** In pixels. Until Lynx has laid the box out, as much as the window has. */
  private size: number;
  /** How large the box that scrolls was laid out. */
  private seen: number | undefined;
  private readonly stop: () => void;

  constructor(
    private readonly node: NativeNode,
    readonly axis: Axis,
    /** The one it stands in, for a box that does not scroll itself. */
    readonly around: Room | undefined,
  ) {
    const { innerWidth = 0, innerHeight = 0 } = globalThis as { readonly innerWidth?: number; readonly innerHeight?: number };
    this.size = around?.size ?? (axis === 'x' ? innerWidth : innerHeight);
    // A box that has been on the page for a while is not laid out again by itself. It is asked once the page is done with what
    // it is at: asked right now, Lynx would lay out what there is so far, and all of this would run once more within itself.
    afterLayout(() => {
      const was = this.seen === undefined && node.element !== undefined && node.isConnected ? placeNow(node.element) : undefined;
      if (was !== undefined && was.width > 0) {
        this.seen = axis === 'x' ? was.width : was.height;
      }
      this.measure();
    });
    this.stop = hearSize(node, ({ width, height }) => {
      const seen = axis === 'x' ? width : height;
      if (typeof seen === 'number' && seen > 0) {
        this.seen = seen;
        this.measure();
      }
    });
  }

  /** Work out how much there is, and have what is in it take its parts of that. */
  private measure(): void {
    const { node, around, seen } = this;
    if (node.room !== this || node.element === undefined || (around === undefined && seen === undefined)) {
      return;
    }
    const size = Math.max(0, (around === undefined ? seen! : around.size) - this.beside());
    if (Math.abs(size - this.size) >= SAME) {
      this.size = size;
      node.showStyle();
      for (const child of node.childNodes) {
        if (child.partOf === this) {
          child.showStyle();
        }
        if (child.room?.around === this) {
          child.room.measure();
        }
      }
    }
  }

  /** How much its padding and its edges take. */
  private beside(): number {
    const { node, axis } = this;
    const content = { element: node.flow?.inner ?? node.element, style: node.style, offsetWidth: 0, offsetHeight: 0 };
    const pixels = (from: Parameters<typeof computedStyle>[0], name: string) => parseFloat(computedStyle(from, name)) || 0;
    return SIDES[axis].reduce((sum, side) => (
      sum + pixels(content, `padding-${side}`) + pixels(node, `border-${side}-width`) + (this.around === undefined ? 0 : pixels(node, `margin-${side}`))
    ), 0);
  }

  /** The sizes of `child` that its rules give as parts of this, in pixels. */
  partsOf(child: NativeNode): string {
    return this.inPixels(child, (name) => !isOfTracks(name));
  }

  /** The columns or the rows of this box itself. */
  get tracks(): string {
    return this.inPixels(this.node, isOfTracks);
  }

  private inPixels(node: NativeNode, isAsked: (name: string) => boolean): string {
    let style = '';
    const important = importantHintsOf(node)?.parts;
    for (const [name, said] of Object.entries(node.allClasses === '' ? {} : hintsOf(node).parts ?? {})) {
      const value = isAsked(name) && goesAlong(name, this.axis) ? valueAt(said, node) : undefined;
      if (value?.includes('%') === true) {
        style += `${name}: ${withSumsWorkedOut(partsAsPixels(value, this.size))}${important?.[name] === undefined ? '' : ' !important'}; `;
      }
    }
    return style;
  }

  /** The same for an element's own `style`. */
  ofStyle(style: string): string {
    return withPartsAsPixels(style, this.size, this.axis);
  }

  end(): void {
    this.stop();
    this.node.room = undefined;
    this.node.childNodes.forEach((child) => keepParts(child, this.node));
  }
}

/** Which way a box scrolls whose parts are parts of what is seen. */
function axisOf(node: NativeNode, hints: Hints): Axis | undefined {
  if (hints.scroll === 'x') {
    return 'x';
  }
  const snaps = hints.scroll === 'y' && hints.snapType !== undefined ? valueAt(hints.snapType, node) ?? hints.snapType : undefined;
  return snaps !== undefined && snapsAs(snaps, 'y') !== undefined ? 'y' : undefined;
}

/** The room that what is in `node` has parts of, if it has one: it scrolls itself, or takes all of such a box that is around it. */
function roomIn(node: NativeNode | null, between = 0): Room | undefined {
  if (node === null || node.flow === undefined || between > MOST_BETWEEN) {
    return undefined;
  }
  const hints = hintsOf(node);
  const axis = axisOf(node, hints);
  let around: Room | undefined;
  if (axis === undefined) {
    if (hints.scroll !== undefined || hints.wide === true || isApart(node)) {
      return undefined;
    }
    around = roomIn(node.parentNode, between + 1);
    if (around === undefined || (around.axis === 'y' && hints.tall === true)) {
      return undefined;
    }
  }
  const along = axis ?? around!.axis;
  if (node.room !== undefined && (node.room.axis !== along || node.room.around !== around)) {
    node.room.end();
  }
  return node.room ??= new Room(node, along, around);
}

/** Whether some size of `node` is so many percent, by its rules or its own `style`. */
function hasParts(node: NativeNode, isAsked: (name: string) => boolean): boolean {
  const parts = node.allClasses === '' ? undefined : hintsOf(node).parts;
  return parts !== undefined && Object.keys(parts).some(isAsked);
}

/** Have the sizes of `child`, which stands in `parent`, be parts of what is seen of the box that scrolls, if they are in one. */
export function keepParts(child: NativeNode, parent: NativeNode): void {
  if (!hasRooms()) {
    return;
  }
  const isAsked = hasParts(child, (name) => !isOfTracks(name)) || child.getAttribute('style')?.includes('%') === true;
  const room = isAsked && !isApart(child) ? roomIn(parent) : undefined;
  if (room !== undefined || child.partOf !== undefined) {
    child.partOf = room;
    child.showStyle();
  }
}

/** The same for the columns and the rows of a grid, once it is what it is to be (`Flow.settle`). */
export function keepTracks(node: NativeNode): void {
  if (!hasRooms()) {
    return;
  }
  if (node.room !== undefined && roomIn(node) === undefined) {
    node.room.end();
    node.showStyle();
  } else if (hasParts(node, isOfTracks) && roomIn(node) !== undefined) {
    node.showStyle();
  }
}
