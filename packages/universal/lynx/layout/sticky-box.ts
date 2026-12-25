/**
 * An element of the page that sticks to the top of what scrolls it, where Lynx itself has no such thing: on the desktop
 * (`sticky.ts`, which works out where it is to stand). This gives the element the styles for that, and holds its place in
 * the page with a box of our own while it is pinned to the window.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { hintsOf, type Hints } from '../styles/style-notes';
import { ancestorsOf } from '../tree/ancestors';
import { attachedPage } from '../tree/attached-page';
import { flushPage } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';
import { hearSize } from './measured';
import { pageScroller } from './page-scroll';
import { hasSticky, Sticky, type StickyState } from './sticky';

const IN_FLOW: StickyState = { kind: 'flow', by: 0 };

export class StickyBox {
  private readonly sticky: Sticky;
  private state: StickyState = IN_FLOW;
  /** Stands in the page for the element while that is pinned to the window. */
  private spacer: ElementRef | undefined;
  /** What ends hearing of its size and its parent's. */
  private readonly sizes: readonly (() => void)[] = [];

  constructor(private readonly node: NativeNode, readonly scroller: ElementRef, top: number) {
    const isInPage = scroller === pageScroller();
    const { parentNode } = node;
    // One right in what scrolls has no box to stay in: what Lynx says of its parent is the part of the page that shows.
    const parent = parentNode === null || parentNode.element === scroller || (isInPage && parentNode === attachedPage()) ? undefined : parentNode;
    this.sticky = new Sticky({
      element: () => node.element,
      parent: () => parent?.element,
      spacer: () => this.spacer,
      canPin: () => isInPage && !isInLayer(node),
      apply: (state) => this.apply(state),
    }, scroller, top);
    if (isInPage) {
      // While it is pinned, no scroll has to come to tell that the page was laid out anew.
      this.sizes = [node, parent].flatMap((box) => (box?.element === undefined ? [] : [hearSize(box, this.sticky.look)]));
    }
  }

  set top(top: number) {
    this.sticky.top = top;
  }

  /** What goes before the element's own `style`. Its `top` says where it stops, and must not also move it down from the start. */
  get styleBefore(): string {
    const { state } = this;
    return state.kind === 'flow' ? `top: 0px; ${state.by === 0 ? '' : `transform: translateY(${state.by}px); `}` : '';
  }

  /** What goes after it, and wins. */
  get styleAfter(): string {
    const { state } = this;
    return state.kind === 'fixed'
      ? `; position: fixed; top: ${state.top}px; left: ${state.left}px; width: ${state.width}px; margin: 0px;`
      : '';
  }

  private apply(state: StickyState): void {
    const { element, pageId } = this.node;
    if (element === undefined || isDestroyed()) {
      return;
    }
    if (state.kind === 'fixed') {
      if (this.spacer === undefined) {
        const holder = __GetParent(element);
        if (holder === null || holder === undefined) {
          return;
        }
        this.spacer = __CreateView(pageId!);
        __InsertElementBefore(holder, this.spacer, element);
      }
      __SetInlineStyles(this.spacer, `width: ${state.width}px; height: ${state.height}px; flex-shrink: 0; pointer-events: none;`);
    } else {
      this.removeSpacer();
    }
    this.state = state;
    this.node.showStyle();
  }

  private removeSpacer(): void {
    if (this.spacer !== undefined) {
      const holder = __GetParent(this.spacer);
      if (holder !== null && holder !== undefined) {
        __RemoveElement(holder, this.spacer);
      }
      this.spacer = undefined;
    }
  }

  /** Stick no more. */
  letGo(): void {
    const wasFixed = this.state.kind === 'fixed';
    this.sticky.stop();
    this.sizes.forEach((stop) => stop());
    this.removeSpacer();
    this.state = IN_FLOW;
    this.node.sticky = undefined;
    if (wasFixed && this.node.element !== undefined && !isDestroyed()) {
      // Desktop Lynx (Clay) crashes with an access violation (0xC0000005) if an ancestor is detached
      // or hidden in the same flush as unpinning a `position: fixed` descendant. Flush the unpin first.
      this.node.showStyle();
      flushPage();
    }
  }
}

/** Have `node` stick to the top of what scrolls it, if its style says so. */
export function keepSticky(node: NativeNode, { sticky, top = 0 }: Hints): void {
  const scroller = sticky === true && !hasSticky() ? scrollerAround(node) : undefined;
  if (scroller !== node.sticky?.scroller) {
    node.sticky?.letGo();
    if (scroller !== undefined) {
      node.sticky = new StickyBox(node, scroller, top);
    }
    node.showStyle();
  }
  if (node.sticky !== undefined) {
    node.sticky.top = top;
  }
}

/** Whether a box around `node` is a layer of its own to Lynx, by its `opacity` or `transform`. */
function isInLayer(node: NativeNode): boolean {
  return ancestorsOf(node).some((around) => around !== node && around.allClasses !== '' && hintsOf(around).layer === true);
}

/** The nearest scroll view around `node`, or the page's. None for one in a list, whose rows Lynx places itself. */
function scrollerAround(node: NativeNode): ElementRef | undefined {
  for (const around of ancestorsOf(node).slice(1)) {
    if (around.list !== undefined) {
      return undefined;
    }
    if (around.isScrollable) {
      return around.element;
    }
  }
  return pageScroller();
}
