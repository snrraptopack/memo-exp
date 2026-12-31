/**
 * What scrolls, and how far: `scrollTop`, `scrollTo()`, `scrollIntoView()`, and the place a scroll view opens at.
 *
 * A scroll view is a box with `overflow: auto`. Lynx says where it stands in its `scroll` events, and how large it is as
 * it lays it out. Both are kept here, so that the app can read them at once, as on the web.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent } from '@lynx-js/type-element-api';
import { makeAhead, showEndWithin } from '../layout/far-rows';
import { placeRest } from '../layout/first-look';
import { pageScrollHeight } from '../layout/page-scroll';
import { hintsOf } from '../styles/style-notes';
import { afterDrawing } from './after-drawing';
import { callMethod } from './call-method';
import { Destination } from './destination';
import { bind } from './event-delivery';
import { afterFlush, beforeFlush, flushPage, isFlushing, pageChanged } from './flush';
import { listen } from './listeners';
import { mayHaveMoved } from './moves';
import { placeNow, scrolledNow } from './measure';
import type { NativeNode } from './native-tree';
import { noteScroll } from './touch-notes';

export interface ScrollOptions {
  readonly top?: number;
  readonly left?: number;
  readonly behavior?: 'auto' | 'instant' | 'smooth';
}

/** What `scrollTo` and `scrollBy` are given: `(0, 100)`, or `({ top: 100 })`. Without anything they do nothing. */
export function scrollOptions(across: number | ScrollOptions | undefined, down: number | undefined): ScrollOptions {
  return typeof across === 'object' || across === undefined ? across ?? {} : { left: across, top: down ?? 0 };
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

/** `scrollHeight`, for the app. That of the page itself is `document.body`'s. */
export function scrollHeightOf(node: NativeNode): number {
  if (node.isPage) {
    return pageScrollHeight();
  }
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
  /** Whether the app has read `scrollHeight` since the content was laid out last (`to`). */
  private gaveHeight = false;
  /** Where the next frame is to show it, and what Lynx was asked for (`drawAt`). */
  private nextPlace: { readonly place: () => number; asked: number } | undefined;
  /** Where the app has sent it, until Lynx is there. */
  readonly destination: Destination;

  constructor(private readonly node: NativeNode) {
    const told = () => (this.isAcross ? this.left : this.top);
    this.destination = new Destination(() => {
      const now = scrolledNow(node.element!);
      return (this.isAcross ? now?.scrollX : now?.scrollY) ?? told();
    }, told);
  }

  /** Whether it scrolls across. Its styles say so before it is made. */
  get isAcross(): boolean {
    return (this.node.flow?.scrolls ?? hintsOf(this.node).scroll) === 'x';
  }

  /** How far it is scrolled, for the app: where it has just sent it, though Lynx is not there yet. */
  readPlace(side: 'top' | 'left'): number {
    return (this.isAcross === (side === 'left') ? this.destination.at : undefined) ?? this[side];
  }

  /** Whether the next frame shows it somewhere else than Lynx has it now (`drawAt`). */
  get isSentElsewhere(): boolean {
    return this.nextPlace !== undefined;
  }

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
          node.snapping?.contentLaidOut();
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
    this.destination.heard(this.isAcross ? this.left : this.top);

    const moved = this.top !== top || this.left !== left;
    noteScroll(moved);
    if (moved) {
      mayHaveMoved();
      const { snapping } = this.node;
      snapping?.moved(snapping.axis === 'x' ? this.left : this.top);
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
    return this.contentHeight;
  }

  /**
   * Scroll, as on the web: `list.scrollTo({ top: 0, behavior: 'smooth' })`. Lynx
   * keeps a distance past the end within the content, so a large one goes to the last line. One that
   * scrolls across takes `left`.
   */
  to(options: ScrollOptions): void {
    const { isAcross } = this;
    // An app may set a text: `list.scrollTop = field.value`.
    const offset = Number(isAcross ? options.left : options.top);
    if (Number.isNaN(offset)) {
      return;
    }

    const smooth = options.behavior === 'smooth';
    if (isAcross) {
      this.go(() => Math.max(0, offset), smooth);
    } else {
      this.down(offset, smooth);
    }
  }

  /** Scroll on by so much from where it is: `row.scrollBy({ left: 200, behavior: 'smooth' })`. */
  by({ top, left, behavior }: ScrollOptions): void {
    this.to({
      top: top === undefined ? undefined : this.readPlace('top') + top,
      left: left === undefined ? undefined : this.readPlace('left') + left,
      behavior,
    });
  }

  /** Have Lynx scroll to `place`, with the coming flush. `before` runs right before that. */
  private go(place: () => number, smooth: boolean, before: () => void = () => {}): void {
    const { destination, node } = this;
    const restPlace = () => node.snapping?.placeFor(place()) ?? place();
    callMethod(node, 'scrollTo', () => {
      before();
      const offset = restPlace();
      if (smooth) {
        node.snapping?.sentTo(offset);
      } else {
        destination.asked();
      }
      return { offset, smooth };
    });
    if (smooth || !node.isConnected) {
      destination.end();
      return;
    }
    destination.start(() => {
      // Nobody knows how far it can go before it is laid out. Then it is where it was, as far as the app can see.
      const range = node.element === undefined ? undefined : scrolledNow(node.element)?.scrollRange;
      return range === undefined ? undefined : Math.min(restPlace(), range);
    });
    // Right after that call, which does nothing for one that has left the page by then.
    setTimeout(() => destination.endUnasked(), 0);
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
      return Math.max(0, toEnd ? furthest ?? 0 : Math.min(offset, furthest ?? offset));
    };
    if (!smooth && toEnd) {
      showEndWithin(this.node);
    }
    if (!smooth && this.gaveHeight) {
      this.drawAt(place);
    }
    this.go(place, smooth, () => {
      if (!smooth) {
        makeAhead(() => place() - this.drawnTop, this.node);
      }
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
    beforeFlush(placeRest);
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

  /** Show it, which has not been on the screen yet, `top` pixels down. 0 takes it back. */
  openAt(top: number): void {
    __SetAttribute(this.node.element!, 'initial-scroll-offset', Math.round(top));
  }
}

/** What `scrollIntoView()` takes. `true` is the start, and `false` the end. */
export type IntoViewOptions = boolean | { readonly behavior?: string; readonly block?: string; readonly inline?: string };

/** Scroll what `node` is in until it shows, as on the web. */
export function scrollIntoView(node: NativeNode, options: IntoViewOptions): void {
  const { behavior = 'auto', block = 'start', inline = 'nearest' } = typeof options === 'object'
    ? options
    : { block: options ? 'start' : 'end' };
  callMethod(node, 'scrollIntoView', { scrollIntoViewOptions: { behavior, block, inline } });
}
