/**
 * `<ScrollView pages>`: children to swipe between sideways, one at a time, each as wide as the view.
 *
 * On Android it is Lynx's own `<viewpager>`, which follows the finger, settles on a page and leaves an
 * up-and-down scroll inside a page alone. The desktop's Lynx has none, so there it is a sideways
 * `<scroll-view>` with each child as wide as it.
 *
 * Either one wants each page in an item of its own, which this makes. It tells the app which page it
 * settled on with a `change` event, as `<viewpager>` does.
 *
 * https://lynxjs.org/api/elements/built-in/viewpager
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { afterFlush, beforeFlush } from './flush';

/** What Lynx says of the device it runs on, on every thread. */
declare const SystemInfo: { readonly platform: string };

/** One direct child of the scroll view: something with a Lynx element of its own. */
export interface PageRow {
  readonly outerElement?: ElementRef;
}

/** How long without a move, in milliseconds, is rest. */
const REST = 100;

/** The page number in a `change` event. */
export function pageIn(event: ElementEvent): number {
  const { index } = (event.detail ?? {}) as { readonly index?: unknown };
  return Number(index ?? 0);
}

export class PagedView {
  readonly element: ElementRef;

  private readonly native = SystemInfo.platform === 'Android';
  /** The item around each page, and the pages in the order the element has them. */
  private readonly items = new Map<PageRow, ElementRef>();
  private placed: PageRow[] = [];
  private changed = false;
  /** Whether the element has been on the screen, and so can move from page to page. */
  private started = false;
  /** The page on the screen, as far as anyone has said. */
  private current = 0;
  /** The desktop's: how wide the view is, from its last layout. */
  private width = 0;
  /** The desktop's: what waits for it to come to rest. */
  private resting: number | undefined;

  /**
   * `pages` gives the scroll view's children that have an element, in order. `turned` is told each
   * `change` the element does not send itself.
   */
  constructor(
    private readonly pageId: number,
    private readonly pages: () => readonly PageRow[],
    private readonly turned: (event: ElementEvent) => void,
  ) {
    if (this.native) {
      this.element = __CreateElement('viewpager', pageId);
      __AddEventListener(this.element, 'change', (event) => {
        this.current = pageIn(event);
      }, {});
      return;
    }

    this.element = __CreateScrollView(pageId);
    __SetAttribute(this.element, 'scroll-orientation', 'horizontal');
    __SetAttribute(this.element, 'scroll-bar-enable', false);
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

    if (!this.started) {
      if (this.native) {
        __SetAttribute(this.element, 'initial-select-index', index);
      }
      return;
    }
    afterFlush(() => {
      if (this.native) {
        __InvokeUIMethod(this.element, 'selectTab', { index, smooth: true }, () => {});
      } else {
        this.scrollTo(index, true);
      }
    });
  }

  /** Take every page out of its item, as the view leaves the page. `update` puts them back. */
  release(): void {
    for (const [page, item] of this.items) {
      __RemoveElement(item, page.outerElement!);
      __RemoveElement(this.element, item);
    }
    this.items.clear();
    this.placed = [];
    this.started = false;
    if (this.native) {
      __SetAttribute(this.element, 'initial-select-index', this.current);
    }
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

    afterFlush(() => {
      this.started = true;
    });
  }

  /** The page in an item as big as the view, which stretches it over the whole, as a browser's grid does. */
  private itemWith(page: PageRow): ElementRef {
    const item = this.native ? __CreateElement('viewpager-item', this.pageId) : __CreateView(this.pageId);
    __SetInlineStyles(item, 'width: 100%; height: 100%; flex-shrink: 0; display: grid; grid-template-columns: 100%; grid-template-rows: 100%;');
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

  // The desktop's own ---------------------------------------------------------------------------

  private scrollTo(index: number, smooth: boolean): void {
    if (isDestroyed()) {
      return;
    }
    __InvokeUIMethod(this.element, 'scrollTo', { offset: index * this.width, smooth }, () => {});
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
        this.turned({ detail: { index } } as ElementEvent);
      }
    }, REST) as unknown as number;
  }
}
