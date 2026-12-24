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
 * HTML tags are laid out as a browser lays them out, words and boxes, by `flow.ts`, and the controls of a form
 * keep their own state in `fields.ts`.
 *
 * Styles: `style`, written as an attribute or through the runtime's `element.style`, becomes the
 * Lynx element's inline styles (`NativeStyle`).
 *
 * Classes: an element's Lynx classes are its scope classes, then its authored `class`, then
 * `aw-disabled` while it is disabled. A `<style>` scope attribute (`data-aw-s-…`) becomes the
 * class `aw-s-…`, because Lynx CSS has no attribute selectors; the build rewrites the scoped CSS
 * to match (`src/css/lynx-css.ts`).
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
import { HTML_TAGS, SILENT_TAGS, tagClass } from '../../src/shared/html-tags';
import { FOCUS_CLASS, FOCUS_WITHIN_CLASS, generatedClass, HTML_CLASS, type GeneratedPlace } from '../../src/shared/lynx-names';
import { afterDrawing, isSentWhileDrawing } from './after-drawing';
import { DIALOG_TAG, HEAD_TAGS, htmlBox, htmlTextFields, inputText, isOn, nativeKind, POINTER_EVENTS, type NativeEventSource, type NativeKind, keepTextSelection, textSelection } from './elements';
import { hasSticky, Sticky, type StickyState } from '../layout/sticky';
import { addPageScroller, HOLDS_LAYERS, letPageScroll, pageScroller } from '../layout/page-scroll';
import { hearOutside, passOutside, setActiveElement } from '../web-platform/device';
import { currentLocation } from '../web-platform/location';
import { describeElement, isAccessibilityAttribute } from './accessibility';
import { attachPage } from './attached-page';
import { comingAnimations, ElementAnimation, type AnimateOptions, type Frames } from './animate';
import { DRAWING_TAG, drawingOf } from '../../elements/svg/drawing';
import { boxChangedLayer, noteFixed } from '../layout/fixed';
import { ElementMembers } from './element-members';
import { controlsIn, Field, formEntries, inputSort, isDisabled, labelledBy, requestSubmit, resetForm, formOf } from '../../elements/form/fields';
import { Flow, isFlowTag, isSummary, SCROLLER, takeOut } from '../layout/flow';
import { placeRest } from '../layout/first-look';
import { afterFlush, afterLayout, beforeFlush, flushPage, holdsEmptiedView, isFlushing as lynxIsFlushing, pageChanged, removeNow, removeOnceEmptied } from './flush';
import { RowList } from '../layout/list';
import { mediaAddress } from './media-address';
import { Modal } from '../../elements/dialog/modal';
import { NativeEvent } from './native-events';
import { openLink } from '../pages/open-link';
import { PagedView } from '../layout/paged-view';
import { listen, listenAgain, silence, unlisten, type Listening } from './listeners';
import { Playback } from '../../elements/video/playback';
import { canPull, INSIDE, OUTSIDE, PullToRefresh } from '../../elements/refresh/refresh';
import { showPageStyle, withSafeAreaVariables } from '../layout/safe-area';
import { matcher } from './select';
import { Sound } from '../../elements/video/sound';
import { TextFrame } from '../../elements/form/text-frame';
import { noteCapture, noteEvent, noteScroll } from './touch-notes';
import { backdropBlurOf, colorOf, generatedIn, hintsFor, hintsOf, invalidateHintsPass, lettersAsShown, pageColor, selectedAttributes, selectsAttribute, stylesChangeLetters, tellsThoseAfter, tellsThoseWithin, withColorVariable, withLimitsLifted, type Hints } from '../styles/style-notes';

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
/** The class of a checkbox or a radio button that is on (`:checked`). */
const CHECKED_CLASS = 'aw-checked';

/**
 * Whether the app writes HTML tags. The build says so (`src/build/native-build.ts`), and what only they need is left out of
 * the bundle of an app without any.
 */
declare const __AUWLA_HTML__: boolean;
const HTML = typeof __AUWLA_HTML__ === 'undefined' || __AUWLA_HTML__;

/** The tags that do something themselves when they are pressed: follow, close, turn on, send, unfold. */
const PRESSED_TAGS: ReadonlySet<string> = new Set(['a', DIALOG_TAG, 'button', 'input', 'label', 'select', 'summary']);

/**
 * HTML flow tags that usually hold text rather than layout containers: when cloned from a
 * template with text-only children and no flex/scroll/boxed hint, start directly as a Lynx
 * `<text>` instead of creating a throwaway `<view>` and swapping it on the first flush.
 */
const TEXT_FIRST_TAGS: ReadonlySet<string> = new Set([
  'a', 'abbr', 'b', 'cite', 'code', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'i', 'label', 'mark', 'p', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u',
]);

/** What a screen reader calls a tag that says no `role` of its own. */
const TAG_ROLES: Readonly<Record<string, string>> = {
  button: 'button', select: 'button', summary: 'button', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
};

/** How soon a second press makes two a double click. */
const DOUBLE_CLICK = 300;

/**
 * What following a link does: the page sets it to the router's navigation (`page.ts`). Until it
 * is set, pressing a link does nothing.
 */
let followLink: LinkFollower | null = null;

/** The address of the page shown, which a link's `href` is relative to. Set beside `followLink`. */
let shownAddress: () => string | undefined = () => currentLocation()?.href;

/** Follows a link to `href`. `inMenu` says that it stands in a `<nav>`, as the tabs of an app do. */
export type LinkFollower = (href: string, inMenu: boolean) => void;

/**
 * Set what following a link does, or clear it with null. `address` gives the page it follows them
 * from: a router has one even where the app has no server, and so no `location`.
 */
export function setLinkFollower(follow: LinkFollower | null, address?: () => string): void {
  followLink = follow;
  shownAddress = address ?? (() => currentLocation()?.href);
}

type Listener = (this: NativeNode, argument?: unknown) => void;

/**
 * Lynx's binding that handles an event at the element and stops it there (`ElementEventBindType`
 * in `@lynx-js/type-element-api`, whose enum is only declared). The native tree passes a pointer
 * event on to the ancestors itself.
 */
const BUBBLE_CATCH = 4;

declare const SystemInfo: { readonly platform: string };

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
  /** `node`'s classes are about to change while it is on the page. */
  changingClasses?(node: NativeNode): void;
}

let watcher: TreeWatcher | null = null;

/** Set who watches the tree, or clear it with null. */
export function watchTree(next: TreeWatcher | null): void {
  watcher = next;
}

/**
 * Have an element show no fields of its own, as one in a browser does.
 *
 * Auwla's runtime follows what an app's variables hold, through every field, to tell what a call may have changed.
 * It passes by an element, and not everywhere (`verse/auwla-bugs.md`). In a browser that costs nothing, as there is
 * nothing to follow. Here an element holds its parent and its children, so one `ref` in a component led through the
 * whole app, 10,000 objects at a time, and a phone stood still for a minute.
 */
function hideFields(): void {
  const ownKeys = Reflect.ownKeys;
  Reflect.ownKeys = (target) => (target instanceof NativeNode ? [] : ownKeys(target));
}

/** What the web calls the nodes that are no element. */
const NODE_NAMES: Readonly<Record<number, string>> = {
  [TEXT]: '#text',
  [COMMENT]: '#comment',
  [FRAGMENT]: '#document-fragment',
};

/** The attributes, the listeners and the `::before` of a node that has none, for all such nodes. Nothing is ever put in. */
const NONE: ReadonlyMap<never, never> = new Map<never, never>();

/** `map` with this entry too, for the node to keep: a map of its own from its first entry on. */
function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> {
  const own = map === NONE ? new Map<K, V>() : map as Map<K, V>;
  own.set(key, value);
  return own;
}

/** Take an entry out of a node's map. `NONE` has none to take. */
function dropEntry<K, V>(map: ReadonlyMap<K, V>, key: K): void {
  (map as Map<K, V>).delete(key);
}

/**
 * A node of the tree: an element, a text, a comment or a fragment.
 *
 * **A page has thousands of them**, so making one has to cost little. A row of a chat is seventy nodes, and with every
 * field below written on each, that alone was a tenth of a second on a fast computer. So the constructor writes only
 * what differs from node to node. A field with `declare` is not written: it is read from the prototype, which has the
 * value every node starts with (`startAlike`), or it is `undefined`.
 */
export class NativeNode extends ElementMembers {
  readonly childNodes: NativeNode[] = [];
  declare ownerDocument: typeof nativeDocument;
  parentNode: NativeNode | null = null;

  /** The element's attributes, in the order they were set (the head store reads them as a Map). */
  attributes: ReadonlyMap<string, string> = NONE;

  /** A native element's kind (`elements.ts`). */
  declare kind: NativeKind | undefined;
  /** Whether this node is the page itself, the root of everything shown. */
  declare isPage: boolean;
  /** For the page of an app that writes HTML: what scrolls it, and holds the app (`page-scroll.ts`). */
  declare private scroller: ElementRef | undefined;
  /** The unique id of the page a native element was made on, for its copies (`cloneNode`). */
  declare pageId: number | undefined;

  /** The application runtime the node was made in: its events run inside it. */
  declare private readonly runtime: ApplicationRuntime | undefined;
  private events: ReadonlyMap<string, EventBinding> = NONE;
  /** A logical element's listeners (a menu item's `select`): no Lynx event is behind them. */
  declare private logicalEvents: ReadonlyMap<string, Set<Listener>>;
  /** The inline styles, made the first time the runtime asks for them. */
  declare private inlineStyle: NativeStyle | undefined;
  private text: string;
  /** A text node's words as Lynx was given them last. */
  private shownWords: string;
  /** Whether this is a shape inside an `<svg>`. */
  declare private isShape: boolean;
  /** The text of a drawing that was given as text (`innerHTML`). */
  declare private written: string | undefined;
  /** Set on an `<svg>` whose drawing changed, until the flush that shows it. */
  declare private redrawing: boolean;
  /** Whether the person types in this field, or in one within this element. */
  declare private typing: 'here' | 'within' | undefined;
  /** The last `type` applied to an `<input>` text field, to swap the native input on `password` toggles. */
  declare private inputType: string | null;
  /** Natural pixel dimensions reported by Lynx's `load` event on desktop `<img>` (where `auto-size` is ignored). */
  declare private intrinsicImage: { readonly width: number; readonly height: number } | undefined;
  /** Whether Lynx's `auto-size` is currently enabled on this HTML `<img>` (`elements.ts` starts it true). */
  declare private autoSizedImage: boolean;
  /** The listeners of this node's elements, while it is off the page (`listeners.ts`). */
  declare private away: readonly { readonly element: ElementRef; readonly all: readonly Listening[] }[] | undefined;
  /** Set while the view is hidden, as it is emptied before it leaves (`removeOnceEmptied`). */
  declare private hiddenAsItLeft: boolean;
  /** Lynx's list, for a scroll view that has it draw its rows (`virtualize`, `list.ts`). */
  declare private list: RowList | undefined;
  /** The pages of a scroll view whose children are pages to swipe between (`pages`, `pages.ts`). */
  declare private pager: PagedView | undefined;
  /** The element around a scroll view that is pulled to refresh (`onRefresh`, `refresh.ts`). */
  declare private pull: PullToRefresh | undefined;
  /** How fast a `<Video>` plays. */
  declare private rate: number;
  /** A video's player (`playback.ts`). */
  declare private playback: Playback | undefined;
  /** The player of an `<audio>` (`sound.ts`). */
  declare private sound: Sound | undefined;
  /** The layer an HTML `<dialog>` lies in (`modal.ts`). */
  declare private modal: Modal | undefined;
  /** The boxes that a style adds to this element: `::before` and `::after`. */
  declare private generated: ReadonlyMap<GeneratedPlace, NativeNode>;
  /** For such a box, which of the two it is. Its parent is the element it is added to. */
  declare private generatedAs: GeneratedPlace | undefined;
  /** Whether this view blurs what is behind it (`backdrop.ts`). */
  declare private blursBackdrop: boolean;
  /** How an HTML element lays out what is in it (`flow.ts`). */
  declare flow: Flow | undefined;
  /** The state of a form's control (`fields.ts`). */
  declare field: Field | undefined;
  /** The classes for its place among its siblings (`:first-child`). */
  declare private placeClasses: string;
  /** Whether it is a box that stands among words (`flow.ts`). */
  declare private isPiece: boolean;
  declare private isLaidOut: boolean;
  /** Whether it stands in a flexbox's row (`Flow.settle`). */
  declare private isInRow: boolean;
  /** The touch this element has for itself, and the lists that do not scroll meanwhile. */
  declare private captured: { readonly pointerId: number; readonly scrollers: readonly NativeNode[] } | undefined;
  /** The box around a `<textarea>` on the desktop, which has its padding, its edge and its size. */
  declare private frame: TextFrame | undefined;
  declare private across: string | undefined;
  /** Its padding and its edges, which take from the room it has for its width (`setAcross`). */
  declare private besideWidth: string | undefined;
  /** Every class the Lynx element was given last. */
  declare allClasses: string;
  declare shownClasses: string;
  /** When it was last clicked, for `dblclick`. */
  declare private lastClick: number;
  declare private refreshListeners: Set<Listener> | undefined;
  /** A scroll view's position, from its last `scroll` event. */
  declare private scrollPosition: ScrollPosition;

  /** The first row a list shows, from its last `scroll` event. */
  declare private topRow: ScrollPlace['row'];

  /** A scroll view's own height, from its last layout. */
  declare private shownHeight: number;

  /** Whether the app has read `scrollHeight` since the content was laid out last (`scrollTo`). */
  declare private gaveHeight: boolean;

  /** Where the next frame is to show this scroll view, and what Lynx was asked for (`drawAt`). */
  declare private nextPlace: { readonly place: () => number; asked: number } | undefined;

  /** What every node starts with. The prototype has it (see the class), so a node has only what became different. */
  static startAlike(): void {
    const every = NativeNode.prototype;
    every.ownerDocument = nativeDocument;
    every.isPage = false;
    every.logicalEvents = NONE;
    every.isShape = false;
    every.redrawing = false;
    every.inputType = null;
    every.autoSizedImage = true;
    every.hiddenAsItLeft = false;
    every.isFixedOver = false;
    every.isLevelOff = false;
    every.rate = 1;
    every.generated = NONE;
    every.blursBackdrop = false;
    every.placeClasses = '';
    every.isPiece = false;
    every.isLaidOut = false;
    every.isInRow = false;
    every.allClasses = '';
    every.shownClasses = '';
    every.lastClick = 0;
    every.scrollPosition = { scrollTop: 0, scrollLeft: 0, scrollHeight: 0, scrollWidth: 0 };
    every.shownHeight = 0;
    every.gaveHeight = false;
    every.stuckState = { kind: 'flow', by: 0 };
    every.recolors = false;
    every.isPaused = false;
    every.inert = false;
    every.holdsImages = false;
    every.isFollowing = false;
    every.fillsFrame = false;
    every.toldOpen = false;
    every.isToggling = false;
  }

  constructor(
    readonly nodeType: NodeType,
    /** The Lynx element, for a native element or a text inside `<Text>`. A text may get it late. */
    public element?: ElementRef,
    /** An element's tag in lowercase: `view`, `textinput`, `title`. */
    readonly localName = '',
    data = '',
    kind?: NativeKind,
  ) {
    super();
    this.text = data;
    this.shownWords = data;
    if (kind !== undefined) {
      this.kind = kind;
      this.runtime = getActiveApplicationRuntime();
    }
  }

  /** A native element for `tag`, made on the page with this unique id. */
  static element(tag: string, pageId: number, deferClasses = false, initialWords = false): NativeNode {
    if (HEAD_TAGS.has(tag) || (HTML && SILENT_TAGS.has(tag))) {
      return new NativeNode(ELEMENT, undefined, tag);
    }
    if (HTML && tag === 'option') {
      // Shown in the sheet its `<select>` opens, and nowhere on the page.
      const option = new NativeNode(ELEMENT, undefined, tag);
      option.field = new Field(option, 'option');
      return option;
    }

    const kind = nativeKind(tag);
    const element = initialWords ? __CreateText(pageId) : kind.create(pageId);
    const node = new NativeNode(ELEMENT, element, tag, '', kind);
    node.pageId = pageId;
    if (kind.attributeStyle !== undefined) {
      node.showStyle();
    }
    nodesById?.set(__GetElementUniqueID(element), new WeakRef(node));

    // A link listens for presses itself, to follow its `href` when nothing else stops it. A dialog closes when
    // the person presses beside what is in it, and a control does what it is there for.
    if (PRESSED_TAGS.has(tag)) {
      node.bind('click');
    }
    if (HTML && HTML_TAGS.has(tag)) {
      node.becomeHtml(deferClasses, initialWords);
    }

    // A scroll view keeps its position, whether or not the app listens for it, and its own height:
    // how much of its content shows at once.
    if (tag === 'scrollview') {
      node.followScrolling();
    }
    if (HTML && tag === 'audio') {
      node.sound = new Sound(() => mediaAddress(node.getAttribute('src')), (event) => node.runFromPage(() => node.fire(event, false)));
    }
    if (tag === 'video') {
      node.playback = new Playback(element, (method, parameters) => node.invoke(method, parameters));
    }
    return node;
  }

  /** Have what an HTML element has beside its Lynx element: its first styles, its layout or its state. */
  private becomeHtml(deferClasses = false, initialWords = false): void {
    if (!HTML) {
      return;
    }
    const { localName } = this;
    if (isFlowTag(localName)) {
      this.flow = new Flow(this, initialWords);
    }
    if (localName === 'dialog') {
      this.modal = new Modal(this.pageId!, this.element!, () => this.pressedBeside());
    }
    if (localName === 'img' && ignoresPadding()) {
      // Lynxtron (desktop) ignores `auto-size` on `<image>`, so responsive `<img>`s without an
      // explicit height collapse to 0px. Listen for `load` once decoded and apply its aspect ratio.
      listen(this.element!, 'load', (event) => {
        const { width, height } = (event.detail ?? {}) as { readonly width?: unknown; readonly height?: unknown };
        if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
          this.intrinsicImage = { width, height };
          this.applyImageFit();
          this.showStyle();
          // Once for all the pictures that are ready by the next frame.
          afterDrawing(flushPage, flushPage);
        }
      }, {});
    }
    if (localName === 'button' || localName === 'select') {
      this.field = new Field(this, localName);
      if (localName === 'select') {
        this.field.dress();
      }
    } else if (localName === 'input' || localName === 'textarea') {
      if (localName === 'textarea' && ignoresPadding()) {
        this.frame = new TextFrame(this.pageId!, this.element!);
      }
      this.becomeField('text');
    }
    if (!deferClasses) {
      this.applyClasses();
    }
    if (localName in TAG_ROLES) {
      this.describe();
    }
  }

  /** Be the control for this type of `<input>`, or a `<textarea>`: a field for text, or a box that is on or off. */
  private becomeField(sort: Field['sort']): void {
    if (!HTML || this.field?.sort === sort) {
      return;
    }
    const wasText = this.field === undefined || this.field.sort === 'text';
    this.field = new Field(this, sort);
    if (sort === 'text') {
      if (!wasText) {
        this.kind = htmlTextFields.input;
        this.swapElement(this.kind.create(this.pageId!), false);
      }
      for (const event of ['input', 'focus', 'blur', 'keydown']) {
        if (!this.events.has(event)) {
          this.bind(event);
        }
      }
      return;
    }

    // Lynx has no such field: a box of our own in its place.
    for (const event of ['input', 'focus', 'blur', 'keydown']) {
      dropEntry(this.events, event);
    }
    this.kind = htmlBox;
    const box = htmlBox.create(this.pageId!);
    if (sort === 'checkbox' || sort === 'radio') {
      const mark = __CreateView(this.pageId!);
      __SetClasses(mark, 'aw-toggle-mark');
      __AppendElement(box, mark);
    } else if (sort === 'range') {
      this.field.slideIn(box);
    } else if (sort === 'color') {
      this.field.colorIn(box);
    }
    this.swapElement(box, false);
    this.describe();
  }

  /**
   * Have another Lynx element in place of this node's, as what it is has changed (`flow.ts`, `becomeField`): with
   * its attributes, its classes and its listeners, and where the old one stood. The children are the caller's to
   * move.
   */
  swapElement(next: ElementRef, wasShown: boolean): void {
    const previous = this.element!;
    this.element = next;
    nodesById?.set(__GetElementUniqueID(next), new WeakRef(this));
    silence(previous);
    for (const { native, nativeName, options } of this.events.values()) {
      if (nativeName !== '') {
        listen(next, nativeName, native, options);
      }
    }
    if (this.flow?.scrolls !== undefined) {
      this.followScrolling();
    }
    this.allClasses = '';
    this.shownClasses = '';
    this.applyClasses();
    this.showStyle();
    for (const name of this.attributes.keys()) {
      if (name !== 'class' && name !== 'style' && name !== 'type' && !name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
        this.applyAttribute(name);
      }
    }
    if (this.localName in TAG_ROLES) {
      this.describe();
    }

    if (this.modal !== undefined) {
      this.modal.replace(previous, next);
      return;
    }
    const flow = this.parentNode?.flow;
    const holder = flow === undefined ? (this.parentNode === null ? undefined : __GetParent(previous)) : flow.holderOf(previous);
    if (holder !== undefined && holder !== null) {
      __InsertElementBefore(holder, next, previous);
      takeOut(holder, previous, wasShown);
      flow?.replaced(previous, next);
    }
  }

  setPlaceClasses(classes: string): void {
    if (classes !== this.placeClasses) {
      this.placeClasses = classes;
      this.applyClasses();
    }
  }

  setPiece(isPiece: boolean): void {
    if (isPiece !== this.isPiece) {
      this.isPiece = isPiece;
      this.applyClasses();
    }
  }

  setLaidOut(isLaidOut: boolean): void {
    if (isLaidOut !== this.isLaidOut) {
      this.isLaidOut = isLaidOut;
      this.applyClasses();
    }
  }

  setInRow(isInRow: boolean): void {
    if (isInRow !== this.isInRow) {
      this.isInRow = isInRow;
      this.applyClasses();
    }
  }

  setAcross(classes: string | undefined, beside: string | undefined): void {
    if (classes !== this.across) {
      this.across = classes;
      this.applyClasses();
    }
    if (beside !== this.besideWidth) {
      this.besideWidth = beside;
      this.showStyle();
    }
  }

  /** For an element that keeps to the top as the page scrolls, where Lynx itself has no such thing (`sticky.ts`). */
  declare private stuck: Sticky | undefined;
  /** Current desktop sticky positioning state (in-flow offset or `position: fixed` pin). */
  declare private stuckState: StickyState;
  /** Native-only in-flow spacer inserted before `this.element` while pinned `position: fixed`. */
  declare private stuckSpacer: ElementRef | undefined;

  /** Stick to the top of what scrolls this element, if its style says so. */
  keepSticky({ sticky, top = 0 }: Hints): void {
    const scroller = sticky === true && !hasSticky() ? this.scrollerAround() : undefined;
    if (scroller !== this.stuck?.scroller) {
      this.letGo();
      if (scroller !== undefined) {
        const canPin = () => scroller === pageScroller() && !this.isInLayer;
        this.stuck = new Sticky(
          () => this.element,
          () => this.parentNode?.element,
          () => this.stuckSpacer,
          scroller,
          canPin,
          top,
          (state) => this.applySticky(state),
        );
      }
      this.showStyle();
    }
    if (this.stuck !== undefined) {
      this.stuck.top = top;
    }
  }

  /** Whether a box around it is a layer of its own to Lynx, by its `opacity` or `transform`. */
  private get isInLayer(): boolean {
    return ancestorsOf(this).some((node) => node !== this && node.allClasses !== '' && hintsOf(node).layer === true);
  }

  /** Apply a desktop sticky state change, keeping an in-flow native spacer whenever pinned `position: fixed`. */
  private applySticky(state: StickyState): void {
    if (this.element === undefined || isDestroyed()) {
      return;
    }
    if (state.kind === 'fixed') {
      const spacerStyle = `width: ${state.width}px; height: ${state.height}px; flex-shrink: 0; pointer-events: none;`;
      if (this.stuckSpacer === undefined) {
        const holder = __GetParent(this.element);
        if (holder === null || holder === undefined) {
          return;
        }
        this.stuckSpacer = __CreateView(this.pageId!);
        __SetInlineStyles(this.stuckSpacer, spacerStyle);
        __InsertElementBefore(holder, this.stuckSpacer, this.element);
      } else {
        __SetInlineStyles(this.stuckSpacer, spacerStyle);
      }
    } else {
      this.removeStickySpacer();
    }
    this.stuckState = state;
    this.showStyle();
  }

  /** Remove the temporary native spacer used while a desktop sticky element is pinned `position: fixed`. */
  private removeStickySpacer(): void {
    if (this.stuckSpacer !== undefined) {
      const holder = __GetParent(this.stuckSpacer);
      if (holder !== null && holder !== undefined) {
        __RemoveElement(holder, this.stuckSpacer);
      }
      this.stuckSpacer = undefined;
    }
  }

  /** Stick no more. */
  private letGo(): void {
    const wasFixed = this.stuckState.kind === 'fixed';
    this.stuck?.stop();
    this.stuck = undefined;
    this.removeStickySpacer();
    this.stuckState = { kind: 'flow', by: 0 };
    if (wasFixed && this.element !== undefined && !isDestroyed()) {
      // Desktop Lynx (Clay) crashes with an access violation (0xC0000005) if an ancestor is detached
      // or hidden in the same flush as unpinning a `position: fixed` descendant. Flush the unpin first.
      this.showStyle();
      flushPage();
    }
  }

  /** The nearest scroll view around this element, or the page's. None for one in a list, whose rows Lynx places itself. */
  private scrollerAround(): ElementRef | undefined {
    for (const node of ancestorsOf(this).slice(1)) {
      if (node.list !== undefined) {
        return undefined;
      }
      if (node.isScrollable) {
        return node.element;
      }
    }
    return pageScroller();
  }

  /** The `z-index` it has in place of its own, to lie over the fixed element it is in. */
  declare private raisedTo: number | undefined;

  /**
   * On the web, a `position: fixed` element within another lies over it, whatever its `z-index` is: that counts only
   * within the outer one. Lynx has all of them side by side, so an outer one with a higher `z-index` covered what is in
   * it, and took every touch.
   */
  keepOver({ fixed, level = 0 }: Hints): void {
    let least = level;
    if (fixed === true) {
      for (const node of ancestorsOf(this).slice(1)) {
        const around = node.allClasses === '' ? {} as Hints : hintsOf(node);
        if (around.fixed === true) {
          least = Math.max(least, around.level ?? 0);
        }
      }
    }
    const raised = least > level ? least : undefined;
    if (raised !== this.raisedTo) {
      this.raisedTo = raised;
      this.showStyle();
    }
    this.noteIfFixed();
  }

  layerChanged(): void {
    boxChangedLayer(this);
  }

  /** Whether it is `position: fixed` and has a `z-index`, so that it has to be kept in the window (`fixed.ts`). */
  declare private isFixedOver: boolean;

  /** Find that out, by its classes and its own `style`. */
  private noteIfFixed(): void {
    const { fixed, zIndex } = this.allClasses === '' ? {} as Hints : hintsOf(this);
    const own = this.getAttribute('style') ?? '';
    if (fixed !== true && !this.isFixedOver && !own.includes('fixed')) {
      return;
    }
    const isFixed = fixed === true || /(?:^|;)\s*position\s*:\s*fixed/i.test(own);
    const isFixedOver = isFixed && (zIndex === true || this.raisedTo !== undefined || /(?:^|;)\s*z-index\s*:/i.test(own));
    if (isFixedOver !== this.isFixedOver) {
      this.isFixedOver = isFixedOver;
      noteFixed(this, isFixedOver);
    }
  }

  /** Whether its `z-index` is 0 for this one flush, to be hung in the window again. */
  declare private isLevelOff: boolean;

  setLevelOff(isOff: boolean): void {
    this.isLevelOff = isOff;
    this.showStyle();
  }

  /** For a box in a grid whose height comes from its `aspect-ratio`: that, how wide it was laid out, and how to stop hearing of it. */
  declare private ratioBox: { ratio: number; width: number; readonly stop: () => void } | undefined;

  /**
   * Have the height that the box's `aspect-ratio` gives it, in pixels.
   *
   * Lynx's grid works out how tall its rows are before it knows how wide its columns are, so a box like this has no
   * height there yet, and what is below it was cut off. A height in pixels it counts right.
   */
  keepRatio({ ratio }: Hints): void {
    const inGrid = typeof ratio === 'number' && ancestorsOf(this).some((node) => node !== this && node.allClasses !== '' && hintsOf(node).grid === true);
    if (!inGrid) {
      if (this.ratioBox !== undefined) {
        this.ratioBox.stop();
        this.ratioBox = undefined;
        this.showStyle();
      }
      return;
    }
    if (this.ratioBox !== undefined) {
      if (this.ratioBox.ratio !== ratio) {
        this.ratioBox.ratio = ratio as number;
        this.showStyle();
      }
      return;
    }
    const stop = this.hearSize(({ width }) => {
      if (this.ratioBox === undefined || typeof width !== 'number' || Math.abs(width - this.ratioBox.width) < 0.5) {
        return;
      }
      this.ratioBox.width = width;
      this.showStyle();
    });
    this.ratioBox = { ratio: ratio as number, width: 0, stop };
  }

  /** For a grid with as many columns as fit (`repeat(auto-fill, minmax(84px, 1fr))`): what it asks for, and what it has. */
  declare private filling: {
    columns: NonNullable<Hints['columns']>;
    gap: number;
    children: number;
    width: number | undefined;
    count: number;
    /** Hear of its size no more. */
    readonly stop: () => void;
  } | undefined;

  /**
   * Have as many columns as fit. Lynx cannot count them itself, so the page does as the grid is laid out. Until then
   * it takes the grid to be as wide as the page.
   */
  fillColumns({ columns, gap = 0 }: Hints, children: number): void {
    if (columns === undefined || columns === null) {
      if (this.filling !== undefined) {
        this.filling.stop();
        this.filling = undefined;
        this.showStyle();
      }
      return;
    }
    const stop = this.filling?.stop ?? this.hearSize(({ width }) => {
      if (this.filling !== undefined && typeof width === 'number' && width !== this.filling.width && width !== 0) {
        this.filling.width = width;
        this.countColumns();
      }
    });
    this.filling = { columns, gap, children, width: this.filling?.width, count: this.filling?.count ?? 0, stop };
    this.countColumns();
  }

  /** Count the columns, and show them if they are others than before. */
  private countColumns(): void {
    const filling = this.filling!;
    const { columns, gap, children, count } = filling;
    const width = filling.width ?? (globalThis as { readonly innerWidth?: number }).innerWidth ?? 0;
    const fitting = Math.max(1, Math.floor((width + gap) / (columns.least + gap)));
    filling.count = columns.stretch === true ? Math.max(1, Math.min(fitting, children)) : fitting;
    if (filling.count !== count) {
      this.showStyle();
    }
  }

  /** The `<select>` this is, or is an option of. */
  private get choice(): Field | undefined {
    const select = this.localName === 'select' ? this : ancestorsOf(this).find((node) => node.localName === 'select');
    return select?.field;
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
        const raw = drawing.written ?? drawingOf(drawing);
        const content = /currentcolor/i.test(raw)
          ? withCurrentColor(raw, drawing.inheritedColor())
          : raw;
        __SetAttribute(drawing.element!, 'content', content);
      }
    });
  }

  /** The nearest CSS `color` on this node or its ancestors, used to fill `currentColor` in `<svg>`. */
  private inheritedColor(): string | undefined {
    for (let current: NativeNode | null = this; current !== null; current = current.parentNode) {
      const inline = current.getAttribute('style');
      if (inline !== null) {
        const match = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(inline);
        if (match !== null) {
          const value = match[1]!.trim();
          if (value !== '' && !/^inherit$|^currentcolor$/i.test(value) && !value.includes('var(')) {
            return value;
          }
        }
      }
      if (current.allClasses !== '') {
        const color = colorOf(current);
        if (color !== undefined) {
          return color;
        }
      }
    }
    return pageColor();
  }

  /** The colors in what is here may be others now, as this element's `style` sets variables or a color. */
  private recolorDrawings(): void {
    if (!this.recolors && /--|(?:^|;)\s*color\s*:/.test(this.getAttribute('style') ?? '')) {
      this.recolors = true;
      beforeFlush(() => {
        this.recolors = false;
        this.redrawDrawings();
      });
    }
  }

  /** Whether that is to come with the next flush. */
  declare private recolors: boolean;

  /** Re-render any descendant `<svg>` elements after an ancestor's color or page theme changes. */
  redrawDrawings(): void {
    if (this.localName === DRAWING_TAG) {
      this.redraw();
      return;
    }
    for (const child of this.childNodes) {
      if (child.nodeType === ELEMENT) {
        child.redrawDrawings();
      }
    }
  }

  /**
   * The Lynx element that stands on the page for this node: its own, or the one around it. Everything
   * about where the node is goes by this one.
   */
  get outerElement(): ElementRef | undefined {
    return this.pull?.element ?? this.modal?.layer ?? this.frame?.element ?? this.element;
  }

  /** What holds this scroll view's children, when that is not the element itself. */
  private get keeper(): RowList | PagedView | Flow | undefined {
    return this.list ?? this.pager ?? this.flow;
  }

  /** Whether what this node holds is drawn, and not shown as elements. */
  private get holdsShapes(): boolean {
    return this.isShape || this.localName === DRAWING_TAG;
  }

  /** Whether this node scrolls its content: a `<ScrollView>`, a virtualized list, or an HTML box with `overflow: auto`. */
  get isScrollable(): boolean {
    return this.localName === 'scrollview' || this.list !== undefined || this.flow?.scrolls !== undefined;
  }

  get hearsScrolling(): boolean {
    return (this.events.get('scroll')?.listeners.size ?? 0) > 0;
  }

  private followScrolling(): void {
    if (!this.events.has('scroll')) {
      this.bind('scroll');
    }
    listen(this.element!, 'layoutchange', (event) => {
      const { height } = (event.detail ?? {}) as { readonly height?: unknown };
      if (typeof height === 'number') {
        this.shownHeight = height;
        this.laidOutAnew();
      }
    }, {});
    // Lynx says how large the content is only as it scrolls. A chat asks for it before, to open at its end.
    const content = this.flow?.inner;
    if (content !== undefined) {
      listen(content, 'layoutchange', (event) => {
        const { width, height } = (event.detail ?? {}) as { readonly width?: unknown; readonly height?: unknown };
        if (typeof width === 'number' && typeof height === 'number') {
          this.scrollPosition = { ...this.scrollPosition, scrollWidth: width, scrollHeight: height };
          this.gaveHeight = false;
          this.laidOutAnew();
        }
      }, {});
    }
  }

  /**
   * Make this container Lynx's list. `virtualize` is written in the markup (on `<ScrollView>` or any
   * HTML scroll container such as `<div>` or `<ul>`), so it is set on an element just made, before it
   * has children, listeners or a place: the new Lynx `<list>` takes the old element's place.
   */
  private becomeList(): void {
    if (this.list === undefined) {
      this.mustBeNew('virtualize');
      if (this.flow !== undefined) {
        this.flow.leavePage();
        this.flow = undefined;
      }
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
      const tag = this.localName === 'scrollview' ? 'ScrollView' : this.localName;
      throw new Error(`auwla: \`${attribute}\` is part of how a <${tag}> is made. Write it as \`${attribute}\`, not as a value that changes.`);
    }
  }

  /** Have `element` in place of the Lynx element made for this node, as its attribute `because` asks. */
  private becomeElement(element: ElementRef, because: string): void {
    this.element = element;
    this.shownClasses = '';
    nodesById?.set(__GetElementUniqueID(this.element), new WeakRef(this));
    this.events = NONE;
    if (this.localName === 'scrollview' || this.list !== undefined) {
      this.followScrolling();
    }
    for (const name of this.attributes.keys()) {
      if (name !== because) {
        this.applyAttribute(name);
      }
    }
    if (this.shownClasses === '' && (HTML && HTML_TAGS.has(this.localName) || this.attributes.size > 0)) {
      this.applyClasses();
    }
  }

  /** Whether cloning this template node should start directly as a Lynx `<text>` element. */
  private prefersTextElement(): boolean {
    if (!HTML || this.flow === undefined || this.field !== undefined || this.modal !== undefined || this.childNodes.length === 0) {
      return false;
    }
    let hasNonEmptyText = false;
    for (let i = 0; i < this.childNodes.length; i++) {
      const child = this.childNodes[i]!;
      if (child.nodeType === TEXT) {
        if (child.text !== '') hasNonEmptyText = true;
      } else if (child.localName !== 'br') {
        return false;
      }
    }
    if (!hasNonEmptyText && !TEXT_FIRST_TAGS.has(this.localName)) {
      return false;
    }
    const hints = hintsFor(this.allClasses);
    return hints.display !== 'flex' && hints.display !== 'inline-flex' && hints.scroll === undefined && hints.boxed !== true;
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
    } else if (this.isShape) {
      copy = NativeNode.shape(this.localName);
      if (this.attributes.size > 0) {
        copy.attributes = new Map(this.attributes);
      }
    } else {
      const hasAttrs = this.attributes.size > 0;
      const initialWords = deep && this.prefersTextElement();
      // Batch static template attributes so `applyClasses` (and Lynx `__SetClasses`) runs once
      // per cloned element instead of once per `becomeHtml` / `data-aw-s-*` / `class` attribute.
      copy = NativeNode.element(this.localName, this.pageId ?? activePageId(), hasAttrs, initialWords);
      if (hasAttrs) {
        copy.attributes = new Map(this.attributes);
        copy.applyBatchedAttributes();
      }
    }

    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(child.cloneNode(true));
      }
    }
    return copy;
  }

  /** Apply all static attributes copied by `cloneNode` with a single `applyClasses()` pass. */
  private applyBatchedAttributes(): void {
    if (this.element === undefined || this.kind === undefined) {
      return;
    }
    let needsStyle = false;
    let needsDescribe = false;
    let needsClasses = HTML && HTML_TAGS.has(this.localName);
    const attrFilters = selectedAttributes();

    // Handle structural attributes (`virtualize`, `pages`, `input[type]`) before applying classes.
    if (this.attributes.has('virtualize')) {
      this.becomeList();
      return;
    }
    if (this.attributes.has('pages')) {
      this.becomePager();
      return;
    }
    if (HTML && this.localName === 'input' && this.attributes.has('type')) {
      this.inputType = this.getAttribute('type');
      this.becomeField(inputSort(this.inputType));
    }

    for (const [name, value] of this.attributes) {
      if (name === 'type' && HTML && this.localName === 'input') {
        continue;
      }
      if (this.modal !== undefined && name === 'open') {
        this.modal.show(this.open);
      }
      if (this.sound !== undefined && name === 'src') {
        this.sound.changed();
      }
      if (name === 'autoplay' || name === 'autoPlay') {
        if (isOn(value)) this.play();
        continue;
      }
      if (name === 'page') {
        this.pager?.show(Number(value));
        continue;
      }
      if (HTML && this.field?.sort === 'range' && /^(?:value|min|max|step)$/.test(name)) {
        this.field.showRange();
      }
      if (HTML && this.field?.sort === 'color' && name === 'value') {
        this.field.showColor();
      }
      if (name === 'class' || name === 'disabled' || name === 'checked' || name === 'rows' || name === 'aria-current'
        || name.startsWith(SCOPE_ATTRIBUTE_PREFIX)
        || (attrFilters.length > 0 && attrFilters.some((attribute) => attribute.name === name))) {
        needsClasses = true;
      }
      if (name === 'style' || (this.kind.attributeStyle !== undefined && /^(?:width|height)$/.test(name))) {
        needsStyle = true;
        this.noteIfFixed();
        continue;
      }
      if (isAccessibilityAttribute(name)) {
        needsDescribe = true;
        continue;
      }
      if (name !== 'class') {
        this.kind.applyAttribute?.(this.element, name.toLowerCase(), value);
      }
    }
    if (needsClasses) {
      this.applyClasses();
    }
    if (needsStyle) {
      this.showStyle();
    }
    if (needsDescribe) {
      this.describe();
    }
  }

  /** The page's root, which everything shown descends from. */
  static page(element: ElementRef): NativeNode {
    const page = new NativeNode(ELEMENT, element, 'page');
    page.isPage = true;
    showPageStyle(element);
    if (HTML) {
      page.scroller = addPageScroller(element);
    }
    attachPage(page);
    hearOutside((type) => page.listenOnPage(type));
    return page;
  }

  /**
   * Something listens on `document` or `window` for this. An element with a listener passes the event on itself
   * (`deliver`). One that nothing on the page wants comes to the page's own element.
   */
  private listenOnPage(type: string): void {
    const source = POINTER_EVENTS[type];
    if (source === undefined) {
      return;
    }
    listen(this.element!, source.native, (lynxEvent: ElementEvent) => {
      const runtime = this.childNodes.find((child) => child.runtime !== undefined)?.runtime;
      if (runtime === undefined) {
        return;
      }
      runWithApplicationRuntime(runtime, () => {
        const event = new NativeEvent(type, lynxEvent, this.targetOf(lynxEvent), { bubbles: true });
        event.path = ancestorsOf(event.target as NativeNode);
        passOutside(event);
        commit();
      });
      flushPage();
    }, {});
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

    const flow = this.parentNode?.flow;
    if (flow !== undefined) {
      if (this.element !== undefined) {
        this.showText();
      }
      // Words where there were none, or none where there were.
      flow.update();
    } else if (this.parentNode?.localName === 'option') {
      this.parentNode.choice?.showChoice();
    } else if (this.element !== undefined) {
      // A raw text inside <Text>: Lynx updates the label in place.
      this.showText();
    } else if (value !== '' && this.nodeType === TEXT && this.parentNode?.element !== undefined) {
      // Lynx shows text only inside a text element; outside one it would silently vanish.
      throw new Error(
        `auwla: the text "${value}" is not inside a <Text>. Native hosts show text only in <Text>.`,
      );
    }
  }

  /**
   * Have the Lynx text of this text node show its words, with the letters that the style around it asks for
   * (`text-transform`). `data` keeps them as the app wrote them, as on the web.
   */
  showText(): void {
    const words = lettersAsShown(this.text, this.parentNode);
    if (this.element === undefined) {
      if (words !== '') {
        this.element = __CreateRawText(words);
      }
    } else if (words !== this.shownWords) {
      __SetAttribute(this.element, 'text', words);
      pageChanged();
    }
    this.shownWords = words;
  }

  renewText(): void {
    this.element = undefined;
  }

  /** The value of a variable that this element's own `style` sets: `style="--accent: #b85d43"`. */
  ownVariable(name: string): string | undefined {
    const inline = this.attributes.get('style');
    return inline === undefined || !inline.includes(name) ? undefined : variablesIn(inline).get(name);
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

  /** Put these words where all that is in the element was, as in the DOM. */
  set textContent(value: unknown) {
    const words = value == null ? '' : String(value);
    if (this.nodeType === TEXT || this.nodeType === COMMENT) {
      this.data = words;
    } else if (words === '') {
      this.replaceChildren();
    } else {
      this.replaceChildren(words);
    }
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
   * removed earlier comes back with all that was in it.
   */
  insertBefore(node: NativeNode, before: NativeNode | null): NativeNode {
    if (before !== null && before.parentNode !== this) {
      throw new Error('auwla: the insertion anchor must belong to its parent.');
    }
    if (node === before) {
      return node;
    }

    pageChanged();
    if (node.nodeType === FRAGMENT) {
      for (const child of [...node.childNodes]) {
        this.insertBefore(child, before);
      }
      return node;
    }

    node.parentNode?.detach(node);
    if (this.list !== undefined) {
      // Off-screen virtualized rows defer `flow.settle()` until Lynx asks for them (`prepareForList`).
      if (!this.list.hasItem(node)) {
        node.pauseFlows();
      }
    } else if (this.pager !== undefined) {
      // A page is put in as it is: it must be what it is going to be.
      node.resumeFlows();
      node.flow?.settle(false);
    } else {
      node.resumeFlows();
    }
    if (node.nodeType === TEXT && node.element === undefined && this.localName === 'text' && !this.isShape) {
      // Made without knowing where it would go, as the runtime makes a `<Text {...props}>` whole.
      node.element = __CreateRawText(node.text);
    }
    if (node.nodeType === TEXT && this.localName === 'text' && !this.isShape && stylesChangeLetters()) {
      // Once the classes around it are there too.
      beforeFlush(() => node.showText());
    }
    if (node.nodeType === TEXT && node.element === undefined && node.text !== '' && this.element !== undefined && this.flow === undefined && !this.holdsShapes) {
      throw new Error(`auwla: the text "${node.text}" is not inside a <Text>. Native hosts show text only in <Text>, and in HTML tags.`);
    }
    // In a fragment it is still off the page, as a page that rests there is (`kept-pages.ts`).
    if (this.nodeType !== FRAGMENT) {
      if (node.outerElement !== undefined) {
        removeNow(node.outerElement);
        node.showAgain();
      }
      node.takeBack();
    }

    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    if (node.localName === 'img' || node.holdsImages) {
      for (let around: NativeNode | null = this; around !== null && !around.holdsImages; around = around.parentNode) {
        around.holdsImages = true;
      }
    }
    if (HTML && node.isToggle && this.nodeType === ELEMENT) {
      node.applyClasses();
    }
    if (HTML && this.nodeType === ELEMENT) {
      node.refreshImageFits();
    }

    if (this.holdsShapes) {
      this.redraw();
    }
    if (this.localName === 'select' || this.localName === 'option') {
      this.choice?.showChoice();
    }
    if (this.keeper !== undefined) {
      this.keeper.update();
      if (watcher !== null && this.flow !== undefined && node.kind !== undefined && (this.parentNode !== null || this.isPage) && this.isConnected) {
        watcher.entered(this, node);
      }
    } else if (this.element !== undefined && node.outerElement !== undefined) {
      // Logical anchors may sit between native siblings: insert before the next native one.
      const next = node.nextNativeSibling();
      const holder = this.scroller ?? this.element;
      if (next === null) {
        __AppendElement(holder, node.outerElement);
      } else {
        __InsertElementBefore(holder, node.outerElement, next.outerElement);
      }
      if (watcher !== null && (this.parentNode !== null || this.isPage) && this.isConnected) {
        watcher.entered(this, node);
      }
    }

    return node;
  }

  /**
   * Remove `node` from the page, with everything in it (`putAway`). It keeps its children, in case the runtime
   * inserts it again.
   */
  removeChild(node: NativeNode): NativeNode {
    if (node.parentNode !== this) {
      throw new Error('auwla: the removed node must belong to its parent.');
    }

    let holdsHung = false;
    if (!isDestroyed()) {
      if (watcher !== null && node.kind !== undefined && this.element !== undefined && this.isConnected) {
        watcher.leaves(this, node);
      }
      holdsHung = node.putAway();
    }
    this.detach(node, holdsHung);
    return node;
  }

  /**
   * Take `node` off the page as a page that rests is (`kept-pages.ts`): it will be back as it is. So on the desktop nothing
   * is written to its Lynx elements. Lynx there did not survive a page whose elements were hidden as they left, and shown
   * again as they came back: after a few times it went round in its next flush for ever.
   */
  setAside(node: NativeNode): void {
    let holdsHung = false;
    if (!isDestroyed()) {
      if (watcher !== null && node.kind !== undefined && this.element !== undefined && this.isConnected) {
        watcher.leaves(this, node);
      }
      holdsHung = node.putAway(true) && !isDesktop();
    }
    this.detach(node, holdsHung, true);
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  /**
   * Take `node` out of this node's children, and its Lynx element out of this one's. While the
   * host is closing, Lynx tears the layout down itself and rejects changes, so only the tree
   * here changes then.
   *
   * A view with a wrapper in it that was just emptied is hidden, and leaves after the next flush (`flush.ts`). And so does
   * one with something in it that Lynx hangs further out (`isHungElsewhere`). When the box around it is hidden in the same
   * update, as where a chat closes and its half of the page with it, Android's Lynx leaves that thing on the screen.
   */
  private detach(node: NativeNode, holdsHung = false, isKept = false): void {
    pageChanged();
    if (this.holdsShapes) {
      this.redraw();
    }
    // In an element laid out as HTML, it may stand in a line of its own (`flow.ts`).
    const holder = this.flow === undefined
      ? (this.keeper === undefined ? this.scroller ?? this.element : undefined)
      : node.outerElement === undefined ? undefined : this.flow.holderOf(node.outerElement);
    this.keeper?.update();
    if (holder !== undefined && node.outerElement !== undefined && !isDestroyed()) {
      // One that is kept is not destroyed, so what is still to leave it can do so later.
      if (holdsHung || (!isKept && holdsEmptiedView(node.element!))) {
        removeOnceEmptied(holder, node.outerElement);
        node.hiddenAsItLeft = true;
      } else {
        __RemoveElement(holder, node.outerElement);
      }
      this.flow?.forget(node.outerElement);
    }

    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    if (this.localName === 'select' || this.localName === 'option') {
      this.choice?.showChoice();
    }
  }

  /**
   * This node leaves the page, with all that is in it. Its Lynx element goes as a whole, as in React on Lynx: Lynx
   * takes everything in it off the screen. **Taking the children out first leaves some of them there**: one with a
   * `z-index` is drawn from further out, and Lynx looks for those only in what leaves.
   *
   * So all there is to do is to stop what goes on by itself: a sound, a list's news, a pager's timer. And to take the
   * listeners off, or none of it would ever leave the memory (`listeners.ts`).
   *
   * Returns whether something in it is drawn from further out, for `detach`.
   */
  private putAway(isKept = false): boolean {
    if (this.away === undefined) {
      const elements = new Set([this.element, this.outerElement, this.flow?.inner].filter((element) => element !== undefined));
      this.away = [...elements].map((element) => ({ element, all: silence(element) }));
    }
    if (this.typing === 'here') {
      setActiveElement(null);
    }
    // Unpin any desktop `position: fixed` sticky elements (here and in descendants) and flush BEFORE
    // hiding (`display: none`) or detaching any ancestor.
    this.letGo();
    this.sound?.close();
    this.list?.close();
    this.pager?.close();
    this.flow?.leavePage();
    if (this.isFixedOver) {
      noteFixed(this, false);
    }
    let holdsHung = false;
    for (const child of this.shownNodes) {
      holdsHung = child.putAway(isKept) || holdsHung;
    }
    if (this.element !== undefined && this.isHungElsewhere()) {
      holdsHung = true;
      if (!isKept && isDesktop() && !this.hiddenAsItLeft) {
        // On desktop Lynx (Lynxtron), removing an ancestor can leave a deep `z-index` descendant
        // painted on screen unless the `z-index` element itself is hidden as it leaves.
        __SetInlineStyles(this.element, 'display: none;');
        this.hiddenAsItLeft = true;
      }
    }
    return holdsHung;
  }

  /**
   * Whether Lynx hangs this element's view further out than where it stands: one with a `z-index`, and on a phone a sticky
   * one, which gets a `z-index` (`raiseSticky`, `src/css/lynx-css.ts`), and one in the window.
   */
  private isHungElsewhere(): boolean {
    const { zIndex, fixed, sticky } = this.allClasses === '' ? {} as Hints : hintsOf(this);
    if (zIndex === true || (!isDesktop() && (fixed === true || sticky === true))) {
      return true;
    }
    const inline = this.getAttribute('style');
    return inline !== null && (/(?:^|;)\s*z-index\s*:/i.test(inline) || (!isDesktop() && /(?:^|;)\s*position\s*:\s*(?:fixed|sticky)/i.test(inline)));
  }

  /** It is back on the page, with all that is in it. */
  private takeBack(): void {
    if (this.away !== undefined) {
      this.away.forEach(({ element, all }) => listenAgain(element, all));
      this.away = undefined;
      this.showAgain();
      this.list?.reopen();
      this.pager?.reopen();
      this.flow?.comeBack();
      if (this.isFixedOver) {
        noteFixed(this, true);
      }
      if (this.flow !== undefined && !hasSticky() && this.allClasses !== '') {
        // Once it is in its place again, for what scrolls it may be another.
        beforeFlush(() => this.keepSticky(this.isConnected ? hintsOf(this) : {}));
      }
      this.shownNodes.forEach((child) => child.takeBack());
    }
  }

  /** @internal Called by `RowList` (`componentAtIndex`) just before attaching this row to a `list-item`. */
  prepareForList(): void {
    this.resumeFlows();
    this.settleFlows();
  }

  /** Whether this and all that was in it waits for a list to ask for it (`pauseFlows`). */
  declare private isPaused: boolean;

  private pauseFlows(): void {
    this.isPaused = true;
    this.flow?.pause();
    for (const child of this.shownNodes) {
      child.pauseFlows();
    }
  }

  /** Go on with what `pauseFlows` stopped. Every element put anywhere comes here, and only a list's rows were stopped. */
  private resumeFlows(): void {
    if (!this.isPaused) {
      return;
    }
    this.isPaused = false;
    this.flow?.resume();
    for (const child of this.shownNodes) {
      child.resumeFlows();
    }
  }

  private settleFlows(): void {
    if (this.flow !== undefined) {
      this.flow.settle(false);
      return;
    }
    for (const child of this.shownNodes) {
      child.settleFlows();
    }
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
    this.attributes = withEntry(this.attributes, name, String(value));
    if (this.holdsShapes) {
      this.redraw();
    }
    this.applyAttribute(name);
  }

  removeAttribute(name: string): void {
    dropEntry(this.attributes, name);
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

  /** A control's value: the text of a field, the option a `<select>` stands on. */
  get value(): string {
    return this.field?.value ?? (this.element === undefined ? '' : inputText(this.element) ?? '');
  }

  /** A text input's text, which compiled code writes as a property. */
  set value(value: unknown) {
    if (this.field !== undefined) {
      this.field.value = value == null ? '' : String(value);
      this.choice?.showChoice();
    } else if (this.element !== undefined) {
      this.kind?.applyValue?.(this, value == null ? '' : String(value));
    }
  }

  /**
   * What is in the element, as HTML text. A native page has no parser for it, except for the one thing it is
   * needed for: a drawing, `<svg …>…</svg>`, which Lynx takes as text anyway.
   */
  set innerHTML(html: unknown) {
    const text = String(html ?? '').trim();
    const drawing = /^<svg\b([^>]*)>[^]*<\/svg>$/.exec(text);
    if (text !== '' && (drawing === null || this.flow === undefined)) {
      throw new Error('auwla: on a native page, `innerHTML` takes one <svg> and no other HTML. Write the rest as markup, or show it in a <WebView html={…}>.');
    }
    this.replaceChildren();
    if (drawing === null) {
      return;
    }
    const svg = NativeNode.element(DRAWING_TAG, this.pageId!);
    svg.written = text;
    for (const [, name, value] of drawing[1]!.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) {
      svg.setAttribute(name!, value!);
    }
    this.appendChild(svg);
  }

  /** Whether a checkbox or a radio button is on. */
  get checked(): boolean {
    return this.field?.checked ?? false;
  }

  set checked(on: unknown) {
    if (this.field !== undefined) {
      this.field.checked = Boolean(on);
    }
  }

  /** The files picked in an `<input type="file">`. */
  get files(): readonly File[] | null {
    return this.field?.sort === 'file' ? this.field.files : null;
  }

  get name(): string {
    return this.getAttribute('name') ?? '';
  }

  set name(value: string) {
    this.setAttribute('name', value == null ? '' : String(value));
  }

  /**
   * Where a link leads, as a whole address: `/stores` is `https://shop.dev/stores` here, and
   * `getAttribute('href')` gives it as written. Undefined for an element that is not a link.
   */
  get href(): string | undefined {
    if (this.localName !== 'a') {
      return undefined;
    }
    const written = this.getAttribute('href');
    if (written === null) {
      return '';
    }
    try {
      return new URL(written, shownAddress()).href;
    } catch {
      // Not an address, or relative to a page that has none: a browser gives it as written.
      return written;
    }
  }

  set href(address: unknown) {
    this.setAttribute('href', String(address));
  }

  get type(): string {
    return this.getAttribute('type') ?? { button: 'submit', input: 'text', select: 'select-one', textarea: 'textarea' }[this.localName] ?? '';
  }

  set type(value: string) {
    this.setAttribute('type', value == null ? '' : String(value));
  }

  /** The form a control is in. */
  get form(): NativeNode | null {
    return HTML ? formOf(this) as NativeNode | null : null;
  }

  /** The controls of a `<form>`. */
  get elements(): NativeNode[] {
    return HTML ? controlsIn(this) as NativeNode[] : [];
  }

  /** What `new FormData(form, submitter)` reads (`web-platform/form-data.ts`). */
  formEntries(submitter?: NativeNode | null): [string, string | File][] {
    if (!HTML || this.localName !== 'form') {
      throw new TypeError(`auwla: a FormData reads a <form>, not a <${this.localName}>.`);
    }
    return formEntries(this, submitter);
  }

  requestSubmit(submitter?: NativeNode | null): void {
    if (HTML) {
      requestSubmit(this, submitter ?? null);
    }
  }

  reset(): void {
    if (HTML) {
      resetForm(this);
    }
  }

  /** Press the element from code, as on the web. */
  click(): void {
    this.fire('click', true);
    this.field?.press();
  }

  /** Hear of the element's size: the one it has, and each new one. Gives how to stop (`resize-observer.ts`). */
  watchSize(listener: (size: { readonly width: number; readonly height: number }) => void): () => void {
    if (this.element === undefined) {
      return () => {};
    }
    let lastWidth = -1;
    let lastHeight = -1;
    const tell = (size: { readonly width?: unknown; readonly height?: unknown } | undefined): void => {
      if (lynxIsFlushing()) {
        // The app may change the page here, and that must not go into a half-done update. It is still before the drawing.
        afterFlush(() => tell(size));
        return;
      }
      if (typeof size?.width === 'number' && typeof size.height === 'number' && this.isConnected) {
        const { width, height } = size;
        if (width === lastWidth && height === lastHeight) {
          return;
        }
        lastWidth = width;
        lastHeight = height;
        runWithApplicationRuntime(this.runtime!, () => {
          listener({ width, height });
          commit();
        });
        flushPage();
      }
    };
    const stop = this.hearSize(tell);
    this.invoke('boundingClientRect', {}, tell);
    return stop;
  }

  /**
   * Hear of each size that Lynx lays this element out with. `heard` may change the page: it runs when Lynx is done with
   * that layout, and before the page is drawn (`afterLayout`). Gives how to stop.
   */
  private hearSize(heard: (size: { readonly width?: unknown; readonly height?: unknown }) => void): () => void {
    // Kept with the element's other listeners, so it stays when the element behind this node becomes another.
    const native = (event: ElementEvent) => afterLayout(() => heard((event.detail ?? {}) as Parameters<typeof heard>[0]));
    const key = `layoutchange ${++sizeWatchers}`;
    this.events = withEntry(this.events, key, { listeners: new Set(), native, nativeName: 'layoutchange', options: {} });
    listen(this.element!, 'layoutchange', native);
    return () => {
      dropEntry(this.events, key);
      this.away = this.away?.map((one) => ({ ...one, all: one.all.filter(({ listener: other }) => other !== native) }));
      unlisten(this.element!, 'layoutchange', native);
    };
  }

  /** Whether this node is `other`, or holds it. */
  contains(other: NativeNode | null): boolean {
    return other !== null && ancestorsOf(other).includes(this);
  }

  /** @internal `:checked`, on the element. */
  showState(): void {
    if (this.element !== undefined) {
      this.applyClasses();
      this.describe();
    }
  }

  /** Tell the phone's screen reader what this is. */
  private describe(): void {
    pageChanged();
    const role = this.field?.sort === 'checkbox' || this.field?.sort === 'radio' ? this.field.sort : TAG_ROLES[this.localName];
    const ofItself = (name: string): string | null => {
      if (name === 'role') {
        return role ?? null;
      }
      if (name === 'aria-checked' && role !== undefined && role === this.field?.sort) {
        return String(this.checked);
      }
      return name === 'aria-expanded' && isSummary(this) ? String(this.parentNode!.open) : null;
    };
    describeElement(this.element!, (name) => this.getAttribute(name) ?? ofItself(name));
  }

  /**
   * The element's inline styles, as the runtime writes a `style={…}` value: its `cssText`, or one
   * property at a time.
   */
  /** Give the Lynx element this node's own inline styles, and no others. */
  private showStyle(): void {
    pageChanged();
    const fromAttributes = this.kind?.attributeStyle?.((name) => this.getAttribute(name)) ?? '';
    let intrinsic = '';
    if (this.intrinsicImage !== undefined) {
      const { width, height } = this.intrinsicImage;
      const hints = this.allClasses !== '' ? hintsOf(this) : {};
      const inline = this.getAttribute('style') ?? '';
      const hasHeight = hints.tall === true || this.hasAttribute('height') || /(?:^|;)\s*height\s*:/i.test(inline);
      const hasWidth = hints.wide === true || this.hasAttribute('width') || /(?:^|;)\s*width\s*:/i.test(inline);
      if (!hasHeight) {
        intrinsic = `${hasWidth ? '' : `width: ${width}px; `}aspect-ratio: ${width / height}; `;
      }
    }
    const columns = this.filling === undefined ? '' : `grid-template-columns: repeat(${this.filling.count}, 1fr); `;
    const tall = this.ratioBox === undefined || this.ratioBox.width === 0 ? '' : `height: ${Math.round((this.ratioBox.width / this.ratioBox.ratio) * 100) / 100}px; `;
    const raised = this.raisedTo === undefined ? '' : `z-index: ${this.raisedTo}; `;
    const filled = this.fillsFrame ? 'position: absolute; top: 0px; left: 0px; ' : '';
    // Its `top` says where it stops, and must not also move it down from the start.
    const stuckFlow = this.stuck === undefined || this.stuckState.kind !== 'flow'
      ? ''
      : `top: 0px; ${this.stuckState.by === 0 ? '' : `transform: translateY(${this.stuckState.by}px); `}`;
    const stuckFixed = this.stuck !== undefined && this.stuckState.kind === 'fixed'
      ? `; position: fixed; top: ${this.stuckState.top}px; left: ${this.stuckState.left}px; width: ${this.stuckState.width}px; margin: 0px;`
      : '';
    // A class takes it from the width (`html.css`), as Lynx knows no variable in a `calc()` of an element's own style.
    const across = this.besideWidth === undefined ? '' : `--aw-beside: ${this.besideWidth}; `;
    const own = withLimitsLifted(withColorVariable(withSafeAreaVariables(this.getAttribute('style') ?? '')));
    const levelOff = this.isLevelOff ? '; z-index: 0;' : '';
    const style = stuckFlow + filled + raised + tall + across + columns + (this.isTextField ? this.heightByPadding : '') + fromAttributes + intrinsic + own + stuckFixed + levelOff;
    if (this.flow?.scrolls !== undefined) {
      __SetInlineStyles(this.element!, `${style}; ${SCROLLER}`);
    } else if (this.frame !== undefined) {
      this.frame.showStyle(style, Number(this.getAttribute('rows') ?? 2));
    } else if (this.pull === undefined) {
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
    this.inlineStyle ??= styleByName(new NativeStyle(this.getAttribute('style') ?? '', (text) => {
      this.setAttribute('style', text);
    }));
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
  declare inert: boolean;

  /** Animate the element, as on the web (`animate.ts`). */
  animate(frames: Frames, options?: number | AnimateOptions): ElementAnimation {
    if (this.element === undefined) {
      throw new TypeError(`auwla: <${this.localName}> is not shown, so it cannot be animated.`);
    }
    const animation = new ElementAnimation(this.element, frames, options);
    const isOver = () => boxChangedLayer(this);
    animation.finished.then(isOver, isOver);
    return animation;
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
   *
   * It keeps what the old rules gave where an element gets the same classes back, so that a grid stayed in one
   * column. So the classes go first (`undress`), and come back after a flush.
   */
  undress(): void {
    if (this.kind !== undefined && this.element !== undefined) {
      this.shownClasses = '';
      __SetClasses(this.element, '');
      if (this.flow?.inner !== undefined) {
        __SetClasses(this.flow.inner, '');
      }
      this.frame?.showClasses('');
    }
    for (const child of this.shownNodes) {
      child.undress();
    }
  }

  restyle(): void {
    if (this.nodeType === TEXT) {
      // What is around it may ask for other letters than it did (`text-transform`).
      if (this.element !== undefined && stylesChangeLetters()) {
        this.showText();
      }
    } else if (this.kind !== undefined) {
      this.applyClasses();
      this.flow?.classesChanged();
      if (this.localName === DRAWING_TAG) {
        this.redraw();
      }
    }
    for (const child of this.shownNodes) {
      child.restyle();
    }
  }

  private applyAttribute(name: string): void {
    if (this.element === undefined || this.kind === undefined) {
      return;
    }

    pageChanged();
    if (this.modal !== undefined && name === 'open') {
      this.modal.show(this.open);
    }
    if (HTML && this.localName === 'details' && name === 'open') {
      this.unfold();
    }
    if (this.sound !== undefined && name === 'src') {
      this.sound.changed();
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
    if (HTML && name === 'type' && this.localName === 'input') {
      const nextType = this.getAttribute(name);
      const nextSort = inputSort(nextType);
      const wasPassword = this.inputType === 'password';
      const isPassword = nextType === 'password';
      if (this.field?.sort === 'text' && nextSort === 'text' && this.inputType !== null && wasPassword !== isPassword) {
        const current = this.value;
        this.inputType = nextType;
        this.swapElement(this.kind.create(this.pageId!), false);
        this.kind.applyAttribute?.(this.element!, 'type', nextType);
        this.kind.applyValue?.(this, current);
        return;
      }
      this.inputType = nextType;
      this.becomeField(nextSort);
    }
    if (HTML && this.field?.sort === 'range' && /^(?:value|min|max|step)$/.test(name)) {
      this.field.showRange();
    }
    if (HTML && this.field?.sort === 'color' && name === 'value') {
      this.field.showColor();
    }
    if (HTML && name === 'disabled' && this.localName === 'fieldset') {
      for (const { element, field } of this.elements) {
        if (field?.sort === 'text') {
          __SetAttribute(element!, 'disabled', isDisabled(this));
        }
      }
    }
    if (name === 'class' || name === 'disabled' || name === 'checked' || name === 'rows' || name === 'aria-current' || name.startsWith(SCOPE_ATTRIBUTE_PREFIX)
      || selectsAttribute(name)) {
      this.applyClasses();
    }
    if (name === 'style' || (this.kind.attributeStyle !== undefined && /^(?:width|height)$/.test(name))) {
      this.showStyle();
      if (name === 'style') {
        this.noteIfFixed();
        this.recolorDrawings();
        if (this.localName === 'img') {
          this.applyImageFit();
        }
      }
      return;
    }
    if (this.localName === 'img' && /^(?:width|height)$/i.test(name)) {
      this.applyImageFit();
    }
    if (isAccessibilityAttribute(name)) {
      this.describe();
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
    if (this.generatedAs !== undefined) {
      this.showClasses(this.generatedClasses(this.generatedAs));
      return;
    }

    const classes: string[] = [];
    /** Where the classes of a toggle of our own end, if it is one. */
    let toggle = 0;

    if (HTML && HTML_TAGS.has(this.localName)) {
      classes.push(HTML_CLASS, tagClass(this.localName));
      const sort = this.field?.sort;
      if (sort === 'text' || sort === 'select') {
        classes.push('aw-field');
        if (this.isInRow) {
          classes.push('aw-in-row');
        }
      } else if (this.isToggle) {
        toggle = classes.push('aw-toggle', `aw-${sort}`);
      } else if (sort === 'range') {
        classes.push('aw-range');
      } else if (sort === 'color') {
        classes.push('aw-color');
      } else if (sort === 'file' || sort === 'hidden') {
        classes.push('aw-hidden');
      }
    }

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
    if (this.typing !== undefined) {
      classes.push(...(this.typing === 'here' ? [FOCUS_CLASS] : []), FOCUS_WITHIN_CLASS);
    }

    if (this.getAttribute('aria-current') === 'page') {
      classes.push(CURRENT_CLASS);
    }

    if (this.field !== undefined && this.checked) {
      classes.push(CHECKED_CLASS);
    }
    if (this.placeClasses !== '') {
      classes.push(this.placeClasses);
    }
    if (this.across !== undefined) {
      classes.push(this.across);
    }
    if (this.isLaidOut) {
      classes.push('aw-laid-out');
    }
    if ((this.localName === 'scrollview' || this.flow?.scrolls !== undefined) && this.list === undefined) {
      classes.push(HOLDS_LAYERS);
    }
    if (this.localName === 'textarea' && this.getAttribute('rows') === '1') {
      classes.push('aw-one-row');
    }
    if (this.isPiece) {
      classes.push('aw-piece');
    }
    // An app has a dozen such rules, and an element hardly ever an attribute one of them asks for.
    if ([...this.attributes.keys()].some(selectsAttribute)) {
      for (const { name, value, className } of selectedAttributes()) {
        if (this.hasAttribute(name) && (value === null || this.getAttribute(name) === value)) {
          classes.push(className);
        }
      }
    }

    const joined = classes.join(' ');
    if (toggle > 0 && hintsOf({ allClasses: joined, shownClasses: joined, parentNode: this.parentNode }).plain === true) {
      // The app draws it itself (`appearance: none`).
      classes.splice(toggle - 2, 2);
    }
    this.showClasses(classes.join(' '));
  }

  /** The classes of a box a style adds: those of its element, each with the box's place after it. */
  private generatedClasses(place: GeneratedPlace): string {
    const elements = this.parentNode!.allClasses.split(' ').map((name) => generatedClass(name, place));
    return [HTML_CLASS, tagClass(this.localName), `aw-${place}`, ...elements].join(' ');
  }

  /** Give the Lynx element these classes, and work out what they make of it. */
  private showClasses(all: string): void {
    const before = this.shownClasses;
    if (all === before) {
      return;
    }
    pageChanged();
    if (watcher?.changingClasses !== undefined && before !== '' && this.isConnected) {
      watcher.changingClasses(this);
    }
    // Only for the drawings in it, which are painted with the color of the text around them.
    const mayHoldDrawings = this.localName === DRAWING_TAG || this.childNodes.length > 0;
    const previousColor = mayHoldDrawings && before !== '' && this.allClasses !== '' ? colorOf(this) : undefined;
    this.shownClasses = all;
    __SetClasses(this.element!, all);
    if (HTML && before !== '' && tellsThoseWithin(before, all)) {
      this.tellThoseWithin();
    }
    if (HTML && before !== '' && tellsThoseAfter(before, all)) {
      this.parentNode?.flow?.siblingChanged();
    }
    if (this.flow !== undefined) {
      this.allClasses = all;
      if (this.flow.inner !== undefined) {
        __SetClasses(this.flow.inner, all);
      }
      this.flow.classesChanged();
    } else if (HTML_TAGS.has(this.localName) || this.localName === DRAWING_TAG) {
      this.allClasses = all;
      if (this.localName === 'img') {
        this.applyImageFit();
      }
      this.followStyle();
    }
    if (mayHoldDrawings && before !== '' && this.allClasses !== '' && colorOf(this) !== previousColor) {
      this.redrawDrawings();
    }
    this.blurBackdrop(all);
    if (this.frame !== undefined) {
      this.frame.showClasses(all);
      // It may have become one of a single row.
      this.showStyle();
    }
    if (this.pull !== undefined) {
      __SetClasses(this.pull.element, all);
    }
    this.modal?.dress(all);
    if (HTML && this.generatedAs === undefined && (this.flow !== undefined || this.isToggle)) {
      this.generate('before');
      this.generate('after');
    }
  }

  /** Apply CSS `object-fit` (including descendant rules) and `auto-size` to `<img>`, avoiding stretch on intrinsic images. */
  private applyImageFit(): void {
    if (this.localName !== 'img' || this.element === undefined) {
      return;
    }
    const hints = this.allClasses !== '' ? hintsOf(this) : {};
    const inline = this.getAttribute('style') ?? '';
    const hasHeight = hints.tall === true || this.hasAttribute('height') || /(?:^|;)\s*height\s*:/i.test(inline);
    const hasWidth = hints.wide === true || this.hasAttribute('width') || /(?:^|;)\s*width\s*:/i.test(inline);
    // An `<img>` whose box already has both width and height in CSS/attributes does not need Lynx's
    // `auto-size`; leaving `auto-size` on forces Android Fresco to decode the full raw bitmap instead
    // of decoding at the rendered view size, which exhausts the bitmap pool on image-heavy pages.
    const wantsAutoSize = !(hasWidth && hasHeight);
    if (wantsAutoSize !== this.autoSizedImage) {
      this.autoSizedImage = wantsAutoSize;
      __SetAttribute(this.element, 'auto-size', wantsAutoSize);
    }
    if (hints.fit !== undefined) {
      this.kind!.applyAttribute!(this.element, 'fit', hints.fit);
      return;
    }
    if (this.intrinsicImage !== undefined && (!hasWidth || !hasHeight)) {
      this.kind!.applyAttribute!(this.element, 'fit', 'contain');
    }
  }

  /** Whether there was ever an `<img>` within. Every element put anywhere asks for the ones in it, and most have none. */
  declare private holdsImages: boolean;

  /** Re-evaluate descendant `object-fit` rules once an `<img>` or its container is attached to an ancestor. */
  private refreshImageFits(): void {
    if (this.localName === 'img') {
      this.applyImageFit();
    }
    if (!this.holdsImages) {
      return;
    }
    for (const child of this.shownNodes) {
      child.refreshImageFits();
    }
  }

  /** Whether `followStyle` is to run with the next flush. */
  declare private isFollowing: boolean;

  /** Whether it is a picture that is laid over the box it fills (`fillFrame`). */
  declare private fillsFrame: boolean;

  /**
   * A picture that is as wide and as tall as its frame lies over it, where the frame's own height is known. Beside
   * nothing it looks the same, and in the column of a grid Lynx otherwise makes it no pixel wide.
   */
  private fillFrame(): void {
    const frame = this.parentNode;
    const { fills } = this.allClasses === '' ? {} as Hints : hintsOf(this);
    const { ratio, tall, heightAtLeast, display } = frame === null || frame.allClasses === '' ? {} as Hints : hintsOf(frame);
    const hasHeight = typeof ratio === 'number' || ((tall === true || heightAtLeast === true) && display?.endsWith('flex') !== true);
    const over = fills === true && hasHeight;
    if (over !== this.fillsFrame) {
      this.fillsFrame = over;
      this.showStyle();
    }
  }

  /**
   * A text field gets its height from the page (`heightByPadding`), and a picture its place in its frame. That waits for
   * the flush: a style may ask for what they stand in (`.search input`), and that is there only then.
   */
  private followStyle(): void {
    if (this.isFollowing || !(this.isTextField || this.localName === 'img')) {
      return;
    }
    this.isFollowing = true;
    beforeFlush(() => {
      this.isFollowing = false;
      if (this.element === undefined || isDestroyed()) {
        return;
      }
      if (this.localName === 'img') {
        this.fillFrame();
      } else {
        this.showStyle();
      }
    });
  }

  /** Whether it is a field of a form with a line of text in it: an `<input>`, a `<textarea>` or a `<select>`. */
  private get isTextField(): boolean {
    return this.field?.sort === 'text' || this.localName === 'select';
  }

  /**
   * How tall a text field is that says nothing of it, but has a padding of its own: its lines and that. Lynx gives a
   * field only a height that is set, and the one in `html.css` is for a field as a browser first shows it.
   */
  private get heightByPadding(): string {
    const { tall, padTop, padBottom } = this.allClasses === '' ? {} as Hints : hintsOf(this);
    const rows = this.localName === 'textarea' ? Number(this.getAttribute('rows') ?? 2) : 1;
    if (tall === true || (padTop === undefined && padBottom === undefined) || (this.localName === 'textarea' && rows === 1)) {
      return '';
    }
    // A line, and an edge of a pixel above and below.
    const lines = this.localName === 'textarea' ? rows * 1.5 : 1.3;
    return `height: calc(${lines}em + ${padTop ?? '2px'} + ${padBottom ?? '2px'} + 2px); `;
  }

  /**
   * @internal Classes that styles of the elements within ask for have come or gone: those may be built another way now,
   * and drawn in another color.
   */
  tellThoseWithin(): void {
    invalidateHintsPass();
    for (const child of this.shownNodes) {
      if (child.nodeType === TEXT) {
        if (child.element !== undefined && stylesChangeLetters()) {
          child.showText();
        }
        continue;
      }
      child.flow?.classesChanged();
      if (child.localName === 'img') {
        child.applyImageFit();
      }
      if (child.localName === DRAWING_TAG) {
        child.redraw();
      }
      child.followStyle();
      child.tellThoseWithin();
    }
  }

  /** The person types in this field, or no more: `:focus` on it, and `:focus-within` on all it stands in. */
  private showFocus(has: boolean): void {
    setActiveElement(has ? this : null);
    for (const node of ancestorsOf(this)) {
      if (!node.isPage) {
        node.typing = has ? (node === this ? 'here' : 'within') : undefined;
        node.applyClasses();
      }
    }
  }

  /** Whether this is a checkbox or a radio button. */
  private get isToggle(): boolean {
    return this.field?.sort === 'checkbox' || this.field?.sort === 'radio';
  }

  /** The children, with the boxes that a style adds before and after them. */
  get shownNodes(): readonly NativeNode[] {
    if (this.generated.size === 0) {
      return this.childNodes;
    }
    const around = (place: GeneratedPlace) => [this.generated.get(place) ?? []].flat();
    return [...around('before'), ...this.childNodes, ...around('after')];
  }

  get isGenerated(): boolean {
    return this.generatedAs !== undefined;
  }

  /**
   * Have the `::before` or the `::after` that the CSS gives an element with these classes, or none. It is a `<span>`
   * that the app knows nothing of: it is laid out with the children and is none of them.
   */
  private generate(place: GeneratedPlace): void {
    const content = generatedIn(this.allClasses, place) ?? (place === 'before' ? this.marker : undefined);
    let box = this.generated.get(place);
    if (content === undefined) {
      if (box !== undefined) {
        dropEntry(this.generated, place);
        box.putAway();
        if (this.flow === undefined) {
          __RemoveElement(this.element!, box.element!);
        }
        this.flow?.update();
      }
      return;
    }

    const isNew = box === undefined;
    if (box === undefined) {
      box = NativeNode.element('span', this.pageId!);
      box.generatedAs = place;
      box.parentNode = this;
      this.generated = withEntry(this.generated, place, box);
      this.flow?.update();
    }
    const words = content.map((part) => (typeof part === 'string' ? part : this.getAttribute(part.attribute) ?? '')).join('');
    if (words !== box.textContent) {
      box.replaceChildren(...(words === '' ? [] : [nativeText(words, false)]));
    }
    box.applyClasses();
    if (isNew && this.flow === undefined) {
      // A toggle lays nothing out itself: Lynx has the box straight in it.
      __AppendElement(this.element!, box.element!);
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
      const listeners = this.logicalEvents.get(event) ?? new Set<Listener>();
      listeners.add(listener);
      this.logicalEvents = withEntry(this.logicalEvents, event, listeners);
      return;
    }

    if (event === 'refresh' && this.localName === 'scrollview') {
      this.refreshListeners ??= new Set();
      this.refreshListeners.add(listener);
      this.pullToRefresh();
      return;
    }

    let binding = this.events.get(event);
    if (binding === undefined && HTML_TAGS.has(this.localName) && this.kind?.events[event] === undefined) {
      // One the page sends itself (`change`, `submit`), or one a phone never does (`mouseenter`, `drop`).
      binding = { listeners: new Set(), native: () => {}, nativeName: '', options: {} };
      this.events = withEntry(this.events, event, binding);
    }
    binding ??= this.bind(event);
    binding.listeners.add(listener);
    if (event === 'dblclick' && !this.events.has('click')) {
      this.bind('click');
    }
  }

  removeEventListener(event: string, listener: Listener): void {
    if (this.isLogicalElement) {
      this.logicalEvents.get(event)?.delete(listener);
      return;
    }
    if (event === 'refresh') {
      this.refreshListeners?.delete(listener);
      return;
    }

    const binding = this.events.get(event);
    if (binding === undefined) {
      return;
    }

    binding.listeners.delete(listener);
    // A link's and a scroll view's own stays for the element itself.
    const elementsOwn = (PRESSED_TAGS.has(this.localName) && event === 'click') || (this.localName === 'scrollview' && event === 'scroll')
      || this.flow?.scrolls !== undefined || this.field?.sort === 'text' || this.events.has('dblclick');
    if (binding.listeners.size === 0 && !elementsOwn && binding.nativeName !== '') {
      this.away = this.away?.map((one) => ({ ...one, all: one.all.filter(({ listener: other }) => other !== binding.native) }));
      unlisten(this.element!, binding.nativeName, binding.native);
      dropEntry(this.events, event);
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
    const placed = parent !== null && parent.keeper === undefined && parent.element !== undefined;
    if (placed) {
      __RemoveElement(parent.element!, this.element!);
    }
    this.pull = new PullToRefresh(this.pageId!, this.element!, () => this.refresh(), flushPage);
    this.shownClasses = '';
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
      const given = [...(this.refreshListeners ?? [])].map((listener) => listener.call(this) as unknown);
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
    const isAcross = this.hasAttribute('horizontal') || this.flow?.scrolls === 'x';
    const offset = isAcross ? options.left : options.top;
    if (offset === undefined) {
      return;
    }

    const smooth = options.behavior === 'smooth';
    if (this.list !== undefined) {
      const top = Math.max(0, offset);
      const count = this.list.count;
      // Scrolling to or past the end (e.g. `el.scrollTop = el.scrollHeight` in a chat) jumps
      // directly to the last row so Lynx does not lay out every earlier row from 0.
      if (count > 0 && (top >= 1e5 || (this.scrollHeight > 0 && top >= this.scrollHeight - this.shownHeight))) {
        if (!this.list.hasFlushed) {
          this.list.startAt(count - 1);
        }
        this.invoke('scrollToPosition', () => ({ position: Math.max(0, this.list!.count - 1), alignTo: 'bottom', smooth }));
        return;
      }
      // A list goes to a row: so far past the top of the first.
      this.invoke('scrollToPosition', { position: 0, offset: -top, smooth });
      return;
    }
    if (isAcross) {
      this.invoke('scrollTo', { offset: Math.max(0, offset), smooth });
      return;
    }

    /** How far down it goes at most, as far as is known now. */
    const last = () => {
      const { scrollHeight } = this.scrollPosition;
      return scrollHeight > 0 && this.shownHeight > 0 ? Math.max(0, scrollHeight - this.shownHeight) : undefined;
    };
    // An app that has read the height, and asks for the last line it knows of or further, wants the end. By the time Lynx
    // is asked, that may be further down: what was added since is laid out, and the rest of a long list has come in. One
    // that read it before the first layout got 0.
    const limit = last();
    const toEnd = this.gaveHeight && (limit === undefined ? offset === 0 : offset > 0 && offset >= limit);
    const place = () => {
      const furthest = last();
      // Of a `<ScrollView>` only its `scroll` events say how tall it is. Lynx itself keeps it from going too far.
      const end = this.flow?.inner === undefined ? Math.max(offset, furthest ?? 0) : furthest ?? 0;
      return Math.max(0, toEnd ? end : Math.min(offset, furthest ?? offset));
    };
    if (!smooth && this.gaveHeight) {
      this.drawAt(place);
    }
    this.invoke('scrollTo', () => ({ offset: place(), smooth }));
  }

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
    if (HTML) {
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
        if (this.isConnected) {
          this.openAt(0);
          pageChanged();
        }
      }, 0));
    });
  }

  private askForNextPlace(): void {
    const next = this.nextPlace;
    if (next === undefined || this.element === undefined || !this.isConnected) {
      return;
    }
    const top = Math.max(0, Math.floor(next.place()));
    if (top !== next.asked) {
      next.asked = top;
      this.openAt(top);
      flushPage();
    }
  }

  /** This scroll view, or what is in it, has another size. */
  private laidOutAnew(): void {
    if (this.nextPlace === undefined) {
      return;
    }
    if (lynxIsFlushing()) {
      afterFlush(() => this.askForNextPlace());
    } else {
      this.askForNextPlace();
    }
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

  /**
   * Have the rest of this touch for this element, as on the web: what it is in does not scroll meanwhile.
   *
   * A row that is swiped to the side takes the pointer for itself. The list around it would go on listening to the
   * finger, which never moves quite straight, and a list that scrolls a little closes the row again.
   */
  setPointerCapture(pointerId: number): void {
    if (this.captured !== undefined) {
      return;
    }
    const scrollers = ancestorsOf(this).filter((node) => node.isScrollable);
    this.captured = { pointerId, scrollers };
    noteCapture(scrollers.length);
    for (const { element } of scrollers) {
      __SetAttribute(element!, 'enable-scroll', false);
    }
    letPageScroll(false);
    // It ends with the touch, whether the app listens for that or not.
    for (const event of ['pointerup', 'pointercancel']) {
      if (!this.events.has(event)) {
        this.bind(event);
      }
    }
  }

  releasePointerCapture(_pointerId?: number): void {
    for (const scroller of this.captured?.scrollers ?? []) {
      if (scroller.element !== undefined) {
        scroller.applyScrolling();
      }
    }
    if (this.captured !== undefined) {
      letPageScroll(true);
    }
    this.captured = undefined;
  }

  hasPointerCapture(pointerId: number): boolean {
    return this.captured?.pointerId === pointerId;
  }

  /** Whether it can be scrolled, by the app's own attribute if it has one. */
  private applyScrolling(): void {
    __SetAttribute(this.element!, 'enable-scroll', true);
    for (const name of ['scrollenabled', 'scrollEnabled', 'enable-scroll']) {
      if (this.hasAttribute(name)) {
        this.applyAttribute(name);
      }
    }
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

  // ---- An HTML `<details>` ---------------------------------------------------------------------

  /**
   * The triangle before the words of a `<summary>`. A style takes it away with `list-style: none`, and with any `display`
   * but `list-item`, as in a browser.
   */
  private get marker(): readonly string[] | undefined {
    if (!HTML || !isSummary(this)) {
      return undefined;
    }
    const { marker, display } = hintsOf(this);
    return marker ?? (display === undefined || display === 'none') ? [this.parentNode!.open ? '▾ ' : '▸ '] : undefined;
  }

  /** @internal Show whether the `<details>` that this `<summary>` is for is open. */
  showMarker(): void {
    this.describe();
    this.generate('before');
  }

  /** Whether a `<details>` was open as its last `toggle` event told of it. */
  declare private toldOpen: boolean;
  declare private isToggling: boolean;

  /** Show what a `<details>` holds, or only its `<summary>` (`flow.ts`). The `toggle` event comes a moment later, as on the web. */
  private unfold(): void {
    this.flow?.update();

    // Of several with one name, one is open at a time.
    const name = this.getAttribute('name') ?? '';
    if (this.open && name !== '' && this.isConnected) {
      let root: NativeNode = this;
      while (root.parentNode !== null) {
        root = root.parentNode;
      }
      for (const other of root.querySelectorAll('details[open]')) {
        if (other !== this && other.getAttribute('name') === name) {
          other.open = false;
        }
      }
    }

    if (!this.isToggling) {
      this.isToggling = true;
      setTimeout(() => {
        this.isToggling = false;
        const { open, toldOpen } = this;
        if (open !== toldOpen) {
          this.toldOpen = open;
          const [oldState, newState] = [toldOpen, open].map((isOpen) => (isOpen ? 'open' : 'closed'));
          this.runFromPage(() => this.fire('toggle', false, { oldState, newState }));
        }
      }, 0);
    }
  }

  // ---- An HTML `<dialog>` ----------------------------------------------------------------------

  /** Whether a `<dialog>` is shown, or a `<details>` unfolded. */
  get open(): boolean {
    return this.hasAttribute('open');
  }

  set open(open: boolean) {
    if (open) {
      this.setAttribute('open', '');
    } else {
      this.removeAttribute('open');
    }
  }

  /** What a `<dialog>` was closed with. */
  get returnValue(): string {
    return this.modal?.returnValue ?? '';
  }

  set returnValue(value: string) {
    if (this.modal !== undefined) {
      this.modal.returnValue = String(value);
    }
  }

  /** Open a `<dialog>` over everything, and give the focus to the field in it that asks for it. */
  showModal(): void {
    if (this.modal === undefined) {
      throw new TypeError(`auwla: <${this.localName}> is no <dialog>, so it cannot be opened.`);
    }
    if (!this.open) {
      this.open = true;
      this.querySelectorAll('[autofocus]')[0]?.focus();
      if (ignoresPadding()) {
        // Lynxtron can cache `display: linear` on a closed `<dialog>` until classes are re-applied
        // after it becomes visible, leaving `display: flex; align-items: center` off-center.
        setTimeout(() => {
          if (!isDestroyed() && this.open && this.isConnected) {
            this.undress();
            flushPage();
            this.restyle();
            flushPage();
          }
        }, 0);
      }
    }
  }

  /** The same here: a phone has no room for a dialog beside the page. */
  show(): void {
    this.showModal();
  }

  /** Close a `<dialog>`. Its `close` event comes a moment later, as on the web. */
  close(returnValue?: string): void {
    if (this.modal === undefined || !this.open) {
      return;
    }
    this.open = false;
    if (returnValue !== undefined) {
      this.returnValue = returnValue;
    }
    setTimeout(() => this.runFromPage(() => this.fire('close', false)), 0);
  }

  /** A press on the backdrop is one on the dialog itself. It closes one with `closedby="any"`. */
  private pressedBeside(): void {
    this.runFromPage(() => {
      if (this.fire('click', true) && this.getAttribute('closedby') === 'any' && this.fire('cancel', false)) {
        this.close();
      }
    });
  }

  /** Run handlers for something that the page itself noticed, and show what they changed. */
  runFromPage(run: () => void): void {
    if (this.runtime === undefined || isDestroyed()) {
      return;
    }
    runWithApplicationRuntime(this.runtime, () => {
      run();
      commit();
    });
    flushPage();
  }

  /** The elements in this one that a selector asks for, in the order they are written (`select.ts`). */
  querySelectorAll(selector: string): NativeNode[] {
    const matches = matcher(selector);
    const inside = (node: NativeNode): NativeNode[] => node.childNodes.flatMap((child) => (
      child.nodeType === ELEMENT ? [...(matches(child) ? [child] : []), ...inside(child)] : inside(child)
    ));
    return inside(this);
  }

  querySelector(selector: string): NativeNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** Whether this element is one a selector asks for. */
  matches(selector: string): boolean {
    return this.nodeType === ELEMENT && matcher(selector)(this);
  }

  /** The nearest element that a selector asks for: this one, or one it is in. */
  closest(selector: string): NativeNode | null {
    const matches = matcher(selector);
    return ancestorsOf(this).find((node) => node.nodeType === ELEMENT && matches(node)) ?? null;
  }

  // ---- A film or a sound -----------------------------------------------------------------------

  /** Play a `<Video>` or an `<audio>`, from where it stands. */
  play(): Promise<void> {
    if (this.sound !== undefined) {
      this.sound.play();
    } else {
      this.invoke('play');
    }
    return Promise.resolve();
  }

  pause(): void {
    if (this.sound !== undefined) {
      this.sound.pause();
    } else {
      this.invoke('pause');
    }
  }

  /** How fast it plays: 2 is twice as fast. */
  get playbackRate(): number {
    return this.sound?.playbackRate ?? this.rate;
  }

  set playbackRate(speed: number) {
    if (this.sound !== undefined) {
      this.sound.playbackRate = speed;
    } else {
      this.rate = speed;
      __SetAttribute(this.element!, 'speed', speed);
    }
  }

  /** Whether a `<Video>` stands still. */
  get paused(): boolean {
    return (this.sound ?? this.playback)?.paused ?? true;
  }

  get ended(): boolean {
    return (this.sound ?? this.playback)?.ended ?? false;
  }

  get duration(): number {
    return (this.sound ?? this.playback)?.duration ?? Number.NaN;
  }

  /** Where a `<Video>` is, in seconds. Setting it goes there. */
  get currentTime(): number {
    return (this.sound ?? this.playback)?.currentTime ?? 0;
  }

  set currentTime(seconds: number) {
    const player = this.sound ?? this.playback;
    if (player !== undefined) {
      player.currentTime = seconds;
    }
  }

  /** Give a `<TextInput>` the focus, which opens the phone's keyboard. */
  focus(): void {
    this.invoke('focus');
  }

  /** Where the selected part of a field's text begins, or the cursor stands. Null for what is no field for text. */
  get selectionStart(): number | null {
    return this.field?.sort === 'text' ? textSelection(this.element!).start : null;
  }

  set selectionStart(start: number | null) {
    this.setSelectionRange(start, Math.max(start ?? 0, this.selectionEnd ?? 0));
  }

  get selectionEnd(): number | null {
    return this.field?.sort === 'text' ? textSelection(this.element!).end : null;
  }

  set selectionEnd(end: number | null) {
    this.setSelectionRange(Math.min(this.selectionStart ?? 0, end ?? 0), end);
  }

  /** Select a part of a field's text, or put the cursor between two letters. */
  setSelectionRange(start: number | null, end: number | null): void {
    if (this.field?.sort !== 'text') {
      return;
    }
    const { length } = this.value;
    const last = Math.min(Math.max(end ?? 0, 0), length);
    const first = Math.min(Math.max(start ?? 0, 0), last);
    keepTextSelection(this.element!, { start: first, end: last });
    this.invoke('setSelectionRange', { selectionStart: first, selectionEnd: last });
  }

  /** Select all of a field's text. */
  select(): void {
    this.setSelectionRange(0, this.value.length);
  }

  /** Take the focus from a `<TextInput>`, which closes the phone's keyboard. */
  blur(): void {
    this.invoke('blur');
  }

  /**
   * Call one of the Lynx element's own methods, once what the current work changes is on the
   * screen: a list scrolled to its new last row must have laid the row out first.
   */
  private invoke(
    method: string,
    parameters: Record<string, unknown> | (() => Record<string, unknown>) = {},
    answered: (answer: Record<string, unknown>) => void = () => {},
  ): void {
    setTimeout(() => {
      if (this.element !== undefined && this.isConnected && !isDestroyed()) {
        if (HTML && /scroll|rect/i.test(method)) {
          // How far it goes, and where things are, depends on all of a list that is still coming in.
          placeRest();
        }
        flushPage();
        __InvokeUIMethod(this.element, method, typeof parameters === 'function' ? parameters() : parameters, ({ code, data }) => {
          if (code === 0) {
            answered((data ?? {}) as Record<string, unknown>);
          }
        });
      }
    }, 0);
  }

  /**
   * The height of a `<ScrollView>`'s content, as its last `scroll` event said, or as an HTML element's was laid out.
   *
   * Lynx does not say how tall what is typed in a `<textarea>` is, so there it is no number. A script that has a field
   * grow (`field.style.height = 'auto'`, then `field.scrollHeight` in pixels) then sets a height that is none, which
   * changes nothing, and `auto` stays: Lynx's own way to have the field grow.
   */
  get scrollHeight(): number {
    if (this.localName === 'textarea') {
      return NaN;
    }
    this.gaveHeight = this.isScrollable;
    return this.scrollPosition.scrollHeight || this.list?.estimatedHeight || 0;
  }

  /** The height a `<ScrollView>` shows of its content at once, as its last layout gave it. Any other element is asked for its own. */
  get clientHeight(): number {
    return this.shownHeight || super.clientHeight;
  }

  /** On the desktop a `<textarea>` stands in a box that has its edge. */
  protected get measuredElement(): ElementRef | undefined {
    return this.frame?.element ?? this.element;
  }

  get scrollWidth(): number {
    return this.scrollPosition.scrollWidth;
  }

  /** An element with no Lynx element behind it: one of the head's (`HEAD_TAGS`). */
  private get isLogicalElement(): boolean {
    return this.nodeType === ELEMENT && this.element === undefined && !this.isPage;
  }

  /**
   * Keep where a `scroll` event says this element stands, for the app to read. Gives whether it moved: Lynx also sends
   * one when it did not. A browser sends none then, and an app may close a menu on each.
   */
  private keepScroll(lynxEvent: ElementEvent): boolean {
    const before = this.scrollPosition;
    this.scrollPosition = scrollPositionOf(lynxEvent, before);
    this.topRow = topRowOf(lynxEvent);
    const moved = this.scrollPosition.scrollTop !== before.scrollTop || this.scrollPosition.scrollLeft !== before.scrollLeft;
    noteScroll(moved);
    return moved;
  }

  /** Register the Lynx listener behind one of this element's events. */
  private bind(event: string): EventBinding {
    const source = this.kind?.events[event];
    if (this.element === undefined || source === undefined) {
      throw new Error(`auwla: <${this.localName}> sends no "${event}" event on a native host.`);
    }

    const listeners = new Set<Listener>();
    const hear = (lynxEvent: ElementEvent) => {
      if (lynxIsFlushing()) {
        afterFlush(() => hear(lynxEvent));
        return;
      }
      if (source.bubbles === true && this.isHeardCloser(event, lynxEvent)) {
        return;
      }
      // Input can still be queued for a view that has left the page.
      if (!this.isConnected || ancestorsOf(this).some((node) => node.inert) || source.isEcho?.(this.element!, lynxEvent) === true) {
        return;
      }

      if (event === 'scroll') {
        if (this.pull?.allow(this.scrollTop <= 0) === true) {
          flushPage();
        }
        if (listeners.size === 0) {
          return;
        }
      }

      const began = Date.now();
      // As they are now: a handler may take this element off the page.
      const ancestorsBefore = source.bubbles === true ? ancestorsOf(this).slice(1) : [];
      runWithApplicationRuntime(this.runtime!, () => {
        if (event === 'click' && this.localName === DIALOG_TAG && this.targetOf(lynxEvent) === this) {
          this.runOwnListeners('close', undefined);
        }
        source.before?.(this.element!, lynxEvent);
        if (event === 'focus' || event === 'blur') {
          this.field?.focused(event === 'focus');
          this.showFocus(event === 'focus');
        }
        if (source.argument !== undefined) {
          this.runOwnListeners(event, source.argument(this.element!, lynxEvent));
        } else {
          this.deliver(event, source, lynxEvent);
        }
        // What the handlers wrote settles now, not a moment later, so the flush shows it.
        commit();
      });

      if (event === 'pointerup' || event === 'pointercancel') {
        this.releasePointerCapture();
      }

      // Show what the handlers changed now, before the next frame.
      flushPage();
      noteEvent(event, this, lynxEvent, Date.now() - began);

      if (source.bubbles === true) {
        lastHeard.set(event, { by: ancestorsBefore, at: Date.now() });
      }

      // Anything the element does after its handlers: a text input keeps the focus on submit.
      source.after?.(this.element!);
    };

    const native = (lynxEvent: ElementEvent) => {
      if (event === 'scroll' && !this.keepScroll(lynxEvent)) {
        return;
      }
      if (isSentWhileDrawing(event)) {
        afterDrawing(listeners, () => hear(lynxEvent));
      } else {
        hear(lynxEvent);
      }
    };

    // A bubbling event is caught here, so Lynx does not deliver it to an ancestor too: the
    // ancestors' handlers run from `deliver`, in order. For a tap that is not enough (`isHeardCloser`).
    const options = source.bubbles === true ? { bind_type: BUBBLE_CATCH } : {};
    listen(this.element, source.native, native, options);
    const binding = { listeners, native, nativeName: source.native, options };
    this.events = withEntry(this.events, event, binding);
    return binding;
  }

  /**
   * Whether an element closer to where it happened listens for this event too. That one was told of it before, and has
   * passed it on to this one.
   *
   * Lynx delivers a tap to each element that listens, though the first one catches it. Each would pass it on again, so
   * the button of a panel, in a page that listens for clicks as well, opened its panel and closed it with one press.
   * (`__StopPropagation` is no way out: Lynx answers some events with an error, and the handlers never ran.)
   */
  private isHeardCloser(event: string, lynxEvent: ElementEvent): boolean {
    // Right after an element within this one was told. That one may have left the page by now, as a menu does.
    const last = lastHeard.get(event);
    if (last !== undefined && Date.now() - last.at < SAME_EVENT && last.by.includes(this)) {
      return true;
    }
    const path = ancestorsOf(this.targetOf(lynxEvent));
    return path.slice(0, path.indexOf(this)).some((node) => {
      const nativeName = node.events.get(event)?.nativeName;
      return nativeName !== undefined && nativeName !== '';
    });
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
    // A press on what a style added is one on its element.
    const target = named?.isGenerated === true ? named.parentNode! : named;
    return target !== undefined && ancestorsOf(target).includes(this) ? target : this;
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
    if (this.modal !== undefined && this.open) {
      this.runFromPage(() => {
        if (this.fire('cancel', false)) {
          this.close();
        }
      });
      return true;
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
    const nativeEvent = Object.assign(new NativeEvent(type, lynxEvent, target, { bubbles: source.bubbles === true }), source.more);

    // From the target up. The elements below this one do not listen (Lynx would have stopped the
    // event at them), but a disabled one among them still stops it.
    const path = ancestorsOf(target);
    const pressedOff = this.travel(nativeEvent, path, source.bubbles === true ? path : [this]);
    if (source.bubbles === true && !pressedOff) {
      passOutside(nativeEvent);
    }

    if (type === 'click') {
      this.clickedTwice(target);
    }
    if (!nativeEvent.defaultPrevented && !pressedOff) {
      this.actOn(type, path);
    }
  }

  /** Send an event of the web's own, which Lynx knows nothing of: `change`, `submit`. False when it was prevented. */
  fire(type: string, bubbles: boolean, more: Readonly<Record<string, unknown>> = {}): boolean {
    const event = Object.assign(new NativeEvent(type, {}, this, { bubbles }), more);
    const path = ancestorsOf(this);
    this.travel(event, path, bubbles ? path : [this]);
    if (bubbles) {
      passOutside(event);
    }
    return !event.defaultPrevented;
  }

  /** Two presses close together are a `dblclick` too, for whoever listens for one. */
  private clickedTwice(target: NativeNode): void {
    const now = Date.now();
    if (now - target.lastClick < DOUBLE_CLICK) {
      target.lastClick = 0;
      target.fire('dblclick', true);
    } else {
      target.lastClick = now;
    }
  }

  /** What a browser does itself once the handlers have run and none said not to. */
  private actOn(type: string, path: readonly NativeNode[]): void {
    if (HTML && type === 'keydown' && this.localName === 'input') {
      // Enter in a field sends its form.
      const form = formOf(this);
      if (form !== null) {
        requestSubmit(form, controlsIn(form).find((control) => control.field!.sort === 'button' && (control.getAttribute('type') ?? 'submit') === 'submit') ?? null);
      }
      return;
    }
    if (type !== 'click') {
      return;
    }

    const control = path.find((node) => node.localName === 'a' || node.localName === 'label' || node.field !== undefined || (HTML && isSummary(node)));
    if (control === undefined) {
      return;
    }
    if (HTML && control.localName === 'summary') {
      const details = control.parentNode!;
      details.open = !details.open;
    } else if (control.field !== undefined) {
      control.field.press();
    } else if (HTML && control.localName === 'label') {
      labelledBy(control)?.field?.press();
    } else {
      control.follow();
    }
  }

  /** Follow a link: a browser's default action for a click on it. */
  private follow(): void {
    const href = this.getAttribute('href');
    if (href === null) {
      return;
    }
    if (followLink !== null) {
      followLink(href, ancestorsOf(this).some((node) => node.localName === 'nav' || node.getAttribute('role') === 'navigation'));
    } else {
      // An app without routes has no pages of its own, so every link leads out of it.
      openLink(href);
    }
  }

  /** Take `nativeEvent` along `route`, to every handler for it. Gives whether something disabled stopped it. */
  private travel(nativeEvent: NativeEvent, path: NativeNode[], route: readonly NativeNode[]): boolean {
    const { type } = nativeEvent;
    let stoppedByDisabled = false;
    nativeEvent.path = path;

    for (const node of route) {
      if (node.disabled && node.localName !== 'fieldset') {
        stoppedByDisabled = true;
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
    return stoppedByDisabled;
  }
}

/** How many watchers of a size there were, for a name for each. */
let sizeWatchers = 0;

/** Whether this is the desktop's Lynx, and no phone's. */
function isDesktop(): boolean {
  return !/^(?:Android|iOS)$/i.test(SystemInfo.platform);
}

/** Whether this Lynx writes in a `<textarea>` from its very corner, whatever its padding, as the desktop's does. */
function ignoresPadding(): boolean {
  return isDesktop();
}

/** For each event that bubbles: which elements were around the last one told of it, and when its handlers were done. */
const lastHeard = new Map<string, { readonly by: readonly NativeNode[]; readonly at: number }>();

/** Lynx goes on to the next element at once. Nobody touches twice within this many milliseconds. */
const SAME_EVENT = 40;

/** The variables a `style` text sets, by their names. The last few texts are kept: each icon of a page asks for the same. */
function variablesIn(style: string): ReadonlyMap<string, string> {
  let variables = knownVariables.get(style);
  if (variables === undefined) {
    variables = new Map([...style.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => [name!, value!.trim()]));
    if (knownVariables.size > 20) {
      knownVariables.clear();
    }
    knownVariables.set(style, variables);
  }
  return variables;
}

const knownVariables = new Map<string, ReadonlyMap<string, string>>();

/** Replace `currentColor` in an SVG string with the resolved CSS color when one is known. */
function withCurrentColor(svg: string, color: string | undefined): string {
  return color === undefined ? svg : svg.replace(/currentColor/gi, color);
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
    if (/^NaN(?:px|%|r?em)?$/.test(value)) {
      // As in a browser, a value that is none leaves the one before.
      return;
    }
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

/** The style with each CSS property as a field of its own, as in a browser: `style.maxHeight = '40px'`. */
function styleByName(style: NativeStyle): NativeStyle {
  const cssName = (field: string) => field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return new Proxy(style, {
    get(target, field) {
      if (typeof field !== 'string' || field in target) {
        const own = Reflect.get(target, field, target) as unknown;
        return typeof own === 'function' ? own.bind(target) : own;
      }
      return target.getPropertyValue(cssName(field));
    },
    set(target, field, value) {
      if (typeof field !== 'string' || field in target) {
        return Reflect.set(target, field, value, target);
      }
      if (value === '' || value === null) {
        target.removeProperty(cssName(field));
      } else {
        target.setProperty(cssName(field), String(value));
      }
      return true;
    },
  });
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

NativeNode.startAlike();
hideFields();
