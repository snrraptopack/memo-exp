/**
 * How an HTML element and its children become Lynx elements.
 *
 * In a browser, words may stand in any element, `<strong>` is part of a line, and a `<span>` with an icon in
 * it is not. Lynx is stricter: words show only in a `<text>`, whatever is in a `<text>` is part of its lines,
 * and everything else is a box. So an element here is one of two things, by what is in it and by its CSS:
 *
 * - **Words**: a Lynx `<text>`, for an element that holds words and nothing but parts of a line.
 *
 *       <p>"Hello " <strong>"Ama"</strong></p>     →   <text>Hello <text>Ama</text></text>
 *
 * - **A box**: a Lynx `<view>`, for every other. Words straight in it get a `<text>` of their own, as a browser
 *   gives them an anonymous box:
 *
 *       <li><Icon /> "Real-time chat"</li>         →   <view><view …/><text>Real-time chat</text></view>
 *
 *   One that scrolls (`overflow: auto`) is a `<scroll-view>` with such a box in it.
 *
 * What an element is may change with what is in it. It is worked out with the next flush, once for all that
 * changed since the last one, the innermost first (`settle`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { createBlurringView } from '../../elements/blur/blur';
import { showMarker, unfolded } from '../../elements/details/details';
import { isList, numberedOnce } from '../../elements/lists/markers';
import { isPulled, pullAround } from '../../elements/refresh/refresh';
import type { RowShares } from '../../src/css/css-rows';
import { BLOCK_TAGS, BREAK_TAG, INLINE_TAGS, placeClass } from '../../src/shared/html-tags';
import { NO_LIMIT } from '../../src/shared/lynx-names';
import { classesForThoseAfter, generatesByPlace, hintsOf, notesSides, selectedPlaces, selectsSiblings, type Hints } from '../styles/style-notes';
import { beforeFlush, takeOut } from '../tree/flush';
import { noteTaken, putIn } from '../tree/moved-elements';
import type { NativeNode } from '../tree/native-tree';
import { isApart, isDrawnOver, keepApart } from './apart';
import { countForFirstLook, isGrowing, isWhole, placeRestOf, type GrowingBox } from './first-look';
import { boxChangedLayer, keepOver } from './fixed';
import { overAll } from '../styles/over-all';
import { fillColumns, keepRatio } from './measured';
import { keepParts, keepTracks } from './rooms';
import { rowClasses } from './row-shares';
import { scrollerPads, type ScrollerPads } from './scroller-pads';
import { keepSnapping } from './snapping';
import { layersChanged } from './sticky';
import { keepSticky } from './sticky-box';

/** The tags whose content this lays out. */
const FLOW_TAGS: ReadonlySet<string> = new Set([...BLOCK_TAGS, ...INLINE_TAGS, 'button']);
const LINE_TAGS: ReadonlySet<string> = new Set(INLINE_TAGS);
/** What stands in a line as one piece. */
const PIECE_TAGS: ReadonlySet<string> = new Set(['button', 'canvas', 'iframe', 'img', 'input', 'select', 'svg', 'textarea', 'video']);

/** The pieces Lynx has no room for in a text: a line with one is a row of pieces, words among them. */
const CONTROL_TAGS: ReadonlySet<string> = new Set(['input', 'select', 'textarea']);

const TEXT = 3;

const NOBODY: readonly NativeNode[] = [];

/** How many lines each text was told to have, of those that were. */
const linesOf = new WeakMap<ElementRef, number | undefined>();

/** Whether the native tree lays out what is in this tag as HTML. */
export function isFlowTag(tag: string): boolean {
  return FLOW_TAGS.has(tag);
}

/** A Lynx element in its place, and for one made here, what is in it. */
interface Placed {
  readonly element: ElementRef;
  readonly inside?: readonly Placed[];
}

/**
 * What a child's place in its parent was last worked out from. While all of it is the same, there is nothing to work out
 * again. Each row that comes to a long list has all the others looked at, so what one costs counts as often.
 */
interface StoodBy {
  readonly flow: Flow;
  readonly flex: boolean;
  readonly parentHints: Hints;
  readonly hints: Hints | undefined;
  readonly style: string | null;
  /** In a box of nothing but boxes: which of them it is, and its place in Lynx's tree. Null for one that is not shown. */
  at: number;
  placed: Placed | null | undefined;
}

const stoodBy = new WeakMap<NativeNode, StoodBy>();

/** An element of this file's own: the `<text>` around some words, or a row of pieces. */
interface Wrapper {
  readonly sort: 'words' | 'row';
  readonly element: ElementRef;
}

/** A box with no more children than this has them all at once. */
const FEW = 8;

/** From this many children on, those that nothing happened to are not looked at again (`settleTouched`). */
const MANY = 12;

const ROW = 'display: flex; flex-direction: row; flex-wrap: wrap; align-items: center;';

/** The box in a `<scroll-view>`: it has the element's own classes, for how it lays out what is in it. How that looks is the scroll view's alone. */
const SCROLLED = 'box-sizing: border-box; margin: 0px; position: relative; top: 0px; left: 0px; border-width: 0px; border-radius: 0px; box-shadow: none; outline: none; '
  + `background: transparent; opacity: 1; filter: none; mask-image: none; clip-path: none; transform: none; animation: none; transition: none; flex: none; max-height: ${NO_LIMIT}; max-width: ${NO_LIMIT};`;
const SCROLLED_DOWN = overAll(`${SCROLLED} width: 100%; min-width: 0px; height: auto; min-height: 100%;`);
const SCROLLED_ACROSS = overAll(`${SCROLLED} height: 100%; min-height: 0px; width: max-content; min-width: 100%;`);
/** And the `<scroll-view>` itself, whose space inside is the box's (but see `scroller-pads.ts`). */
const SCROLLER = 'padding: 0px !important;';

/** What an element's own `style` may say of how it lays out what is in it, which is that box's to do. */
const LAYS_OUT = /^\s*(?:padding|(?:row-|column-)?gap|display|flex-(?:direction|wrap|flow)|(?:align|justify|place)-(?:items|content)|grid-(?:template|auto))\b/i;

/** Dirty flows waiting for the next flush: settled top-down in one `beforeFlush` pass. */
const dirtyFlows = new Set<Flow>();
let settleScheduled = false;

function settleDirtyFlows(): void {
  settleScheduled = false;
  while (dirtyFlows.size > 0) {
    const batch = [...dirtyFlows];
    dirtyFlows.clear();
    const inBatch = new Set(batch);
    // Settle top-level dirty flows first so parents mark `placeClasses`/`across`/`amongWords`
    // before recursing into their children's `flow.settle(...)`.
    for (let i = 0; i < batch.length; i++) {
      const flow = batch[i]!;
      const parentFlow = flow.ownerParentFlow();
      if (parentFlow !== undefined && inBatch.has(parentFlow)) {
        continue;
      }
      flow.settleIfDirty();
    }
    // Settle any remaining dirty flows not visited through a parent in this batch.
    for (let i = 0; i < batch.length; i++) {
      batch[i]!.settleIfDirty();
    }
  }
}

export class Flow implements GrowingBox {
  /** Whether this element is words, and not a box. */
  isWords = false;
  /** Which way it scrolls, if it does. */
  scrolls: 'x' | 'y' | undefined;
  /** How far it blurs what is behind it, if it does. */
  private blur: string | undefined;
  /** The box in a scroll view, which holds the children. */
  inner: ElementRef | undefined;
  private innerStyle = '';

  private placed: readonly Placed[] = [];
  /** What it is to have: more than `placed` while a long list is still coming. */
  private wanted: readonly Placed[] = [];
  /** The Lynx element that each one in `placed` is in, once somebody has asked for one. */
  private holders: ReadonlyMap<ElementRef, ElementRef> | undefined;
  /**
   * Those that have left since `placed` was made. They are taken out of it together (`dropGone`): one by one, each row that
   * leaves a long list would go through all the others, and a list of 2,000 stopped the app for a minute as it closed.
   */
  private readonly gone = new Set<ElementRef>();
  private readonly wrappers = new Map<NativeNode, Wrapper>();
  /** Elements to take out of here that were emptied just now, as the children they were for have others. */
  private readonly emptied = new Set<ElementRef>();
  private changed = false;
  /** Whether what changed may count for every child, and if not, the children it was. */
  private isAllTouched = true;
  private readonly touched = new Set<NativeNode>();
  /** Whether every child is a box of its own, with nothing else about it (`settleTouched`), and how many there were. */
  private isPlain = false;
  private count = 0;
  /** Whether it left the page with something still to do. */
  private unfinished = false;
  /** Whether it stands among words, where a box can only be one piece of the line. */
  private amongWords = false;
  private hints: Hints = {};
  /** What the two elements of one that scrolls have for its padding, where the inner one alone cannot have it. */
  private pads: ScrollerPads | undefined;
  /** The children that the page itself puts where they belong (`apart.ts`). */
  private apart: readonly NativeNode[] = NOBODY;

  constructor(private readonly node: NativeNode, initialWords = false) {
    this.isWords = initialWords;
  }

  /** The Lynx element the children go in. */
  private get holder(): ElementRef {
    return this.inner ?? this.node.element!;
  }

  /**
   * What is in the element has changed, or its classes: work it out with the next flush. `child`: only this one of the
   * children is another now, or has come. Null: only which of them there are.
   */
  update(child?: NativeNode | null): void {
    if (child === undefined) {
      this.isAllTouched = true;
    } else if (child !== null) {
      this.touched.add(child);
    }
    if (!this.changed) {
      this.changed = true;
      dirtyFlows.add(this);
      if (!settleScheduled) {
        settleScheduled = true;
        beforeFlush(settleDirtyFlows);
      }
    }
  }

  /** @internal Parent's flow, used by `settleDirtyFlows` for top-down ordering. */
  ownerParentFlow(): Flow | undefined {
    return this.node.parentNode?.flow;
  }

  /** @internal Settle this flow if it is still dirty. */
  settleIfDirty(): void {
    if (this.changed) {
      this.settle(this.amongWords);
    }
  }

  /** The classes are others: only one that is built another way by them is news. */
  classesChanged(): void {
    this.node.apart?.putAnew();
    this.apart.forEach((child) => child.apart?.putAnew());
    if (this.changed && this.isAllTouched && this.node.parentNode === null) {
      return;
    }
    if (hintsOf(this.node) !== this.hints) {
      this.update();
      this.node.parentNode?.flow?.update(this.node);
    }
  }

  /** Words in here are others, and what stands behind them moves with them. */
  wordsChanged(): void {
    this.apart.forEach((child) => child.apart?.wordsChanged());
    if (this.isWords) {
      this.node.parentNode?.flow?.wordsChanged();
    }
  }

  /** Whether an empty box can stand in here for rows that are not made (`far-rows.ts`): what comes after it goes below it. */
  get holdsGaps(): boolean {
    const { hints } = this;
    const goesDown = !this.isFlex || hints.grid === true || hints.stack === true || hints.column === true || hints.wraps === true;
    return !this.isWords && this.scrolls !== 'x' && goesDown && hints.reverse !== true;
  }

  /** Whether some of the children may stand beside one another. */
  get hasColumns(): boolean {
    return this.isFlex && this.hints.column !== true && this.hints.stack !== true;
  }

  /** The Lynx element that holds `element` now, if one of this node's does. */
  holderOf(element: ElementRef): ElementRef | undefined {
    if (this.gone.has(element)) {
      return undefined;
    }
    this.holders ??= parentsOf(this.placed, this.holder);
    return this.holders.get(element);
  }

  /** `element` is out of its place already. */
  forget(element: ElementRef): void {
    this.gone.add(element);
  }

  /** Have no more in `placed` and `wanted` what has left. Before either is read, or is another. */
  private dropGone(): void {
    if (this.gone.size > 0) {
      this.wanted = without(this.wanted, this.gone);
      this.nowPlaced(without(this.placed, this.gone));
      this.gone.clear();
    }
  }

  private nowPlaced(placed: readonly Placed[]): void {
    this.placed = placed;
    this.holders = undefined;
  }

  /** `next` stands where `previous` did. */
  replaced(previous: ElementRef, next: ElementRef): void {
    this.dropGone();
    this.isPlain = false;
    this.wanted = changedIn(this.wanted, previous, next);
    this.nowPlaced(changedIn(this.placed, previous, next));
  }

  /** Stop any deferred first-look placement when this element leaves the page (`NativeNode.putAway`). */
  leavePage(): void {
    this.unfinished = this.changed || this.unfinished || isGrowing(this);
    isWhole(this);
    dirtyFlows.delete(this);
    this.changed = false;
  }

  /** It is back in the page: do what was still to be done as it left, such as the rest of a list. */
  comeBack(): void {
    if (this.unfinished) {
      this.unfinished = false;
      this.update();
    }
  }

  private clear(): void {
    isWhole(this);
    this.isPlain = false;
    this.dropGone();
    for (const [element, parent] of [...parentsOf(this.placed, this.holder)].reverse()) {
      __RemoveElement(parent, element);
    }
    this.nowPlaced([]);
    this.wrappers.clear();
  }

  /** Work out what this element is, and put its children where they belong. */
  settle(amongWords: boolean): void {
    if (isDestroyed() || (!this.changed && amongWords === this.amongWords && hintsOf(this.node) === this.hints)) {
      return;
    }
    if (generatesByPlace()) {
      this.node.generateByPlace();
    }
    this.changed = false;
    this.dropGone();
    const hints = hintsOf(this.node);
    const isAsItWas = !this.isAllTouched && amongWords === this.amongWords && hints === this.hints;
    this.isAllTouched = false;
    if (isAsItWas && this.isPlain && this.settleTouched()) {
      return;
    }
    this.isPlain = false;
    this.amongWords = amongWords;
    const wasLayer = this.hints.layer === true;
    this.hints = hints;
    if (wasLayer !== (this.hints.layer === true)) {
      layersChanged();
      boxChangedLayer(this.node);
    }
    if (this.hints.display === 'none' && this.placed.length > 0) {
      return;
    }

    if (this.node.localName === 'details') {
      showMarker(this.node);
    }
    this.markItems();
    const childNodes = unfolded(this.node);
    let hasWords = false;
    const shown: NativeNode[] = [];
    let hasGenerated = false;
    for (let i = 0; i < childNodes.length; i++) {
      const child = childNodes[i]!;
      if (child.nodeType === TEXT) {
        if (child.data !== '') {
          hasWords = true;
        }
      } else if (child.outerElement !== undefined) {
        shown.push(child);
        if (child.isGenerated) {
          hasGenerated = true;
        }
      }
    }
    if (selectsSiblings() || selectedPlaces().length > 0) {
      this.markPlaces(hasGenerated ? shown.filter((child) => !child.isGenerated) : shown, childNodes);
    }

    const flex = this.isFlex;
    const isRow = flex && this.hints.grid !== true && this.hints.column !== true;
    const shares = flex ? rowSharesOf(this.hints) : undefined;
    const rows = shares === undefined ? undefined : classesByRow(shares, childNodes);
    let hasApart = false;
    for (const child of shown) {
      hasApart = this.stand(child, flex, isRow, hasWords, rows) || hasApart;
    }

    this.apart = hasApart ? shown.filter((child) => child.apart !== undefined) : NOBODY;

    fillColumns(this.node, this.hints, shown.length);
    keepRatio(this.node, this.hints);
    keepOver(this.node, this.hints);
    keepSticky(this.node, this.hints);
    this.node.setStanding('isLaidOut', this.node.localName === 'button' && this.hints.display?.endsWith('flex') === true);

    const was = this.isWords;
    this.become(this.canBeWords(shown, hasWords, flex));
    this.node.setStanding('isPiece', amongWords && !this.isWords);
    this.keepPads();
    keepTracks(this.node);
    keepSnapping(this.node);
    this.wanted = this.isWords ? this.pieces(childNodes) : this.boxes(hasApart ? inDrawingOrder(childNodes) : childNodes, flex, hasApart ? markedBefore(childNodes) : NO_MARKS);
    this.limitLines();
    this.placeFirst(shown);
    if (was !== this.isWords) {
      this.node.parentNode?.flow?.update(this.node);
    }
    if (!hasApart && rows === undefined) {
      this.notePlain(childNodes, shown);
    }
    this.lookedAtAll();
  }

  /** What was heard of single children while all of them were looked at is worked in already. */
  private lookedAtAll(): void {
    this.touched.clear();
    if (this.changed && !this.isAllTouched) {
      this.changed = false;
      dirtyFlows.delete(this);
    }
  }

  /** Have `child` stand where the parent and its own styles say. Whether it is out of the line. */
  private stand(child: NativeNode, flex: boolean, isRow: boolean, hasWords: boolean, rows: ReadonlyMap<NativeNode, string> | undefined): boolean {
    const own = child.allClasses === '' ? undefined : hintsOf(child);
    const style = child.getAttribute('style');
    const was = stoodBy.get(child);
    if (
      rows === undefined && was !== undefined && was.hints === own && was.parentHints === this.hints && was.flow === this
      && was.flex === flex && was.style === style && !isApart(child) && child.apart === undefined
    ) {
      child.flow?.settle(hasWords && !flex);
      return false;
    }
    if (child.localName === 'input') {
      child.setStanding('isInRow', isRow);
    }
    const beside = flex ? undefined : besideWidth(child);
    const across = flex ? (this.hints.stack === true ? acrossStack(child, this.hints.items) : undefined) : acrossOf(child, beside);
    const row = rows?.get(child);
    child.setAcross(across === undefined || row === undefined ? across ?? row : `${across} ${row}`, beside);
    child.flow?.settle(hasWords && !flex);
    keepApart(child, this.node, flex);
    keepParts(child, this.node);
    stoodBy.set(child, { flow: this, flex, parentHints: this.hints, hints: own, style, at: -1, placed: undefined });
    return isApart(child) || child.apart !== undefined;
  }

  // ---- A box of many boxes ---------------------------------------------------------------------

  /** See whether this is a box of many boxes, such as a list, and note how each one stands for `settleTouched`. */
  private notePlain(childNodes: readonly NativeNode[], shown: readonly NativeNode[]): void {
    const flex = this.isFlex;
    if (
      shown.length < MANY || this.isWords || this.wrappers.size > 0 || childNodes !== this.node.childNodes || isGrowing(this)
      || this.node.localName === 'details' || selectsSiblings() || wantedPlaces().hasTypes || !shown.every((child) => flex || !isInLine(child))
    ) {
      return;
    }
    const far = farBefore(childNodes);
    shown.forEach((child, index) => {
      const stood = stoodBy.get(child)!;
      stood.at = index + (far?.get(child) ?? 0);
      stood.placed = child.isUnshown ? null : { element: child.outerElement! };
    });
    this.count = shown.length + (far?.get(undefined) ?? 0);
    this.isPlain = true;
  }

  /**
   * Settle a box of many boxes by those children alone that are new, or that something happened to. A row that comes to a
   * long list had all the others worked out again, and with six hundred of them the reader waited for that at every step.
   * Whether it could. If not, nothing is lost: all of them are looked at then.
   */
  private settleTouched(): boolean {
    const { node, touched, holdsGaps } = this;
    const { childNodes } = node;
    if (unfolded(node) !== childNodes || isGrowing(this)) {
      return false;
    }
    const isKnown = (child: NativeNode, stood: StoodBy | undefined): stood is StoodBy & { placed: Placed | null } => (
      stood !== undefined && stood.placed !== undefined && stood.flow === this && !touched.has(child)
    );

    // Which of them each one is.
    const fresh = new Map<NativeNode, number>();
    let count = 0;
    let far = 0;
    let hasMoved = false;
    for (const child of childNodes) {
      if (child.gap !== undefined) {
        far += child.gap.count;
      }
      if (child.nodeType === TEXT) {
        if (child.data !== '') {
          return false;
        }
      } else if (child.outerElement !== undefined) {
        const stood = stoodBy.get(child);
        const at = count + far;
        if (!isKnown(child, stood)) {
          fresh.set(child, at);
        } else if (stood.at !== at) {
          stood.at = at;
          hasMoved = true;
        }
        count += 1;
      }
    }
    const { wanted, hasLast } = wantedPlaces();
    const all = count + far;
    const areOthers = hasMoved || (hasLast && all !== this.count);
    this.count = all;
    if (wanted.length > 0 && areOthers) {
      this.markPlaces(childNodes.filter((child) => child.nodeType !== TEXT && child.outerElement !== undefined), childNodes);
    } else if (wanted.length > 0) {
      fresh.forEach((at, child) => child.setPlaceClasses(classesOfPlace(child, at, all)));
    }
    this.markItems(areOthers ? undefined : fresh);

    const flex = this.isFlex;
    const isRow = flex && this.hints.grid !== true && this.hints.column !== true;
    const placed: Placed[] = [];
    for (const child of childNodes) {
      if (child.gap !== undefined && holdsGaps) {
        placed.push({ element: child.gap.element });
      }
      if (child.nodeType === TEXT || child.outerElement === undefined) {
        continue;
      }
      let stood = stoodBy.get(child);
      if (!isKnown(child, stood)) {
        const at = fresh.get(child) ?? stood!.at;
        if (this.stand(child, flex, isRow, false, undefined) || (!flex && isInLine(child))) {
          return false;
        }
        stood = stoodBy.get(child)!;
        stood.at = at;
        stood.placed = child.isUnshown ? null : { element: this.elementIn('box', child) };
      }
      if (stood.placed !== null) {
        placed.push(stood.placed!);
      }
    }
    fillColumns(node, this.hints, count);
    this.wanted = placed;
    this.placeAll();
    this.lookedAtAll();
    return true;
  }

  /** Give the items of a list their bullets or numbers: all of them, or those in `only`. */
  private markItems(only?: ReadonlyMap<NativeNode, number>): void {
    if (isList(this.node)) {
      numberedOnce(() => {
        for (const item of only?.keys() ?? this.node.childNodes) {
          if (item.localName === 'li') {
            item.generate('marker');
          }
        }
      });
    }
  }

  /** Tell the texts how many lines they have at most (`line-clamp`). */
  private limitLines(): void {
    const { lines } = this.hints;
    if (this.isWords) {
      const text = this.node.element!;
      if (lines !== linesOf.get(text)) {
        linesOf.set(text, lines);
        __SetAttribute(text, 'text-maxline', lines === undefined || lines === 0 ? '-1' : String(lines));
      }
      return;
    }
    if (this.wrappers.size === 0) {
      return;
    }
    for (const wrapper of this.wrappers.values()) {
      if (wrapper.sort === 'words') {
        const text = wrapper.element;
        if (lines !== linesOf.get(text)) {
          linesOf.set(text, lines);
          __SetAttribute(text, 'text-maxline', lines === undefined || lines === 0 ? '-1' : String(lines));
          // Its own element has that from the rule.
          __AddInlineStyle(text, 'text-overflow', 'ellipsis');
        }
      }
    }
  }

  /** Put what this element is to have in its place, or of a long list that is new, the first ones (`first-look.ts`). */
  private placeFirst(shown: readonly NativeNode[]): void {
    const { wanted, placed } = this;
    if (isGrowing(this) && placed.every(({ element }, index) => wanted[index]?.element === element) && placed.length < wanted.length) {
      // Worked out again before the others came: it still waits for them.
      return;
    }
    const isNewList = !this.isWords && placed.length === 0 && wanted.length > FEW && wanted.length === shown.length;
    if (isNewList && !isScrolledByApp(this.node)) {
      const count = countForFirstLook(textsInEach(shown));
      if (count < wanted.length) {
        this.place(wanted.slice(0, count));
        placeRestOf(this);
        return;
      }
    }
    this.placeAll();
  }

  placeAll(): void {
    isWhole(this);
    this.dropGone();
    this.place(this.wanted);
  }

  private get isFlex(): boolean {
    const { display } = this.hints;
    // A `<button>` puts what is in it in its middle, as a browser does.
    return display === 'flex' || display === 'inline-flex' || (this.node.localName === 'button' && !this.amongWords);
  }

  private canBeWords(shown: readonly NativeNode[], hasWords: boolean, flex: boolean): boolean {
    const { hints } = this;
    if (flex || hints.scroll !== undefined || Boolean(hints.blur) || shown.some(({ localName }) => CONTROL_TAGS.has(localName)) || (this.amongWords && hints.boxed === true)) {
      return false;
    }
    if (hasWords) {
      return shown.every(isInLine);
    }
    if (shown.length === 0) {
      // Empty for now: what it was, as the words may be back in a moment.
      return this.isWords;
    }
    return shown.every((child) => child.localName === BREAK_TAG || (child.flow?.isWords === true && isInLine(child) && child.flow.hints.boxed !== true));
  }

  /** Have the Lynx element that words, a box, one that blurs what is behind it, or a scroll view needs. */
  private become(words: boolean): void {
    const scrolls = words ? undefined : this.hints.scroll;
    const blur = words || scrolls !== undefined ? undefined : this.hints.blur || undefined;
    const pulls = scrolls === 'y' && isPulled(this.node);
    if (words === this.isWords && scrolls === this.scrolls && blur === this.blur && pulls === (this.node.pull !== undefined)) {
      return;
    }

    const wasShown = this.takeAllOut();
    this.isWords = words;
    this.scrolls = scrolls;
    this.blur = blur;
    this.inner = undefined;
    const pageId = this.node.pageId!;
    let element: ElementRef;
    if (words) {
      element = __CreateText(pageId);
    } else if (blur !== undefined) {
      element = createBlurringView(pageId, blur);
    } else if (scrolls === undefined) {
      element = __CreateView(pageId);
    } else {
      element = __CreateScrollView(pageId);
      __SetAttribute(element, 'scroll-orientation', scrolls === 'x' ? 'horizontal' : 'vertical');
      this.inner = __CreateView(pageId);
      // It gets its style with the element's own (`NativeNode.showStyle`).
      this.innerStyle = '';
      __AppendElement(element, this.inner);
    }
    this.node.swapElement(element, wasShown, pulls ? pullAround(this.node, element) : undefined);
  }

  /** See to the padding of one that scrolls, as its classes are others now. */
  private keepPads(): void {
    const was = this.pads;
    if (this.scrolls !== undefined && (this.readPads()?.outer !== was?.outer || this.pads?.inner !== was?.inner)) {
      this.node.showStyle();
    }
  }

  private readPads(): ScrollerPads | undefined {
    this.pads = scrollerPads(this.node, this.hints, this.scrolls === 'x');
    return this.pads;
  }

  /** What the scroll view itself has in its style, over all that the app says. Its padding may be another by the element's own `style`. */
  outerStyle(): string {
    return this.readPads()?.outer ?? SCROLLER;
  }

  /** Give the box in a scroll view what the page and the element's own `style` say of how it lays out what is in it. */
  showInnerStyle(columns: string, own: string): void {
    const laysOut = own.split(';').filter((declaration) => LAYS_OUT.test(declaration)).join(';');
    const style = `${this.scrolls === 'x' ? SCROLLED_ACROSS : SCROLLED_DOWN} ${this.pads?.inner ?? ''}${columns}${this.node.room?.tracks ?? ''}${laysOut}`;
    if (style !== this.innerStyle) {
      this.innerStyle = style;
      __SetInlineStyles(this.inner!, style);
    }
  }

  /** Have nothing in the Lynx element, which is to be another. Whether there was something. */
  private takeAllOut(): boolean {
    const wasShown = this.placed.length > 0;
    this.clear();
    if (wasShown) {
      // Lynx does not show a text that goes straight from one element to another, as these would now.
      unfolded(this.node).forEach((child) => (child.nodeType === TEXT ? child.renewText() : child.lineRenewed()));
    }
    return wasShown;
  }

  /** Have another `<text>` for these words, with all that is in the one they have (`NativeNode.standIn`). */
  renewWords(): void {
    this.takeAllOut();
    this.node.takeElement(__CreateText(this.node.pageId!));
    this.wanted = this.pieces(unfolded(this.node));
    this.placeAll();
  }

  /** The children of words, each part of the line. */
  private pieces(children: readonly NativeNode[]): Placed[] {
    const out: Placed[] = [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (child.nodeType === TEXT) {
        const element = this.rawText(child);
        if (element !== undefined) {
          out.push({ element });
        }
      } else if (child.outerElement !== undefined && !child.isUnshown) {
        out.push({ element: this.pieceIn('words', child) });
      }
    }
    return out;
  }

  /** What stands in a line for `child`: its own element, or the marker of one that is out of the line. */
  private pieceIn(place: 'words' | 'box', child: NativeNode): ElementRef {
    return isApart(child) ? child.apart!.markerIn(place) : this.elementIn(place, child);
  }

  /** The Lynx element of a child that goes in a line of words, or in a box: a new one, if it stood in the other. */
  private elementIn(place: 'words' | 'box', child: NativeNode): ElementRef {
    const before = child.outerElement!;
    child.standIn(place);
    if (child.outerElement !== before) {
      this.emptied.add(before);
    }
    return child.outerElement!;
  }

  /**
   * The children of a box. In flexbox each is a box of its own, and so are words between them. Otherwise what
   * stands in one line goes together, and what begins a line of its own ends it.
   *
   * `marked`: those that are to have a marker in the line, by the child that it goes before (`apart.ts`).
   */
  private boxes(children: readonly NativeNode[], flex: boolean, marked: ReadonlyMap<NativeNode | undefined, readonly NativeNode[]>): Placed[] {
    const placed: Placed[] = [];
    let used: Set<NativeNode> | undefined;
    const use = (node: NativeNode) => {
      (used ??= new Set()).add(node);
    };
    let line: NativeNode[] = [];
    /** Those whose marker goes under the line. */
    let under: NativeNode[] = [];

    const endLine = () => {
      if (line.length === 0 && under.length === 0) {
        return;
      }
      const words = line.some(isWord);
      let pieces = line.filter((child) => child.nodeType !== TEXT && child.outerElement !== undefined);
      if (!words && pieces.every(isApart)) {
        // Nothing but markers is no line.
        under = [...pieces, ...under];
        pieces = [];
      }
      if (words && !pieces.some(({ localName }) => CONTROL_TAGS.has(localName))) {
        use(line[0]!);
        placed.push({ element: this.wrapper(line[0]!, 'words'), inside: this.pieces(line) });
      } else if (words) {
        // Each run of words is a piece of the row too.
        const inside: Placed[] = [];
        for (const run of runsOf(line)) {
          if (isWord(run[0]!)) {
            use(run[0]!);
            inside.push({ element: this.wrapper(run[0]!, 'words'), inside: this.pieces(run) });
          } else if (run[0]!.outerElement !== undefined && run[0]!.nodeType !== TEXT) {
            inside.push({ element: this.pieceIn('box', run[0]!) });
          }
        }
        const key = pieces.find(({ localName }) => CONTROL_TAGS.has(localName))!;
        use(key);
        placed.push({ element: this.wrapper(key, 'row'), inside });
      } else if (pieces.length === 1 && !needsRow(pieces[0]!)) {
        placed.push({ element: this.elementIn('box', pieces[0]!) });
      } else if (pieces.length > 0) {
        use(pieces[0]!);
        placed.push({ element: this.wrapper(pieces[0]!, 'row'), inside: pieces.map((child) => ({ element: this.pieceIn('box', child) })) });
      }
      for (let u = 0; u < under.length; u++) {
        placed.push({ element: this.pieceIn('box', under[u]!) });
      }
      line = [];
      under = [];
    };
    const mark = (nodes: readonly NativeNode[] | undefined) => {
      if (nodes === undefined) {
        return;
      }
      for (let m = 0; m < nodes.length; m++) {
        const node = nodes[m]!;
        if (isPartOfLine(node)) {
          line.push(node);
        } else {
          under.push(node);
        }
      }
    };

    const hasMarked = marked !== NO_MARKS;
    // Those out of the line that come last begin nothing: a marker may stand behind the words before them.
    const last = hasMarked ? children.findLastIndex((child) => child.nodeType === TEXT || !isApart(child)) : -2;
    const { holdsGaps } = this;
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!;
      if (child.gap !== undefined && holdsGaps) {
        endLine();
        placed.push({ element: child.gap.element });
      }
      if (hasMarked) {
        if (index === last + 1) {
          mark(marked.get(undefined));
        }
        mark(marked.get(child));
      }
      if (child.nodeType === TEXT) {
        line.push(child);
      } else if (child.outerElement !== undefined) {
        // Lynx's grid would keep the room of one that is only hidden until the window has another size.
        if (child.isUnshown) {
          continue;
        }
        if (!flex && isInLine(child)) {
          line.push(child);
        } else {
          endLine();
          placed.push({ element: this.elementIn('box', child) });
        }
      }
    }
    if (hasMarked && last === children.length - 1) {
      mark(marked.get(undefined));
    }
    endLine();

    if (this.wrappers.size > 0) {
      if (used === undefined) {
        this.wrappers.clear();
      } else {
        for (const key of this.wrappers.keys()) {
          if (!used.has(key)) {
            this.wrappers.delete(key);
          }
        }
      }
    }
    return placed;
  }

  /** The element around the line that begins with `first`: the one it had, if it is of the same sort. */
  private wrapper(first: NativeNode, sort: Wrapper['sort']): ElementRef {
    const known = this.wrappers.get(first);
    if (known?.sort === sort) {
      return known.element;
    }
    const pageId = this.node.pageId!;
    const element = sort === 'words' ? __CreateText(pageId) : __CreateView(pageId);
    if (sort === 'row') {
      __SetInlineStyles(element, `${ROW} justify-content: ${this.alignment()};`);
    }
    this.wrappers.set(first, { sort, element });
    return element;
  }

  /** Where the pieces of a row stand, by the nearest `text-align`. */
  private alignment(): string {
    for (let node: NativeNode | null = this.node; node !== null; node = node.parentNode) {
      const align = node.flow === undefined ? undefined : hintsOf(node).align;
      if (align !== undefined) {
        return align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'flex-end' : 'flex-start';
      }
    }
    return 'flex-start';
  }

  /** The Lynx text of a text node, made the first time it has a place. */
  private rawText(node: NativeNode): ElementRef | undefined {
    // Each time, as the classes around it may be others now, and ask for other letters.
    node.showText();
    return node.element;
  }

  /** Have exactly `next` in this element, moving as little as can be. */
  private place(next: readonly Placed[]): void {
    // Those at the start and at the end that stay as they are cost no more than a look. Often that is all but one.
    const { placed } = this;
    const shorter = Math.min(placed.length, next.length);
    let start = 0;
    while (start < shorter && isSame(placed[start]!, next[start]!)) {
      start += 1;
    }
    let end = 0;
    while (end < shorter - start && isSame(placed.at(-1 - end)!, next.at(-1 - end)!)) {
      end += 1;
    }
    if (start + end < placed.length || start + end < next.length) {
      this.move(placed.slice(start, placed.length - end), next.slice(start, next.length - end), next[next.length - end]?.element);
    }
    this.emptied.clear();
    this.nowPlaced(next);
  }

  /** Put `next` where `had` is, before `behind`. */
  private move(had: readonly Placed[], next: readonly Placed[], behind: ElementRef | undefined): void {
    if (had.length === 0) {
      const fillFresh = (parent: ElementRef, wanted: readonly Placed[], before: ElementRef | undefined) => {
        for (let i = 0; i < wanted.length; i++) {
          const { element, inside } = wanted[i]!;
          if (inside !== undefined) {
            fillFresh(element, inside, undefined);
          }
          putIn(parent, element, before);
        }
      };
      fillFresh(this.holder, next, behind);
      return;
    }
    const before = parentsOf(had, this.holder);
    const after = parentsOf(next, this.holder);
    const wrappers = new Set([...before.values()].filter((parent) => parent !== this.holder));

    // Out first, the innermost before what holds them: an element has one place at a time.
    for (const [element, parent] of [...before].reverse()) {
      if (after.get(element) !== parent) {
        // A wrapper was emptied just now, so Lynx has to show that first (`flush.ts`).
        takeOut(parent, element, wrappers.has(element) || this.emptied.has(element));
        noteTaken(parent, element);
      }
    }
    const kept = (list: readonly Placed[], parent: ElementRef) => list.map(({ element }) => element).filter((element) => after.get(element) === parent);

    const fill = (parent: ElementRef, wanted: readonly Placed[], had: readonly Placed[]) => {
      const now = kept(had, parent);
      wanted.forEach(({ element, inside }, index) => {
        if (now[index] !== element) {
          const from = now.indexOf(element);
          if (from !== -1) {
            __RemoveElement(parent, element);
            now.splice(from, 1);
          }
          if (inside !== undefined) {
            // A new wrapper is filled before it is put in, and one that stays, below.
            fill(element, inside, had.find((one) => one.element === element)?.inside ?? []);
          }
          putIn(parent, element, now[index] ?? (parent === this.holder ? behind : undefined));
          now.splice(index, 0, element);
        } else if (inside !== undefined) {
          fill(element, inside, had.find((one) => one.element === element)?.inside ?? []);
        }
      });
    };
    fill(this.holder, next, had);
  }

  /** Whether the children get their places right now, which may well change what the next one gets. */
  private marking = false;

  /** A child has other classes now, and some style selects those after it by them: `input:checked + .chip`. */
  siblingChanged(): void {
    if (!this.marking) {
      this.update();
    }
  }

  /** Tell each child which of the places it has that some style selects by, and what stands before it. */
  private markPlaces(shown: readonly NativeNode[], childNodes: readonly NativeNode[]): void {
    if (!selectsSiblings()) {
      if (selectedPlaces().length > 0) {
        this.markOwnPlaces(shown, childNodes, (child, own) => child.setPlaceClasses(own));
      }
      return;
    }
    this.marking = true;
    let next = '';
    const every = new Set<string>();
    this.markOwnPlaces(shown, childNodes, (child, own) => {
      child.setPlaceClasses([own, next, ...every].filter((name) => name !== '').join(' '));
      // With the classes it has just been given: in `.a + .b + .c` the third asks for them.
      const given = classesForThoseAfter(child.allClasses);
      next = given.next;
      if (given.every !== '') {
        every.add(given.every);
      }
    });
    this.marking = false;
  }

  /** The places alone: `:first-child` and the like. `give` has each child in turn, with the classes for its own. */
  private markOwnPlaces(shown: readonly NativeNode[], childNodes: readonly NativeNode[], give: (child: NativeNode, classes: string) => void): void {
    const far = farBefore(childNodes);
    const types = typesOf(shown);
    for (let index = 0; index < shown.length; index += 1) {
      const child = shown[index]!;
      give(child, placeClassesOf(index, shown, far?.get(child), far?.get(undefined), types));
    }
  }
}

/**
 * How many rows that are not made are before each child (`far-rows.ts`), and under `undefined`, how many there are. A row
 * has its place among all of them: the hundredth is `:nth-child(even)` although it is the third that was made.
 */
function farBefore(children: readonly NativeNode[]): ReadonlyMap<NativeNode | undefined, number> | undefined {
  if (!children.some(({ gap }) => gap !== undefined)) {
    return undefined;
  }
  const before = new Map<NativeNode | undefined, number>();
  let count = 0;
  for (const child of children) {
    count += child.gap?.count ?? 0;
    before.set(child, count);
  }
  return before.set(undefined, count);
}

/**
 * The children in the order Lynx is to draw them. A browser draws what has a `position` over what has none, whichever
 * comes first: the "@" laid over the start of a field, before the field. Lynx draws them as they come. One laid over
 * the others (`absolute`) takes no room among them, so it can simply come later: before the next one that a browser draws
 * over them too, by a `position` or as the knob of a slider that a `transform` moves (`isDrawnOver`).
 */
function inDrawingOrder(children: readonly NativeNode[]): readonly NativeNode[] {
  let hasApart = false;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.nodeType !== TEXT && isApart(child)) {
      hasApart = true;
      break;
    }
  }
  if (!hasApart) {
    return children;
  }
  const ordered: NativeNode[] = [];
  let over: NativeNode[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    const isText = child.nodeType === TEXT;
    if (!isText && isApart(child)) {
      over.push(child);
      continue;
    }
    if (!isText && over.length > 0 && isDrawnOver(child)) {
      ordered.push(...over);
      over = [];
    }
    ordered.push(child);
  }
  return [...ordered, ...over];
}

/** Those that are to have a marker in the line, by the child that stays in it and comes next. */
function markedBefore(children: readonly NativeNode[]): ReadonlyMap<NativeNode | undefined, readonly NativeNode[]> {
  let marked: Map<NativeNode | undefined, readonly NativeNode[]> | undefined;
  let waiting: NativeNode[] = [];
  for (const child of children) {
    if (child.apart?.standing === 'line' && child.outerElement !== undefined && !child.isUnshown) {
      waiting.push(child);
    } else if (waiting.length > 0 && (child.nodeType === TEXT ? child.data !== '' : child.outerElement !== undefined && !isApart(child) && !child.isUnshown)) {
      (marked ??= new Map()).set(child, waiting);
      waiting = [];
    }
  }
  if (waiting.length > 0) {
    (marked ??= new Map()).set(undefined, waiting);
  }
  return marked ?? NO_MARKS;
}

const NO_MARKS: ReadonlyMap<NativeNode | undefined, readonly NativeNode[]> = new Map();

/**
 * The classes that put a box with `auto` margins where a browser does, in a parent that is no flexbox. Lynx forgets the
 * parent's padding as it works such margins out, so the box would stand that much too far to the right.
 */
function acrossOf(node: NativeNode, beside: string | undefined): string | undefined {
  const { across, wide } = node.flow === undefined ? {} as Hints : hintsOf(node);
  if (isApart(node) || (across !== 'center' && across !== 'end')) {
    return undefined;
  }
  const width = wide === true || WIDE_AS_CONTENT.has(node.localName) ? '' : beside === undefined ? ' aw-across-full' : ' aw-across-beside';
  return `aw-across-${across}${width}`;
}

/** The tags that a browser makes no wider than what is in them, although they stand on a line of their own. */
const WIDE_AS_CONTENT: ReadonlySet<string> = new Set(['button', 'table']);

/** What `html.css` gives a tag beside its width, as `sidesOf` in `src/css/css-sides.ts` tells it of a rule. */
const LIST_SIDES: Hints = { padLeft: '40px' };
const SIDES_OF_TAG: Readonly<Record<string, Hints>> = {
  ul: LIST_SIDES,
  ol: LIST_SIDES,
  dd: LIST_SIDES,
  fieldset: { padLeft: '12px', padRight: '12px', edgeLeft: '1px', edgeRight: '1px' },
};

/**
 * What a box in the middle has beside its width, all of it together: that much less of the room is left for its width.
 * Undefined for one that has nothing, and for one that is not as wide as there is room.
 */
function besideWidth(node: NativeNode): string | undefined {
  if (!notesSides() || node.flow === undefined) {
    return undefined;
  }
  const hints = hintsOf(node);
  if ((hints.across !== 'center' && hints.across !== 'end') || hints.wide === true || hints.sidesWithin === true) {
    return undefined;
  }
  const { padLeft, padRight, edgeLeft, edgeRight } = { ...SIDES_OF_TAG[node.localName], ...hints };
  const beside = [padLeft, padRight, edgeLeft, edgeRight].filter((size) => size !== undefined && !/^0(?:[a-z]+)?$/.test(size));
  return beside.length === 0 ? undefined : `(${beside.join(' + ')})`;
}

const SELF: Readonly<Record<string, string>> = {
  start: 'start', 'flex-start': 'start', 'self-start': 'start', left: 'start', baseline: 'start',
  end: 'end', 'flex-end': 'end', 'self-end': 'end', right: 'end',
  center: 'center',
};

/**
 * The class that puts an element where its `justify-self` asks, in a grid that is a column of flexbox here
 * (`stackPlainGrids`, `src/css/css-grids.ts`). Across such a column it is `align-self` that does. One that the element has
 * itself is meant for down the grid's row, where there is no more room than it takes, so it must not count.
 */
function acrossStack(node: NativeNode, items: string | undefined): string | undefined {
  const { self, selfDown } = node.allClasses === '' ? {} as Hints : hintsOf(node);
  const said = (self === 'auto' ? undefined : self) ?? items ?? '';
  if (isApart(node) || (said === '' && selfDown === undefined)) {
    return undefined;
  }
  // Without a word of its own, it stands where the grid's rule has it.
  return `aw-self-${said === '' ? 'auto' : SELF[said] ?? 'stretch'}`;
}

/** The rows of a grid that is a column of flexbox here, if they share a height. */
function rowSharesOf({ rows, tracks }: Hints): RowShares | undefined {
  if (rows === false || (rows === undefined && tracks === undefined)) {
    return undefined;
  }
  return tracks === undefined ? rows : { ...rows, tracks };
}

/** The classes that give each child its row of a grid that is a column of flexbox here (`row-shares.ts`). */
function classesByRow(rows: RowShares, children: readonly NativeNode[]): Map<NativeNode, string> {
  // Words between the elements stand in a row of their own.
  const inRows = children.filter((child) => (child.nodeType === TEXT ? child.data !== '' : child.outerElement !== undefined));
  const classes = rowClasses(rows, inRows.map((child) => {
    const hints = child.nodeType === TEXT || child.allClasses === '' ? {} as Hints : hintsOf(child);
    return {
      isOut: child.nodeType !== TEXT && (isApart(child) || child.isUnshown),
      row: hints.row,
      down: hints.selfDown,
      givesWay: hints.scroll !== undefined || hints.heightAtLeast === false,
      height: hints.full === true ? 'full' as const : hints.tall === true ? 'own' as const : undefined,
    };
  }));
  return new Map(inRows.flatMap((child, index) => (classes[index] === undefined ? [] : [[child, classes[index]!] as const])));
}

/** How many texts are in each of these. */
function* textsInEach(nodes: readonly NativeNode[]): Generator<number> {
  for (const node of nodes) {
    yield textsIn(node);
  }
}

function textsIn(node: NativeNode): number {
  // Words are one text to Lynx, whatever is in them.
  return node.nodeType === TEXT || node.flow?.isWords === true ? 1 : node.shownNodes.reduce((sum, child) => sum + (child.isMarker ? 0 : textsIn(child)), 0);
}

/**
 * Whether a script follows how far this list is scrolled, as a chat's does, which opens at its last message. Its first
 * ones alone would be the wrong ones to show.
 */
function isScrolledByApp(node: NativeNode): boolean {
  for (let around: NativeNode | null = node; around !== null; around = around.parentNode) {
    if (around.hearsScrolling) {
      return true;
    }
  }
  return false;
}

/** Whether `node` stands in a line, with the words beside it. */
function isInLine(node: NativeNode): boolean {
  return isPartOfLine(node) && !isApart(node);
}

/** The same, but for one that is taken out of the line: whether it would. */
function isPartOfLine(node: NativeNode): boolean {
  const { display } = hintsOf(node);
  if (display === undefined ? !LINE_TAGS.has(node.localName) && !PIECE_TAGS.has(node.localName) && node.localName !== BREAK_TAG : display === 'flex' || display === 'block') {
    return false;
  }
  return !node.isUnshown;
}

/** Whether one piece alone in a box would be drawn wider than it is, without a row around it. */
function needsRow(node: NativeNode): boolean {
  return node.localName === 'button' || (node.flow !== undefined && hintsOf(node).boxed === true);
}

function isWord(node: NativeNode): boolean {
  return node.nodeType === TEXT && node.data !== '';
}

/** A line in pieces: words that follow one another together, and each other thing by itself. */
function runsOf(line: readonly NativeNode[]): NativeNode[][] {
  const runs: NativeNode[][] = [];
  for (const child of line) {
    const last = runs.at(-1);
    if (last !== undefined && isWord(last[0]!) && child.nodeType === TEXT) {
      last.push(child);
    } else {
      runs.push([child]);
    }
  }
  return runs;
}

/** Whether these are one element with the same in it. */
function isSame(one: Placed, other: Placed): boolean {
  if (one === other) {
    return true;
  }
  const [inside, others] = [one.inside, other.inside];
  return one.element === other.element
    && (inside === others || (inside !== undefined && others !== undefined && inside.length === others.length && inside.every((each, index) => isSame(each, others[index]!))));
}

/** Every element in `placed`, with the one it is in: what is inside comes after. */
function parentsOf(placed: readonly Placed[], holder: ElementRef, parents = new Map<ElementRef, ElementRef>()): Map<ElementRef, ElementRef> {
  for (const { element, inside = [] } of placed) {
    parents.set(element, holder);
    parentsOf(inside, element, parents);
  }
  return parents;
}

/** `placed` with `next` where `previous` is. */
function changedIn(placed: readonly Placed[], previous: ElementRef, next: ElementRef): Placed[] {
  return placed.map((one) => {
    if (one.element === previous) {
      return { ...one, element: next };
    }
    return one.inside === undefined ? one : { ...one, inside: changedIn(one.inside, previous, next) };
  });
}

/** `placed` without what is in `gone`. */
function without(placed: readonly Placed[], gone: ReadonlySet<ElementRef>): Placed[] {
  return placed.filter(({ element }) => !gone.has(element)).map((one) => (one.inside === undefined ? one : { ...one, inside: without(one.inside, gone) }));
}

/** A place that some style selects by, read once: it is asked for each child of each box. */
interface WantedPlace {
  readonly className: string;
  readonly isEmpty: boolean;
  /** Whether it counts only those of the same tag: `nth-of-type(2)`. */
  readonly isOfType: boolean;
  readonly isOnly: boolean;
  readonly isFromEnd: boolean;
  /** The numbers of `nth-child(every * n + start)`. */
  readonly every: number;
  readonly start: number;
}

let read: { readonly places: readonly string[]; readonly wanted: readonly WantedPlace[]; readonly hasTypes: boolean; readonly hasLast: boolean } | undefined;

function wantedPlaces(): NonNullable<typeof read> {
  const places = selectedPlaces();
  if (read?.places !== places) {
    const wanted = places.map(readPlace);
    read = { places, wanted, hasTypes: wanted.some(({ isOfType }) => isOfType), hasLast: wanted.some(({ isFromEnd, isOnly }) => isFromEnd || isOnly) };
  }
  return read!;
}

/** `first-child`, `nth-last-of-type(2n+1)`, `empty`. */
function readPlace(place: string): WantedPlace {
  const written = /\((.*)\)/.exec(place)?.[1]?.replace(/\s+/g, '') ?? '1';
  const [, step, start] = /^(?:([+-]?\d*)n)?([+-]?\d+)?$/.exec({ odd: '2n+1', even: '2n' }[written] ?? written) ?? [];
  return {
    className: placeClass(place),
    isEmpty: place.endsWith('empty'),
    isOfType: place.includes('of-type'),
    isOnly: place.startsWith('only-'),
    isFromEnd: place.startsWith('last-') || place.startsWith('nth-last-'),
    every: step === undefined ? 0 : step === '' || step === '+' ? 1 : step === '-' ? -1 : Number(step),
    start: Number(start ?? 0),
  };
}

/** Which of its tag each of `all` is, and how many of that there are, if some style asks. */
interface OfTypes {
  readonly at: readonly number[];
  readonly counts: ReadonlyMap<string, number>;
}

function typesOf(all: readonly NativeNode[]): OfTypes | undefined {
  if (!wantedPlaces().hasTypes) {
    return undefined;
  }
  const counts = new Map<string, number>();
  const at = all.map(({ localName }) => {
    const before = counts.get(localName) ?? 0;
    counts.set(localName, before + 1);
    return before;
  });
  return { at, counts };
}

/**
 * The classes for where the one at `index` of `all` stands among them, as far as some style asks for it. `farBefore` more
 * are before it that are not made, of `far`. The rows of a list are of one tag.
 */
export function placeClassesOf(index: number, all: readonly NativeNode[], farBefore = 0, far = 0, types = typesOf(all)): string {
  const node = all[index]!;
  return types === undefined
    ? classesOfPlace(node, index + farBefore, all.length + far)
    : classesOfPlace(node, index + farBefore, all.length + far, types.at[index]! + farBefore, types.counts.get(node.localName)! + far);
}

/** The same for one that is the `at`-th of `count`, and of its own tag the `typeAt`-th of `typeCount`. */
function classesOfPlace(node: NativeNode, at: number, count: number, typeAt = at, typeCount = count): string {
  const { wanted } = wantedPlaces();
  let classes = '';
  for (let i = 0; i < wanted.length; i += 1) {
    const place = wanted[i]!;
    if (place.isEmpty ? isEmpty(node) : place.isOfType ? isAt(place, typeAt, typeCount) : isAt(place, at, count)) {
      classes = classes === '' ? place.className : `${classes} ${place.className}`;
    }
  }
  return classes;
}

/** Whether nothing is in it, `:empty`: what marks a place in the page is nothing. */
export function isEmpty({ childNodes }: NativeNode): boolean {
  return !childNodes.some((child) => (child.nodeType === TEXT ? child.data !== '' : child.outerElement !== undefined || child.localName !== ''));
}

/** Whether the child at `index` of `count` is at `place`. */
function isAt({ isOnly, isFromEnd, every, start }: WantedPlace, index: number, count: number): boolean {
  if (isOnly) {
    return count === 1;
  }
  const offset = (isFromEnd ? count - index : index + 1) - start;
  return every === 0 ? offset === 0 : offset % every === 0 && offset / every >= 0;
}
