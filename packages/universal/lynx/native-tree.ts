/**
 * The part of the DOM Auwla's runtime works on, built on Lynx's element API.
 *
 * The runtime keeps its own state, lists, conditions, listeners and head. What it needs from the
 * page is a tree of nodes: children and siblings, text data, attributes, a class name, event
 * listeners and a document that makes fragments, text nodes and comments. This file gives it that
 * tree, and keeps Lynx's native element tree in step with it.
 *
 * Four sorts of node live here:
 *
 * - **Native elements** own a Lynx element (`element`): a view, a text, an input. Their tag's
 *   kind (`elements.ts`) says what their attributes and events mean.
 * - **Logical nodes** exist only here: comments, fragments and the anchor text nodes that regions
 *   and slots mark their places with. Lynx's layout never sees them.
 * - **Head elements** (`title`, `meta`, `link`, and the window menu's `menu` and `menuitem`) are
 *   logical too. The runtime's head store reads their tag, attributes and text
 *   (`runtime/src/head.ts`), and the page shows the title as the window's title and the menus in
 *   its menu bar (`head.ts`). A menu item's `onSelect` listens for `select`, which the head store
 *   fires on the node itself (`dispatchEvent`) when the host reports a click.
 *
 * - **Shapes** are what is inside an `<svg>`: logical too, as Lynx draws the whole `<svg>` as one
 *   element from its text (`drawing.ts`).
 *
 * Events: the compiler's event sites (`click`, `pointerdown`, `changetext`) listen through
 * `addEventListener`, as on a DOM element. The element's kind names the Lynx event behind each
 * (`elements.ts`). A pointer event reaches the handlers as a web-shaped event
 * (`native-events.ts`) and bubbles: from the element Lynx reports, up through its ancestors,
 * until a handler calls `stopPropagation()`. Lynx's own bubbling is caught at the first element
 * listening, so each handler runs once, in the web's order.
 *
 * Styles: `style`, written as an attribute or through the runtime's `element.style`, becomes the
 * Lynx element's inline styles (`NativeStyle`).
 *
 * Classes: an element's Lynx classes are its scope classes, then its authored `class`, then
 * `aw-disabled` while it is disabled. A `<style>` scope attribute (`data-aw-s-…`) becomes the
 * class `aw-s-…`, because Lynx CSS has no attribute selectors; the build rewrites the scoped CSS
 * to match (`src/lynx-css.ts`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import {
  commit,
  getActiveApplicationRuntime,
  runWithApplicationRuntime,
  type ApplicationRuntime,
  type DocumentLike,
} from '@auwla/runtime/client';
import { DIALOG_TAG, HEAD_TAGS, isOn, nativeKind, type NativeEventSource, type NativeKind } from './elements';
import { describeElement, isAccessibilityAttribute } from './accessibility';
import { comingAnimations, ElementAnimation, type AnimateOptions, type Frames } from './animate';
import { backdropBlurOf } from './backdrop';
import { DRAWING_TAG, drawingOf } from './drawing';
import { beforeFlush, flushPage, holdsEmptiedView, removeNow, removeOnceEmptied } from './flush';
import { RowList } from './list';
import { NativeEvent } from './native-events';
import { openLink } from './open-link';
import { PagedView } from './pages';
import { Playback } from './playback';
import { canPull, INSIDE, OUTSIDE, PullToRefresh } from './refresh';
import { withSafeAreaVariables } from './safe-area';

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;
const FRAGMENT = 11;

type NodeType = typeof ELEMENT | typeof TEXT | typeof COMMENT | typeof FRAGMENT;

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
const DISABLED_CLASS = 'aw-disabled';
/** The class a link has while it leads to the page shown (`aria-current="page"` on the web). */
const CURRENT_CLASS = 'aw-current';

/**
 * What following a link does: the page sets it to the router's navigation (`page.ts`). Until it
 * is set, pressing a link does nothing.
 */
let followLink: ((href: string) => void) | null = null;

/** Set what following a link does, or clear it with null. */
export function setLinkFollower(follow: ((href: string) => void) | null): void {
  followLink = follow;
}

type Listener = (this: NativeNode, argument?: unknown) => void;

/**
 * Lynx's binding that handles an event at the element and stops it there (`ElementEventBindType`
 * in `@lynx-js/type-element-api`, whose enum is only declared). The native tree passes a pointer
 * event on to the ancestors itself.
 */
const BUBBLE_CATCH = 4;

/**
 * Every native element by its Lynx unique id, so an event can name the element it happened on
 * (`event.target`). Held weakly where the engine has `WeakRef`, so a node the app dropped can go.
 * Where it has none, an event's target is the nearest element listening for it.
 */
const nodesById = typeof WeakRef === 'function' ? new Map<number, WeakRef<NativeNode>>() : null;

/** The node with Lynx unique id `id`, if it is still known. */
function nodeWithId(id: unknown): NativeNode | undefined {
  return typeof id === 'number' ? nodesById?.get(id)?.deref() : undefined;
}

/** How far a `<ScrollView>` has scrolled, as its last `scroll` event said. */
interface ScrollPosition {
  readonly scrollTop: number;
  readonly scrollLeft: number;
  readonly scrollHeight: number;
  readonly scrollWidth: number;
}

/**
 * Where a scroll view is, to come back to: how far it has scrolled, and for a list, which row stands at
 * its top. A list only guesses the height of rows it has not drawn, so there the row is what counts.
 */
export interface ScrollPlace {
  readonly top: number;
  /** The first row that shows, and where its top is, counted from the list's own. */
  readonly row?: { readonly index: number; readonly top: number };
}

/** A native element's listeners for one of Auwla's events, and the Lynx listener behind them. */
interface EventBinding {
  readonly listeners: Set<Listener>;
  readonly native: (event: ElementEvent) => void;
  readonly nativeName: string;
  /** The options the Lynx listener was added with, which removing it must repeat. */
  readonly options: { readonly bind_type?: number };
}

/**
 * Told of the views that enter and leave the page, while someone watches (`page-motion.ts`): only
 * the topmost of what enters or leaves at once.
 */
export interface TreeWatcher {
  /** `node` is now in `parent`. */
  entered(parent: NativeNode, node: NativeNode): void;
  /** `node` is about to leave `parent`, and with it all it holds. */
  leaves(parent: NativeNode, node: NativeNode): void;
}

let watcher: TreeWatcher | null = null;

/** Set who watches the tree, or clear it with null. */
export function watchTree(next: TreeWatcher | null): void {
  watcher = next;
}

/** What the web calls the nodes that are no element. */
const NODE_NAMES: Readonly<Record<number, string>> = {
  [TEXT]: '#text',
  [COMMENT]: '#comment',
  [FRAGMENT]: '#document-fragment',
};

export class NativeNode {
  readonly childNodes: NativeNode[] = [];
  readonly ownerDocument = nativeDocument;
  parentNode: NativeNode | null = null;

  /** The element's attributes, in the order they were set (the head store reads them as a Map). */
  readonly attributes = new Map<string, string>();

  /** A native element's kind (`elements.ts`). */
  readonly kind: NativeKind | undefined;
  /** Whether this node is the page itself, the root of everything shown. */
  isPage = false;
  /** The unique id of the page a native element was made on, for its copies (`cloneNode`). */
  pageId: number | undefined;

  /** The application runtime the node was made in: its events run inside it. */
  private readonly runtime: ApplicationRuntime | undefined;
  private readonly events = new Map<string, EventBinding>();
  /** A logical element's listeners (a menu item's `select`): no Lynx event is behind them. */
  private readonly logicalEvents = new Map<string, Set<Listener>>();
  /** The inline styles, made the first time the runtime asks for them. */
  private inlineStyle: NativeStyle | undefined;
  private text: string;
  /** Whether this is a shape inside an `<svg>`. */
  private isShape = false;
  /** Set on an `<svg>` whose drawing changed, until the flush that shows it. */
  private redrawing = false;
  /** Set while a removed node's native children are out of its Lynx element. */
  private nativeChildrenReleased = false;
  /** Set while the view is hidden, as it is emptied before it leaves (`removeOnceEmptied`). */
  private hiddenAsItLeft = false;
  /** Lynx's list, for a scroll view that has it draw its rows (`virtualize`, `list.ts`). */
  private list: RowList | undefined;
  /** The pages of a scroll view whose children are pages to swipe between (`pages`, `pages.ts`). */
  private pager: PagedView | undefined;
  /** The element around a scroll view that is pulled to refresh (`onRefresh`, `refresh.ts`). */
  private pull: PullToRefresh | undefined;
  /** A video's player (`playback.ts`). */
  private playback: Playback | undefined;
  /** Whether this view blurs what is behind it (`backdrop.ts`). */
  private blursBackdrop = false;
  private readonly refreshListeners = new Set<Listener>();
  /** A scroll view's position, from its last `scroll` event. */
  private scrollPosition: ScrollPosition = { scrollTop: 0, scrollLeft: 0, scrollHeight: 0, scrollWidth: 0 };

  /** The first row a list shows, from its last `scroll` event. */
  private topRow: ScrollPlace['row'];

  /** A scroll view's own height, from its last layout. */
  private shownHeight = 0;

  constructor(
    readonly nodeType: NodeType,
    /** The Lynx element, for a native element or a text inside `<Text>`. A text may get it late. */
    public element?: ElementRef,
    /** An element's tag in lowercase: `view`, `textinput`, `title`. */
    readonly localName = '',
    data = '',
    kind?: NativeKind,
  ) {
    this.text = data;
    this.kind = kind;
    this.runtime = kind === undefined ? undefined : getActiveApplicationRuntime();
  }

  /** A native element for `tag`, made on the page with this unique id. */
  static element(tag: string, pageId: number): NativeNode {
    if (HEAD_TAGS.has(tag)) {
      return new NativeNode(ELEMENT, undefined, tag);
    }

    const kind = nativeKind(tag);
    const element = kind.create(pageId);
    const node = new NativeNode(ELEMENT, element, tag, '', kind);
    node.pageId = pageId;
    if (kind.attributeStyle !== undefined) {
      node.showStyle();
    }
    nodesById?.set(__GetElementUniqueID(element), new WeakRef(node));

    // A link listens for presses itself, to follow its `href` when nothing else stops it.
    // A dialog closes when the person presses beside what is in it.
    if (tag === 'a' || tag === DIALOG_TAG) {
      node.bind('click');
    }

    // A scroll view keeps its position, whether or not the app listens for it, and its own height:
    // how much of its content shows at once.
    if (tag === 'scrollview') {
      node.followScrolling();
    }
    if (tag === 'video') {
      node.playback = new Playback(element, (method, parameters) => node.invoke(method, parameters));
    }
    return node;
  }

  /** A shape for the inside of an `<svg>`: `path`, `circle`, `g`. */
  static shape(tag: string): NativeNode {
    const shape = new NativeNode(ELEMENT, undefined, tag);
    shape.isShape = true;
    return shape;
  }

  /** The drawing this node is, or is part of, has changed: give Lynx its text with the next flush. */
  private redraw(): void {
    const drawing = ancestorsOf(this).find((node) => node.kind !== undefined);
    if (drawing?.localName !== DRAWING_TAG || drawing.redrawing) {
      return;
    }

    drawing.redrawing = true;
    beforeFlush(() => {
      drawing.redrawing = false;
      if (!isDestroyed()) {
        __SetAttribute(drawing.element!, 'content', drawingOf(drawing));
      }
    });
  }

  /**
   * The Lynx element that stands on the page for this node: its own, or the one around it. Everything
   * about where the node is goes by this one.
   */
  get outerElement(): ElementRef | undefined {
    return this.pull?.element ?? this.element;
  }

  /** What holds this scroll view's children, when that is not the element itself. */
  private get keeper(): RowList | PagedView | undefined {
    return this.list ?? this.pager;
  }

  /** Whether what this node holds is drawn, and not shown as elements. */
  private get holdsShapes(): boolean {
    return this.isShape || this.localName === DRAWING_TAG;
  }

  private followScrolling(): void {
    this.bind('scroll');
    __AddEventListener(this.element!, 'layoutchange', (event) => {
      const { height } = (event.detail ?? {}) as { readonly height?: unknown };
      if (typeof height === 'number') {
        this.shownHeight = height;
      }
    }, {});
  }

  /**
   * Make this scroll view Lynx's list. `virtualize` is written in the markup, so it is set on an element
   * just made, before it has children, listeners or a place: the new Lynx element takes the old one's.
   */
  private becomeList(): void {
    if (this.list === undefined) {
      this.mustBeNew('virtualize');
      this.list = new RowList(this.pageId!, () => this.childNodes.filter((child) => child.element !== undefined));
      this.becomeElement(this.list.element, 'virtualize');
    }
  }

  /** Make this scroll view's children pages to swipe between, likewise. */
  private becomePager(): void {
    if (this.pager === undefined) {
      this.mustBeNew('pages');
      this.pager = new PagedView(
        this.pageId!,
        () => this.childNodes.filter((child) => child.element !== undefined),
        (page) => this.dispatchNative('pagechange', { detail: { page } } as ElementEvent),
      );
      this.becomeElement(this.pager.element, 'pages');
    }
  }

  private mustBeNew(attribute: string): void {
    if (this.childNodes.length > 0 || this.parentNode !== null) {
      throw new Error(`auwla: \`${attribute}\` is part of how a <ScrollView> is made. Write it as \`${attribute}\`, not as a value that changes.`);
    }
  }

  /** Have `element` in place of the Lynx element made for this node, as its attribute `because` asks. */
  private becomeElement(element: ElementRef, because: string): void {
    this.element = element;
    nodesById?.set(__GetElementUniqueID(this.element), new WeakRef(this));
    this.events.clear();
    if (this.localName === 'scrollview') {
      this.followScrolling();
    }
    for (const name of this.attributes.keys()) {
      if (name !== because) {
        this.applyAttribute(name);
      }
    }
  }

  /**
   * A copy of this node, with its children too when `deep`: new Lynx elements with the same
   * attributes. The runtime builds a template once and copies it for each use, as it does with
   * DOM nodes (`@auwla/runtime`, `markup.ts`).
   */
  cloneNode(deep = false): NativeNode {
    let copy: NativeNode;
    if (this.nodeType === TEXT) {
      copy = nativeText(this.text, this.element !== undefined);
    } else if (this.nodeType === COMMENT) {
      copy = new NativeNode(COMMENT, undefined, '', this.text);
    } else if (this.nodeType === FRAGMENT) {
      copy = new NativeNode(FRAGMENT);
    } else if (this.isPage) {
      throw new Error('auwla: the page itself cannot be copied.');
    } else {
      copy = this.isShape ? NativeNode.shape(this.localName) : NativeNode.element(this.localName, this.pageId ?? activePageId());
      for (const [name, value] of this.attributes) {
        copy.setAttribute(name, value);
      }
    }

    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(child.cloneNode(true));
      }
    }
    return copy;
  }

  /** The page's root, which everything shown descends from. */
  static page(element: ElementRef): NativeNode {
    const page = new NativeNode(ELEMENT, element, 'page');
    page.isPage = true;
    return page;
  }

  // ---------------------------------------------------------------------------------------------
  // What the runtime reads
  // ---------------------------------------------------------------------------------------------

  /** The runtime makes what goes into an element in the element's own namespace. */
  get namespaceURI(): string {
    return this.holdsShapes ? SVG_NAMESPACE : HTML_NAMESPACE;
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }

  /** The runtime tells an element from the app's own objects by its having one (`handles.ts`). */
  get nodeName(): string {
    return NODE_NAMES[this.nodeType] ?? this.tagName;
  }

  /** The parent when it is an element: a list reads it to clear all its rows at once. */
  get parentElement(): NativeNode | null {
    return this.parentNode?.nodeType === ELEMENT ? this.parentNode : null;
  }

  get firstChild(): NativeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): NativeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): NativeNode | null {
    const siblings = this.parentNode?.childNodes;
    if (siblings === undefined) {
      return null;
    }

    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get previousSibling(): NativeNode | null {
    const siblings = this.parentNode?.childNodes;
    if (siblings === undefined) {
      return null;
    }

    return siblings[siblings.indexOf(this) - 1] ?? null;
  }

  /** Whether the node is on the page now. An event that reaches a node off the page is ignored. */
  get isConnected(): boolean {
    let node: NativeNode | null = this;
    while (node !== null) {
      if (node.isPage) {
        return true;
      }
      node = node.parentNode;
    }

    return false;
  }

  /** A text or comment node's text. */
  get data(): string {
    return this.text;
  }

  set data(value: string) {
    this.text = value;
    if (this.parentNode?.holdsShapes === true) {
      this.redraw();
      return;
    }

    if (this.element !== undefined) {
      // A raw text inside <Text>: Lynx updates the label in place.
      __SetAttribute(this.element, 'text', value);
    } else if (value !== '' && this.nodeType === TEXT && this.parentNode?.element !== undefined) {
      // Lynx shows text only inside a text element; outside one it would silently vanish.
      throw new Error(
        `auwla: the text "${value}" is not inside a <Text>. Native hosts show text only in <Text>.`,
      );
    }
  }

  get textContent(): string {
    if (this.nodeType === TEXT || this.nodeType === COMMENT) {
      return this.text;
    }

    // As in the DOM: the text of everything inside, without the comments the runtime marks its
    // places with (`aw:value`, `aw:list`).
    return this.childNodes
      .filter((child) => child.nodeType !== COMMENT)
      .map((child) => child.textContent)
      .join('');
  }

  // ---------------------------------------------------------------------------------------------
  // Structure
  // ---------------------------------------------------------------------------------------------

  appendChild(node: NativeNode): NativeNode {
    return this.insertBefore(node, null);
  }

  /**
   * Insert `node` before `before`, or last. A fragment inserts its children. A node that is
   * already in a tree moves, its Lynx element and everything inside it with it. A node that was
   * removed earlier gets its native children back first (`releaseNativeChildren`).
   */
  insertBefore(node: NativeNode, before: NativeNode | null): NativeNode {
    if (before !== null && before.parentNode !== this) {
      throw new Error('auwla: the insertion anchor must belong to its parent.');
    }
    if (node === before) {
      return node;
    }

    if (node.nodeType === FRAGMENT) {
      for (const child of [...node.childNodes]) {
        this.insertBefore(child, before);
      }
      return node;
    }

    node.parentNode?.detach(node);
    if (node.nodeType === TEXT && node.element === undefined && this.localName === 'text' && !this.isShape) {
      // Made without knowing where it would go, as the runtime makes a `<Text {...props}>` whole.
      node.element = __CreateRawText(node.text);
    }
    if (node.outerElement !== undefined) {
      removeNow(node.outerElement);
      node.showAgain();
    }
    node.restoreNativeChildren();

    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;

    if (this.holdsShapes) {
      this.redraw();
    }
    if (this.keeper !== undefined) {
      this.keeper.update();
    } else if (this.holdsNativeChildren && node.outerElement !== undefined) {
      // Logical anchors may sit between native siblings: insert before the next native one.
      const next = node.nextNativeSibling();
      if (next === null) {
        __AppendElement(this.element!, node.outerElement);
      } else {
        __InsertElementBefore(this.element!, node.outerElement, next.outerElement);
      }
      if (watcher !== null && this.isConnected) {
        watcher.entered(this, node);
      }
    }

    return node;
  }

  /**
   * Remove `node` from the page. Its native children leave their Lynx parents first, innermost
   * first, before its own view leaves this one, so Lynx never destroys a view that still holds
   * children. The node keeps its own children here, in case the runtime inserts it again.
   */
  removeChild(node: NativeNode): NativeNode {
    if (node.parentNode !== this) {
      throw new Error('auwla: the removed node must belong to its parent.');
    }

    if (!isDestroyed()) {
      if (watcher !== null && node.element !== undefined && this.holdsNativeChildren && this.isConnected) {
        watcher.leaves(this, node);
      }
      node.releaseNativeChildren();
    }
    this.detach(node);
    return node;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  /**
   * Put `nodes` where this node is, and take it out. Compiled code marks the place of a small
   * component with an empty text, and puts the component's element there.
   */
  replaceWith(...nodes: NativeNode[]): void {
    const parent = this.parentNode;
    if (parent === null) {
      return;
    }
    for (const node of nodes) {
      if (node !== this) {
        parent.insertBefore(node, this);
      }
    }
    if (!nodes.includes(this)) {
      parent.removeChild(this);
    }
  }

  /** Replace every child with `nodes`, as a list clearing itself does. */
  replaceChildren(...nodes: NativeNode[]): void {
    for (const child of [...this.childNodes]) {
      if (!nodes.includes(child)) {
        this.removeChild(child);
      }
    }
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  /**
   * Take `node` out of this node's children, and its Lynx element out of this one's. While the
   * host is closing, Lynx tears the layout down itself and rejects changes, so only the tree
   * here changes then.
   *
   * A view whose own children were just taken out leaves with the next flush (`flush.ts`).
   */
  private detach(node: NativeNode): void {
    if (this.holdsShapes) {
      this.redraw();
    }
    if (this.keeper !== undefined) {
      this.keeper.update();
    } else if (this.holdsNativeChildren && node.outerElement !== undefined && !isDestroyed()) {
      const justEmptied = node.nativeChildrenReleased && node.childNodes.some((child) => child.element !== undefined);
      if (justEmptied || holdsEmptiedView(node.element!)) {
        removeOnceEmptied(this.element!, node.outerElement);
        node.hiddenAsItLeft = true;
      } else {
        __RemoveElement(this.element!, node.outerElement);
      }
    }

    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
  }

  /**
   * Whether this node's Lynx element holds its children's Lynx elements now: a native element
   * whose children were not released (`releaseNativeChildren`).
   */
  private get holdsNativeChildren(): boolean {
    return this.element !== undefined && !this.nativeChildrenReleased;
  }

  /**
   * Take every native child out of this node's Lynx element, innermost first. The children stay
   * this node's children here; `restoreNativeChildren` puts them back.
   */
  private releaseNativeChildren(): void {
    if (!this.holdsNativeChildren) {
      return;
    }
    // A list goes with its rows in it: Lynx keeps its own account of them.
    if (this.list !== undefined) {
      this.list.close();
      return;
    }

    for (const child of this.childNodes) {
      child.releaseNativeChildren();
      if (child.outerElement !== undefined && this.pager === undefined) {
        __RemoveElement(this.element!, child.outerElement);
      }
    }
    this.pager?.release();
    this.pull?.release();

    this.nativeChildrenReleased = true;
  }

  /** Put released native children back into this node's Lynx element, in order. */
  private restoreNativeChildren(): void {
    if (this.list !== undefined) {
      this.list.reopen();
      return;
    }
    if (!this.nativeChildrenReleased) {
      return;
    }

    this.nativeChildrenReleased = false;
    this.pull?.hold();
    for (const child of this.childNodes) {
      child.restoreNativeChildren();
      if (child.outerElement !== undefined && this.pager === undefined) {
        __AppendElement(this.element!, child.outerElement);
      }
    }
    this.pager?.update();
  }

  /** The first sibling after this node that has a Lynx element. */
  private nextNativeSibling(): NativeNode | null {
    let next = this.nextSibling;
    while (next !== null && next.element === undefined) {
      next = next.nextSibling;
    }

    return next;
  }

  // ---------------------------------------------------------------------------------------------
  // Attributes and classes
  // ---------------------------------------------------------------------------------------------

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (this.holdsShapes) {
      this.redraw();
    }
    this.applyAttribute(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (this.holdsShapes) {
      this.redraw();
    }
    this.applyAttribute(name);
  }

  /** The authored `class`, which compiled code writes as a property. */
  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  /** A text input's text, which compiled code writes as a property. */
  set value(value: unknown) {
    if (this.element !== undefined) {
      this.kind?.applyValue?.(this.element, value == null ? '' : String(value));
    }
  }

  /**
   * The element's inline styles, as the runtime writes a `style={…}` value: its `cssText`, or one
   * property at a time.
   */
  /** Give the Lynx element this node's own inline styles, and no others. */
  private showStyle(): void {
    const fromAttributes = this.kind?.attributeStyle?.((name) => this.getAttribute(name)) ?? '';
    const style = fromAttributes + withSafeAreaVariables(this.getAttribute('style') ?? '');
    if (this.pull === undefined) {
      __SetInlineStyles(this.element!, style);
    } else {
      __SetInlineStyles(this.pull.element, `${style}; ${OUTSIDE}`);
      __SetInlineStyles(this.element!, `${style}; ${INSIDE}`);
    }
  }

  /** Show the view again, as it comes back to the page after it was hidden to leave (`flush.ts`). */
  private showAgain(): void {
    if (this.hiddenAsItLeft) {
      this.hiddenAsItLeft = false;
      this.showStyle();
    }
  }

  get style(): NativeStyle {
    // It starts from the `style` a template may have set, and keeps the attribute up to date, so
    // the attribute and the style object always agree.
    this.inlineStyle ??= new NativeStyle(this.getAttribute('style') ?? '', (text) => {
      this.setAttribute('style', text);
    });
    return this.inlineStyle;
  }

  /** Whether `disabled` is set: a disabled element sends no events. */
  get disabled(): boolean {
    return this.attributes.has('disabled');
  }

  /**
   * Set `disabled` as a property, as the runtime does where it writes an element's props as one
   * object (`@auwla/runtime`, `dom-props.ts`): the same as the attribute, present or absent.
   */
  set disabled(value: boolean) {
    if (value) {
      this.setAttribute('disabled', '');
    } else {
      this.removeAttribute('disabled');
    }
  }

  /**
   * Whether the element takes no input, nor anything in it, as on the web. `leave` sets it on an
   * element that is on its way out.
   */
  inert = false;

  /** The classes one by one, as on the web: `leave` adds its own. */
  get classList(): { add(...names: string[]): void; remove(...names: string[]): void; contains(name: string): boolean } {
    const names = () => this.className.split(/\s+/).filter((name) => name !== '');
    return {
      add: (...added) => {
        this.className = [...new Set([...names(), ...added])].join(' ');
      },
      remove: (...removed) => {
        this.className = names().filter((name) => !removed.includes(name)).join(' ');
      },
      contains: (name) => names().includes(name),
    };
  }

  /** Animate the element, as on the web (`animate.ts`). */
  animate(frames: Frames, options?: number | AnimateOptions): ElementAnimation {
    if (this.element === undefined) {
      throw new TypeError(`auwla: <${this.localName}> is not shown, so it cannot be animated.`);
    }
    return new ElementAnimation(this.element, frames, options);
  }

  /**
   * What `leave="closing"` waits for: the animations and transitions that begin on this element from
   * now on. Lynx cannot list them, so this gives one that has finished once none has begun soon, or
   * once those that did have ended.
   */
  getAnimations(): { readonly finished: Promise<void> }[] {
    if (this.element === undefined) {
      return [];
    }
    return [{ finished: comingAnimations(this.element) }];
  }

  /**
   * Work out the styles of this element and all it holds again. Lynx does so when a class changes,
   * but not when the page's width does, which `@media (min-width: …)` depends on.
   */
  restyle(): void {
    if (this.kind !== undefined) {
      this.applyClasses();
    }
    for (const child of this.childNodes) {
      child.restyle();
    }
  }

  private applyAttribute(name: string): void {
    if (this.element === undefined || this.kind === undefined) {
      return;
    }

    if (name === 'virtualize') {
      this.becomeList();
      return;
    }
    if (name === 'pages') {
      this.becomePager();
      return;
    }
    if (name === 'autoplay' || name === 'autoPlay') {
      if (isOn(this.getAttribute(name))) {
        this.play();
      }
      return;
    }
    if (name === 'page') {
      this.pager?.show(Number(this.getAttribute(name)));
      return;
    }
    if (name === 'class' || name === 'disabled' || name === 'aria-current' || name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
      this.applyClasses();
    }
    if (name === 'style' || (this.kind.attributeStyle !== undefined && /^(?:width|height)$/.test(name))) {
      this.showStyle();
      return;
    }
    if (isAccessibilityAttribute(name)) {
      describeElement(this.element, (attribute) => this.getAttribute(attribute));
      return;
    }
    if (name !== 'class') {
      // HTML does not mind the case of an attribute: `maxLength` is `maxlength`.
      this.kind.applyAttribute?.(this.element, name.toLowerCase(), this.getAttribute(name));
    }
  }

  /**
   * Lynx classes: scope classes, then the authored class, then `aw-disabled` while disabled, and
   * `aw-current` while a link leads to the page shown.
   */
  private applyClasses(): void {
    const classes: string[] = [];

    for (const name of this.attributes.keys()) {
      if (name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
        classes.push(`aw-s-${name.slice(SCOPE_ATTRIBUTE_PREFIX.length)}`);
      }
    }

    const authored = this.className.trim();
    if (authored !== '') {
      classes.push(authored);
    }

    if (this.disabled) {
      classes.push(DISABLED_CLASS);
    }

    if (this.getAttribute('aria-current') === 'page') {
      classes.push(CURRENT_CLASS);
    }

    __SetClasses(this.element!, classes.join(' '));
    this.blurBackdrop(classes.join(' '));
    if (this.pull !== undefined) {
      __SetClasses(this.pull.element, classes.join(' '));
    }
  }

  /** Be Lynx's blurring element, for a view just made with classes that ask for it. */
  private blurBackdrop(classes: string): void {
    if (this.localName !== 'view' || this.blursBackdrop || this.childNodes.length > 0 || this.parentNode !== null) {
      return;
    }
    const radius = backdropBlurOf(classes);
    if (radius !== undefined) {
      this.blursBackdrop = true;
      this.becomeElement(__CreateElement('blur-view', this.pageId!), '');
      __SetAttribute(this.element!, 'blur-radius', radius);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------------------------

  /**
   * Listen for one of Auwla's events: `click`, `pointerdown`, `changetext`, `submit`. The runtime
   * calls this with its own batched listener (`runtime/src/setters.ts`), as it would on a DOM
   * element.
   */
  addEventListener(event: string, listener: Listener): void {
    if (this.isShape) {
      throw new Error(`auwla: a <${this.localName}> inside an <svg> takes no "${event}" on a native host. Listen on the <svg>, or on a <View> around it.`);
    }
    if (this.isLogicalElement) {
      const listeners = this.logicalEvents.get(event) ?? new Set();
      listeners.add(listener);
      this.logicalEvents.set(event, listeners);
      return;
    }

    if (event === 'refresh' && this.localName === 'scrollview') {
      this.refreshListeners.add(listener);
      this.pullToRefresh();
      return;
    }

    const binding = this.events.get(event) ?? this.bind(event);
    binding.listeners.add(listener);
  }

  removeEventListener(event: string, listener: Listener): void {
    if (this.isLogicalElement) {
      this.logicalEvents.get(event)?.delete(listener);
      return;
    }
    if (event === 'refresh') {
      this.refreshListeners.delete(listener);
      return;
    }

    const binding = this.events.get(event);
    if (binding === undefined) {
      return;
    }

    binding.listeners.delete(listener);
    // A link's and a scroll view's own stays for the element itself.
    const elementsOwn = ((this.localName === 'a' || this.localName === DIALOG_TAG) && event === 'click') || (this.localName === 'scrollview' && event === 'scroll');
    if (binding.listeners.size === 0 && !elementsOwn) {
      __RemoveEventListener(this.element!, binding.nativeName, binding.native, binding.options);
      this.events.delete(event);
    }
  }

  /**
   * Put Lynx's pull to refresh around this scroll view, which is in its parent already when the runtime
   * adds its listener.
   */
  private pullToRefresh(): void {
    if (this.pull !== undefined || !canPull()) {
      return;
    }

    // Nothing of it has been shown yet, so its element can simply give up its place for the new one.
    const parent = this.parentNode;
    const placed = parent !== null && parent.keeper === undefined && parent.holdsNativeChildren;
    if (placed) {
      __RemoveElement(parent.element!, this.element!);
    }
    this.pull = new PullToRefresh(this.pageId!, this.element!, () => this.refresh(), flushPage);
    this.applyClasses();
    this.showStyle();
    if (placed) {
      const next = this.nextNativeSibling();
      if (next === null) {
        __AppendElement(parent.element!, this.pull.element);
      } else {
        __InsertElementBefore(parent.element!, this.pull.element, next.outerElement);
      }
    }
  }

  /** Ask the app for what is new, as the person pulled. Gives what its handlers return: when it is there. */
  private async refresh(): Promise<void> {
    const answers = runWithApplicationRuntime(this.runtime!, () => {
      const given = [...this.refreshListeners].map((listener) => listener.call(this) as unknown);
      commit();
      return given;
    });
    flushPage();
    await Promise.all(answers);
  }

  /**
   * Deliver a Lynx event as Auwla's `event`: the path a real tap or keystroke takes. A check
   * calls it directly, because a windowless host delivers no input (`todo-probe.ts`).
   */
  dispatchNative(event: string, lynxEvent: ElementEvent = {}): void {
    this.events.get(event)?.native(lynxEvent);
  }

  /**
   * Run a logical element's listeners for `event`, as the head store does for a chosen menu item
   * (`selectHeadMenuItem`). It runs inside the application runtime that is active, which the
   * caller enters; the page flushes the element tree afterwards.
   */
  dispatchEvent(event: { readonly type: string }): boolean {
    for (const listener of [...(this.logicalEvents.get(event.type) ?? [])]) {
      listener.call(this, event);
    }

    return true;
  }

  /** How far a `<ScrollView>` has scrolled down, as on the web. */
  get scrollTop(): number {
    return this.scrollPosition.scrollTop;
  }

  /** Scroll a `<ScrollView>` to this far down. Past its end, it stops at the end. */
  set scrollTop(top: number) {
    this.scrollTo({ top });
  }

  /**
   * Scroll a `<ScrollView>`, as on the web: `list.scrollTo({ top: 0, behavior: 'smooth' })`. Lynx
   * keeps a distance past the end within the content, so a large one goes to the last line. One that
   * is `horizontal` takes `left`.
   */
  scrollTo(options: { readonly top?: number; readonly left?: number; readonly behavior?: 'auto' | 'instant' | 'smooth' }): void {
    const offset = this.hasAttribute('horizontal') ? options.left : options.top;
    if (offset === undefined) {
      return;
    }

    const smooth = options.behavior === 'smooth';
    if (this.list !== undefined) {
      // A list goes to a row: so far past the top of the first.
      this.invoke('scrollToPosition', { position: 0, offset: -Math.max(0, offset), smooth });
      return;
    }
    this.invoke('scrollTo', { offset: Math.max(0, offset), smooth });
  }

  /** Where this scroll view is now (`scroll-memory.ts`). */
  get scrollPlace(): ScrollPlace {
    return { top: this.scrollTop, ...(this.topRow === undefined ? {} : { row: this.topRow }) };
  }

  /**
   * Show a list, which has not been on the screen yet, at `place`. False for a scroll view that is no
   * list, or a place that names no row.
   */
  openListAt({ row }: ScrollPlace): boolean {
    if (this.list === undefined || row === undefined) {
      return false;
    }
    this.list.startAt(row.index);
    // That puts the row at the very top. It stood a little higher.
    this.invoke('scrollToPosition', { position: row.index, offset: row.top, smooth: false });
    return true;
  }

  /** Show this scroll view, which has not been on the screen yet, `top` pixels down. 0 takes it back. */
  openAt(top: number): void {
    __SetAttribute(this.element!, 'initial-scroll-offset', Math.round(top));
  }

  /** How far a `horizontal` `<ScrollView>` is scrolled. */
  get scrollLeft(): number {
    return this.scrollPosition.scrollLeft;
  }

  set scrollLeft(left: number) {
    this.scrollTo({ left });
  }

  /** Scroll the `<ScrollView>` this element is in until the element shows, as on the web. */
  scrollIntoView(options: boolean | { readonly behavior?: string; readonly block?: string; readonly inline?: string } = true): void {
    const { behavior = 'auto', block = 'start', inline = 'nearest' } = typeof options === 'object'
      ? options
      : { block: options ? 'start' : 'end' };

    // In a list the row may not be made yet, so the list itself goes to it.
    const path = ancestorsOf(this);
    const place = path.findIndex((node) => node.list !== undefined);
    if (place > 0) {
      const alignTo = { center: 'middle', end: 'bottom' }[block] ?? 'top';
      path[place]!.scrollToRow(path[place - 1]!, { alignTo, smooth: behavior === 'smooth' });
      return;
    }
    this.invoke('scrollIntoView', { scrollIntoViewOptions: { behavior, block, inline } });
  }

  /** Scroll this list to one of its rows. The rows are counted once the list knows them all. */
  private scrollToRow(row: NativeNode, options: { readonly alignTo: string; readonly smooth: boolean }): void {
    this.invoke('scrollToPosition', () => ({ position: this.list!.indexOf(row), ...options }));
  }

  /** Play a `<Video>`, from where it stands. */
  play(): Promise<void> {
    this.invoke('play');
    return Promise.resolve();
  }

  pause(): void {
    this.invoke('pause');
  }

  /** Whether a `<Video>` stands still. */
  get paused(): boolean {
    return this.playback?.paused ?? true;
  }

  get ended(): boolean {
    return this.playback?.ended ?? false;
  }

  get duration(): number {
    return this.playback?.duration ?? Number.NaN;
  }

  /** Where a `<Video>` is, in seconds. Setting it goes there. */
  get currentTime(): number {
    return this.playback?.currentTime ?? 0;
  }

  set currentTime(seconds: number) {
    if (this.playback !== undefined) {
      this.playback.currentTime = seconds;
    }
  }

  /** Give a `<TextInput>` the focus, which opens the phone's keyboard. */
  focus(): void {
    this.invoke('focus');
  }

  /** Take the focus from a `<TextInput>`, which closes the phone's keyboard. */
  blur(): void {
    this.invoke('blur');
  }

  /**
   * Call one of the Lynx element's own methods, once what the current work changes is on the
   * screen: a list scrolled to its new last row must have laid the row out first.
   */
  private invoke(method: string, parameters: Record<string, unknown> | (() => Record<string, unknown>) = {}): void {
    setTimeout(() => {
      if (this.element !== undefined && this.isConnected && !isDestroyed()) {
        flushPage();
        __InvokeUIMethod(this.element, method, typeof parameters === 'function' ? parameters() : parameters, () => {});
      }
    }, 0);
  }

  /** The height of a `<ScrollView>`'s content, as its last `scroll` event said. */
  get scrollHeight(): number {
    return this.scrollPosition.scrollHeight;
  }

  /** The height a `<ScrollView>` shows of its content at once, as its last layout gave it. */
  get clientHeight(): number {
    return this.shownHeight;
  }

  get scrollWidth(): number {
    return this.scrollPosition.scrollWidth;
  }

  /** An element with no Lynx element behind it: one of the head's (`HEAD_TAGS`). */
  private get isLogicalElement(): boolean {
    return this.nodeType === ELEMENT && this.element === undefined && !this.isPage;
  }

  /** Register the Lynx listener behind one of this element's events. */
  private bind(event: string): EventBinding {
    const source = this.kind?.events[event];
    if (this.element === undefined || source === undefined) {
      throw new Error(`auwla: <${this.localName}> sends no "${event}" event on a native host.`);
    }

    const listeners = new Set<Listener>();
    const native = (lynxEvent: ElementEvent) => {
      // Input can still be queued for a view that has left the page.
      if (!this.isConnected || ancestorsOf(this).some((node) => node.inert) || source.isEcho?.(this.element!, lynxEvent) === true) {
        return;
      }

      if (event === 'scroll') {
        this.scrollPosition = scrollPositionOf(lynxEvent, this.scrollPosition);
        this.topRow = topRowOf(lynxEvent);
        if (this.pull?.allow(this.scrollTop <= 0) === true) {
          flushPage();
        }
        if (listeners.size === 0) {
          return;
        }
      }

      runWithApplicationRuntime(this.runtime!, () => {
        if (event === 'click' && this.localName === DIALOG_TAG && this.targetOf(lynxEvent) === this) {
          this.runOwnListeners('close', undefined);
        }
        if (source.argument !== undefined) {
          this.runOwnListeners(event, source.argument(this.element!, lynxEvent));
        } else {
          this.deliver(event, source, lynxEvent);
        }
        // What the handlers wrote settles now, not a moment later, so the flush shows it.
        commit();
      });

      // Show what the handlers changed now, before the next frame.
      flushPage();

      // Anything the element does after its handlers: a text input keeps the focus on submit.
      source.after?.(this.element!);
    };

    // A bubbling event is caught here, so Lynx does not deliver it to an ancestor too: the
    // ancestors' handlers run from `deliver`, in order.
    const options = source.bubbles === true ? { bind_type: BUBBLE_CATCH } : {};
    __AddEventListener(this.element, source.native, native, options);
    const binding = { listeners, native, nativeName: source.native, options };
    this.events.set(event, binding);
    return binding;
  }

  /** Run this element's own listeners for `event` with `argument`, unless it is disabled. */
  private runOwnListeners(event: string, argument: unknown): void {
    if (this.disabled) {
      return;
    }

    for (const listener of [...(this.events.get(event)?.listeners ?? [])]) {
      listener.call(this, argument);
    }
  }

  /**
   * The element a Lynx event happened on, which may be a child that does not listen itself. One Lynx
   * names that is not inside this element, or not known, leaves this as the target.
   */
  private targetOf(lynxEvent: ElementEvent): NativeNode {
    const named = nodeWithId((lynxEvent.target as { uid?: unknown } | undefined)?.uid);
    return named !== undefined && ancestorsOf(named).includes(this) ? named : this;
  }

  /**
   * Close the dialog in this part of the page that lies over the others: the last one. Gives whether there
   * is one. One without an `onClose` stays, as it wants an answer.
   */
  closeDialog(): boolean {
    for (const child of [...this.childNodes].reverse()) {
      if (child.closeDialog()) {
        return true;
      }
    }
    if (this.localName !== DIALOG_TAG) {
      return false;
    }
    runWithApplicationRuntime(this.runtime!, () => {
      this.runOwnListeners('close', undefined);
      commit();
    });
    flushPage();
    return true;
  }

  /**
   * Hand `lynxEvent` to the handlers as a web-shaped event: this element's, then, for a bubbling
   * event, each ancestor's that listens, until a handler stops it. A disabled element's handlers
   * do not run, and neither do its ancestors': a press on a disabled control is no press at all.
   */
  private deliver(type: string, source: NativeEventSource, lynxEvent: ElementEvent): void {
    const target = this.targetOf(lynxEvent);
    const nativeEvent = new NativeEvent(type, lynxEvent, target, { bubbles: source.bubbles === true });

    // From the target up. The elements below this one do not listen (Lynx would have stopped the
    // event at them), but a disabled one among them still stops it.
    const path = ancestorsOf(target);
    nativeEvent.path = path;
    const route = source.bubbles === true ? path : [this];

    for (const node of route) {
      if (node.disabled) {
        break;
      }

      const listeners = node.events.get(type)?.listeners;
      if (listeners !== undefined) {
        nativeEvent.reach(node);
        for (const listener of [...listeners]) {
          listener.call(node, nativeEvent);
          if (nativeEvent.immediatePropagationStopped) {
            break;
          }
        }
      }

      // A dialog is a layer of its own: a press in it is no press on what it happens to be written in.
      if (nativeEvent.propagationStopped || (type === 'click' && node.localName === DIALOG_TAG)) {
        break;
      }
    }

    nativeEvent.finish();

    // A press on a link, or inside one, follows it, unless a handler said not to: a browser's
    // default action for a click on a link.
    if (type === 'click' && !nativeEvent.defaultPrevented) {
      const link = path.find((node) => node.localName === 'a' && node.getAttribute('href') !== null);
      if (link !== undefined && !path.slice(0, path.indexOf(link) + 1).some((node) => node.disabled)) {
        const href = link.getAttribute('href')!;
        if (followLink !== null) {
          followLink(href);
        } else {
          // An app without routes has no pages of its own, so every link leads out of it.
          openLink(href);
        }
      }
    }
  }
}

/** `node`, then its parent, and so on up to the page. */
function ancestorsOf(node: NativeNode): NativeNode[] {
  const path: NativeNode[] = [];
  for (let current: NativeNode | null = node; current !== null; current = current.parentNode) {
    path.push(current);
  }
  return path;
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

/** A scroll view's position from its `scroll` event's `detail`, keeping what it does not say. */
function scrollPositionOf(event: ElementEvent, previous: ScrollPosition): ScrollPosition {
  const detail = (event.detail ?? {}) as Partial<Record<keyof ScrollPosition, unknown>>;
  const number = (value: unknown, fallback: number) => (typeof value === 'number' ? value : fallback);

  return {
    scrollTop: number(detail.scrollTop, previous.scrollTop),
    scrollLeft: number(detail.scrollLeft, previous.scrollLeft),
    scrollHeight: number(detail.scrollHeight, previous.scrollHeight),
    scrollWidth: number(detail.scrollWidth, previous.scrollWidth),
  };
}

/**
 * An element's inline styles, the part of `CSSStyleDeclaration` the runtime writes
 * (`runtime/src/dom-values.ts`, `setStyleValue`): the whole text, or one property at a time.
 * Each change gives `apply` the whole text again, which Lynx sets with `__SetInlineStyles`.
 */
export class NativeStyle {
  private readonly properties = new Map<string, string>();

  constructor(initial: string, private readonly apply: (text: string) => void) {
    this.read(initial);
  }

  get cssText(): string {
    return [...this.properties].map(([name, value]) => `${name}: ${value};`).join(' ');
  }

  /** Replace every property with the ones `text` declares: `width: 40%; opacity: 0.5`. */
  set cssText(text: string) {
    this.read(text);
    this.apply(this.cssText);
  }

  /** Read the properties `text` declares, replacing the ones held. */
  private read(text: string): void {
    this.properties.clear();
    for (const declaration of text.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon === -1) {
        continue;
      }

      const name = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (name !== '' && value !== '') {
        this.properties.set(name, value);
      }
    }
  }

  setProperty(name: string, value: string): void {
    this.properties.set(name, value);
    this.apply(this.cssText);
  }

  removeProperty(name: string): string {
    const previous = this.properties.get(name) ?? '';
    this.properties.delete(name);
    this.apply(this.cssText);
    return previous;
  }

  getPropertyValue(name: string): string {
    return this.properties.get(name) ?? '';
  }
}

/** The Lynx page each application runtime renders on, by the page element's unique id. */
const pageIds = new WeakMap<ApplicationRuntime, number>();

/** Render `runtime`'s elements on the page with this unique id (`mount-app.ts`). */
export function attachNativePage(runtime: ApplicationRuntime, pageId: number): void {
  pageIds.set(runtime, pageId);
}

/** The unique id of the page the active application runtime renders on. */
export function activePageId(): number {
  const pageId = pageIds.get(getActiveApplicationRuntime());
  if (pageId === undefined) {
    throw new Error('auwla: this application runtime has no native page (attachNativePage).');
  }
  return pageId;
}

/**
 * What the runtime asks the environment's document for. Compiled templates come through the
 * runtime module's `cloneTemplate` (`native-runtime.ts`); the runtime's own code makes an element
 * itself in a few places, such as a list whose rows are elements of data that is still loading
 * (`@auwla/data`, `createSourceComponentValue`), with `createElement`.
 */
const nativeDocument = {
  createComment(data: string): NativeNode {
    return new NativeNode(COMMENT, undefined, '', data);
  },
  createTextNode(data: string): NativeNode {
    return new NativeNode(TEXT, undefined, '', data);
  },
  createDocumentFragment(): NativeNode {
    return new NativeNode(FRAGMENT);
  },
  createElement(tag: string): NativeNode {
    return NativeNode.element(tag.toLowerCase(), activePageId());
  },
  createElementNS(namespace: string, tag: string): NativeNode {
    if (namespace !== HTML_NAMESPACE && tag !== DRAWING_TAG) {
      return NativeNode.shape(tag);
    }
    return nativeDocument.createElement(tag);
  },
};

/** The document a native application runtime is created with (`mount-app.ts`). */
export const nativeRuntimeDocument = nativeDocument as unknown as DocumentLike;

/** A text node, which owns a Lynx raw text when it sits inside a `<Text>`. */
export function nativeText(value: string, insideText: boolean): NativeNode {
  const element = insideText ? __CreateRawText(value) : undefined;
  return new NativeNode(TEXT, element, '', value);
}

/** A comment or an empty placeholder: a logical anchor for a region or slot. */
export function nativeComment(): NativeNode {
  return new NativeNode(COMMENT);
}

/** A fragment holding several template roots. */
export function nativeFragment(): NativeNode {
  return new NativeNode(FRAGMENT);
}
