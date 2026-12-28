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
 * - **Shapes** are what is inside an `<svg>`: logical too, as Lynx draws the whole `<svg>` as one
 *   element from its text (`elements/svg/`).
 *
 * This file has what every node does: its place in the tree, its attributes, its classes and its style. The rest is
 * beside it, in functions that take a node:
 *
 * - `event-delivery.ts`: how an event of Lynx's reaches the app's handlers, and `default-actions.ts` what follows.
 * - `scrolling.ts`: how far something is scrolled, and scrolling it.
 * - `element-members.ts` and `tag-members.ts`: what the web's elements have beside that, for an app's own code.
 * - `layout/`: what Lynx's own layout does not do. HTML tags are laid out as a browser lays them out by `flow.ts`.
 * - `elements/<name>/`: all that one element does. What such an element keeps is in one field of its node (`field` for a
 *   form's control, `modal` for a `<dialog>`), which its kind puts there as the node is made.
 *
 * Styles: `style`, written as an attribute or through the runtime's `element.style`, becomes the
 * Lynx element's inline styles (`native-style.ts`).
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
import { blurBackdrop, namePage } from '../../elements/blur/blur';
import type { Canvas } from '../../elements/canvas/canvas';
import { isSummary, markerOf } from '../../elements/details/details';
import { itemMarker, showBeside } from '../../elements/lists/markers';
import type { Modal } from '../../elements/dialog/modal';
import { choiceChanged, Field } from '../../elements/form/fields';
import { fitWithin, type Picture } from '../../elements/image/picture';
import { forgetRefresh, hearRefresh, type PullToRefresh } from '../../elements/refresh/refresh';
import { measuredPath } from '../../elements/svg/measured';
import { animateShape, drawText, moveAgain, recolorWithin, redraw, redrawWithin } from '../../elements/svg/redraw';
import type { Player } from '../../elements/video/player';
import { withEaseInStyle } from '../../src/shared/easings';
import { DRAWING_TAG, HTML_TAGS, SILENT_TAGS, tagClass } from '../../src/shared/html-tags';
import { FOCUS_CLASS, FOCUS_WITHIN_CLASS, generatedClass, HOVER_CLASS, HTML_CLASS, type GeneratedPlace } from '../../src/shared/lynx-names';
import { withSidesNamed } from '../../src/shared/places';
import { plainWideColors } from '../../src/shared/wide-colors';
import { boxChangedLayer, noteFixed, noteIfFixed } from '../layout/fixed';
import { hasFarRows, wholeWithin, type FarGap } from '../layout/far-rows';
import { Flow, isEmpty, isFlowTag, SCROLLER } from '../layout/flow';
import { RowList } from '../layout/list';
import { clipStyle, keepClip, type Clip } from '../layout/clips';
import { keepContainer } from '../layout/containers';
import { isApart, placesDiffer, type ApartBox } from '../layout/apart';
import { ratioStyle, type FilledGrid, type RatioBox } from '../layout/measured';
import { addPageScroller, HOLDS_LAYERS } from '../layout/page-scroll';
import { levelMayDiffer, levelsArrived, mayBeLayer } from '../layout/piles';
import { PagedView } from '../layout/paged-view';
import { showPageStyle, withSafeAreaVariables } from '../layout/safe-area';
import { hasSticky } from '../layout/sticky';
import { keepSticky, type StickyBox } from '../layout/sticky-box';
import { touchActionChanged } from '../layout/touch-action';
import { isPhone } from '../platform';
import { renewInherited, renewInheritedOnPage, stylesOwnMore, type Reach } from '../styles/inherited';
import { liveStyles, type LiveStyle } from '../styles/live-hook';
import { movesIn, withOwnMoves } from '../styles/own-moves';
import { askedContainers, attributeFits, colorOf, generatedIn, generatesByPlace, hasClips, hasPiles, hintsAt, hintsFor, hintsOf, invalidateHintsPass, lettersAsShown, mayLift, reachOfInherited, selectedAttributes, selectedPlaces, selectsAttribute, selectsPlaceholder, stylesChangeLetters, tellsThoseAfter, tellsThoseWithin, withColorVariable, withLimitsLifted, withStates, type Hints } from '../styles/style-notes';
import { tellPage, withinChanged } from '../styles/has';
import { setActiveElement } from '../window/document';
import { hearOutside } from '../window/outside-events';
import { describeElement, isAccessibilityAttribute } from './accessibility';
import { ancestorsOf } from './ancestors';
import { comingAnimations, ElementAnimation, type AnimateOptions, type Frames, type PlayedAnimation } from './animate';
import { attachPage } from './attached-page';
import { PRESSED_TAGS } from './default-actions';
import { HEAD_TAGS, nativeKind } from './elements';
import { dropEntry, NONE, withEntry } from './entries';
import { listenWith, stopListening, type ListenerOptions, type ListenerOrObject } from './listener-options';
import { Event } from '../web-platform/events';
import { addListener, bind, dispatch, fire, listenFor, listenOnPage, type EventBinding, type Listener } from './event-delivery';
import { watchHover } from './hover';
import { beforeFlush, flushPage, holdsEmptiedView, pageChanged, removeNow, removeOnceEmptied, takeOut } from './flush';
import type { Frame } from './frame';
import { listenAgain, silence, type Listening } from './listeners';
import type { NativeKind } from './native-kind';
import { NativeStyle, saidIn, styleByName, variablesIn } from './native-style';
import { noteElement } from './node-ids';
import { scrollingOf, type Scrolling } from './scrolling';
import { matcher } from './select';
import { TagMembers } from './tag-members';

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;
const FRAGMENT = 11;

type NodeType = typeof ELEMENT | typeof TEXT | typeof COMMENT | typeof FRAGMENT;

/** What in an element's own `style` may make a layer of it. */
const LIFTS = /(?:^|[;\s])(?:opacity|transform|translate|rotate|scale|animation)\s*:/;

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
const DISABLED_CLASS = 'aw-disabled';
/** The class a link has while it leads to the page shown (`aria-current="page"` on the web). */
const CURRENT_CLASS = 'aw-current';
/** The class of a checkbox or a radio button that is on (`:checked`). */
const CHECKED_CLASS = 'aw-checked';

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

/** Whether an element has a class for its tag, which the notes of the styles know it by (`tagClass`). */
function hasTagClass(tag: string): boolean {
  return tag === DRAWING_TAG || (__AUWLA_HTML__ && HTML_TAGS.has(tag));
}

/** What an attribute may ask to have worked out again, each a bit: the element's classes, its style, what a screen reader says. */
const CLASSES = 1;
const STYLE = 2;
const DESCRIPTION = 4;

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

/** Told of every change of the tree, on the page or not, while an app observes any (`window/observers/mutation-observer.ts`). */
export interface TreeChanges {
  children(parent: NativeNode, added: readonly NativeNode[], removed: readonly NativeNode[], before: NativeNode | null, after: NativeNode | null): void;
  attribute(node: object, name: string, old: string | null): void;
  /** The words of a text or comment node. */
  text(node: NativeNode, old: string): void;
}

/** Null in an app that observes none, which then pays no more for it than looking here. */
export let treeChanges: TreeChanges | null = null;

/** Elements whose styles may go by their size, and that were on no page as their classes said so. */
const unplaced = new Set<NativeNode>();

export function hearTreeChanges(changes: TreeChanges | null): void {
  treeChanges = changes;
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

/**
 * A node of the tree: an element, a text, a comment or a fragment.
 *
 * **A page has thousands of them**, so making one has to cost little. A row of a chat is seventy nodes, and with every
 * field below written on each, that alone was a tenth of a second on a fast computer. So the constructor writes only
 * what differs from node to node. A field with `declare` is not written: it is read from the prototype, which has the
 * value every node starts with (`startAlike`), or it is `undefined`.
 *
 * The rest of the package works on a node through its fields and methods. An app's code knows only what the web has.
 */
export class NativeNode extends TagMembers {
  readonly childNodes: NativeNode[] = [];
  declare ownerDocument: typeof nativeDocument;
  parentNode: NativeNode | null = null;

  /** The element's attributes, in the order they were set (the head store reads them as a Map). */
  attributes: ReadonlyMap<string, string> = NONE;

  // ---- What it is ------------------------------------------------------------------------------

  /** A native element's kind (`elements.ts`). */
  declare kind: NativeKind | undefined;
  /** Whether this node is the page itself, the root of everything shown. */
  declare isPage: boolean;
  /** For the page of an app that writes HTML: what scrolls it, and holds the app (`page-scroll.ts`). */
  declare private scroller: ElementRef | undefined;
  /** The unique id of the page a native element was made on, for its copies (`cloneNode`). */
  declare pageId: number | undefined;
  /** The application runtime the node was made in: its events run inside it. */
  declare readonly runtime: ApplicationRuntime | undefined;
  /** Whether this is a shape inside an `<svg>`. */
  declare private isShape: boolean;
  private text: string;
  /** A text node's words as Lynx was given them last. */
  private shownWords: string;

  // ---- What its element keeps (`elements/<name>/`) -----------------------------------------------

  /** What a `<canvas>` has on it, and the pen that draws there. */
  declare canvas: Canvas | undefined;
  /** The state of a form's control. */
  declare field: Field | undefined;
  /** What an HTML `<dialog>` does. */
  declare modal: Modal | undefined;
  /** What plays a `<Video>` or an `<audio>`. */
  declare player: Player | undefined;
  /** How an HTML `<img>` fills its box. */
  declare picture: Picture | undefined;
  /** What a scroll view with an `onRefresh` is pulled down in. */
  declare pull: PullToRefresh | undefined;
  /** The Lynx element around this node's own, if it has one: one of the elements above says so. */
  declare frame: Frame | undefined;

  // ---- Its events and its scrolling ------------------------------------------------------------

  /** Its listeners, by Auwla's name of the event (`event-delivery.ts`). */
  events: ReadonlyMap<string, EventBinding> = NONE;
  /** The listeners of this node's elements, while it is off the page (`listeners.ts`). */
  declare away: readonly { readonly element: ElementRef; readonly all: readonly Listening[] }[] | undefined;
  /** Whether the person types in this field, or in one within this element. */
  declare typing: 'here' | 'within' | undefined;
  /**
   * Whether the element takes no input, nor anything in it, as on the web. `leave` sets it on an
   * element that is on its way out.
   */
  declare inert: boolean;
  /** How far it is scrolled, for what scrolls. */
  declare scrolling: Scrolling | undefined;

  // ---- How it is laid out (`layout/`) ------------------------------------------------------------

  /** How an HTML element lays out what is in it. */
  declare flow: Flow | undefined;
  /** The room of the rows before this one that are not made, or before the text that ends a list (`far-rows.ts`). */
  declare gap: FarGap | undefined;
  /** Lynx's list, for a scroll view that has it draw its rows (`virtualize`). */
  declare list: RowList | undefined;
  /** The pages of a scroll view whose children are pages to swipe between (`pages`). */
  declare private pager: PagedView | undefined;
  /** For an element that keeps to the top as the page scrolls, where Lynx itself has no such thing. */
  declare sticky: StickyBox | undefined;
  /** For one that is `position: absolute` and stands by more than the box it is in (`apart.ts`). */
  declare apart: ApartBox | undefined;
  /** For one with a `clip-path` that goes by its size (`clips.ts`). */
  declare clip: Clip | undefined;
  /** Ends hearing of its size, for one that some `@container` goes by (`containers.ts`). */
  declare sizes: (() => void) | undefined;
  /** The classes for that size, and whether the mouse is over it (`hover.ts`). */
  declare private sizeClasses: string;
  declare private isHovered: boolean;
  /** For a box in a grid whose height comes from its `aspect-ratio`. */
  declare ratioBox: RatioBox | undefined;
  /** For a grid with as many columns as fit. */
  declare filledGrid: FilledGrid | undefined;
  /** Whether it is `position: fixed` and has a `z-index`, so that it has to be kept in the window (`fixed.ts`). */
  declare isFixedOver: boolean;
  /** The `z-index` it has in place of its own, to lie over the fixed element it is in. */
  declare raisedTo: number | undefined;
  /** Whether its `z-index` is 0 for this one flush, to be hung in the window again. */
  declare isLevelOff: boolean;
  /** Whether it may have been a layer, and whether it stays one to keep the order of what is in it (`piles.ts`). */
  declare isLifted: boolean;
  declare isPile: boolean;
  /** For one whose styles the page works out itself (`styles/live-styles.ts`). */
  declare live: LiveStyle | undefined;
  /** Which way a finger on it may scroll what it is in, as its Lynx element was told, where that is not both ways (`touch-action.ts`). */
  declare touchAction: string | undefined;
  /** Whether it stands in a flexbox's row, is a button that lays out what is in it, or is a box that stands among words. */
  declare isInRow: boolean;
  declare private isLaidOut: boolean;
  declare private isPiece: boolean;
  /** What its Lynx element was put in, once it has been. `moved` is a line of words that has another element since. */
  declare private standsIn: 'words' | 'box' | 'moved' | undefined;
  /** The classes for its place among its siblings (`:first-child`). */
  declare private placeClasses: string;
  /** The classes for what is in it: `.card:has(img)`. */
  declare private hasClasses: string;
  /** The classes that put it where it belongs across its parent, and its padding and its edges, which take from the room it has for its width. */
  declare private across: string | undefined;
  declare private besideWidth: string | undefined;
  /** Whether this and all that was in it waits for a list to ask for it (`pauseFlows`). */
  declare private isPaused: boolean;
  /** Set while the view is hidden, as it is emptied before it leaves (`removeOnceEmptied`). */
  declare private hiddenAsItLeft: boolean;

  // ---- How it looks ----------------------------------------------------------------------------

  /** Every class the Lynx element was given last. */
  declare shownClasses: string;
  /** The same, for an element whose classes the page has notes of (`style-notes.ts`): an HTML one or a drawing. */
  declare allClasses: string;
  /** Whether its classes are off until `restyle` (`undress`). */
  declare private isUndressed: boolean;
  /** Its own `style` as the Lynx element was given it last. */
  declare private shownStyle: string;
  /** For what holds a page that rests: whether something in it came by a color or a font of its own (`styles/inherited.ts`). */
  declare isInheritedStale: boolean;
  /** The `display` in its own `style`. */
  declare private ownDisplay: string | undefined;
  /** The `position` in it. */
  declare ownPosition: string | undefined;
  /** The inline styles, made the first time the runtime asks for them. */
  declare private inlineStyle: NativeStyle | undefined;
  /** The boxes that a style adds to this element: `::before` and `::after`. */
  declare private generated: ReadonlyMap<GeneratedPlace, NativeNode>;
  /** For such a box, which of the two it is. Its parent is the element it is added to. */
  declare private generatedAs: GeneratedPlace | undefined;
  /** Whether there was ever an `<img>` within. Every element put anywhere asks for the ones in it, and most have none. */
  declare holdsImages: boolean;

  /** What every node starts with. The prototype has it (see the class), so a node has only what became different. */
  static startAlike(): void {
    const every = NativeNode.prototype;
    every.ownerDocument = nativeDocument;
    every.gap = undefined;
    every.isPage = false;
    every.isShape = false;
    every.inert = false;
    every.isFixedOver = false;
    every.isLevelOff = false;
    every.isLifted = false;
    every.isPile = false;
    every.ownDisplay = undefined;
    every.ownPosition = undefined;
    every.isInRow = false;
    every.isLaidOut = false;
    every.isPiece = false;
    every.standsIn = undefined;
    every.placeClasses = '';
    every.hasClasses = '';
    every.sizeClasses = '';
    every.isHovered = false;
    every.isPaused = false;
    every.hiddenAsItLeft = false;
    every.shownClasses = '';
    every.allClasses = '';
    every.isUndressed = false;
    every.shownStyle = '';
    every.isInheritedStale = false;
    every.generated = NONE;
    every.holdsImages = false;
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

  // ---------------------------------------------------------------------------------------------
  // Making one
  // ---------------------------------------------------------------------------------------------

  /** A native element for `tag`, made on the page with this unique id. */
  static element(tag: string, pageId: number, deferClasses = false, initialWords = false): NativeNode {
    if (HEAD_TAGS.has(tag) || (__AUWLA_HTML__ && SILENT_TAGS.has(tag))) {
      return new NativeNode(ELEMENT, undefined, tag);
    }
    if (__AUWLA_HTML__ && tag === 'option') {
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
    noteElement(node, element);

    // A link listens for presses itself, to follow its `href` when nothing else stops it. A dialog closes when
    // the person presses beside what is in it, and a control does what it is there for.
    if (PRESSED_TAGS.has(tag)) {
      bind(node, 'click');
    }
    if (__AUWLA_HTML__ && isFlowTag(tag)) {
      node.flow = new Flow(node, initialWords);
    }
    kind.made?.(node);
    if (hasTagClass(tag) && !deferClasses) {
      node.applyClasses();
    }
    if (__AUWLA_HTML__ && HTML_TAGS.has(tag)) {
      if (tag in TAG_ROLES) {
        node.describe();
      }
    }
    return node;
  }

  /** A shape for the inside of an `<svg>`: `path`, `circle`, `g`. */
  static shape(tag: string): NativeNode {
    const shape = new NativeNode(ELEMENT, undefined, tag);
    shape.isShape = true;
    return shape;
  }

  /** The page's root, which everything shown descends from. */
  static page(element: ElementRef): NativeNode {
    const page = new NativeNode(ELEMENT, element, 'page');
    page.isPage = true;
    namePage(element);
    showPageStyle(element);
    if (__AUWLA_HTML__) {
      page.scroller = addPageScroller(element);
    }
    attachPage(page);
    hearOutside((type) => listenOnPage(page, type));
    return page;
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
      const hasAttributes = this.attributes.size > 0;
      // Its classes wait for its attributes, which give it more of them.
      copy = NativeNode.element(this.localName, this.pageId ?? activePageId(), hasAttributes, deep && this.prefersTextElement());
      if (hasAttributes) {
        copy.attributes = new Map(this.attributes);
        copy.applyCopiedAttributes();
      }
    }

    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(child.cloneNode(true));
      }
    }
    return copy;
  }

  /** Whether cloning this template node should start directly as a Lynx `<text>` element. */
  private prefersTextElement(): boolean {
    if (!__AUWLA_HTML__ || this.flow === undefined || this.field !== undefined || this.modal !== undefined || this.childNodes.length === 0) {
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

  // ---------------------------------------------------------------------------------------------
  // Another Lynx element behind the same node
  // ---------------------------------------------------------------------------------------------

  /**
   * Have another Lynx element in place of this node's, as what it is has changed (`flow.ts`, `controls.ts`): with
   * its attributes, its classes and its listeners, and where the old one stood. The children are the caller's to
   * move.
   */
  swapElement(next: ElementRef, wasShown: boolean): void {
    const previous = this.element!;
    this.takeElement(next);
    // Whatever the one before was put in, this one goes in the same.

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

  /** The same, but for the place, which whoever holds the element gives it next. */
  takeElement(next: ElementRef): void {
    silence(this.element!);
    this.element = next;
    noteElement(this, next);
    for (const binding of this.events.values()) {
      listenFor(next, binding);
    }
    if (this.flow?.scrolls !== undefined) {
      scrollingOf(this).follow();
    }
    this.allClasses = '';
    this.shownClasses = '';
    this.touchAction = undefined;
    // The type is what may have asked for the other element.
    this.applyAttributes(CLASSES | STYLE | (this.localName in TAG_ROLES ? DESCRIPTION : 0), 'type');
  }

  /**
   * Its Lynx element is about to be put in a line of words, or in a box. Lynx makes a text or a picture in a line part of
   * it for good (`inline-text`, `inline-image`): in a box, nothing of it shows. Nor does Android's Lynx show a text that
   * goes the other way, or from one line to another. So one that stood in another place gets a new Lynx element. A box
   * stays the same in a line.
   */
  standIn(place: 'words' | 'box'): void {
    const before = this.standsIn;
    this.standsIn = place;
    if (before === undefined || before === place) {
      return;
    }
    if (this.flow?.isWords === true) {
      this.flow.renewWords();
    } else if (this.picture !== undefined) {
      this.takeElement(this.kind!.create!(this.pageId!));
      this.picture.renewed();
    }
  }

  /** The line it stood in is to have another Lynx element, which this goes in next. */
  lineRenewed(): void {
    if (this.standsIn === 'words') {
      this.standsIn = 'moved';
    }
  }

  /**
   * Have `element` in place of the Lynx element made for this node, as its attribute `because` asks. The node is only just
   * made, so there is nothing to move, and no listener but its own.
   */
  becomeElement(element: ElementRef, because: string): void {
    this.element = element;
    this.shownClasses = '';
    noteElement(this, element);
    this.events = NONE;
    if (this.localName === 'scrollview' || this.list !== undefined) {
      scrollingOf(this).follow();
    }
    const hasClasses = this.attributes.size > 0 || hasTagClass(this.localName);
    this.applyAttributes(hasClasses ? CLASSES : 0, because);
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

  // ---------------------------------------------------------------------------------------------
  // What it is, for others
  // ---------------------------------------------------------------------------------------------

  /**
   * The Lynx element that stands on the page for this node: its own, or the one around it. Everything
   * about where the node is goes by this one.
   */
  get outerElement(): ElementRef | undefined {
    return this.frame?.element ?? this.element;
  }

  /**
   * Whether it shows nothing now: by its own `style`, by its classes, by `hidden`, which counts less than a class with a
   * `display`, or as a dialog that is closed. Such an element is not in the Lynx tree at all (`flow.ts`). So it takes no
   * room there, and its animation begins as it appears, as in a browser: Lynx lets one that is only hidden run unseen.
   */
  get isUnshown(): boolean {
    if (this.modal !== undefined && !this.open) {
      return true;
    }
    const display = this.ownDisplay ?? (this.allClasses === '' ? undefined : hintsOf(this).display);
    return display === undefined ? this.hasAttribute('hidden') : display === 'none';
  }

  /** On the desktop a `<textarea>` stands in a box that has its edge. */
  protected get measuredElement(): ElementRef | undefined {
    return this.localName === 'textarea' ? this.outerElement : this.element;
  }

  /** What holds this scroll view's children, when that is not the element itself. */
  private get keeper(): RowList | PagedView | Flow | undefined {
    return this.list ?? this.pager ?? this.flow;
  }

  /** Whether what this node holds is drawn, and not shown as elements. */
  private get holdsShapes(): boolean {
    return this.isShape || this.localName === DRAWING_TAG;
  }

  /** An element with no Lynx element behind it, such as one of the head's (`HEAD_TAGS`). */
  get isLogicalElement(): boolean {
    return this.nodeType === ELEMENT && this.element === undefined && !this.isPage;
  }

  /** Whether this node scrolls its content: a `<ScrollView>`, a virtualized list, or an HTML box with `overflow: auto`. */
  get isScrollable(): boolean {
    return this.localName === 'scrollview' || this.list !== undefined || this.flow?.scrolls !== undefined;
  }

  get hearsScrolling(): boolean {
    return (this.events.get('scroll')?.listeners.size ?? 0) > 0;
  }

  /** The children, with the boxes that a style adds before and after them. */
  get shownNodes(): readonly NativeNode[] {
    if (this.generated.size === 0) {
      return this.childNodes;
    }
    const around = (place: GeneratedPlace) => [this.generated.get(place) ?? []].flat();
    return [...around('marker'), ...around('before'), ...this.childNodes, ...around('after')];
  }

  /** Whether it is such a box. */
  get isGenerated(): boolean {
    return this.generatedAs !== undefined;
  }

  /** Whether it is the bullet or the number of an item (`elements/lists/`). */
  get isMarker(): boolean {
    return this.generatedAs === 'marker';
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

  /** Whether this node is `other`, or holds it. */
  contains(other: NativeNode | null): boolean {
    return other !== null && ancestorsOf(other).includes(this);
  }

  /** The elements in this one that a selector asks for, in the order they are written (`select.ts`). */
  querySelectorAll(selector: string): NativeNode[] {
    wholeWithin(this);
    return this.madeElements(selector);
  }

  querySelector(selector: string): NativeNode | null {
    const found = this.madeElements(selector)[0];
    // It may be in a row that is not made yet.
    return found ?? (hasFarRows(this) ? this.querySelectorAll(selector)[0] : undefined) ?? null;
  }

  /** The same, among what is made: for the page's own parts, which must not have a long list make all its rows. */
  madeElements(selector: string): NativeNode[] {
    const matches = matcher(selector);
    const inside = (node: NativeNode): NativeNode[] => node.childNodes.flatMap((child) => (
      child.nodeType === ELEMENT ? [...(matches(child) ? [child] : []), ...inside(child)] : inside(child)
    ));
    return inside(this);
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

  // ---------------------------------------------------------------------------------------------
  // Text
  // ---------------------------------------------------------------------------------------------

  /** A text or comment node's text. */
  get data(): string {
    return this.text;
  }

  set data(value: string) {
    const old = this.text;
    this.text = value;
    treeChanges?.text(this, old);
    if (this.parentNode?.holdsShapes === true) {
      redraw(this);
      return;
    }

    if ((old === '') !== (value === '')) {
      this.parentNode?.emptyMayDiffer();
    }
    const flow = this.parentNode?.flow;
    if (flow !== undefined) {
      if (this.element !== undefined) {
        this.showText();
      }
      // Words where there were none, or none where there were.
      flow.update();
    } else if (__AUWLA_HTML__ && this.parentNode?.localName === 'option') {
      choiceChanged(this.parentNode);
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
      this.parentNode?.flow?.wordsChanged();
    }
    this.shownWords = words;
  }

  /** Have a new Lynx text the next time it is shown. */
  renewText(): void {
    this.element = undefined;
  }

  get textContent(): string {
    if (this.nodeType === TEXT || this.nodeType === COMMENT) {
      return this.text;
    }

    wholeWithin(this);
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

  /**
   * What is in the element, as HTML text. A native page has no parser for it, except for the one thing it is
   * needed for: a drawing, `<svg …>…</svg>`, which Lynx takes as text anyway.
   */
  set innerHTML(html: unknown) {
    const text = String(html ?? '').trim();
    if (this.isLogicalElement) {
      // The rules of a `<style>` that code makes. They are kept, and show nothing.
      this.replaceChildren(text);
      return;
    }
    const drawing = /^<svg\b([^>]*)>[^]*<\/svg>$/.exec(text);
    if (text !== '' && (drawing === null || this.flow === undefined)) {
      throw new Error('auwla: on a native page, `innerHTML` takes one <svg> and no other HTML. Write the rest as markup, or show it in a <WebView html={…}>.');
    }
    this.replaceChildren();
    if (drawing === null) {
      return;
    }
    const svg = NativeNode.element(DRAWING_TAG, this.pageId!);
    drawText(svg, text);
    for (const [, name, value] of drawing[1]!.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) {
      svg.setAttribute(name!, value!);
    }
    this.appendChild(svg);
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

    // From a fragment it is new, or it comes back (`takeBack`).
    const isMoved = node.parentNode !== null && node.parentNode !== this && node.parentNode.nodeType !== FRAGMENT;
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
    if (node.nodeType === TEXT) {
      this.receiveText(node);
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
    treeChanges?.children(this, [node], [], this.childNodes[index - 1] ?? null, before);
    withinChanged();
    this.emptyMayDiffer();
    this.noteWhatCameIn(node, isMoved);
    if (this.holdsShapes) {
      redraw(this);
    }

    if (this.keeper !== undefined) {
      this.keeper.update(node);
      if (watcher !== null && this.flow !== undefined && node.kind !== undefined && (this.parentNode !== null || this.isPage) && this.isConnected) {
        watcher.entered(this, node);
      }
    } else if (this.element !== undefined && node.outerElement !== undefined) {
      this.place(node);
      if (watcher !== null && (this.parentNode !== null || this.isPage) && this.isConnected) {
        watcher.entered(this, node);
      }
    }

    return node;
  }

  /** Whether nothing was in it as its parent last placed it, where some style asks (`:empty`). */
  private wasEmpty: boolean | undefined;

  /** What is in it changed. If it came to be empty, or is not any more, its parent has to tell it (`:empty`). */
  private emptyMayDiffer(): void {
    const is = selectedPlaces().includes('empty') ? isEmpty(this) : undefined;
    if (is !== this.wasEmpty) {
      this.wasEmpty = is;
      this.parentNode?.flow?.update(this);
    }
  }

  /** A text node is about to be put in here: give it its Lynx text, if this shows words itself. */
  private receiveText(node: NativeNode): void {
    if (this.localName === 'text' && !this.isShape) {
      if (node.element === undefined) {
        // Made without knowing where it would go, as the runtime makes a `<Text {...props}>` whole.
        node.element = __CreateRawText(node.text);
      }
      if (stylesChangeLetters()) {
        // Once the classes around it are there too.
        beforeFlush(() => node.showText());
      }
    } else if (node.element === undefined && node.text !== '' && this.element !== undefined && this.flow === undefined && !this.holdsShapes) {
      throw new Error(`auwla: the text "${node.text}" is not inside a <Text>. Native hosts show text only in <Text>, and in HTML tags.`);
    }
  }

  /** `node` has just come in here, and what an HTML element looks like may depend on what it stands in. */
  private noteWhatCameIn(node: NativeNode, isMoved: boolean): void {
    liveStyles?.arrived(node, isMoved);
    moveAgain(node);
    if (hasPiles()) {
      levelsArrived(node, isMoved);
    }
    if (unplaced.size > 0 && this.isConnected) {
      node.sizesArrived();
    }
    if (node.picture !== undefined || node.holdsImages) {
      for (let around: NativeNode | null = this; around !== null && !around.holdsImages; around = around.parentNode) {
        around.holdsImages = true;
      }
    }
    if (__AUWLA_HTML__ && this.nodeType === ELEMENT) {
      if (node.field?.isToggle === true) {
        node.applyClasses();
      }
      fitWithin(node);
      choiceChanged(this);
    }
  }

  /** Put the Lynx element of a child where it belongs among the others in this one. */
  private place(child: NativeNode): void {
    child.standIn(this.localName === 'text' ? 'words' : 'box');
    // Logical anchors may sit between native siblings: insert before the next native one.
    const next = child.nextNativeSibling();
    const holder = this.scroller ?? this.element!;
    if (next === null) {
      __AppendElement(holder, child.outerElement!);
    } else {
      __InsertElementBefore(holder, child.outerElement!, next.outerElement);
    }
  }

  /** Have `change` give this node another Lynx element around its own, or none, and put that where the one before stood. */
  replaceOuterElement(change: () => void): void {
    const parent = this.parentNode;
    const isPlaced = parent !== null && parent.keeper === undefined && parent.element !== undefined;
    if (isPlaced) {
      __RemoveElement(parent.scroller ?? parent.element!, this.outerElement!);
    }
    change();
    if (isPlaced) {
      parent.place(this);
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

  /**
   * Remove `node` from the page, with everything in it (`putAway`). It keeps its children, in case the runtime
   * inserts it again.
   */
  removeChild(node: NativeNode): NativeNode {
    if (node.parentNode !== this) {
      throw new Error('auwla: the removed node must belong to its parent.');
    }
    this.letLeave(node, false);
    return node;
  }

  /**
   * Take `node` off the page as a page that rests is (`kept-pages.ts`): it will be back as it is. So on the desktop nothing
   * is written to its Lynx elements. Lynx there did not survive a page whose elements were hidden as they left, and shown
   * again as they came back: after a few times it went round in its next flush for ever.
   */
  setAside(node: NativeNode): void {
    this.letLeave(node, true);
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  private letLeave(node: NativeNode, isKept: boolean): void {
    let holdsHung = false;
    if (!isDestroyed()) {
      if (watcher !== null && node.kind !== undefined && this.element !== undefined && this.isConnected) {
        watcher.leaves(this, node);
      }
      holdsHung = node.putAway(isKept) && (!isKept || isPhone());
    }
    this.detach(node, holdsHung, isKept);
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
      redraw(this);
    }
    // In an element laid out as HTML, it may stand in a line of its own (`flow.ts`).
    const holder = this.flow === undefined
      ? (this.keeper === undefined ? this.scroller ?? this.element : undefined)
      : node.outerElement === undefined ? undefined : this.flow.holderOf(node.outerElement);
    this.keeper?.update(null);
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

    const index = this.childNodes.indexOf(node);
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    treeChanges?.children(this, [], [node], this.childNodes[index - 1] ?? null, this.childNodes[index] ?? null);
    withinChanged();
    this.emptyMayDiffer();
    if (__AUWLA_HTML__) {
      choiceChanged(this);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Leaving the page and coming back
  // ---------------------------------------------------------------------------------------------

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
    this.sticky?.letGo();
    this.apart?.rest();
    this.player?.leavePage?.();
    this.list?.close();
    this.pager?.close();
    this.flow?.leavePage();
    liveStyles?.left(this);
    if (this.isFixedOver) {
      noteFixed(this, false);
    }
    let holdsHung = false;
    for (const child of this.shownNodes) {
      holdsHung = child.putAway(isKept) || holdsHung;
    }
    if (this.element !== undefined && this.isHungElsewhere()) {
      holdsHung = true;
      if (!isKept && !isPhone() && !this.hiddenAsItLeft) {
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
   * one, which gets a `z-index` (`raiseSticky`, `src/css/css-layers.ts`), and one in the window.
   */
  private isHungElsewhere(): boolean {
    const { zIndex, fixed, sticky } = hintsAt(this);
    if (zIndex === true || (isPhone() && (fixed === true || sticky === true))) {
      return true;
    }
    const own = this.getAttribute('style') ?? '';
    return saidIn(own, 'z-index') !== undefined || (isPhone() && /^(?:fixed|sticky)$/.test(saidIn(own, 'position') ?? ''));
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
      if (this.apart !== undefined) {
        // It may be in another box now, or that in another.
        this.parentNode?.flow?.update(this);
      }
      liveStyles?.changed(this);
      if (this.isFixedOver) {
        noteFixed(this, true);
      }
      if (this.flow !== undefined && !hasSticky() && this.allClasses !== '') {
        // Once it is in its place again, for what scrolls it may be another.
        beforeFlush(() => keepSticky(this, this.isConnected ? hintsOf(this) : {}));
      }
      this.shownNodes.forEach((child) => child.takeBack());
    }
  }

  /** Show the view again, as it comes back to the page after it was hidden to leave (`flush.ts`). */
  private showAgain(): void {
    if (this.hiddenAsItLeft) {
      this.hiddenAsItLeft = false;
      this.showStyle();
    }
  }

  /** Called by `RowList` (`componentAtIndex`) just before attaching this row to a `list-item`. */
  prepareForList(): void {
    this.resumeFlows();
    this.settleFlows();
  }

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

  // ---------------------------------------------------------------------------------------------
  // Attributes
  // ---------------------------------------------------------------------------------------------

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string): void {
    const old = treeChanges === null ? null : this.getAttribute(name);
    this.attributes = withEntry(this.attributes, name, String(value));
    this.attributeChanged(name);
    treeChanges?.attribute(this, name, old);
  }

  removeAttribute(name: string): void {
    const old = treeChanges === null ? null : this.getAttribute(name);
    dropEntry(this.attributes, name);
    this.attributeChanged(name);
    if (old !== null) {
      treeChanges?.attribute(this, name, old);
    }
  }

  private attributeChanged(name: string): void {
    if (this.holdsShapes) {
      redraw(this);
    }
    this.applyAttribute(name);
  }

  /** Have the element be what one of its attributes says now. */
  applyAttribute(name: string): void {
    if (this.element !== undefined && this.kind !== undefined) {
      pageChanged();
      this.workOut(this.meaningOf(name));
    }
  }

  /** The same for all its attributes but `except`, and work out `parts` in any case: each only once, however many ask for it. */
  private applyAttributes(parts: number, except = ''): void {
    let asked = parts;
    for (const name of this.attributes.keys()) {
      if (name !== except) {
        asked |= this.meaningOf(name);
      }
    }
    this.workOut(asked);
  }

  /** The same for the copy of a template's element, whose classes wait for this. */
  private applyCopiedAttributes(): void {
    if (this.element === undefined || this.kind === undefined) {
      return;
    }
    // An attribute that makes it another Lynx element comes first, and that takes the others with it.
    if (this.attributes.has('virtualize')) {
      this.becomeList();
    } else if (this.attributes.has('pages')) {
      this.becomePager();
    } else {
      const classes = hasTagClass(this.localName) ? CLASSES : 0;
      if (__AUWLA_HTML__ && this.localName === 'input' && this.attributes.has('type')) {
        this.applyAttributes(classes | this.meaningOf('type'), 'type');
      } else {
        this.applyAttributes(classes);
      }
    }
  }

  /**
   * Do what the attribute `name` means now, and give what else is to be worked out again for it (`CLASSES`), which
   * several attributes may ask for at once.
   */
  private meaningOf(name: string): number {
    if (name === 'class') {
      return CLASSES;
    }
    if (name === 'virtualize') {
      this.becomeList();
      return 0;
    }
    if (name === 'pages') {
      this.becomePager();
      return 0;
    }
    if (name === 'page') {
      this.pager?.show(Number(this.getAttribute(name)));
      return 0;
    }

    this.kind!.attributeChanged?.(this, name);
    if (name === 'hidden' || (name === 'open' && this.modal !== undefined)) {
      this.parentNode?.flow?.update(this);
    }
    // It may have become another by that.
    const kind = this.kind!;
    const classes = this.isSeenInClasses(name) ? CLASSES : 0;
    if (name === 'style') {
      noteIfFixed(this);
      touchActionChanged(this);
      liveStyles?.changed(this);
      if (this.childNodes.length > 0) {
        recolorWithin(this, this.shownStyle);
      }
      return classes | STYLE;
    }
    if (kind.attributeStyle !== undefined && (name === 'width' || name === 'height' || name === 'viewBox')) {
      return classes | STYLE;
    }
    if (isAccessibilityAttribute(name)) {
      return classes | DESCRIPTION;
    }
    // HTML does not mind the case of an attribute: `maxLength` is `maxlength`.
    kind.applyAttribute?.(this.element!, name.toLowerCase(), this.getAttribute(name));
    return classes;
  }

  /** Whether the classes of an element say something of this attribute (`applyClasses`). */
  private isSeenInClasses(name: string): boolean {
    return name === 'disabled' || name === 'checked' || name === 'rows' || name === 'hidden' || name === 'aria-current'
      || (name === 'placeholder' && selectsPlaceholder())
      || name.startsWith(SCOPE_ATTRIBUTE_PREFIX) || selectsAttribute(name);
  }

  private workOut(parts: number): void {
    if ((parts & CLASSES) !== 0) {
      this.applyClasses();
    }
    if ((parts & STYLE) !== 0) {
      this.showStyle();
    }
    if ((parts & DESCRIPTION) !== 0) {
      this.describe();
    }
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
    this.toggleAttribute('disabled', Boolean(value));
  }

  /** Tell the phone's screen reader what this is. */
  describe(): void {
    pageChanged();
    const toggle = this.field?.isToggle === true ? this.field.sort : undefined;
    const role = toggle ?? TAG_ROLES[this.localName];
    const ofItself = (name: string): string | null => {
      if (name === 'role') {
        return role ?? null;
      }
      if (name === 'aria-checked' && toggle !== undefined) {
        return String(this.checked);
      }
      return __AUWLA_HTML__ && name === 'aria-expanded' && isSummary(this) ? String(this.parentNode!.open) : null;
    };
    describeElement(this.element!, (name) => this.getAttribute(name) ?? ofItself(name));
  }

  /** Show whether a control is on (`:checked`). */
  showState(): void {
    if (this.element !== undefined) {
      this.applyClasses();
      this.describe();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Style
  // ---------------------------------------------------------------------------------------------

  /**
   * The element's inline styles, as the runtime writes a `style={…}` value: its `cssText`, or one
   * property at a time.
   */
  get style(): NativeStyle {
    // It starts from the `style` a template may have set, and keeps the attribute up to date, so
    // the attribute and the style object always agree.
    this.inlineStyle ??= styleByName(new NativeStyle(this.getAttribute('style') ?? '', (text) => {
      this.setAttribute('style', text);
    }));
    return this.inlineStyle;
  }

  /** The value of a variable that this element's own `style` sets: `style="--accent: #b85d43"`. */
  ownVariable(name: string): string | undefined {
    const inline = this.attributes.get('style');
    return inline === undefined || !inline.includes(name) ? undefined : variablesIn(inline).get(name);
  }

  /** This element's own `style`, in Lynx's words as far as those are the same wherever it stands. */
  ownStyle(): string {
    return withEaseInStyle(withSidesNamed(withLimitsLifted(withColorVariable(withSafeAreaVariables(plainWideColors(this.getAttribute('style') ?? ''))))));
  }

  /** Give the Lynx element this node's own inline styles, with those its element and its layout add to them, and no others. */
  showStyle(): void {
    pageChanged();
    const own = this.getAttribute('style') ?? '';
    if (own !== this.shownStyle) {
      if (this.parentNode !== null && stylesOwnMore(this.shownStyle, own)) {
        this.renewInherited('itself');
      }
      liveStyles?.tellVariables(this, this.shownStyle, own);
      const position = saidIn(own, 'position');
      if (position !== this.ownPosition || (__AUWLA_HTML__ && isApart(this) && placesDiffer(this.shownStyle, own))) {
        this.ownPosition = position;
        this.parentNode?.flow?.update(this);
      }
      if (own.includes('clip-path') || this.shownStyle.includes('clip-path')) {
        beforeFlush(() => {
          if (this.element !== undefined) {
            keepClip(this);
          }
        });
      }
      this.shownStyle = own;
      const display = saidIn(own, 'display');
      if (display !== this.ownDisplay) {
        this.ownDisplay = display;
        this.parentNode?.flow?.update(this);
      }
      if (hasPiles()) {
        if (own.includes('z-index')) {
          levelMayDiffer(this);
        }
        if (!this.isLifted && LIFTS.test(own)) {
          mayBeLayer(this);
        }
      }
    }
    const { sticky, frame } = this;
    let style = `${sticky?.styleBefore ?? ''}${this.picture?.style ?? ''}`;
    if (this.raisedTo !== undefined) {
      style += `z-index: ${this.raisedTo}; `;
    } else if (this.isPile) {
      style += 'z-index: 0; ';
    }
    if (this.ratioBox !== undefined) {
      style += ratioStyle(this.ratioBox);
    }
    if (this.besideWidth !== undefined) {
      // A class takes it from the width (`html.css`), as Lynx knows no variable in a `calc()` of an element's own style.
      style += `--aw-beside: ${this.besideWidth}; `;
    }
    if (this.filledGrid !== undefined) {
      style += `grid-template-columns: repeat(${this.filledGrid.count}, 1fr); `;
    }
    style += this.field?.style ?? '';
    style += this.kind?.attributeStyle?.((name) => this.getAttribute(name), this) ?? '';
    style += liveStyles === undefined ? withOwnMoves(this.ownStyle()) : liveStyles.style(this, this.ownStyle());
    style += sticky?.styleAfter ?? this.apart?.style ?? '';
    if (this.clip !== undefined) {
      style += clipStyle(this.clip);
    }
    if (this.isLevelOff) {
      style += '; z-index: 0;';
    }

    if (__AUWLA_HTML__ && this.flow?.scrolls !== undefined) {
      __SetInlineStyles(this.element!, `${style}; ${SCROLLER}`);
    } else if (frame?.showStyle !== undefined) {
      frame.showStyle(style);
    } else {
      __SetInlineStyles(this.element!, style);
    }
  }

  /** Animate the element, as on the web (`animate.ts`). */
  animate(frames: Frames, options?: number | AnimateOptions): PlayedAnimation {
    if (this.element === undefined) {
      if (animateShape !== undefined && this.localName !== '') {
        return animateShape(this, frames, options);
      }
      throw new TypeError(`auwla: <${this.localName}> is not shown, so it cannot be animated.`);
    }
    mayBeLayer(this);
    const animation = new ElementAnimation(this.element, liveStyles?.framesAt(this, frames) ?? frames, options, { ...liveStyles?.movesBeside(this), ...movesIn(this.getAttribute('style') ?? '') });
    const isOver = () => boxChangedLayer(this);
    animation.finished.then(isOver, isOver);
    return animation;
  }

  /** How long the outline of a shape in a drawing is, and where one is that has gone some way on it (`elements/svg/path-measure.ts`). */
  getTotalLength(): number {
    return measuredPath(this.localName, this.attributes)?.length ?? 0;
  }

  getPointAtLength(distance: number): { readonly x: number; readonly y: number } {
    const [x, y] = measuredPath(this.localName, this.attributes)?.pointAt(distance) ?? [0, 0];
    return { x, y };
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

  // ---------------------------------------------------------------------------------------------
  // Classes
  // ---------------------------------------------------------------------------------------------

  /** The authored `class`, which compiled code writes as a property. */
  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  /** The classes for its place among its siblings (`flow.ts`). */
  setPlaceClasses(classes: string): void {
    if (classes !== this.placeClasses) {
      this.placeClasses = classes;
      this.applyClasses();
    }
  }

  /** The classes for what is in it (`styles/has.ts`). */
  setHasClasses(classes: string): void {
    if (classes !== this.hasClasses) {
      this.hasClasses = classes;
      if (this.isPage) {
        tellPage(classes);
      } else {
        this.applyClasses();
      }
    }
  }

  /** The classes for how large it is. */
  setSizeClasses(classes: string): void {
    if (classes !== this.sizeClasses) {
      this.sizeClasses = classes;
      this.applyClasses();
    }
  }

  /** The mouse has come over it, or has left. */
  setHovered(is: boolean): void {
    if (is !== this.isHovered && this.element !== undefined) {
      this.isHovered = is;
      this.applyClasses();
    }
  }

  /** How it stands in the layout around it (`flow.ts`). */
  setStanding(name: 'isInRow' | 'isLaidOut' | 'isPiece', is: boolean): void {
    if (this[name] !== is) {
      this[name] = is;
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

  /**
   * Lynx classes: scope classes, then the authored class, then `aw-disabled` while disabled, and
   * `aw-current` while a link leads to the page shown.
   */
  applyClasses(): void {
    if (this.generatedAs !== undefined) {
      this.showClasses(this.generatedClasses(this.generatedAs));
      return;
    }

    const { localName, field } = this;
    const classes: string[] = [];
    /** Where the classes of a toggle of our own end, if it is one. */
    let toggle = 0;

    if (__AUWLA_HTML__ && HTML_TAGS.has(localName)) {
      classes.push(HTML_CLASS, tagClass(localName));
      if (field !== undefined) {
        const own = classes.push(...field.classes);
        toggle = field.isToggle ? own : 0;
      }
      if (this.hasAttribute('hidden')) {
        // Before the app's own classes: one that gives it a `display` shows it all the same, as in a browser.
        classes.push('aw-hidden');
      }
    } else if (localName === DRAWING_TAG) {
      classes.push(tagClass(localName));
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

    if (field?.checked === true) {
      classes.push(CHECKED_CLASS);
    }
    if (selectsPlaceholder() && field?.sort === 'text' && this.hasAttribute('placeholder') && field.value === '') {
      classes.push('aw-placeholder-shown');
    }
    if (this.placeClasses !== '') {
      classes.push(this.placeClasses);
    }
    if (this.hasClasses !== '') {
      classes.push(this.hasClasses);
    }
    if (this.sizeClasses !== '') {
      classes.push(this.sizeClasses);
    }
    if (this.isHovered) {
      classes.push(HOVER_CLASS);
    }
    if (this.across !== undefined) {
      classes.push(this.across);
    }
    if (this.isLaidOut) {
      classes.push('aw-laid-out');
    }
    if ((localName === 'scrollview' || this.flow?.scrolls !== undefined) && this.list === undefined) {
      classes.push(HOLDS_LAYERS);
    }
    if (localName === 'textarea' && this.getAttribute('rows') === '1') {
      classes.push('aw-one-row');
    }
    if (this.isPiece) {
      classes.push('aw-piece');
    }
    // An app has a dozen such rules, and an element hardly ever an attribute one of them asks for.
    if ([...this.attributes.keys()].some(selectsAttribute)) {
      for (const asked of selectedAttributes()) {
        if (attributeFits(asked, this.getAttribute(asked.name))) {
          classes.push(asked.className);
        }
      }
    }

    const joined = classes.join(' ');
    if (toggle > 0 && hintsOf({ allClasses: joined, shownClasses: joined, parentNode: this.parentNode }).plain === true) {
      // The app draws it itself (`appearance: none`).
      classes.splice(toggle - 2, 2);
      this.showClasses(classes.join(' '));
    } else {
      this.showClasses(joined);
    }
  }

  /** Give the Lynx element these classes, and work out what they make of it. */
  private showClasses(given: string): void {
    const all = withStates(given);
    const before = this.shownClasses;
    if (all === before) {
      return;
    }
    pageChanged();
    withinChanged();
    if (watcher?.changingClasses !== undefined && before !== '' && this.isConnected) {
      watcher.changingClasses(this);
    }
    // Only for the drawings in it, which are painted with the color of the text around them.
    const mayHoldDrawings = this.localName !== DRAWING_TAG && this.childNodes.length > 0;
    const previousColor = mayHoldDrawings && before !== '' && this.allClasses !== '' ? colorOf(this) : undefined;
    this.shownClasses = all;
    __SetClasses(this.element!, all);
    if (this.isUndressed) {
      this.isUndressed = false;
    } else if (this.parentNode !== null) {
      // One that is in nothing yet is new, or is about to be put somewhere, for which Lynx makes its copy anew by itself.
      const reach = reachOfInherited(before, all);
      if (reach !== undefined) {
        this.renewInherited(reach);
      }
    }
    if (__AUWLA_HTML__ && before !== '' && tellsThoseWithin(before, all)) {
      this.tellThoseWithin();
      liveStyles?.renewWithin(this);
    }
    if (__AUWLA_HTML__ && before !== '' && tellsThoseAfter(before, all)) {
      this.parentNode?.flow?.siblingChanged();
    }

    if (this.flow !== undefined) {
      this.allClasses = all;
      if (this.flow.inner !== undefined) {
        __SetClasses(this.flow.inner, all);
      }
      this.flow.classesChanged();
    } else if (HTML_TAGS.has(this.localName) || this.localName === DRAWING_TAG) {
      const hints = hintsOf(this);
      this.allClasses = all;
      if (hintsOf(this) !== hints) {
        // It may show now, or be out of the line.
        this.parentNode?.flow?.update(this);
      }
      this.stylesChanged();
    }
    if (this.localName === DRAWING_TAG) {
      redraw(this);
    } else if (mayHoldDrawings && before !== '' && this.allClasses !== '' && colorOf(this) !== previousColor) {
      redrawWithin(this);
    }
    if (this.localName === 'view' || this.flow !== undefined) {
      blurBackdrop(this, all);
    }
    this.frame?.showClasses(all);
    touchActionChanged(this);
    liveStyles?.changed(this);
    this.sizeMayCount();
    watchHover(this);
    if (hasPiles()) {
      if (hintsAt(this).zIndex === true) {
        levelMayDiffer(this);
      }
      if (!this.isLifted && mayLift(all)) {
        mayBeLayer(this);
      }
    }
    if (__AUWLA_HTML__ && this.generatedAs === undefined && (this.flow !== undefined || this.field?.isToggle === true)) {
      this.generate('before');
      this.generate('after');
      // Which one an item has is its list's to say, and how it looks goes by the item's classes.
      this.generated.get('marker')?.applyClasses();
    }
  }

  /**
   * It has come by a color or a font of its own, or what is in it has. Lynx has to make its copy of the others anew
   * (`styles/inherited.ts`), which it does only for what is on the page: for the rest, whatever holds it is told.
   */
  renewInherited(reach: Reach): void {
    let top: NativeNode = this;
    while (top.parentNode !== null) {
      top = top.parentNode;
    }
    if (!top.isPage) {
      top.isInheritedStale = true;
    } else if (this.isPage) {
      renewInheritedOnPage(this.element!);
      pageChanged();
    } else if (this.nodeType === ELEMENT && this.element !== undefined) {
      renewInherited(this.element, reach);
      pageChanged();
    }
  }

  /** What stands around it may have another say in what the CSS puts in it. */
  generateByPlace(): void {
    if (this.generatedAs === undefined && this.flow !== undefined) {
      this.generate('before');
      this.generate('after');
    }
  }

  /** Its styles may go by its size now: a `clip-path`, or those of the elements in it (`@container`). Once it is in its place. */
  private sizeMayCount(): void {
    if (hasClips() || askedContainers().length > 0) {
      beforeFlush(() => {
        if (this.element === undefined) {
          return;
        }
        if (!this.isConnected) {
          // What stands around it has a say. It is asked again as it comes.
          unplaced.add(this);
          return;
        }
        keepClip(this);
        keepContainer(this);
      });
    }
  }

  /** It has come to the page, with all that is in it. */
  private sizesArrived(): void {
    if (unplaced.delete(this)) {
      this.sizeMayCount();
    }
    this.shownNodes.forEach((child) => child.sizesArrived());
  }

  /** Other styles may count for it now: a picture and a field work out what they themselves make of them. */
  private stylesChanged(): void {
    this.picture?.fit();
    this.picture?.follow();
    this.field?.follow();
  }

  /**
   * Classes that styles of the elements within ask for have come or gone: those may be built another way now,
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
      if (child.flow === undefined) {
        this.flow?.update(child);
      }
      child.flow?.classesChanged();
      if (generatesByPlace()) {
        child.generateByPlace();
      }
      child.stylesChanged();
      touchActionChanged(child);
      child.sizeMayCount();
      if (child.localName === DRAWING_TAG) {
        redraw(child);
      }
      child.tellThoseWithin();
    }
  }

  /**
   * Take the classes off this element and all it holds, for a page that rests: Lynx does not hear of what changes around
   * one, and keeps what the old rules gave unless a flush has seen none. Never for what is on the screen: it would show
   * without any style, and each animation and `transition` in it would begin again.
   */
  undress(): void {
    if (this.kind !== undefined && this.element !== undefined) {
      this.isUndressed = true;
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

  /**
   * Work out the styles of this element and all it holds again. Lynx does so when a class changes, but not when the
   * page's size does, which `@media (min-width: …)` depends on. It compares with what the element had, so an animation
   * goes on.
   */
  restyle(): void {
    // Lynx took all that the classes gave for taken away, and has the copies to match (`styles/inherited.ts`).
    this.renewInherited('all in it');
    liveStyles?.renew();
    this.dressAgain();
  }

  private dressAgain(): void {
    if (this.nodeType === TEXT) {
      // What is around it may ask for other letters than it did (`text-transform`).
      if (this.element !== undefined && stylesChangeLetters()) {
        this.showText();
      }
    } else if (this.kind !== undefined) {
      // As if they were new: what the page itself makes of the classes may differ too.
      this.isUndressed = true;
      this.shownClasses = '';
      this.applyClasses();
      this.flow?.classesChanged();
      if (this.localName === DRAWING_TAG) {
        redraw(this);
      }
    }
    for (const child of this.shownNodes) {
      child.dressAgain();
    }
  }

  // ---- The boxes a style adds --------------------------------------------------------------------

  /** The classes of such a box: those of its element, each with the box's place after it. */
  private generatedClasses(place: GeneratedPlace): string {
    const elements = this.parentNode!.allClasses.split(' ').map((name) => generatedClass(name, place));
    return [HTML_CLASS, tagClass(this.localName), `aw-${place}`, ...elements].join(' ');
  }

  /**
   * Have the `::before` or the `::after` that the CSS gives an element with these classes, or none. It is a `<span>`
   * that the app knows nothing of: it is laid out with the children and is none of them.
   */
  generate(place: GeneratedPlace): void {
    const content = place === 'marker' ? itemMarker(this) && (generatedIn(this, place) ?? itemMarker(this))
      : generatedIn(this, place) ?? (__AUWLA_HTML__ && place === 'before' ? markerOf(this) : undefined);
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
    if (place === 'marker') {
      showBeside(this, box);
    }
    box.applyClasses();
    if (isNew && this.flow === undefined) {
      // A toggle lays nothing out itself: Lynx has the box straight in it.
      __AppendElement(this.element!, box.element!);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------------------------

  /**
   * Listen for one of Auwla's events: `click`, `pointerdown`, `changetext`, `submit`. The runtime
   * calls this with its own batched listener (`runtime/src/setters.ts`), as it would on a DOM
   * element. An app's own code may give options too (`listener-options.ts`).
   */
  addEventListener(event: string, listener: ListenerOrObject | null, options?: ListenerOptions): void {
    if (listener === null) {
      return;
    }
    if (this.isShape) {
      throw new Error(`auwla: a <${this.localName}> inside an <svg> takes no "${event}" on a native host. Listen on the <svg>, or on a <View> around it.`);
    }
    if (event === 'refresh' && this.localName === 'scrollview') {
      hearRefresh(this, listener as Listener);
    } else if (typeof listener === 'function' && (options === undefined || options === false)) {
      addListener(this, event, listener);
    } else {
      listenWith(this, event, listener, options ?? false);
    }
  }

  removeEventListener(event: string, listener: ListenerOrObject | null, options?: ListenerOptions): void {
    if (listener === null) {
      return;
    }
    if (event === 'refresh' && this.localName === 'scrollview') {
      forgetRefresh(this, listener as Listener);
    } else {
      stopListening(this, event, listener, options);
    }
  }

  /**
   * Deliver a Lynx event as Auwla's `event`: the path a real tap or keystroke takes. A check
   * calls it directly, because a windowless host delivers no input (`todo-probe.ts`).
   */
  dispatchNative(event: string, lynxEvent: ElementEvent = {}): void {
    this.events.get(event)?.native(lynxEvent);
  }

  /**
   * Send an event that code has made, `new CustomEvent('added', { bubbles: true })`, through the tree. False when it was
   * prevented.
   *
   * The head store sends one that is only a `type`, to a menu item that was chosen (`selectHeadMenuItem`). It runs inside
   * the application runtime that is active, which the caller enters; the page flushes the element tree afterwards.
   */
  dispatchEvent(event: { readonly type: string }): boolean {
    if (event instanceof Event) {
      return dispatch(this, event);
    }
    if (this.isLogicalElement) {
      for (const listener of [...(this.events.get(event.type)?.listeners ?? [])]) {
        listener.call(this, event);
      }
    }

    return true;
  }

  /** Send an event of the web's own, which Lynx knows nothing of: `change`, `submit`. False when it was prevented. */
  fire(type: string, bubbles: boolean, more?: Readonly<Record<string, unknown>>): boolean {
    return fire(this, type, bubbles, more);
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
