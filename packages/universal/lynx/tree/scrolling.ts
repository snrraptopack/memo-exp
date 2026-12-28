/**
 * What scrolls, and how far: `scrollTop`, `scrollTo()`, `scrollIntoView()`, and the place a scroll view opens at.
 *
 * A scroll view is a `<ScrollView>`, a list Lynx draws the rows of (`virtualize`), or an HTML box with `overflow: auto`.
 * Lynx says where it stands in its `scroll` events, and how large it is as it lays it out. Both are kept here, so that
 * the app can read them at once, as on the web.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent } from '@lynx-js/type-element-api';
import { makeAhead, showEndWithin } from '../layout/far-rows';
import { placeRest } from '../layout/first-look';
import { hintsOf } from '../styles/style-notes';
import { afterDrawing } from './after-drawing';
import { ancestorsOf } from './ancestors';
import { callMethod } from './call-method';
import { bind } from './event-delivery';
import { afterFlush, beforeFlush, flushPage, isFlushing, pageChanged } from './flush';
import { listen } from './listeners';
import { mayHaveMoved } from './moves';
import { placeNow } from './measure';
import type { NativeNode } from './native-tree';
import { noteScroll } from './touch-notes';

/**
 * Where a scroll view is, to come back to: how far it has scrolled, and for a list, which row stands at
 * its top. A list only guesses the height of rows it has not drawn, so there the row is what counts.
 */
export interface ScrollPlace {
  readonly top: number;
  /** The first row that shows, and where its top is, counted from the list's own. */
  readonly row?: { readonly index: number; readonly top: number };
}

export interface ScrollOptions {
  readonly top?: number;
  readonly left?: number;
  readonly behavior?: 'auto' | 'instant' | 'smooth';
}

/** What an element that scrolls keeps of that. One that does not has none, until something asks it to scroll. */
export function scrollingOf(node: NativeNode): Scrolling {
  node.scrolling ??= new Scrolling(node);
  return node.scrolling;
}

/** Whether it scrolls, or will: one that was just made is a scroll view with the next flush, and an effect asks before that. */
function isToScroll(node: NativeNode): boolean {
  return node.isScrollable || (node.flow !== undefined && hintsOf(node).scroll !== undefined);
}

/** `scrollHeight`, for the app. */
export function scrollHeightOf(node: NativeNode): number {
  return node.scrolling === undefined && !isToScroll(node) ? 0 : scrollingOf(node).readHeight();
}

/** How wide the edge of a scroll view may be, in pixels. */
const EDGE = 4;

export class Scrolling {
  /** How far it has scrolled, and how large its content is, as its last `scroll` event said or its last layout. */
  top = 0;
  left = 0;
  contentHeight = 0;
  contentWidth = 0;
  /** Its own height, from its last layout. */
  shownHeight = 0;
  /** The first row a list shows, from its last `scroll` event. */
  private topRow: ScrollPlace['row'];
  /** Whether the app has read `scrollHeight` since the content was laid out last (`to`). */
  private gaveHeight = false;
  /** Where the next frame is to show it, and what Lynx was asked for (`drawAt`). */
  private nextPlace: { readonly place: () => number; asked: number } | undefined;

  constructor(private readonly node: NativeNode) {}

  /** Hear of its moves and its sizes. It keeps its position whether or not the app listens for it. */
  follow(): void {
    const { node } = this;
    if (!node.events.has('scroll')) {
      bind(node, 'scroll');
    }
    listen(node.element!, 'layoutchange', (event) => {
      const { height } = (event.detail ?? {}) as { readonly height?: unknown };
      if (typeof height === 'number') {
        this.shownHeight = height;
        this.laidOutAnew();
      }
    }, {});
    // Lynx says how large the content is only as it scrolls. A chat asks for it before, to open at its end.
    const content = node.flow?.inner;
    if (content !== undefined) {
      listen(content, 'layoutchange', (event) => {
        const { width, height } = (event.detail ?? {}) as { readonly width?: unknown; readonly height?: unknown };
        if (typeof width === 'number' && typeof height === 'number') {
          this.contentWidth = width;
          this.contentHeight = height;
          this.gaveHeight = false;
          this.laidOutAnew();
        }
      }, {});
    }
  }

  /**
   * Keep where a `scroll` event says it stands, for the app to read. Gives whether it moved: Lynx also sends
   * one when it did not. A browser sends none then, and an app may close a menu on each.
   */
  keep(event: ElementEvent): boolean {
    const { top, left } = this;
    const detail = (event.detail ?? {}) as Readonly<Record<string, unknown>>;
    // What it does not say is as it was.
    const said = (name: string, before: number) => (typeof detail[name] === 'number' ? detail[name] : before);
    this.top = said('scrollTop', top);
    this.left = said('scrollLeft', left);
    this.contentHeight = said('scrollHeight', this.contentHeight);
    this.contentWidth = said('scrollWidth', this.contentWidth);
    this.topRow = topRowOf(event);

    const moved = this.top !== top || this.left !== left;
    noteScroll(moved);
    if (moved) {
      mayHaveMoved();
    }
    return moved;
  }

  /** How far it is scrolled on the screen. Its `scroll` event tells of that a little later (`top`). */
  get drawnTop(): number {
    const content = this.node.flow?.inner;
    const [around, inside] = [this.node.element, content].map((element) => (element === undefined ? undefined : placeNow(element)));
    const drawn = around === undefined || inside === undefined ? this.top : around.top - inside.top;
    // The content of one with an edge begins below that.
    return Math.abs(drawn - this.top) <= EDGE ? this.top : drawn;
  }

  /** The height of its content, for the app. */
  readHeight(): number {
    this.gaveHeight = isToScroll(this.node);
    return this.contentHeight || this.node.list?.estimatedHeight || 0;
  }

  /**
   * Scroll, as on the web: `list.scrollTo({ top: 0, behavior: 'smooth' })`. Lynx
   * keeps a distance past the end within the content, so a large one goes to the last line. One that
   * is `horizontal` takes `left`.
   */
  to(options: ScrollOptions): void {
    const { node } = this;
    const isAcross = node.hasAttribute('horizontal') || node.flow?.scrolls === 'x';
    const offset = isAcross ? options.left : options.top;
    if (offset === undefined) {
      return;
    }

    const smooth = options.behavior === 'smooth';
    if (node.list !== undefined) {
      this.listTo(offset, smooth);
    } else if (isAcross) {
      callMethod(node, 'scrollTo', { offset: Math.max(0, offset), smooth });
    } else {
      this.down(offset, smooth);
    }
  }

  private listTo(offset: number, smooth: boolean): void {
    const list = this.node.list!;
    const top = Math.max(0, offset);
    // Scrolling to or past the end (e.g. `el.scrollTop = el.scrollHeight` in a chat) jumps
    // directly to the last row so Lynx does not lay out every earlier row from 0.
    const height = this.readHeight();
    if (list.count > 0 && (top >= 1e5 || (height > 0 && top >= height - this.shownHeight))) {
      if (!list.hasFlushed) {
        list.startAt(list.count - 1);
      }
      callMethod(this.node, 'scrollToPosition', () => ({ position: Math.max(0, list.count - 1), alignTo: 'bottom', smooth }));
      return;
    }
    // A list goes to a row: so far past the top of the first.
    callMethod(this.node, 'scrollToPosition', { position: 0, offset: -top, smooth });
  }

  private down(offset: number, smooth: boolean): void {
    /** How far down it goes at most, as far as is known now. */
    const last = () => (this.contentHeight > 0 && this.shownHeight > 0 ? Math.max(0, this.contentHeight - this.shownHeight) : undefined);
    // An app that has read the height, and asks for the last line it knows of or further, wants the end. By the time Lynx
    // is asked, that may be further down: what was added since is laid out, and the rest of a long list has come in. One
    // that read it before the first layout got 0.
    const limit = last();
    const toEnd = this.gaveHeight && (limit === undefined ? offset === 0 : offset > 0 && offset >= limit);
    const place = () => {
      const furthest = last();
      // Of a `<ScrollView>` only its `scroll` events say how tall it is. Lynx itself keeps it from going too far.
      const end = this.node.flow?.inner === undefined ? Math.max(offset, furthest ?? 0) : furthest ?? 0;
      return Math.max(0, toEnd ? end : Math.min(offset, furthest ?? offset));
    };
    if (!smooth && toEnd) {
      showEndWithin(this.node);
    }
    if (!smooth && this.gaveHeight) {
      this.drawAt(place);
    }
    callMethod(this.node, 'scrollTo', () => {
      if (!smooth) {
        makeAhead(() => place() - this.drawnTop, this.node);
      }
      return { offset: place(), smooth };
    });
  }

  // ---- The place it is drawn at ----------------------------------------------------------------

  /**
   * Have the next frame drawn at this place already. In a browser a layout is never seen before the code that corrects it
   * has run: a chat opens at its last message, and stays there as a photo gets its height (`requestAnimationFrame`,
   * `ResizeObserver`). Lynx's `scrollTo` comes too late for that. It goes by what is on the screen, so there it can only
   * follow the drawing, and the chat was seen at its top first, and then jumping with each photo. The place a scroll view
   * opens at is another matter: Lynx looks at it as it draws, and goes there once the content reaches that far.
   *
   * There may be more layouts before that frame, and each may leave less room to scroll, or more. So the place is worked
   * out again after each (`laidOutAnew`), as a browser keeps a scroller within its content. Lynx never goes to one past
   * the end. It takes whole pixels there, and `scrollTo`, which follows, does the rest of the last one.
   */
  private drawAt(place: () => number): void {
    const next = { place, asked: 0 };
    this.nextPlace = next;
    if (__AUWLA_HTML__) {
      beforeFlush(placeRest);
    }
    afterFlush(() => {
      this.askForNextPlace();
      // A place that could not be reached must not wait for the content to grow. Lynx may run a frame's callback in the
      // frame that asks for it, before it draws. A timer that is set there comes after the drawing.
      afterDrawing(this, () => setTimeout(() => {
        if (this.nextPlace !== next || isDestroyed()) {
          return;
        }
        this.nextPlace = undefined;
        if (this.node.isConnected) {
          this.openAt(0);
          pageChanged();
        }
      }, 0));
    });
  }

  private askForNextPlace(): void {
    const next = this.nextPlace;
    if (next === undefined || this.node.element === undefined || !this.node.isConnected) {
      return;
    }
    const top = Math.max(0, Math.floor(next.place()));
    if (top !== next.asked) {
      next.asked = top;
      makeAhead(() => top - this.drawnTop, this.node);
      this.openAt(top);
      flushPage();
    }
  }

  /** It, or what is in it, has another size. */
  private laidOutAnew(): void {
    if (this.nextPlace === undefined) {
      return;
    }
    if (isFlushing()) {
      afterFlush(() => this.askForNextPlace());
    } else {
      this.askForNextPlace();
    }
  }

  // ---- Coming back to where it was (`scroll-memory.ts`) ------------------------------------------

  get place(): ScrollPlace {
    return { top: this.top, ...(this.topRow === undefined ? {} : { row: this.topRow }) };
  }

  /**
   * Show a list, which has not been on the screen yet, at `place`. False for a scroll view that is no
   * list, or a place that names no row.
   */
  openListAt({ row }: ScrollPlace): boolean {
    if (this.node.list === undefined || row === undefined) {
      return false;
    }
    this.node.list.startAt(row.index);
    // That puts the row at the very top. It stood a little higher.
    callMethod(this.node, 'scrollToPosition', { position: row.index, offset: row.top, smooth: false });
    return true;
  }

  /** Show it, which has not been on the screen yet, `top` pixels down. 0 takes it back. */
  openAt(top: number): void {
    __SetAttribute(this.node.element!, 'initial-scroll-offset', Math.round(top));
  }
}

/** The first row a list's `scroll` event says shows, if it says any. */
function topRowOf(event: ElementEvent): ScrollPlace['row'] {
  const { attachedCells } = (event.detail ?? {}) as { readonly attachedCells?: readonly { readonly position?: number; readonly top?: number }[] };
  let first: ScrollPlace['row'];
  for (const { position, top } of attachedCells ?? []) {
    if (typeof position === 'number' && typeof top === 'number' && (first === undefined || position < first.index)) {
      first = { index: position, top };
    }
  }
  return first;
}

/** What `scrollIntoView()` takes. `true` is the start, and `false` the end. */
export type IntoViewOptions = boolean | { readonly behavior?: string; readonly block?: string; readonly inline?: string };

/** Scroll what `node` is in until it shows, as on the web. */
export function scrollIntoView(node: NativeNode, options: IntoViewOptions): void {
  const { behavior = 'auto', block = 'start', inline = 'nearest' } = typeof options === 'object'
    ? options
    : { block: options ? 'start' : 'end' };

  // In a list the row may not be made yet, so the list itself goes to it.
  const path = ancestorsOf(node);
  const at = path.findIndex(({ list }) => list !== undefined);
  if (at > 0) {
    const [row, scroller] = [path[at - 1]!, path[at]!];
    const alignTo = { center: 'middle', end: 'bottom' }[block] ?? 'top';
    // The rows are counted once the list knows them all.
    callMethod(scroller, 'scrollToPosition', () => ({ position: scroller.list!.indexOf(row), alignTo, smooth: behavior === 'smooth' }));
    return;
  }
  callMethod(node, 'scrollIntoView', { scrollIntoViewOptions: { behavior, block, inline } });
}
