/**
 * `<ScrollView pages>`: children to swipe between sideways, one at a time, each as wide as the view.
 *
 * It is Lynx's `<scroll-view>`, sideways, with its own snapping (`item-snap`): a swipe, however hard, ends
 * at the edge of the next page. Each child stands in an item as big as the view, which this makes.
 *
 * Lynx has a `<viewpager>` on Android as well. It showed nothing there inside a scroll view that is
 * pulled to refresh, and the desktop has none, so this uses what works on both.
 *
 * https://lynxjs.org/api/elements/built-in/scroll-view
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { afterFlush, beforeFlush } from './flush';

/** One direct child of the scroll view: something with a Lynx element of its own. */
export interface PageRow {
  readonly outerElement?: ElementRef;
}

/** How long without a move, in milliseconds, is rest. */
const REST = 100;

/** Each page as big as the view, with its child stretched over it, as a browser's grid does. */
const ITEM_STYLE = 'width: 100%; height: 100%; flex-shrink: 0; display: grid; grid-template-columns: 100%; grid-template-rows: 100%;';

export class PagedView {
  readonly element: ElementRef;

  /** The item around each page, and the pages in the order the element has them. */
  private readonly items = new Map<PageRow, ElementRef>();
  private placed: PageRow[] = [];
  private changed = false;
  /** The page on the screen, as far as anyone has said. */
  private current = 0;
  /** How wide the view is, from its last layout. 0 until it has been on the screen. */
  private width = 0;
  /** What waits for it to come to rest. */
  private resting: number | undefined;

  /**
   * `pages` gives the scroll view's children that have an element, in order. `turned` gets the number of
   * the page the person has swiped to.
   */
  constructor(
    private readonly pageId: number,
    private readonly pages: () => readonly PageRow[],
    private readonly turned: (page: number) => void,
  ) {
    this.element = __CreateScrollView(pageId);
    __SetAttribute(this.element, 'scroll-orientation', 'horizontal');
    __SetAttribute(this.element, 'scroll-bar-enable', false);
    // A page's start at the view's start.
    __SetAttribute(this.element, 'item-snap', { factor: 0, offset: 0 });

    __AddEventListener(this.element, 'layoutchange', (event) => {
      const { width } = (event.detail ?? {}) as { readonly width?: number };
      if (typeof width === 'number' && width !== this.width) {
        this.width = width;
        // Its content is laid out by then.
        setTimeout(() => this.scrollTo(this.current, false), 0);
      }
    }, {});
    __AddEventListener(this.element, 'scroll', (event) => this.scrolled(event), {});
  }

  /** The children have changed, or may have: put them in with the next flush. */
  update(): void {
    if (!this.changed) {
      this.changed = true;
      beforeFlush(() => this.place());
    }
  }

  /** Show page `index`: at once before the view is first on the screen, and by moving to it after. */
  show(index: number): void {
    if (!Number.isInteger(index) || index === this.current) {
      return;
    }
    this.current = index;
    if (this.width > 0) {
      afterFlush(() => this.scrollTo(index, true));
    }
  }

  /** Take every page out of its item, as the view leaves the page. `update` puts them back. */
  release(): void {
    clearTimeout(this.resting);
    for (const [page, item] of this.items) {
      __RemoveElement(item, page.outerElement!);
      __RemoveElement(this.element, item);
    }
    this.items.clear();
    this.placed = [];
    // It opens at its page when it comes back.
    this.width = 0;
  }

  /** Give the element the pages there are now, in their order. */
  private place(): void {
    this.changed = false;
    if (isDestroyed()) {
      return;
    }

    const now = this.pages();
    for (const page of this.placed.filter((placed) => !now.includes(placed))) {
      this.drop(page);
    }
    now.forEach((page, index) => {
      if (this.placed[index] === page) {
        return;
      }
      if (this.items.has(page)) {
        this.drop(page);
      }

      const item = this.itemWith(page);
      const next = this.placed[index];
      if (next === undefined) {
        __AppendElement(this.element, item);
      } else {
        __InsertElementBefore(this.element, item, this.items.get(next)!);
      }
      this.placed.splice(index, 0, page);
    });
  }

  private itemWith(page: PageRow): ElementRef {
    const item = __CreateView(this.pageId);
    __SetInlineStyles(item, ITEM_STYLE);
    __AppendElement(item, page.outerElement!);
    this.items.set(page, item);
    return item;
  }

  private drop(page: PageRow): void {
    const item = this.items.get(page)!;
    __RemoveElement(item, page.outerElement!);
    __RemoveElement(this.element, item);
    this.items.delete(page);
    this.placed = this.placed.filter((placed) => placed !== page);
  }

  private scrollTo(index: number, smooth: boolean): void {
    if (!isDestroyed()) {
      __InvokeUIMethod(this.element, 'scrollTo', { offset: index * this.width, smooth }, () => {});
    }
  }

  /** Once it has come to rest, the page most of which shows is the page. */
  private scrolled(event: ElementEvent): void {
    const { scrollLeft } = (event.detail ?? {}) as { readonly scrollLeft?: number };
    clearTimeout(this.resting);
    if (typeof scrollLeft !== 'number' || this.width === 0) {
      return;
    }
    this.resting = setTimeout(() => {
      const index = Math.round(scrollLeft / this.width);
      if (index !== this.current) {
        this.current = index;
        this.turned(index);
      }
    }, REST) as unknown as number;
  }
}
