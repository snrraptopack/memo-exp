/**
 * The rows of a long list that nobody sees yet: they are not made until the reader comes near them.
 *
 * A row costs a phone a few milliseconds, most of it before Lynx has even drawn it, so a list of two thousand kept the
 * page away for ten seconds. Now a list makes about a screenful, and the page is there. An empty box stands where the
 * other rows will be, as tall as they are going to be about, so the page is as long as it is with all of them:
 *
 *     <ul>{items.map((item) => <li>…</li>)}</ul>     →     row, row, … row, [the room of 1,980 rows]
 *
 * As the reader scrolls, the rows ahead are made a few in each frame. One that jumps far down gets the rows there, with a
 * box before them and one after. The app writes an ordinary list in an ordinary box that scrolls, and says nothing of this.
 *
 * What the reader looks at stays where it is. The box after the rows may turn out too tall or too short, as nobody sees
 * what moves. A box before them gives up exactly as much as the rows that come take, and where it has nothing left to
 * give, the page is scrolled by the rest.
 *
 * - **A new list has two rows until the page is about to be drawn**, and its first screenful then (`firstLook`). A chat goes to its
 *   end in the first `requestAnimationFrame`, and the rows of its start would be made and laid out for nobody.
 * - **Which rows a list has** is the runtime's: `packages/runtime/src/list-window.ts` asks here.
 * - **Rows that were made stay**, but for a far jump in a list of rows without state: those are quick to make again.
 * - **Who asks for all of it gets all of it**: `querySelectorAll`, `children`, what a form sends (`wholeWithin`).
 * - **Where a box cannot stand for rows**, as in a line of words or a row that goes on to the right, the rest is made
 *   right after the first look.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import {
  commit, getActiveApplicationRuntime, installListWindows, runWithApplicationRuntime, staysToLeave, type ApplicationRuntime, type ListWindow, type RowGap,
} from '@auwla/runtime/client';
import { whenStill } from '../pages/still';
import { afterDrawing } from '../tree/after-drawing';
import { nativePage } from '../tree/attached-page';
import { afterFlush, beforeFlush, flushPage, pageChanged } from '../tree/flush';
import { placeNow, type Place } from '../tree/measure';
import { offMoves, onMoves } from '../tree/moves';
import type { NativeNode } from '../tree/native-tree';
import { scrollingOf } from '../tree/scrolling';
import { appFramesDone } from '../web-platform/frames';
import { pageScrollTop, scrollPageTo } from './page-scroll';
import { scrollerOf, seenIn, type Seen } from './seen';

/** A node as the runtime knows it: here it is a `NativeNode`. */
type PageNode = NonNullable<RowGap['before']>;

const ELEMENT = 1;
const TEXT = 3;

/** A list with no more items than this has all its rows at once. */
const SHORT = 12;

/** How many texts the first rows have together, of all the lists that come at once: about what a phone's screen shows. */
const SCREENFUL = 60;

/** How many rows a new list has until the page is about to be drawn: enough to know how much one of them holds. */
const TO_BEGIN = 2;

/** How many rows a list has at least that opens at its end, where those it began with are tall. */
const AT_END = 8;

/** How many items may come to an end or a start that has its rows, and have theirs at once. */
const FEW_NEW = 12;

/** How many windows of rows are kept ready below what is seen, and above it. */
const READY = 1.5;

/** How long making rows may take in one frame, in milliseconds: initial look, ahead of the reader, and where they see the empty box. */
const FIRST_LOOK_MS = 180;
const AHEAD = 8;
const IN_SIGHT = 40;

/** How many times it goes on at once while the reader still sees an empty box. */
const ROUNDS = 4;

/** How many rows are made on the way to where the reader is. Farther than that, only those there are. */
const ON_THE_WAY = 40;

/** How long after the first look the rest comes, where no box can stand for it, in milliseconds. */
const REST_AFTER = 32;

/** How tall a row is until one has been measured, and how many milliseconds it takes until one has been made. */
const ROW_HEIGHT = 64;
const ROW_TIME = 4;

/** In how many frames a list looks for its boxes that Lynx has not laid out yet. */
const TRIES = 30;

/** The room of some rows that are not made. It stands before the row, or the end of the list, that has it (`NativeNode.gap`). */
export interface FarGap {
  readonly element: ElementRef;
  from: number;
  /** How many rows it stands for. */
  count: number;
  height: number;
}

/** What a row may hold that is lost when it is made again: what was typed, opened, played, drawn or scrolled. */
const WITH_STATE: ReadonlySet<string> = new Set(['input', 'textarea', 'select', 'details', 'video', 'audio', 'canvas', 'webview', 'iframe']);

/** The lists on this page that have rows still to make. */
const partial = new Set<FarRows>();

/** How many texts there is room for still, among the lists that come together. */
let room = SCREENFUL;

export class FarRows implements ListWindow {
  from = 0;
  to = 0;
  private count = 0;
  private first: NativeNode | null = null;
  private gaps: readonly FarGap[] = [];
  /** Those that have one: the first nodes of rows, and the text that ends the list. */
  private holders: readonly NativeNode[] = [];
  /** Whether the list had no rows as the pass began, how many it has made since, and when the mount started. */
  private isNew = false;
  private made = 0;
  private mountStarted = 0;
  /** Whether a pass is going on, or rows are being made. */
  private isBusy = false;
  /** Whether `look` is at work: what it flushes has it called again. */
  private isLooking = false;
  private hasEnded = false;
  /** Goes up with each pass. */
  private passes = 0;
  private triesLeft = TRIES;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether it has only the rows it began with, how much those hold, and whether the frames have come that the app asked for by then. */
  private awaitsFirst = false;
  private weight = 0;
  private framesDone: (() => boolean) | undefined;

  /** How many rows the first look had, how tall one is, how many stand beside one another, and how long one takes. */
  private atFirst = FEW_NEW;
  private rowHeight = ROW_HEIGHT;
  private isMeasured = false;
  private columns = 1;
  private rowTime = ROW_TIME;

  constructor(
    private readonly place: NativeNode,
    private readonly more: () => void,
    private readonly keepsRows: boolean,
    private readonly runtime: ApplicationRuntime,
  ) {}

  // ---- What the list asks ------------------------------------------------------------------------

  fit(count: number, at: number | null): void {
    this.isBusy = true;
    const had = this.to - this.from;
    const hadEnd = this.to === this.count;
    this.count = count;
    this.made = 0;
    this.weight = 0;
    this.mountStarted = Date.now();
    this.isNew = at === null || had === 0;
    if (at === null || had === 0) {
      this.from = 0;
      this.to = count;
      return;
    }
    if (at < 0) {
      // Other items altogether, as after a search. A row where somebody writes stays all the same.
      this.from = 0;
      this.to = Math.min(count, count <= SHORT || this.holdsState() ? Math.max(had, SHORT) : Math.min(had, Math.max(this.atFirst, FEW_NEW)));
      return;
    }
    this.from = Math.min(this.from === 0 && at <= FEW_NEW ? 0 : at, count);
    this.to = Math.min(count, at + had + (hadEnd ? FEW_NEW : 0));
    if (count <= SHORT) {
      this.from = 0;
      this.to = count;
    }
  }

  enough(node: PageNode): boolean {
    if (!this.isNew) {
      return false;
    }
    this.made += 1;
    const row = node as unknown as NativeNode;
    const parent = this.place.parentNode;
    if (row.nodeType !== ELEMENT || (row.flow === undefined && row.localName !== 'img') || (parent?.nodeType === ELEMENT && parent.flow === undefined)) {
      // The choices of a `<select>`, the shapes of a drawing: whoever holds them needs all of them.
      return false;
    }
    // One without texts, such as a picture, or a rich multi-element card/message takes room as well.
    this.weight += rowWeight(row);
    if (this.made < TO_BEGIN || this.count <= SHORT) {
      return false;
    }
    this.to = Math.min(this.count, this.made);
    this.awaitsFirst = this.to < this.count;
    return true;
  }

  shown(first: PageNode | null, gaps: readonly RowGap[]): void {
    if (this.made > 0 && this.mountStarted > 0) {
      const elapsed = Date.now() - this.mountStarted;
      if (elapsed > 0) {
        this.rowTime = Math.max(0.25, elapsed / this.made);
      }
      this.mountStarted = 0;
    }
    if (this.awaitsFirst && this.isNew) {
      this.atFirst = this.screenful();
      this.framesDone = undefined;
      beforeFlush(() => this.firstLook());
    }
    this.isBusy = false;
    this.isNew = false;
    this.passes += 1;
    this.triesLeft = TRIES;
    this.first = first as unknown as NativeNode | null;
    const holders = gaps.map(({ before }) => (before as unknown as NativeNode | null) ?? this.place);
    let changed = false;
    for (const holder of this.holders) {
      if (!holders.includes(holder)) {
        holder.gap = undefined;
        changed = true;
      }
    }
    this.gaps = gaps.map(({ from, count }, index) => {
      const holder = holders[index]!;
      const known = holder.gap;
      const perRow = known === undefined ? this.rowHeight : known.height / known.count;
      // A row may begin with a mark of the runtime's, and only an element knows its page.
      const gap = known ?? { element: __CreateView(this.first!.pageId ?? nativePage().pageId), from, count, height: 0 };
      changed ||= known === undefined || known.count !== count || known.from !== from;
      holder.gap = gap;
      gap.from = from;
      gap.count = count;
      setHeight(gap, count * perRow);
      return gap;
    });
    this.holders = holders;
    if (changed) {
      this.place.parentNode?.flow?.update(null);
    }
    if (this.gaps.length === 0) {
      this.awaitsFirst = false;
      leavePartial(this);
      return;
    }
    if (partial.size === 0) {
      onMoves(lookSoon);
    }
    partial.add(this);
    if (changed) {
      // Before the page is drawn, in case the first rows do not fill it.
      afterFlush(() => this.look());
      lookSoon();
    }
  }

  end(): void {
    this.hasEnded = true;
    clearTimeout(this.restTimer);
    for (const holder of this.holders) {
      holder.gap = undefined;
    }
    this.holders = [];
    this.gaps = [];
    this.place.parentNode?.flow?.update(null);
    leavePartial(this);
  }

  // ---- Making more of them -----------------------------------------------------------------------

  /** Whether this list is in `node`, or straight in it. */
  isIn(node: NativeNode, straight: boolean): boolean {
    return straight ? this.place.parentNode === node : node.contains(this.place);
  }

  /** How many rows show about a screenful, by what those hold that it began with, and by the time there is. */
  private screenful(): number {
    if (room === SCREENFUL) {
      afterFlush(() => {
        room = SCREENFUL;
      });
    }
    const perRow = this.weight / Math.max(1, this.made);
    const rows = Math.max(TO_BEGIN, Math.min(this.count, Math.ceil(room / perRow), Math.floor(FIRST_LOOK_MS / this.rowTime)));
    room = Math.max(0, room - rows * perRow);
    return rows;
  }

  /**
   * The page is about to be drawn: run its effects, and make the first screenful. Where the app has asked for a frame, that
   * comes before the drawing as well, and may send the list to its end. So it is waited for (`showEnd`).
   */
  private firstLook(): void {
    if (!this.awaitsFirst || this.hasEnded || isDestroyed()) {
      return;
    }
    if (this.framesDone === undefined) {
      runWithApplicationRuntime(this.runtime, commit);
      this.framesDone = appFramesDone();
      if (!this.awaitsFirst) {
        // One of them has sent the list to its end already, or asked for all of it.
        return;
      }
    }
    if (!this.framesDone()) {
      afterFlush(() => beforeFlush(() => this.firstLook()));
      return;
    }
    this.awaitsFirst = false;
    this.make(this.from, Math.min(this.count, Math.max(this.to, this.from + this.atFirst)));
    runWithApplicationRuntime(this.runtime, commit);
  }

  /** Make all that is missing, for one that asks for it. */
  makeWhole(): void {
    this.awaitsFirst = false;
    if (!this.isBusy && !this.hasEnded && this.gaps.length > 0) {
      this.make(0, this.count);
    }
  }

  /** The list opens at its end: have the rows there, before it is drawn anywhere else. Not one that is on the page (`look`). */
  showEnd(): void {
    if (this.isBusy || this.hasEnded || this.isMeasured || this.to === this.count || this.gaps.length === 0) {
      return;
    }
    this.awaitsFirst = false;
    this.goTo(this.count - this.fitting(), this.count);
  }

  /**
   * How many rows show about a screenful, by how tall those are that Lynx has laid out, with a quarter more: others may be less
   * tall. Never more than the first look has by what they hold, and where that turns out too few, the next frame has the rest.
   */
  private fitting(): number {
    const most = Math.max(this.atFirst, FEW_NEW);
    const seen = this.seen(0);
    const places = this.rowsMade().map((row) => placeNow(row.outerElement!));
    const [top, bottom] = [places[0], places.at(-1)];
    if (seen === undefined || top === undefined || bottom === undefined || bottom.top + bottom.height <= top.top) {
      return most;
    }
    const perRow = (bottom.top + bottom.height - top.top) / places.length;
    return Math.min(most, Math.max(AT_END, Math.ceil(((seen.bottom - seen.top) / perRow) * 1.25)));
  }

  /** Have the rows from `from` up to `to`, beside those there are. In a far place, a list of rows without state has only them. */
  private goTo(from: number, to: number): void {
    const { columns, count } = this;
    from = Math.max(0, from - (from % columns));
    to = Math.min(count, Math.ceil(to / columns) * columns);
    const isApart = from > this.to || to < this.from;
    if (isApart && (this.keepsRows || !this.holdsState())) {
      this.make(from, to);
    } else {
      this.make(Math.min(from, this.from), Math.max(to, this.to));
    }
  }

  private make(from: number, to: number): void {
    this.from = from;
    this.to = to;
    runWithApplicationRuntime(this.runtime, this.more);
    pageChanged();
  }

  /**
   * See whether the reader has come near rows that are not made, and make those. Only from outside an update. `ahead`: the
   * list is about to be scrolled down by so much, so that what will be seen then is made now.
   */
  look(ahead = 0): void {
    if (this.isBusy || this.isLooking || this.hasEnded || this.gaps.length === 0 || (this.awaitsFirst && ahead === 0) || !this.place.isConnected) {
      return;
    }
    if (ahead === 0 && this.scroller()?.scrolling?.isSentElsewhere === true) {
      // Nobody will see the place where it still is. The rows of the other are asked for by themselves (`makeAhead`).
      lookSoon();
      return;
    }
    this.isLooking = true;
    try {
      const started = Date.now();
      // Rows may turn out less tall than was thought, and leave some of the room there open: once more, for what is seen.
      for (let round = 0; round < ROUNDS && this.lookAround(ahead, round > 0); round += 1) {
        if (ahead === 0 && Date.now() - started > IN_SIGHT) {
          break;
        }
      }
    } finally {
      this.isLooking = false;
    }
  }

  /** Whether it made rows that are seen at once. `isAgain`: it is about those alone. */
  private lookAround(ahead: number, isAgain: boolean): boolean {
    const { passes } = this;
    runWithApplicationRuntime(this.runtime, commit);
    if (this.passes !== passes) {
      // It has others now, which are still to be laid out.
      lookSoon();
      return false;
    }
    if (this.place.parentNode!.flow?.holdsGaps !== true) {
      this.makeRestSoon();
      return false;
    }
    const seen = this.seen(ahead);
    if (seen === undefined) {
      return false;
    }
    const near = this.gaps
      .map((gap) => ({ gap, at: placeNow(gap.element) }))
      .filter((one): one is { gap: FarGap; at: Place } => one.at !== undefined && one.at.height > 0);
    if (near.length === 0) {
      // Not laid out yet, or not shown at all.
      if (this.triesLeft > 0) {
        this.triesLeft -= 1;
        lookSoon();
      }
      return false;
    }
    this.awaitsFirst = false;
    if (!this.isMeasured) {
      this.measure();
      for (const { gap, at } of near) {
        if (this.isMeasured && at.top >= seen.top) {
          setHeight(gap, gap.count * this.rowHeight);
        }
      }
      if (this.isMeasured) {
        flushPage();
        return this.lookAround(ahead, isAgain);
      }
    }
    const ready = (seen.bottom - seen.top) * READY;
    const reached = near.filter(({ at }) => at.top < seen.bottom + ready && at.top + at.height > seen.top - ready);
    const inSight = reached.find(({ at }) => at.top < seen.bottom && at.top + at.height > seen.top);
    const next = inSight ?? (isAgain ? undefined : reached[0]);
    if (next !== undefined) {
      this.fill(next.gap, next.at, seen, ready, next === inSight, ahead !== 0);
    }
    return inSight !== undefined;
  }

  /**
   * Make rows of `gap`, which is `at` this place: those next to the reader first, and as many as there is time for. With
   * `all`, at least every one that is seen.
   */
  private fill(gap: FarGap, at: Place, seen: Seen, ready: number, isInSight: boolean, all: boolean): void {
    const { from, count } = gap;
    const end = from + count;
    const holder = this.holders[this.gaps.indexOf(gap)]!;
    const perRow = at.height / count;
    /** The row at this height of the window. */
    const rowAt = (height: number) => Math.min(end, Math.max(from, from + (height - at.top) / perRow));
    const [firstSeen, lastSeen] = [Math.floor(rowAt(seen.top)), Math.ceil(rowAt(seen.bottom))];
    const time = Math.max(1, Math.floor((isInSight ? IN_SIGHT : AHEAD) / this.rowTime));
    const onTheWay = ON_THE_WAY + ready / perRow;

    let anchor: Anchor | undefined;
    let first: number;
    let last: number;
    if (at.top >= seen.top || (firstSeen - from <= onTheWay && at.top + at.height > seen.bottom)) {
      // It begins where the reader is, or a little before: go on from the rows before it.
      first = from;
      last = Math.min(Math.ceil(rowAt(seen.bottom + ready)), Math.max(from + time, all ? lastSeen : isInSight ? firstSeen + 1 : 0));
    } else if (end - lastSeen <= onTheWay) {
      // It ends there: what comes after it stays where it is.
      last = end;
      first = Math.max(Math.floor(rowAt(seen.top - ready)), Math.min(end - time, all ? firstSeen : end));
      const next = this.rowAt(holder);
      const after = next === undefined ? undefined : placeNow(next.outerElement!);
      anchor = after === undefined ? { edge: 'bottom', at: at.top + at.height } : { node: next!, edge: 'top', at: after.top };
    } else {
      first = firstSeen;
      last = lastSeen;
      anchor = { edge: 'top', at: at.top + (first - from) * perRow };
    }

    // The room of those before the new ones stays as it was worked out, so that they come where the reader is.
    this.rowHeight = perRow;
    const had = this.madeCount();
    const started = Date.now();
    // Another gap may have been next to the rows there are, and this one is not.
    this.goTo(first, Math.max(last, first + 1));
    runWithApplicationRuntime(this.runtime, commit);
    flushPage();
    this.rowTime = Math.max(0.25, (this.rowTime + (Date.now() - started) / Math.max(1, this.madeCount() - had)) / 2);
    if (this.hasEnded) {
      return;
    }
    if (anchor !== undefined) {
      this.keepPlace(anchor);
    }
    this.measure();
  }

  private madeCount(): number {
    return this.count - this.gaps.reduce((sum, { count }) => sum + count, 0);
  }

  /** What the reader looked at stands where it stood. */
  private keepPlace({ node, edge, at }: Anchor): void {
    const row = node ?? (edge === 'bottom' ? this.lastRow() : this.first === null ? undefined : this.rowAt(this.first));
    const element = row?.outerElement;
    const now = element === undefined ? undefined : placeNow(element);
    if (now === undefined) {
      return;
    }
    const off = (edge === 'top' ? now.top : now.top + now.height) - at;
    if (Math.abs(off) < 0.5) {
      return;
    }
    const nodes = this.place.parentNode!.childNodes;
    const above = nodes.slice(0, nodes.indexOf(row!) + 1).findLast((one) => one.gap !== undefined && this.holders.includes(one))?.gap;
    if (above !== undefined && above.height - off >= 1) {
      setHeight(above, above.height - off);
      flushPage();
      return;
    }
    const scroller = this.scroller();
    if (scroller === undefined) {
      scrollPageTo(pageScrollTop() + off);
    } else {
      scrollingOf(scroller).to({ top: scrollingOf(scroller).drawnTop + off });
    }
    flushPage();
  }

  /** The first row at `node` or after it. A row may begin with an anchor of the runtime's, which has no element. */
  private rowAt(node: NativeNode): NativeNode | undefined {
    const nodes = this.place.parentNode!.childNodes;
    for (let index = nodes.indexOf(node); index !== -1 && index < nodes.length && nodes[index] !== this.place; index += 1) {
      if (nodes[index]!.outerElement !== undefined) {
        return nodes[index];
      }
    }
    return undefined;
  }

  private lastRow(): NativeNode | null {
    return this.place.parentNode!.childNodes.slice(0, this.place.parentNode!.childNodes.indexOf(this.place)).findLast(({ outerElement }) => outerElement !== undefined) ?? null;
  }

  // ---- What it goes by ---------------------------------------------------------------------------

  /** The elements of the rows from the first on, up to the next box. */
  private rowsMade(): NativeNode[] {
    const nodes = this.place.parentNode!.childNodes;
    const start = this.first === null ? -1 : nodes.indexOf(this.first);
    if (start === -1) {
      return [];
    }
    let end = start + 1;
    while (nodes[end] !== undefined && nodes[end] !== this.place && nodes[end]!.gap === undefined) {
      end += 1;
    }
    return nodes.slice(start, end).filter((node) => node.nodeType === ELEMENT && node.outerElement !== undefined);
  }

  /** How tall a row is, by the rows of the window, and in a grid, how many stand beside one another. */
  private measure(): void {
    const rows = this.rowsMade();
    const top = rows.length === 0 ? undefined : placeNow(rows[0]!.outerElement!);
    const bottom = rows.length === 0 ? undefined : placeNow(rows.at(-1)!.outerElement!);
    if (top === undefined || bottom === undefined || bottom.top + bottom.height <= top.top) {
      return;
    }
    if (!this.isMeasured && this.place.parentNode!.flow!.hasColumns) {
      while (this.columns < rows.length && placeNow(rows[this.columns]!.outerElement!)?.top === top.top) {
        this.columns += 1;
      }
    }
    // The last of them may stand alone in its row of a grid.
    const lines = Math.ceil(rows.length / this.columns);
    this.rowHeight = (bottom.top + bottom.height - top.top) / lines / this.columns;
    this.isMeasured = true;
  }

  /** What scrolls it, unless that is the page. */
  private scroller(): NativeNode | undefined {
    return scrollerOf(this.place.parentNode!);
  }

  /** The part of the window where it can be seen. Undefined where there is none. */
  private seen(ahead: number): Seen | undefined {
    const seen = seenIn(this.scroller());
    return seen === undefined ? undefined : { top: seen.top + ahead, bottom: seen.bottom + ahead };
  }

  /** Whether one of the rows holds what would be lost if it were made again, or would be seen leaving (`leave`). */
  private holdsState(): boolean {
    const holds = (node: NativeNode): boolean => (
      WITH_STATE.has(node.localName) || node.typing !== undefined || staysToLeave(node as unknown as PageNode) || node.flow?.scrolls !== undefined || node.childNodes.some(holds)
    );
    return !this.keepsRows && (this.place.parentNode?.childNodes.some(holds) ?? false);
  }

  /** No box can stand for the rest here: make it once the first look is on the screen. */
  private makeRestSoon(): void {
    this.restTimer ??= setTimeout(() => whenStill(() => {
      this.restTimer = undefined;
      if (!isDestroyed() && !this.hasEnded) {
        this.makeWhole();
        flushPage();
      }
    }), REST_AFTER);
  }
}

/** An edge of a row that is to be `at` this height of the window. Without a `node`, of the first or the last row there is. */
interface Anchor {
  readonly node?: NativeNode;
  readonly edge: 'top' | 'bottom';
  readonly at: number;
}

function setHeight(gap: FarGap, height: number): void {
  const shown = Math.max(1, Math.round(height * 100) / 100);
  if (shown !== gap.height) {
    gap.height = shown;
    __SetInlineStyles(gap.element, `width: 100%; height: ${shown}px; flex: none; margin: 0px; grid-column: 1 / -1;`);
    pageChanged();
  }
}

/**
 * How much of a first screenful `node` fills: at least 1, its non-empty text nodes, or
 * a fraction of its element count so rich cards/messages (many elements, few texts) don't
 * mount several screens' worth of rows in the first synchronous frame.
 */
function rowWeight(node: NativeNode): number {
  let words = 0;
  let elements = 0;
  const count = (cur: NativeNode): void => {
    if (cur.nodeType === TEXT) {
      if (cur.data !== '') {
        words += 1;
      }
      return;
    }
    if (cur.nodeType === ELEMENT) {
      elements += 1;
    }
    const kids = cur.childNodes;
    for (let i = 0; i < kids.length; i++) {
      count(kids[i]!);
    }
  };
  count(node);
  return Math.max(1, words, Math.ceil(elements / 3));
}

function leavePartial(list: FarRows): void {
  if (partial.delete(list) && partial.size === 0) {
    offMoves(lookSoon);
  }
}

/** Before the next frame is drawn. */
function lookSoon(): void {
  afterDrawing(lookSoon, () => whenStill(lookAtAll));
}

function lookAtAll(): void {
  for (const list of [...partial]) {
    if (isDestroyed()) {
      return;
    }
    list.look();
  }
}

/**
 * Have every row of the lists in `node`, for one that asks what is in it. `straight`: only of those whose rows are its own
 * children. An app without a long list pays for the look at an empty set.
 */
export function wholeWithin(node: NativeNode, straight = false): void {
  if (partial.size > 0) {
    for (const list of [...partial]) {
      if (list.isIn(node, straight)) {
        list.makeWhole();
      }
    }
  }
}

/** Whether a list in `node` has rows still to make. */
export function hasFarRows(node: NativeNode): boolean {
  return partial.size > 0 && [...partial].some((list) => list.isIn(node, false));
}

/** `scroller` opens at its end: the lists in it have their last rows. */
export function showEndWithin(scroller: NativeNode): void {
  for (const list of [...partial]) {
    if (list.isIn(scroller, false)) {
      list.showEnd();
    }
  }
}

/**
 * `scroller`, or the page, is scrolled down by so much right after this: the rows there are made, so no empty box is seen.
 * `ahead` asks Lynx where things are, so it is worked out only for a list that needs it.
 */
export function makeAhead(ahead: () => number, scroller?: NativeNode): void {
  const lists = [...partial].filter((list) => scroller === undefined || list.isIn(scroller, false));
  const by = lists.length === 0 ? 0 : ahead();
  if (Math.abs(by) >= 1) {
    lists.forEach((list) => list.look(by));
  }
}

installListWindows((place, more, keepsRows) => new FarRows(place as unknown as NativeNode, more, keepsRows, getActiveApplicationRuntime()!));
