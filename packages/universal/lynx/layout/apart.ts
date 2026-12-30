/**
 * Where a box stands that is taken out of the line, `position: absolute`.
 *
 * Lynx counts all of it from the box that it is in, from inside its edge. A browser differs in two things, and here the
 * page puts them right:
 *
 * - **Without a `top` or a `bottom`** the box stays as far down as it would be in the line, and so it is across without a
 *   `left` or a `right`. That is how a menu comes to stand under its button. In Lynx it lay over the button, at the top. So a
 *   marker without a size stands in the line for it (`Flow.boxes`), and the box goes where Lynx has laid out the marker. In
 *   a flexbox Lynx puts it where the others would be, but forgets the padding.
 * - **`top: 0` counts from the nearest box around that has a `position`**, and so does `width: 50%`. In between may be others
 *   without one, such as the head of a dialog with the button that closes it. So what the styles say is written anew for
 *   the box it is in, by where Lynx has laid out the two.
 *
 * Both are asked of Lynx after it has laid the page out, and before that is drawn (`afterLayout`). Most boxes need neither,
 * and cost nothing.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { placesIn, type PlacedBy, type Places, type Side } from '../../src/shared/places';
import { hintsOf, importantHintsOf, valueAt, type Hints } from '../styles/style-notes';
import { isAndroid } from '../platform';
import { afterAnyFlush, afterFlush, afterLayout, isFlushing, showWhatChanged } from '../tree/flush';
import { listen, unlisten } from '../tree/listeners';
import { placeNow } from '../tree/measure';
import type { NativeNode } from '../tree/native-tree';
import { computedStyle } from '../window/computed-style';
import { hearLayout } from './measured';
import { pageScrollTop } from './page-scroll';

// ---- What the styles say -------------------------------------------------------------------------

/** The `position` of an element: its own `style` says it, or its rules do. */
function positionOf(node: NativeNode): string {
  const { ownPosition } = node;
  if (node.allClasses === '') {
    return ownPosition ?? 'static';
  }
  const hints = ownPosition === undefined ? hintsOf(node) : importantHintsOf(node);
  if (ownPosition !== undefined && hints?.layered === undefined) {
    return ownPosition;
  }
  const { fixed, apart, layered } = hints!;
  return fixed === true ? 'fixed' : apart === true ? 'absolute' : layered === true ? 'relative' : 'static';
}

/** Whether `node` is taken out of the line, in the page or in the window. */
export function isApart(node: NativeNode): boolean {
  const position = positionOf(node);
  return position === 'absolute' || position === 'fixed';
}

/** What a `style` says of where the element stands. */
function placesInStyle(style: string): Places {
  const places: { [Key in PlacedBy]?: string } = {};
  if (/top|right|bottom|left|inset|width|height/.test(style)) {
    for (const declaration of style.split(';')) {
      const colon = declaration.indexOf(':');
      const value = declaration.slice(colon + 1).replace(/!\s*important\s*$/, '').trim();
      if (colon !== -1 && value !== '') {
        Object.assign(places, Object.fromEntries(placesIn(declaration.slice(0, colon).trim(), value)));
      }
    }
  }
  return places;
}

/** The same of all that has a say: its rules, and over those its own `style`. */
function placesOf(node: NativeNode): Places {
  return { ...hintsOf(node).placed, ...placesInStyle(node.getAttribute('style') ?? ''), ...importantHintsOf(node)?.placed };
}

function isSaid(value: string | undefined): value is string {
  return value !== undefined && !/^(?:auto|initial|unset)$/.test(value);
}

/** Whether two styles of a box out of the line say something of other sides than each other. */
export function placesDiffer(before: string, now: string): boolean {
  const named = (style: string) => Object.entries(placesInStyle(style)).map(([name, value]) => (isSaid(value) ? name : '')).join();
  return named(before) !== named(now);
}

/** A `style` that has the boxes within count from this one. */
const MOVES = /(?:^|;)\s*(?:transform|translate|rotate|scale|filter|perspective)\s*:(?!\s*none)/;

/** An `opacity` below 1 in a `style`. */
const PALE = /(?:^|;)\s*opacity\s*:(?!\s*(?:1(?:\.0*)?|100%)\s*(?:;|!|$))/;

/** Whether a `style` lifts its element over its plain neighbors, as a `transform` and an `opacity` do in a browser. */
export function liftsOver(style: string): boolean {
  return MOVES.test(style) || PALE.test(style);
}

/**
 * Whether a browser draws `node` over its neighbors that have none of this: a `position`, a `transform`, a `filter`, or an
 * `opacity` below 1. An element that its own `style` has lifted once stays so (`isOver`): what follows a finger or fades comes
 * back to rest all the time, and each time the order of all around it would be another.
 */
export function isDrawnOver(node: NativeNode): boolean {
  if (node.isOver || positionOf(node) !== 'static') {
    return true;
  }
  const { moved, pale, blur } = hintsOf(node);
  return moved === true || pale === true || (blur !== undefined && blur !== '');
}

/** Whether what is out of the line in `node` counts from it. A component of Lynx's own always is such a box. */
function isCountedFrom(node: NativeNode): boolean {
  if (node.flow === undefined || node.localName === 'dialog') {
    return true;
  }
  const { moved, scroll } = hintsOf(node);
  // What scrolls is a view of Lynx's that nothing in it can be placed out of.
  return scroll !== undefined || moved === true || positionOf(node) !== 'static' || MOVES.test(node.getAttribute('style') ?? '');
}

/** The box that one in `parent` counts from. Undefined for the page as the window first shows it. */
function countedFrom(parent: NativeNode): NativeNode | undefined {
  let node = parent;
  while (!isCountedFrom(node)) {
    const next = node.parentNode;
    if (next === null) {
      // On no page.
      return node;
    }
    if (next.isPage) {
      return undefined;
    }
    node = next;
  }
  return node;
}

// ---- Where Lynx has them -------------------------------------------------------------------------

/** The four sides of a box from inside its edge, in pixels on the page. */
type Inside = Readonly<Record<Side, number>>;

function pixels(node: NativeNode, name: string): number {
  return parseFloat(computedStyle(node, name)) || 0;
}

/** What the boxes in `node` count from. */
function insideOf(node: NativeNode | undefined): Inside | undefined {
  if (node === undefined) {
    const { innerWidth = 0, innerHeight = 0 } = globalThis as { readonly innerWidth?: number; readonly innerHeight?: number };
    const top = -pageScrollTop();
    return { top, left: 0, right: innerWidth, bottom: top + innerHeight };
  }
  const inner = node.flow?.inner;
  const place = placeNow(inner ?? node.element!);
  if (place === undefined) {
    return undefined;
  }
  const edge = (side: Side) => (inner === undefined ? pixels(node, `border-${side}-width`) : 0);
  return {
    top: place.top + edge('top'),
    left: place.left + edge('left'),
    right: place.left + place.width - edge('right'),
    bottom: place.top + place.height - edge('bottom'),
  };
}

const ACROSS = ['left', 'right'] as const;
const DOWN = ['top', 'bottom'] as const;
type Axis = typeof ACROSS | typeof DOWN;

/** How many frames an Android phone may take to give a marker its place among words. */
const FRAMES_FOR_WORDS = 3;

/** What is known of where the box is to stand. */
interface Seen {
  /** In pixels from a side of the box it is in, where its styles say nothing of that. */
  readonly standing: Readonly<Partial<Record<Side, number>>>;
  /** How far the box it is in lies within the one it counts from, on each side, and how large that is. Undefined where they are one. */
  readonly within: { readonly sides: Inside; readonly width: number; readonly height: number } | undefined;
}

export class ApartBox {
  /** Stands in the line in place of the box. */
  private marker: { readonly element: ElementRef; readonly place: 'words' | 'box' } | undefined;
  private seen: Seen | undefined;
  /** Where Lynx's flexbox put it, across and down, before anything was put right. */
  private readonly put = new Map<Axis, 'start' | 'center' | 'end'>();
  /** What ends hearing of each size. Undefined while the box is off the page. */
  private hearing: Map<NativeNode | ElementRef, () => void> | undefined;

  constructor(
    private readonly node: NativeNode,
    readonly parent: NativeNode,
    /** The box it counts from (`countedFrom`). */
    readonly around: NativeNode | undefined,
    /** What it would stand in, where its styles leave that open. */
    readonly standing: 'line' | 'flexbox' | undefined,
    /** What its rules said of it last. */
    private hints: Hints,
  ) {
    this.hear();
  }

  /** Its rules may say something else now. */
  saidAnew(hints: Hints): void {
    if (hints !== this.hints) {
      this.hints = hints;
      this.node.showStyle();
    }
  }

  /** The element that stands in a line of words for it, or in a box. */
  markerIn(place: 'words' | 'box'): ElementRef {
    // Lynx makes a view in a line a part of it for good, so it cannot go in a box later.
    if (this.marker?.place !== place) {
      this.forgetMarker();
      const element = __CreateView(this.parent.pageId!);
      __SetInlineStyles(element, `width: 0px; height: 0px; ${place === 'words' ? 'vertical-align: top;' : 'flex-shrink: 0; align-self: flex-start;'}`);
      this.marker = { element, place };
      this.hearElement(element);
    }
    return this.marker.element;
  }

  private forgetMarker(): void {
    if (this.marker !== undefined) {
      this.hearing?.get(this.marker.element)?.();
      this.hearing?.delete(this.marker.element);
      this.marker = undefined;
    }
  }

  get isHeard(): boolean {
    return this.hearing !== undefined;
  }

  /** Hear of each box that the place of this one goes by. */
  hear(): void {
    if (this.node.away !== undefined) {
      // It does once it is back (`NativeNode.takeBack`).
      return;
    }
    this.hearing = new Map();
    const boxes = this.standing === 'flexbox' ? [this.node] : [];
    for (let box: NativeNode | null = this.parent; box !== null && !box.isPage; box = box.parentNode) {
      boxes.push(box);
      if (box === this.around) {
        break;
      }
    }
    for (const box of boxes) {
      if (box.element !== undefined) {
        this.hearing.set(box, hearLayout(box, this.lookSoon));
      }
    }
    if (this.marker !== undefined) {
      this.hearElement(this.marker.element);
    }
    // They may all have been there before, and then none has news.
    this.lookAfterFlush();
  }

  private lookAfterFlush(): void {
    this.framesLeft = FRAMES_FOR_WORDS;
    afterFlush(isAndroid() ? this.lookSoon : this.lookNow);
  }

  /** The words around it are others. Lynx does not tell of a marker that moves with them. */
  wordsChanged(): void {
    if (this.marker?.place === 'words') {
      this.lookAfterFlush();
    }
  }

  /** The same for an element that no node has. */
  private hearElement(element: ElementRef): void {
    if (this.hearing?.has(element) === false) {
      listen(element, 'layoutchange', this.lookSoon);
      this.hearing.set(element, () => unlisten(element, 'layoutchange', this.lookSoon));
    }
  }

  /** The rows that the page has put around some of the boxes (`Flow.boxes`) move those with them. */
  private hearRows(): void {
    for (let box = this.parent; box !== this.around && box.parentNode !== null && !box.parentNode.isPage; box = box.parentNode) {
      const { flow, element } = box.parentNode;
      const holder = box.outerElement === undefined ? undefined : flow?.holderOf(box.outerElement);
      if (holder !== undefined && holder !== element && holder !== flow?.inner) {
        this.hearElement(holder);
      }
    }
  }

  /** Hear no more, as the box leaves the page. */
  rest(): void {
    this.hearing?.forEach((stop) => stop());
    this.hearing = undefined;
  }

  /** The classes around it or its own are others, and a flexbox may put it somewhere else. */
  putAnew(): void {
    if (this.put.size > 0) {
      this.put.clear();
      this.seen = undefined;
      this.node.showStyle();
    }
  }

  private willLook = false;
  /** How many more frames to look in, for a marker among words on an Android phone. */
  private framesLeft = 0;

  /** Look before the next frame is drawn, once for all that is heard until then. */
  private readonly lookSoon = () => {
    if (!this.willLook) {
      this.willLook = true;
      if (isFlushing() && !isAndroid()) {
        afterAnyFlush(this.lookNow);
      } else {
        afterLayout(this.look);
      }
    }
  };

  /** Look right after a flush. The desktop has all in its place by then, and may draw it before the next frame begins. */
  private readonly lookNow = () => {
    this.look();
    showWhatChanged();
  };

  /** See where Lynx has everything, and show the box where it belongs. */
  private readonly look = () => {
    const { node, parent, around } = this;
    this.willLook = false;
    if (this.hearing === undefined || node.element === undefined || isDestroyed()) {
      return;
    }
    if (this.framesLeft > 0 && this.marker?.place === 'words' && isAndroid()) {
      this.framesLeft -= 1;
      this.willLook = true;
      afterLayout(this.look);
    }
    this.hearRows();
    const own = insideOf(parent);
    const outer = around === parent ? own : insideOf(around);
    if (own === undefined || outer === undefined) {
      return;
    }
    const seen: Seen = {
      standing: this.standing === undefined ? {} : this.standsAt(own),
      within: around === parent ? undefined : {
        sides: {
          top: rounded(own.top - outer.top),
          left: rounded(own.left - outer.left),
          right: rounded(outer.right - own.right),
          bottom: rounded(outer.bottom - own.bottom),
        },
        width: outer.right - outer.left,
        height: outer.bottom - outer.top,
      },
    };
    if (JSON.stringify(seen) !== JSON.stringify(this.seen)) {
      this.seen = seen;
      this.isHeld = this.hints.glides === true || (node.getAttribute('style') ?? '').includes('transition');
      node.showStyle();
      if (this.isHeld) {
        afterFlush(this.letGlide);
      }
    }
  };

  /** Whether it goes to its place at once for now: what is put right here is no change of the app's to see. */
  private isHeld = false;

  private readonly letGlide = () => {
    this.isHeld = false;
    this.node.showStyle();
  };

  /** Where it would stand, in pixels from the sides of the box it is in. */
  private standsAt(own: Inside): Seen['standing'] {
    if (this.standing === 'flexbox') {
      const said = placesOf(this.node);
      return Object.assign({}, ...[ACROSS, DOWN].filter((axis) => !axis.some((side) => isSaid(said[side]))).map((axis) => this.inFlexbox(axis, own)));
    }
    const place = this.marker === undefined ? undefined : placeNow(this.marker.element);
    // A phone has one among words in the corner of the page until the words are drawn.
    return place === undefined || place.top < own.top - 1 || place.left < own.left - 1 ? this.seen?.standing ?? {} : { top: rounded(place.top - own.top), left: rounded(place.left - own.left) };
  }

  /**
   * The same along one axis of a flexbox. Which end of it Lynx put the box at is seen by where it is. It knows no padding
   * there, so what is missing is the padding of that end.
   */
  private inFlexbox(axis: Axis, own: Inside): Seen['standing'] {
    const { node, parent } = this;
    const [start, end] = axis;
    const before = pixels(parent, `padding-${start}`);
    const after = pixels(parent, `padding-${end}`);
    const place = before === 0 && after === 0 ? undefined : placeNow(node.outerElement!);
    if (place === undefined) {
      return {};
    }
    const size = (axis === ACROSS ? place.width : place.height) + pixels(node, `margin-${start}`) + pixels(node, `margin-${end}`);
    const room = own[end] - own[start] - size;
    let put = this.put.get(axis);
    if (put === undefined) {
      const at = place[start as 'top' | 'left'] - pixels(node, `margin-${start}`) - own[start];
      const off = [Math.abs(at), Math.abs(at - room), Math.abs(at - room / 2)];
      // Whichever is nearest: Lynx rounds each number to the pixels of the screen.
      put = (['start', 'end', 'center'] as const)[off.indexOf(Math.min(...off))]!;
      this.put.set(axis, put);
    }
    if (put === 'center') {
      return before === after ? {} : { [start]: rounded((room + before - after) / 2) };
    }
    return put === 'start' ? { [start]: before } : { [end]: after };
  }

  /** The styles that put it there, which go after its own. */
  get style(): string {
    const { seen } = this;
    if (seen === undefined) {
      return '';
    }
    const said = placesOf(this.node);
    const written: string[] = [];
    for (const axis of [ACROSS, DOWN]) {
      if (!axis.some((side) => isSaid(said[side]))) {
        written.push(...axis.flatMap((side) => (seen.standing[side] === undefined ? [] : [`${side}: ${seen.standing[side]}px`])));
      }
    }
    const { within } = seen;
    if (within !== undefined) {
      for (const [name, value] of Object.entries(said) as [PlacedBy, string][]) {
        const text = isSaid(value) ? valueAt(value, this.node) : undefined;
        const isSide = name in within.sides;
        if (text === undefined || (!isSide && !text.includes('%'))) {
          continue;
        }
        const whole = /left|right|width/.test(name) ? within.width : within.height;
        const size = text.replace(/([+-]?[\d.]+)%/g, (_all, share: string) => `${rounded(Number(share) * whole / 100)}px`);
        written.push(`${name}: ${isSide ? less(size, within.sides[name as Side]) : size}`);
      }
    }
    if (this.isHeld && written.length > 0) {
      written.push('transition: none');
    }
    return written.map((one) => `; ${one}`).join('');
  }

  /** It is such a box no more. */
  leave(): void {
    this.rest();
    this.node.apart = undefined;
    this.node.showStyle();
  }
}

function rounded(size: number): number {
  return Math.round(size * 100) / 100;
}

/** `size` with so many pixels taken off. */
function less(size: string, by: number): string {
  if (by === 0) {
    return size;
  }
  const [, number] = /^([+-]?[\d.]+)(?:px)?$/.exec(size) ?? [];
  // Lynx takes brackets in a sum, and no function.
  return number === undefined ? `calc(${size.replaceAll('calc(', '(')} - ${by}px)` : `${rounded(Number(number) - by)}px`;
}

/** Have `node`, a child of `parent`, stand where a browser has it, if it is out of the line. `flex`: its parent is a flexbox. */
export function keepApart(node: NativeNode, parent: NativeNode, flex: boolean): void {
  const hints = node.allClasses === '' ? NONE : hintsOf(node);
  if (positionOf(node) !== 'absolute' || hints.unseen === true) {
    node.apart?.leave();
    return;
  }
  const said = placesOf(node);
  const isOpen = [ACROSS, DOWN].some((axis) => !axis.some((side) => isSaid(said[side])));
  const asks = Object.entries(said).some(([name, value]) => isSaid(value) && (!/width|height/.test(name) || value.includes('%') || value.includes('var(')));
  // The marker of an item belongs to that, whatever `position` it has.
  const around = asks && !node.isMarker ? countedFrom(parent) : parent;
  const standing = isOpen ? flex ? 'flexbox' : 'line' : undefined;
  if (standing === undefined && around === parent) {
    node.apart?.leave();
    return;
  }
  const before = node.apart;
  if (before === undefined || before.parent !== parent || before.around !== around || before.standing !== standing) {
    before?.rest();
    node.apart = new ApartBox(node, parent, around, standing, hints);
    if (before !== undefined) {
      node.showStyle();
    }
    return;
  }
  if (!before.isHeard) {
    before.hear();
  }
  before.saidAnew(hints);
}

const NONE: Hints = {};
