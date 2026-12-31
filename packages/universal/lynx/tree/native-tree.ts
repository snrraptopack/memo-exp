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
 * - **Native elements** own a Lynx element (`element`): a view, a text, an input. An app writes HTML's tags, and
 *   the kind of a tag (`elements.ts`) says what its attributes and events mean.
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
 *
 * **A new element is told what it is once.** It is put together in many steps: a template gives it some attributes, the app's
 * code others, then it goes into something, and only there it shows which rules are for it, and whether it is words or a box.
 * Worked out at each of those steps, a row of a chat took twenty times as long as Lynx needs to show it. So it stays bare
 * (`NativeNode.bare`) until what it stands in is laid out, and all of it is worked out then, from the outside in (`Flow.stand`).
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
import { namePage } from '../../elements/blur/blur';
import type { Canvas } from '../../elements/canvas/canvas';
import { isSummary, markerOf } from '../../elements/details/details';
import { itemMarker, showBeside } from '../../elements/lists/markers';
import type { Modal } from '../../elements/dialog/modal';
import { choiceChanged, Field } from '../../elements/form/fields';
import { fitWithin, type Picture } from '../../elements/image/picture';
import { forgetRefresh, hearRefresh, type PullToRefresh } from '../../elements/refresh/refresh';
import { measuredPath } from '../../elements/svg/measured';
import { animateShape, drawNew, drawText, moveAgain, recolorWithin, redraw, redrawWithin } from '../../elements/svg/redraw';
import type { Player } from '../../elements/video/player';
import { withEaseInStyle } from '../../src/shared/easings';
import { DRAWING_TAG, HTML_TAGS, SILENT_TAGS, tagClass } from '../../src/shared/html-tags';
import { FOCUS_CLASS, FOCUS_WITHIN_CLASS, generatedClass, HOVER_CLASS, HTML_CLASS, type GeneratedPlace } from '../../src/shared/lynx-names';
import { withSidesNamed } from '../../src/shared/places';
import { plainWideColors } from '../../src/shared/wide-colors';
import { boxChangedLayer, noteFixed, noteIfFixed } from '../layout/fixed';
import { hasFarRows, wholeWithin, type FarGap } from '../layout/far-rows';
import { Flow, isEmpty, isFlowTag, type Stood } from '../layout/flow';
import { clipStyle, keepClip, type Clip } from '../layout/clips';
import { keepContainer } from '../layout/containers';
import { isApart, liftsOver, placesDiffer, type ApartBox } from '../layout/apart';
import { ratioStyle, type FilledGrid, type RatioBox } from '../layout/measured';
import { letIn } from '../layout/out-of-sight';
import { addPageScroller, HOLDS_LAYERS } from '../layout/page-scroll';
import { levelMayDiffer, levelsArrived, mayBeLayer } from '../layout/piles';
import type { Room } from '../layout/rooms';
import { cornerStyle, keepCorners, type RoundBox } from '../layout/round-corners';
import { showPageStyle, withSafeAreaVariables } from '../layout/safe-area';
import type { Snapping } from '../layout/snapping';
import { hasSticky } from '../layout/sticky';
import { keepSticky, type StickyBox } from '../layout/sticky-box';
import { touchActionChanged } from '../layout/touch-action';
import { isPhone } from '../platform';
import { renewInherited, renewInheritedOnPage, stylesOwnMore, type Reach } from '../styles/inherited';
import { liveStyles, type LiveStyle } from '../styles/live-hook';
import { movesIn, withOwnMoves } from '../styles/own-moves';
import { askedContainers, attributeFits, colorOf, generatedIn, GENERATES, generatesByPlace, GOES_BY_SIZE, HANGS, HAS_LEVEL, hasFullCorners, hasPiles, hasSelectedAttributes, hintsAt, hintsOf, HOVERS, importantHintsOf, insideMayDiffer, lettersAsShown, LIFTS, marksOf, mediaMayDiffer, reachOfInherited, selectedAttributes, selectsAttribute, selectsEmpty, selectsPlaceholder, styleNotesVersion, stylesChangeLetters, tellsThoseAfter, tellsThoseWithin, TOUCHES, withColorVariable, withGrowingField, withLimitsLifted, withStates, WORKED_OUT, type Hints, type StyleContext } from '../styles/style-notes';
import { ownHintsIn } from '../styles/own-hints';
import { overAll } from '../styles/over-all';
import { HIDDEN, showOwnStyle } from '../styles/show-style';
import { tellPage, withinChanged } from '../styles/has';
import { setActiveElement } from '../window/document';
import { hearOutside } from '../window/outside-events';
import { describeElement, isAccessibilityAttribute } from './accessibility';
import { ancestorsOf } from './ancestors';
import { comingAnimations, ElementAnimation, type AnimateOptions, type Frames, type PlayedAnimation } from './animate';
import { attachPage } from './attached-page';
import { PRESSED_TAGS } from './default-actions';
import { canWait, HEAD_TAGS, nativeKind } from './elements';
import { dropEntry, NONE, withEntry } from './entries';
import { listenWith, stopListening, type ListenerOptions, type ListenerOrObject } from './listener-options';
import { Event } from '../web-platform/events';
import { addListener, bind, dispatch, fire, listenFor, listenOnPage, type EventBinding, type Listener } from './event-delivery';
import { watchHover } from './hover';
import { beforeFlush, flushPage, holdsEmptiedView, pageChanged, removeNow, removeOnceEmptied, replaceIn } from './flush';
import { noteTaken, putIn } from './moved-elements';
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
const LIFTS_ITSELF = /(?:^|[;\s])(?:opacity|transform|translate|rotate|scale|animation)\s*:/;

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';
const DISABLED_CLASS = 'aw-disabled';
/** The class a link has while it leads to the page shown (`aria-current="page"` on the web). */
const CURRENT_CLASS = 'aw-current';
/** The class of a checkbox or a radio button that is on (`:checked`). */
const CHECKED_CLASS = 'aw-checked';

/** What a screen reader calls a tag that says no `role` of its own. */
const TAG_ROLES: Readonly<Record<string, string>> = {
  button: 'button', select: 'button', summary: 'button', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
};

/** Whether an element has a class for its tag, which the notes of the styles know it by (`tagClass`). */
function hasTagClass(tag: string): boolean {
  return tag === DRAWING_TAG || HTML_TAGS.has(tag);
}

/** The classes for its tag alone. */
const classesOfTags = new Map<string, string>();

function classesOfTag(tag: string): string {
  let classes = classesOfTags.get(tag);
  if (classes === undefined) {
    classes = HTML_TAGS.has(tag) ? `${HTML_CLASS} ${tagClass(tag)}` : tag === DRAWING_TAG ? tagClass(tag) : '';
    classesOfTags.set(tag, classes);
  }
  return classes;
}

/** What an attribute may ask to have worked out again, each a bit: the element's classes, its style, what a screen reader says. */
const CLASSES = 1;
const STYLE = 2;
const DESCRIPTION = 4;
/** And for a new element whose classes came to be others as it was laid out: whether it is built another way by them. */
const BUILT = 8;

/** What an element's own `style` says that the page has to see to. */
interface SaidByStyle {
  readonly position: string | undefined;
  readonly display: string | undefined;
  readonly hints: Hints | undefined;
  /** Whether it lifts the element over its plain neighbors (`liftsOver`), and whether it may make a layer of it. */
  readonly isOver: boolean;
  readonly isLayer: boolean;
  readonly hasLevel: boolean;
  readonly hasClip: boolean;
  readonly hasEdge: boolean;
  readonly touches: boolean;
}

const NO_STYLE: SaidByStyle = {
  position: undefined, display: undefined, hints: undefined, isOver: false, isLayer: false, hasLevel: false, hasClip: false, hasEdge: false, touches: false,
};

/** The last few that were read: the rows of a list have the same, and what follows a finger another one each time. */
const readStyles = new Map<string, SaidByStyle>();

function saidByStyle(style: string): SaidByStyle {
  if (style === '') {
    return NO_STYLE;
  }
  let said = readStyles.get(style);
  if (said === undefined) {
    said = {
      position: saidIn(style, 'position'),
      display: saidIn(style, 'display'),
      hints: ownHintsIn(style),
      isOver: liftsOver(style),
      isLayer: LIFTS_ITSELF.test(style),
      hasLevel: style.includes('z-index'),
      hasClip: style.includes('clip-path'),
      hasEdge: style.includes('border'),
      touches: style.includes('touch-action'),
    };
    if (readStyles.size >= 128) {
      readStyles.clear();
    }
    readStyles.set(style, said);
  }
  return said;
}

/** The classes of the last few boxes that a style added, by those of their element (`generatedClasses`). */
const knownGenerated = new Map<string, string>();

/**
 * What the elements made from one place of a compiled template have in common (`native-markup.ts`). It is found out once, and
 * not for each row of a list.
 */
export class ElementTemplate {
  /** What its attributes ask for as an element is dressed. */
  readonly asked: number;
  /** Whether the last one came to be words. The next one is made so at once, and needs no other Lynx element then. */
  isWords: boolean | undefined;
  /** Whether one with nothing in it is words, by the template alone (`native-markup.ts`). */
  prefersWords = false;
  private classes: WrittenClasses | undefined;
  private classesSince = -1;

  constructor(
    readonly tag: string,
    /** Each element has this very map, until one of its own attributes is another (`setAttribute`). */
    readonly attributes: ReadonlyMap<string, string>,
  ) {
    this.asked = askedBy(tag, attributes);
  }

  /** What the attributes say of the classes. */
  get written(): WrittenClasses {
    const now = styleNotesVersion();
    if (this.classes === undefined || this.classesSince !== now) {
      this.classes = writtenIn(this.attributes, HTML_TAGS.has(this.tag));
      this.classesSince = now;
    }
    return this.classes;
  }
}

/** What a new element with these attributes is to be told beside its classes. */
function askedBy(tag: string, attributes: ReadonlyMap<string, string>): number {
  let asked = tag in TAG_ROLES ? DESCRIPTION : 0;
  for (const name of attributes.keys()) {
    asked |= askedFor(name);
  }
  return asked;
}

function askedFor(name: string): number {
  return name === 'style' ? STYLE : isAccessibilityAttribute(name) ? DESCRIPTION : 0;
}

/** The classes that an element's attributes give it, each with a space before it. */
interface WrittenClasses {
  /** For `hidden`, for the scope, those of its `class`, and for `disabled`. Those of its state come after them. */
  readonly first: string;
  /** While a link leads to the page shown. */
  readonly current: string;
  /** Those that stand for `[attribute]` in a selector, after all others. */
  readonly last: string;
}

const NONE_WRITTEN: WrittenClasses = { first: '', current: '', last: '' };

function writtenIn(attributes: ReadonlyMap<string, string>, isHTML: boolean): WrittenClasses {
  if (attributes.size === 0) {
    return NONE_WRITTEN;
  }
  // Before the app's own classes: one that gives it a `display` shows it all the same, as in a browser.
  let first = isHTML && attributes.has('hidden') ? ' aw-hidden' : '';
  // An app has a dozen rules with an attribute, and an element hardly ever one of those.
  let isSelected = false;
  const mayBeSelected = hasSelectedAttributes();
  for (const name of attributes.keys()) {
    if (name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
      first += ` aw-s-${name.slice(SCOPE_ATTRIBUTE_PREFIX.length)}`;
    }
    isSelected ||= mayBeSelected && selectsAttribute(name);
  }
  const authored = attributes.get('class')?.trim() ?? '';
  if (authored !== '') {
    first += ` ${authored}`;
  }
  if (attributes.has('disabled')) {
    first += ` ${DISABLED_CLASS}`;
  }
  let last = '';
  if (isSelected) {
    for (const asked of selectedAttributes()) {
      if (attributeFits(asked, attributes.get(asked.name) ?? null)) {
        last += ` ${asked.className}`;
      }
    }
  }
  return { first, current: attributes.get('aria-current') === 'page' ? ` ${CURRENT_CLASS}` : '', last };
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

/** Whether `node`, which leaves `parent`, is still to be seen as it is, for the way from one page to the next (`pages/view-transition.ts`). */
let isStillSeen: ((parent: NativeNode, node: NativeNode) => boolean) | null = null;

/** Ask `next` of each node that leaves the page, or nobody with null. */
export function keepLooksOf(next: typeof isStillSeen): void {
  isStillSeen = next;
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

/** Elements queued to check clip/corner/container styles in one batched `beforeFlush` pass. */
let sizeChecks = new Set<NativeNode>();
let sizeCheckScheduled = false;

function runSizeChecks(): void {
  sizeCheckScheduled = false;
  const nodes = sizeChecks;
  sizeChecks = new Set();
  const hasCorners = hasFullCorners();
  for (const node of nodes) {
    if (node.element === undefined) {
      continue;
    }
    if (!node.isConnected) {
      unplaced.add(node);
      for (let around: NativeNode | null = node; around !== null && !around.hasUnplacedSize; around = around.parentNode) {
        around.hasUnplacedSize = true;
      }
      continue;
    }
    keepClip(node);
    if (hasCorners) {
      keepCorners(node);
    }
    keepContainer(node);
  }
}

const EMPTY_AWAY: readonly { readonly element: ElementRef; readonly all: readonly Listening[] }[] = [];
const ownStyleCache = new Map<string, string>();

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
  /** For the page: what scrolls it, and holds the app (`page-scroll.ts`). */
  declare private scroller: ElementRef | undefined;
  /** The unique id of the page a native element was made on, for its copies (`cloneNode`). */
  declare pageId: number | undefined;
  /** The application runtime the node was made in: its events run inside it. */
  declare readonly runtime: ApplicationRuntime | undefined;
  /** Whether this is a shape inside an `<svg>`. */
  declare private isShape: boolean;
  /**
   * How far a new element has come. While it is 1, the element is *bare*: nothing of it is worked out, and its Lynx element was
   * told nothing. With 2 its classes and its own `style` are (`beginDressing`), and Lynx is still told nothing. With 0 it was told
   * all there is to say, at once (`endDressing`), and hears of each change from then on. So for all that is not new.
   */
  declare bare: 0 | 1 | 2;
  /** What was asked for meanwhile: `STYLE` and `DESCRIPTION`. */
  declare private asked: number;
  /** What it was made from, for one out of a template. */
  declare template: ElementTemplate | undefined;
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
  /** What plays a `<video>` or an `<audio>`. */
  declare player: Player | undefined;
  /** How an HTML `<img>` fills its box. */
  declare picture: Picture | undefined;
  /** What one with an `onRefresh` is pulled down in, while it scrolls. */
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
  /** How it stands in the box it is in, as that was last laid out. */
  declare stood: Stood | undefined;
  /** The room of the rows before this one that are not made, or before the text that ends a list (`far-rows.ts`). */
  declare gap: FarGap | undefined;
  /** Its Lynx element, where Lynx passes over that as it looks for what the mouse is over: it is out of sight (`out-of-sight.ts`). */
  declare leftOut: ElementRef | undefined;
  /** For an element that keeps to the top as the page scrolls, where Lynx itself has no such thing. */
  declare sticky: StickyBox | undefined;
  /** For one that is `position: absolute` and stands by more than the box it is in (`apart.ts`). */
  declare apart: ApartBox | undefined;
  /** For one with a `clip-path` that goes by its size (`clips.ts`). */
  declare clip: Clip | undefined;
  /** For one with an edge and corners rounder than it has room for, on the desktop (`round-corners.ts`). */
  declare roundBox: RoundBox | undefined;
  /** Ends hearing of its size, for one that some `@container` goes by (`containers.ts`). */
  declare sizes: (() => void) | undefined;
  /** The classes for that size, and whether the mouse is over it (`hover.ts`). */
  declare private sizeClasses: string;
  /** For a row of a table, those for how that is laid out (`elements/table/table.ts`). */
  declare private rowClasses: string;
  declare private isHovered: boolean;
  /** For a box in a grid whose height comes from its `aspect-ratio`. */
  declare ratioBox: RatioBox | undefined;
  /** For a grid with as many columns as fit. */
  declare filledGrid: FilledGrid | undefined;
  /** For a box that scrolls, or one in it: what sizes of so many percent in it are parts of. And the one that this is in (`rooms.ts`). */
  declare room: Room | undefined;
  declare partOf: Room | undefined;
  /** For a box that comes to rest at something in it (`snapping.ts`). */
  declare snapping: Snapping | undefined;
  /** Whether it is `position: fixed` and has a `z-index`, so that it has to be kept in the window (`fixed.ts`). */
  declare isFixedOver: boolean;
  /** The `z-index` it has in place of its own, to lie over the fixed element it is in. */
  declare raisedTo: number | undefined;
  /** Whether its `z-index` is 0 for this one flush, to be hung in the window again. */
  declare isLevelOff: boolean;
  /** Whether it may have been a layer, and whether it stays one to keep the order of what is in it (`piles.ts`). */
  declare isLifted: boolean;
  declare isPile: boolean;
  /** Whether its own `style` has lifted it over its plain neighbors, now or before (`isDrawnOver`, `apart.ts`). */
  declare isOver: boolean;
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
  /** Set while the view is hidden, as it is emptied before it leaves (`removeOnceEmptied`). */
  declare private hiddenAsItLeft: boolean;

  // ---- How it looks ----------------------------------------------------------------------------

  /** Every class the Lynx element was given last. */
  declare shownClasses: string;
  /** The same, for an element whose classes the page has notes of (`style-notes.ts`): an HTML one or a drawing. */
  declare allClasses: string;
  /** What those in it stand in, as far as styles go by that, and since when that is known (`insideOf`, `style-notes.ts`). */
  declare inside: StyleContext | undefined;
  declare insideSince: number;
  /** Whether its classes are off until `restyle` (`undress`). */
  declare private isUndressed: boolean;
  /** Its own `style` as the Lynx element was given it last. */
  declare private shownStyle: string;
  /** For what holds a page that rests: whether something in it came by a color or a font of its own (`styles/inherited.ts`). */
  declare isInheritedStale: boolean;
  /** What its own `style` says of how it is built (`styles/own-hints.ts`). */
  declare ownHints: Hints | undefined;
  /** The `display` in it. */
  declare ownDisplay: string | undefined;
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
  /** Propagated subtree markers to skip `insertBefore` subtree walks for unrelated nodes. */
  declare hasApartLive: boolean;
  declare hasLiveDescendant: boolean;
  declare hasApartLevel: boolean;
  declare hasUnplacedSize: boolean;
  /** Last inline style string sent directly to `showOwnStyle(this.element, ...)`. */
  declare private shownInlineStyle: string;

  /** What every node starts with. The prototype has it (see the class), so a node has only what became different. */
  static startAlike(): void {
    const every = NativeNode.prototype;
    every.ownerDocument = nativeDocument;
    every.bare = 0;
    every.asked = 0;
    every.template = undefined;
    every.stood = undefined;
    every.wasEmpty = undefined;
    every.gap = undefined;
    every.leftOut = undefined;
    every.isPage = false;
    every.isShape = false;
    every.inert = false;
    every.isFixedOver = false;
    every.isLevelOff = false;
    every.isLifted = false;
    every.isPile = false;
    every.isOver = false;
    every.ownHints = undefined;
    every.ownDisplay = undefined;
    every.ownPosition = undefined;
    every.isInRow = false;
    every.isLaidOut = false;
    every.isPiece = false;
    every.standsIn = undefined;
    every.placeClasses = '';
    every.hasClasses = '';
    every.sizeClasses = '';
    every.rowClasses = '';
    every.isHovered = false;
    every.hiddenAsItLeft = false;
    every.shownClasses = '';
    every.allClasses = '';
    every.inside = undefined;
    every.insideSince = -1;
    every.isUndressed = false;
    every.shownStyle = '';
    every.shownInlineStyle = '';
    every.isInheritedStale = false;
    every.generated = NONE;
    every.holdsImages = false;
    every.hasApartLive = false;
    every.hasLiveDescendant = false;
    every.hasApartLevel = false;
    every.hasUnplacedSize = false;
  }

  constructor(
    readonly nodeType: NodeType,
    /** The Lynx element, for a native element or a text. A text gets it with its place. */
    public element?: ElementRef,
    /** An element's tag in lowercase: `div`, `input`, `title`. */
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

  /** A native element for `tag`, made on the page with this unique id. Whoever asked for it may look at it right away, so it is dressed. */
  static element(tag: string, pageId: number): NativeNode {
    const node = NativeNode.make(tag, pageId, false);
    if (node.bare !== 0) {
      node.asked = tag in TAG_ROLES ? DESCRIPTION : 0;
      node.dressNow();
    } else {
      node.applyFirstAttributes();
    }
    return node;
  }

  /**
   * An element of a template (`native-markup.ts`), with the attributes that has. It is bare if it can be (`canWait`), as it is put in
   * its place in a moment. `words`: whether it is likely to be words, for its first Lynx element.
   */
  static ofTemplate(template: ElementTemplate, pageId: number, words: boolean): NativeNode {
    const node = NativeNode.make(template.tag, pageId, words);
    node.template = template;
    node.attributes = template.attributes;
    if (node.bare !== 0) {
      node.asked = template.asked;
    } else {
      node.applyFirstAttributes();
    }
    return node;
  }

  /** The node for `tag` with its Lynx element, which is still to be told what it is. */
  private static make(tag: string, pageId: number, words: boolean): NativeNode {
    if (HEAD_TAGS.has(tag) || SILENT_TAGS.has(tag)) {
      return new NativeNode(ELEMENT, undefined, tag);
    }
    if (tag === 'option') {
      // Shown in the sheet its `<select>` opens, and nowhere on the page.
      const option = new NativeNode(ELEMENT, undefined, tag);
      option.field = new Field(option, 'option');
      return option;
    }

    const kind = nativeKind(tag);
    const element = words ? __CreateText(pageId) : kind.create(pageId);
    const node = new NativeNode(ELEMENT, element, tag, '', kind);
    node.pageId = pageId;
    if (canWait(kind)) {
      node.bare = 1;
    } else {
      noteElement(node, element);
    }

    // A link listens for presses itself, to follow its `href` when nothing else stops it, and a control does what it is
    // there for.
    if (PRESSED_TAGS.has(tag)) {
      bind(node, 'click');
    }
    if (isFlowTag(tag)) {
      node.flow = new Flow(node, words);
    }
    kind.made?.(node);
    return node;
  }

  /** A shape for the inside of an `<svg>`: `path`, `circle`, `g`. */
  static shape(tag: string, template?: ElementTemplate): NativeNode {
    const shape = new NativeNode(ELEMENT, undefined, tag);
    shape.isShape = true;
    if (template !== undefined) {
      shape.template = template;
      shape.attributes = template.attributes;
    }
    return shape;
  }

  /** The page's root, which everything shown descends from. */
  static page(element: ElementRef): NativeNode {
    const page = new NativeNode(ELEMENT, element, 'page');
    page.isPage = true;
    namePage(element);
    showPageStyle(element);
    page.scroller = addPageScroller(element);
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
      copy = nativeText(this.text);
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
      // The same as words or as a box, if it is known which of the two this is.
      const isWords = this.bare === 0 && this.flow?.isSettled === true ? this.flow.isWords : this.template?.isWords;
      copy = NativeNode.make(this.localName, this.pageId ?? activePageId(), deep && isWords === true);
      if (this.attributes.size > 0) {
        copy.attributes = new Map(this.attributes);
      }
      if (copy.bare !== 0) {
        copy.asked = askedBy(this.localName, this.attributes);
      } else {
        copy.applyFirstAttributes();
      }
    }

    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(child.cloneNode(true));
      }
    }
    return copy;
  }

  // ---------------------------------------------------------------------------------------------
  // Another Lynx element behind the same node
  // ---------------------------------------------------------------------------------------------

  /**
   * Have another Lynx element in place of this node's, as what it is has changed (`flow.ts`, `controls.ts`): with
   * its attributes, its classes and its listeners, and where the old one stood. The children are the caller's to
   * move. `pull` is what is around the new one, for an element that is pulled down to refresh.
   */
  swapElement(next: ElementRef, wasShown: boolean, pull?: PullToRefresh): void {
    const [previous, before] = [this.element!, this.outerElement!];
    if (pull !== this.pull) {
      silence(before);
      this.pull = pull;
      this.frame = pull;
    }
    this.takeElement(next);

    if (this.modal !== undefined) {
      replaceIn(this.modal.element, next, previous, wasShown);
      return;
    }
    if (this.bare !== 0 && this.parentNode?.flow !== undefined) {
      // It is nowhere yet: its parent is about to put it in its place.
      return;
    }
    // Whatever the one before was put in, this one goes in the same.
    const after = this.outerElement!;
    if (after === before) {
      return;
    }
    const flow = this.parentNode?.flow;
    const holder = flow === undefined ? (this.parentNode === null ? undefined : __GetParent(before)) : flow.holderOf(before);
    if (holder !== undefined && holder !== null) {
      replaceIn(holder, after, before, wasShown);
      flow?.replaced(before, after);
    }
  }

  /** The same, but for the place, which whoever holds the element gives it next. */
  takeElement(next: ElementRef): void {
    if (this.bare !== 0) {
      // Told what it is with all the rest.
      this.element = next;
      if (this.flow?.scrolls !== undefined) {
        scrollingOf(this).follow();
        this.asked |= STYLE;
        this.knowClasses();
      }
      return;
    }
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
    this.shownInlineStyle = '';
    this.touchAction = undefined;
    // The type is what may have asked for the other element.
    this.applyAttributes(CLASSES | STYLE | (this.localName in TAG_ROLES ? DESCRIPTION : 0), 'type');
  }

  /**
   * Its Lynx element is about to be put in a line of words, or in a box. Lynx makes a text or a picture in a line part of
   * it for good (`inline-text`, `inline-image`): in a box, nothing of it shows. Nor does Android's Lynx show a text that
   * goes the other way, or from one line to another. So one that stood in another place gets a new Lynx element. A box
   * stays the same in a line. Gives the one that it had, if it has another now.
   */
  standIn(place: 'words' | 'box'): ElementRef | undefined {
    const before = this.standsIn;
    this.standsIn = place;
    if (before === undefined || before === place) {
      return undefined;
    }
    const element = this.outerElement;
    if (this.flow?.isWords === true) {
      this.flow.renewWords();
    } else if (this.picture !== undefined) {
      this.takeElement(this.kind!.create!(this.pageId!));
      this.picture.renewed();
    }
    return this.outerElement === element ? undefined : element;
  }

  /** The line it stood in is to have another Lynx element, which this goes in next. */
  lineRenewed(): void {
    if (this.standsIn === 'words') {
      this.standsIn = 'moved';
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
    if (this.bare === 1) {
      this.lookAhead();
    }
    const { ownDisplay } = this;
    const display = ownDisplay === undefined ? (this.allClasses === '' ? undefined : hintsOf(this).display) : importantHintsOf(this)?.display ?? ownDisplay;
    return display === undefined ? this.hasAttribute('hidden') : display === 'none';
  }

  /** On the desktop a `<textarea>` stands in a box that has its edge. */
  protected get measuredElement(): ElementRef | undefined {
    return this.localName === 'textarea' ? this.outerElement : this.element;
  }

  /** Whether what this node holds is drawn, and not shown as elements. */
  private get holdsShapes(): boolean {
    return this.isShape || this.localName === DRAWING_TAG;
  }

  /** An element with no Lynx element behind it, such as one of the head's (`HEAD_TAGS`). */
  get isLogicalElement(): boolean {
    return this.nodeType === ELEMENT && this.element === undefined && !this.isPage;
  }

  /** Whether it scrolls what is in it: `overflow: auto`. */
  get isScrollable(): boolean {
    return this.flow?.scrolls !== undefined;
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
    const found: NativeNode[] = [];
    const lookIn = (nodes: readonly NativeNode[]): void => {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]!;
        if (node.nodeType === ELEMENT && matches(node)) {
          found.push(node);
        }
        if (node.childNodes.length > 0) {
          lookIn(node.childNodes);
        }
      }
    };
    lookIn(this.childNodes);
    return found;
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
    const { parentNode } = this;
    if (parentNode === null) {
      return;
    }
    if (parentNode.holdsShapes) {
      redraw(this);
      return;
    }

    if ((old === '') !== (value === '')) {
      parentNode.emptyMayDiffer();
    }
    if (parentNode.bare !== 0) {
      // Nothing shows it yet.
      return;
    }
    const { flow } = parentNode;
    if (flow !== undefined) {
      if (this.element !== undefined) {
        this.showText();
      }
      // Words where there were none, or none where there were.
      flow.update();
    } else if (parentNode.localName === 'option') {
      choiceChanged(parentNode);
    } else if (parentNode.isPage) {
      this.mustStandInElement();
    }
  }

  /** Words straight on the page would show nowhere: what holds words there is an element. */
  private mustStandInElement(): void {
    if (this.nodeType === TEXT && this.text !== '') {
      throw new Error(`auwla: the text "${this.text}" is in no element. On a native page, put it in one: <p>.`);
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
      throw new Error('auwla: on a native page, `innerHTML` takes one <svg> and no other HTML. Write the rest as markup, or show it in an <iframe srcdoc={…}>.');
    }
    this.replaceChildren();
    if (drawing === null) {
      return;
    }
    const attributes = new Map([...drawing[1]!.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(([, name, value]) => [name!, value!]));
    const svg = NativeNode.make(DRAWING_TAG, this.pageId!, false);
    svg.attributes = attributes;
    svg.asked = askedBy(DRAWING_TAG, attributes);
    drawText(svg, text);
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

    if (node.nodeType === FRAGMENT) {
      this.takeAllOf(node, before);
      return node;
    }
    const oldParent = node.parentNode;
    if (oldParent === null && node.away === undefined && (this.bare !== 0 || this.nodeType === FRAGMENT)) {
      this.adopt(node, before);
      this.toldOfNew(node, before);
      return node;
    }

    pageChanged();
    // From a fragment it is new, or it comes back (`takeBack`).
    const isMoved = oldParent !== null && oldParent !== this && oldParent.nodeType !== FRAGMENT;
    if (oldParent !== null) {
      oldParent.detach(node);
    }
    if (this.isPage) {
      node.mustStandInElement();
    }
    // In a fragment it is still off the page, as a page that rests there is (`kept-pages.ts`).
    if (this.nodeType !== FRAGMENT) {
      if (node.outerElement !== undefined && (node.hiddenAsItLeft || oldParent !== null)) {
        removeNow(node.outerElement);
        node.showAgain();
      }
      if (node.away !== undefined) {
        node.takeBack();
      }
    }

    let index: number;
    if (before === null) {
      index = this.childNodes.length;
      this.childNodes.push(node);
    } else {
      index = this.childNodes.indexOf(before);
      this.childNodes.splice(index, 0, node);
    }
    node.parentNode = this;
    if (oldParent !== this) {
      // What was known of how it stands went by what it was in.
      node.stood = undefined;
    }
    insideMayDiffer(node);
    treeChanges?.children(this, [node], [], this.childNodes[index - 1] ?? null, before);
    withinChanged();
    this.emptyMayDiffer();
    this.noteWhatCameIn(node, isMoved);
    if (this.holdsShapes) {
      redraw(this);
    }

    // Any other element shows nothing of what is in it, as a `<video>` with words for a browser that has none.
    this.flow?.update(node);
    if (this.isPage && node.outerElement !== undefined) {
      this.place(node);
      // Nothing around it lays it out.
      if (node.flow !== undefined) {
        node.flow.settleSoon();
      } else if (node.bare !== 0) {
        node.dress();
      }
    }
    this.tellWatcher(node);

    return node;
  }

  /** Whoever watches the tree hears of `node`, which has just come in here, if that is seen. */
  private tellWatcher(node: NativeNode): void {
    if (watcher !== null && node.kind !== undefined && (this.isPage || (this.flow !== undefined && this.parentNode !== null && this.isConnected))) {
      watcher.entered(this, node);
    }
  }

  /** Take in all that is in `fragment`. */
  private takeAllOf(fragment: NativeNode, before: NativeNode | null): void {
    const nodes = fragment.childNodes;
    while (nodes.length > 0) {
      const child = nodes[0]!;
      if (treeChanges === null && child.away === undefined && !child.hiddenAsItLeft) {
        // It is new, so there is nothing that it has to be taken out of.
        nodes.shift();
        child.parentNode = null;
      }
      this.insertBefore(child, before);
    }
  }

  /**
   * Take in `node`, which is new, while nothing of this element is shown (`bare`): all there is to see to for it is seen to as the
   * two are dressed. The parts of a template come this way at once (`native-markup.ts`), and the others by `insertBefore`.
   */
  adopt(node: NativeNode, before: NativeNode | null): void {
    if (before === null) {
      this.childNodes.push(node);
    } else {
      this.childNodes.splice(this.childNodes.indexOf(before), 0, node);
    }
    node.parentNode = this;
    node.stood = undefined;
    if (node.holdsImages || node.picture !== undefined || node.hasApartLive || node.hasLiveDescendant || node.hasApartLevel || node.hasUnplacedSize) {
      this.noteWhatCameIn(node, false);
    }
  }

  /** The app has put `node`, which is new, in here. */
  private toldOfNew(node: NativeNode, before: NativeNode | null): void {
    if (node.insideSince !== -1) {
      insideMayDiffer(node);
    }
    if (treeChanges !== null) {
      treeChanges.children(this, [node], [], this.childNodes[this.childNodes.indexOf(node) - 1] ?? null, before);
    }
    if (this.nodeType !== FRAGMENT) {
      withinChanged();
      this.emptyMayDiffer();
      this.tellWatcher(node);
    }
  }

  /** Whether nothing was in it as its parent last gave it the classes for its place, where some style asks (`:empty`). */
  declare wasEmpty: boolean | undefined;

  /** What is in it changed. If it came to be empty, or is not any more, its parent has to tell it (`:empty`). */
  private emptyMayDiffer(): void {
    const { parentNode } = this;
    if (parentNode !== null && parentNode.bare === 0 && selectsEmpty() && isEmpty(this) !== this.wasEmpty) {
      parentNode.flow?.update(this);
    }
  }

  /** `node` has just come in here, and what an HTML element looks like may depend on what it stands in. */
  private noteWhatCameIn(node: NativeNode, isMoved: boolean): void {
    liveStyles?.arrived(node, isMoved);
    moveAgain(node);
    if (hasPiles()) {
      levelsArrived(node, isMoved);
    }
    if (node.hasUnplacedSize) {
      if (this.isConnected) {
        node.sizesArrived();
      } else {
        for (let around: NativeNode | null = this; around !== null && !around.hasUnplacedSize; around = around.parentNode) {
          around.hasUnplacedSize = true;
        }
      }
    }
    if (node.picture !== undefined || node.holdsImages) {
      for (let around: NativeNode | null = this; around !== null && !around.holdsImages; around = around.parentNode) {
        around.holdsImages = true;
      }
    }
    // While this is bare, they are told as it is laid out (`seeWhereItIs`).
    if (this.nodeType === ELEMENT && this.bare === 0) {
      if (node.field?.isToggle === true) {
        node.applyClasses();
      }
      if (node.bare === 0) {
        fitWithin(node);
      }
      choiceChanged(this);
      if (node.localName === 'source') {
        this.player?.sourceChanged();
      }
    }
  }

  /** Put the Lynx element of a child of the page where it belongs among the others. */
  private place(child: NativeNode): void {
    child.standIn('box');
    // Logical anchors may sit between native siblings: insert before the next native one.
    putIn(this.scroller!, child.outerElement!, child.nextNativeSibling()?.outerElement);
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

  private letLeave(node: NativeNode, isResting: boolean): void {
    if (this.bare !== 0 && node.nodeType !== ELEMENT && treeChanges === null) {
      // A place that is marked, or words, which nothing has shown yet.
      this.childNodes.splice(this.childNodes.indexOf(node), 1);
      node.parentNode = null;
      this.emptyMayDiffer();
      return;
    }
    let isKept = isResting;
    let holdsHung = false;
    if (!isDestroyed()) {
      if (watcher !== null && node.kind !== undefined && this.element !== undefined && this.isConnected) {
        watcher.leaves(this, node);
      }
      if (isStillSeen !== null && node.outerElement !== undefined && this.isConnected && isStillSeen(this, node)) {
        isKept = true;
      }
      holdsHung = node.putAway(isKept) && (!isKept || isPhone());
    }
    this.detach(node, holdsHung, isKept);
    insideMayDiffer(node);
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
    if (node.leftOut !== undefined) {
      letIn(node);
    }
    // It may stand in a line of its own (`flow.ts`). And a new one nowhere, but for one straight on the page.
    const holder = node.outerElement === undefined ? undefined : this.isPage ? this.scroller : node.bare === 0 ? this.flow?.holderOf(node.outerElement) : undefined;
    this.flow?.update(null);
    if (holder !== undefined && node.outerElement !== undefined && !isDestroyed()) {
      // One that is kept is not destroyed, so what is still to leave it can do so later.
      if (holdsHung || (!isKept && holdsEmptiedView(node.element!))) {
        removeOnceEmptied(holder, node.outerElement);
        node.hiddenAsItLeft = true;
      } else {
        __RemoveElement(holder, node.outerElement);
      }
      noteTaken(holder, node.outerElement);
      this.flow?.forget(node.outerElement);
    }

    const index = this.childNodes.indexOf(node);
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    treeChanges?.children(this, [], [node], this.childNodes[index - 1] ?? null, this.childNodes[index] ?? null);
    withinChanged();
    this.emptyMayDiffer();
    choiceChanged(this);
  }

  // ---------------------------------------------------------------------------------------------
  // Leaving the page and coming back
  // ---------------------------------------------------------------------------------------------

  /**
   * This node leaves the page, with all that is in it. Its Lynx element goes as a whole, as in React on Lynx: Lynx
   * takes everything in it off the screen. **Taking the children out first leaves some of them there**: one with a
   * `z-index` is drawn from further out, and Lynx looks for those only in what leaves.
   *
   * So all there is to do is to stop what goes on by itself, such as a sound. And to take the listeners off, or none of
   * it would ever leave the memory (`listeners.ts`).
   *
   * Returns whether something in it is drawn from further out, for `detach`.
   */
  private putAway(isKept = false): boolean {
    if (this.bare !== 0) {
      // Lynx was told nothing of it. But there may be something in it that plays, or that hears of its size.
      this.away = EMPTY_AWAY;
      const { shownNodes } = this;
      for (let i = 0; i < shownNodes.length; i++) {
        shownNodes[i]!.putAway(isKept);
      }
      return false;
    }
    if (this.away === undefined) {
      const el = this.element;
      const outer = this.outerElement;
      const inner = this.flow?.inner;
      if (el === undefined && outer === undefined && inner === undefined) {
        this.away = EMPTY_AWAY;
      } else if (el !== undefined && (outer === undefined || outer === el) && inner === undefined) {
        const all = silence(el);
        this.away = all.length === 0 ? EMPTY_AWAY : [{ element: el, all }];
      } else {
        const seen = new Set<ElementRef>();
        if (el !== undefined) seen.add(el);
        if (outer !== undefined) seen.add(outer);
        if (inner !== undefined) seen.add(inner);
        const list: { readonly element: ElementRef; readonly all: readonly Listening[] }[] = [];
        for (const element of seen) {
          const all = silence(element);
          if (all.length > 0) {
            list.push({ element, all });
          }
        }
        this.away = list.length === 0 ? EMPTY_AWAY : list;
      }
    }
    if (this.typing === 'here') {
      setActiveElement(null);
    }
    // Unpin any desktop `position: fixed` sticky elements (here and in descendants) and flush BEFORE
    // hiding (`display: none`) or detaching any ancestor.
    this.sticky?.letGo();
    this.apart?.rest();
    this.player?.leavePage?.();
    this.flow?.leavePage();
    liveStyles?.left(this);
    if (this.isFixedOver) {
      noteFixed(this, false);
    }
    let holdsHung = false;
    const shown = this.shownNodes;
    for (let i = 0; i < shown.length; i++) {
      holdsHung = shown[i]!.putAway(isKept) || holdsHung;
    }
    if (this.element !== undefined && this.isHungElsewhere()) {
      holdsHung = true;
      if (!isKept && !isPhone() && !this.hiddenAsItLeft) {
        // On desktop Lynx (Lynxtron), removing an ancestor can leave a deep `z-index` descendant
        // painted on screen unless the `z-index` element itself is hidden as it leaves.
        showOwnStyle(this.element, HIDDEN);
        this.shownInlineStyle = HIDDEN;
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
    if ((marksOf(this.shownClasses) & HANGS) !== 0) {
      const { zIndex, fixed, sticky } = hintsAt(this);
      if (zIndex === true || (isPhone() && (fixed === true || sticky === true))) {
        return true;
      }
    }
    const own = this.attributes.get('style');
    if (own === undefined || own === '') {
      return false;
    }
    return saidIn(own, 'z-index') !== undefined || (isPhone() && /^(?:fixed|sticky)$/.test(saidIn(own, 'position') ?? ''));
  }

  /**
   * Show this node, which has left the page, in `place`: a Lynx element that no node stands for (`pages/view-transition.ts`).
   * `isBefore` says whether that comes before the box it has left. Lynx comes to the place first then, and passes over what the
   * box still has (`moved-elements.ts`): it is laid out, and nothing of it is drawn.
   */
  showApart(place: ElementRef, isBefore: boolean): void {
    const element = this.outerElement!;
    removeNow(element);
    this.showAgain();
    if (isBefore) {
      putIn(place, element, undefined);
    } else {
      __AppendElement(place, element);
    }
  }

  /** And no more. It may still come back to the page. */
  hideApart(place: ElementRef): void {
    const element = this.outerElement!;
    if (__GetParent(element) !== place) {
      return;
    }
    if (isPhone() && this.holdsHungElement()) {
      removeOnceEmptied(place, element);
      this.hiddenAsItLeft = true;
    } else {
      __RemoveElement(place, element);
    }
  }

  /** Whether something in it is drawn from further out. */
  private holdsHungElement(): boolean {
    return this.bare === 0 && ((this.element !== undefined && this.isHungElsewhere()) || this.shownNodes.some((child) => child.holdsHungElement()));
  }

  /** It is back on the page, with all that is in it. */
  private takeBack(): void {
    if (this.away !== undefined) {
      this.away.forEach(({ element, all }) => listenAgain(element, all));
      this.away = undefined;
      if (this.bare !== 0) {
        this.shownNodes.forEach((child) => child.takeBack());
        return;
      }
      this.showAgain();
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
      this.shownInlineStyle = HIDDEN;
      this.showStyle();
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
    if (this.attributes === this.template?.attributes) {
      // Those that it shares with all that were made from the template.
      this.attributes = new Map(this.attributes);
    }
    this.attributes = withEntry(this.attributes, name, String(value));
    this.attributeChanged(name);
    treeChanges?.attribute(this, name, old);
  }

  removeAttribute(name: string): void {
    const old = treeChanges === null ? null : this.getAttribute(name);
    if (this.attributes === this.template?.attributes) {
      this.attributes = new Map(this.attributes);
    }
    dropEntry(this.attributes, name);
    this.attributeChanged(name);
    if (old !== null) {
      treeChanges?.attribute(this, name, old);
    }
  }

  private attributeChanged(name: string): void {
    if (name === 'style') {
      this.inlineStyle?.follow(this.getAttribute('style') ?? '');
      insideMayDiffer(this);
    }
    if (this.bare !== 0) {
      this.asked |= askedFor(name);
      this.waitAgain();
      return;
    }
    if (this.holdsShapes) {
      redraw(this);
    } else if (this.localName === 'source' && name === 'src') {
      this.parentNode?.player?.sourceChanged();
    } else if (this.localName === 'option') {
      choiceChanged(this);
    }
    this.applyAttribute(name);
  }

  /** Have the element be what one of its attributes says now. */
  applyAttribute(name: string): void {
    if (this.element !== undefined && this.kind !== undefined && this.bare === 0) {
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

  /** Have a new element that cannot wait (`canWait`) be what its attributes say, all of them at once. */
  private applyFirstAttributes(): void {
    if (this.element === undefined || this.kind === undefined) {
      return;
    }
    const parts = (hasTagClass(this.localName) ? CLASSES : 0)
      | (this.kind.attributeStyle === undefined ? 0 : STYLE)
      | (this.localName in TAG_ROLES ? DESCRIPTION : 0);
    if (this.localName === 'input' && this.attributes.has('type')) {
      // It may make it another Lynx element, which takes the other attributes with it.
      this.applyAttributes(parts | this.meaningOf('type'), 'type');
    } else {
      this.applyAttributes(parts);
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
    if (this.bare !== 0) {
      this.asked |= DESCRIPTION;
      return;
    }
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
      return name === 'aria-expanded' && isSummary(this) ? String(this.parentNode!.open) : null;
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
  // Dressing a new element
  // ---------------------------------------------------------------------------------------------

  /**
   * Work out the classes and the own `style` of an element that Lynx was told nothing of (`bare`), by which it and what is in it are
   * built. All that it stands in is known already. Lynx hears of it with `endDressing`, once what is in it has its place.
   */
  beginDressing(): void {
    this.bare = 2;
    const own = this.attributes.get('style') ?? '';
    if (own !== this.shownStyle) {
      this.shownStyle = own;
      const { position, display, hints, isOver } = saidByStyle(own);
      this.ownPosition = position;
      this.ownDisplay = display;
      this.ownHints = hints;
      this.isOver ||= isOver;
    }
    this.knowClasses();

    const marks = marksOf(this.shownClasses);
    if (!this.isLifted && hasPiles() && ((marks & LIFTS) !== 0 || saidByStyle(own).isLayer)) {
      if (this.childNodes.some(({ nodeType, bare }) => nodeType === ELEMENT && bare === 0)) {
        mayBeLayer(this);
      } else {
        // Those in it tell of their levels themselves, as they are dressed.
        this.isLifted = true;
      }
    }
    const mayGenerate = (marks & GENERATES) !== 0 || this.generated !== NONE || this.localName === 'summary';
    if (mayGenerate && this.generatedAs === undefined && this.flow !== undefined && !this.isUnshown) {
      this.generate('before');
      this.generate('after');
      this.generated.get('marker')?.applyClasses();
    }
  }

  /** Tell Lynx all of it, at once. `isInPlace`: all that it stands in is known, and all that is in it. */
  endDressing(isInPlace = true): void {
    if (isInPlace && this.localName === DRAWING_TAG) {
      // It may ask for its style once more.
      drawNew(this);
    }
    const { asked, element, flow, shownClasses, shownStyle } = this;
    this.bare = 0;
    this.asked = 0;
    noteElement(this, element!);
    for (const binding of this.events.values()) {
      listenFor(element!, binding);
    }
    if (shownClasses !== '') {
      __SetClasses(element!, shownClasses);
      if (flow?.inner !== undefined) {
        __SetClasses(flow.inner, shownClasses);
      }
      this.frame?.showClasses(shownClasses);
    }
    if ((asked & STYLE) !== 0 || this.kind!.attributeStyle !== undefined) {
      this.showStyle();
    }
    if ((asked & DESCRIPTION) !== 0) {
      this.describe();
    }

    const marks = marksOf(shownClasses);
    if (marks !== 0 || shownStyle !== '') {
      this.seeTo(marks, saidByStyle(shownStyle));
    }
    if ((asked & BUILT) !== 0 && flow?.isSettled === true) {
      flow.classesChanged();
    }
  }

  /** What there is to see to beside, for an element that has just been dressed: most have none of it. */
  private seeTo(marks: number, own: SaidByStyle): void {
    if ((marks & HOVERS) !== 0) {
      watchHover(this);
    }
    if ((marks & TOUCHES) !== 0 || own.touches) {
      touchActionChanged(this);
    }
    if (hasPiles() && (own.hasLevel || ((marks & HAS_LEVEL) !== 0 && hintsAt(this).zIndex === true))) {
      levelMayDiffer(this);
    }
    if ((marks & GOES_BY_SIZE) !== 0) {
      this.sizeMayCount();
    }
    if ((marks & WORKED_OUT) !== 0 || own !== NO_STYLE) {
      liveStyles?.changed(this);
    }
    if (own !== NO_STYLE) {
      this.seeToSize(own.hasClip, own.hasEdge);
      if (own.position === 'fixed') {
        noteIfFixed(this);
      }
    }
  }

  /** Its own `style` is another, and that may clip it or round its corners by its size. */
  private seeToSize(hasClip: boolean, hasEdge: boolean): void {
    if (hasClip) {
      beforeFlush(() => {
        if (this.element !== undefined) {
          keepClip(this);
        }
      });
    }
    if (hasEdge && !isPhone()) {
      beforeFlush(() => {
        if (this.element !== undefined) {
          keepCorners(this);
        }
      });
    }
  }

  /** Dress an element that nothing around it lays out: one straight on the page, or in a toggle. */
  dress(): void {
    this.beginDressing();
    this.flow?.settleAlone();
    this.endDressing();
  }

  /** Dress it without its place in what it stands in, and what is in it later: for somebody who looks at it right away. */
  private dressNow(): void {
    this.lookAhead();
    this.bare = 2;
    this.endDressing(false);
    this.flow?.update();
    if (this.localName === DRAWING_TAG) {
      redraw(this);
    }
  }

  /** Know the classes and the own `style` of an element that waits, and of all it stands in, as somebody asks before it is dressed. */
  private lookAhead(): void {
    if (this.parentNode !== null && this.parentNode.bare === 1) {
      this.parentNode.lookAhead();
    }
    this.beginDressing();
    this.bare = 1;
  }

  /** Something of an element is another that waits to be dressed. If what it stands in was laid out without it, that is news there. */
  private waitAgain(): void {
    if (this.bare === 2) {
      // It is being dressed right now.
      this.asked |= BUILT;
      this.beginDressing();
      return;
    }
    this.stood = undefined;
    const { parentNode } = this;
    if (parentNode !== null && parentNode.bare === 0) {
      withinChanged();
      parentNode.flow?.update(this);
    }
  }

  /**
   * An element that was dressed before (`canWait`) is laid out with what it stands in for the first time, and only now all is known
   * that is around it.
   */
  seeWhereItIs(): void {
    if (this.field?.isToggle === true) {
      this.applyClasses();
      if (generatesByPlace()) {
        this.generate('before');
        this.generate('after');
      }
      this.generated.forEach((box) => box.flow!.settleSoon());
    }
    if (this.holdsImages) {
      this.childNodes.forEach(fitWithin);
    }
    this.stylesChanged();
    touchActionChanged(this);
    this.sizeMayCount();
    if (this.localName === DRAWING_TAG) {
      redraw(this);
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
    }, this));
    return this.inlineStyle;
  }

  /** The variables that this element's own `style` sets: `style="--accent: #b85d43"`. Undefined where it sets none. */
  ownVariables(): ReadonlyMap<string, string> | undefined {
    const inline = this.attributes.get('style');
    return inline === undefined || !inline.includes('--') ? undefined : variablesIn(inline);
  }

  /** This element's own `style`, in Lynx's words as far as those are the same wherever it stands. */
  ownStyle(): string {
    const own = this.attributes.get('style');
    if (own === undefined || own === '') {
      return '';
    }
    // Styles without safe-area env() or color/currentColor are pure functions of `own`.
    if (!own.includes('safe-area-inset') && !own.includes('olor')) {
      const cached = ownStyleCache.get(own);
      if (cached !== undefined) {
        return cached;
      }
      const computed = withEaseInStyle(withSidesNamed(withLimitsLifted(withGrowingField(plainWideColors(own)))));
      if (ownStyleCache.size >= 128) {
        ownStyleCache.clear();
      }
      ownStyleCache.set(own, computed);
      return computed;
    }
    return withEaseInStyle(withSidesNamed(withLimitsLifted(withGrowingField(withColorVariable(withSafeAreaVariables(plainWideColors(own)))))));
  }

  /** Give the Lynx element this node's own inline styles, with those its element and its layout add to them, and no others. */
  showStyle(): void {
    if (this.bare !== 0) {
      this.asked |= STYLE;
      return;
    }
    pageChanged();
    const own = this.getAttribute('style') ?? '';
    if (own !== this.shownStyle) {
      this.styleChanged(own);
    }
    const { sticky, frame } = this;
    let style = `${sticky?.styleBefore ?? ''}${this.picture?.style ?? ''}`;
    if (this.raisedTo !== undefined) {
      style += this.overRules(`z-index: ${this.raisedTo}; `, 'level');
    } else if (this.isPile) {
      style += 'z-index: 0; ';
    }
    if (this.ratioBox !== undefined) {
      style += this.overRules(ratioStyle(this.ratioBox), 'tall');
    }
    if (this.besideWidth !== undefined) {
      // A class takes it from the width (`html.css`), as Lynx knows no variable in a `calc()` of an element's own style.
      style += `--aw-beside: ${this.besideWidth}; `;
    }
    const columns = this.filledGrid === undefined ? '' : this.overRules(`grid-template-columns: repeat(${this.filledGrid.count}, 1fr); `, 'columns');
    style += columns;
    style += this.partOf?.partsOf(this) ?? '';
    style += this.field?.style ?? '';
    style += this.kind?.attributeStyle?.((name) => this.getAttribute(name), this) ?? '';
    const said = this.partOf?.ofStyle(this.ownStyle()) ?? this.ownStyle();
    style += liveStyles === undefined ? withOwnMoves(said) : liveStyles.style(this, said);
    style += overAll(sticky?.styleAfter ?? this.apart?.style ?? '');
    if (this.clip !== undefined) {
      style += overAll(clipStyle(this.clip));
    }
    if (this.roundBox !== undefined) {
      style += overAll(cornerStyle(this.roundBox));
    }
    if (this.isLevelOff) {
      style += '; z-index: 0 !important;';
    }

    if (this.flow?.scrolls !== undefined) {
      style += `; ${this.flow.outerStyle()}`;
      this.flow.showInnerStyle(columns, said);
    } else if (this.room !== undefined) {
      style = `${this.room.tracks}${style}`;
    }
    if (frame?.showStyle !== undefined) {
      frame.showStyle(style);
    } else if (style !== this.shownInlineStyle) {
      this.shownInlineStyle = style;
      showOwnStyle(this.element!, style);
    }
  }

  /** Its own `style` is `own` now, by which it may be built another way, or stand elsewhere. */
  private styleChanged(own: string): void {
    const before = this.shownStyle;
    this.shownStyle = own;
    if (this.parentNode !== null && stylesOwnMore(before, own)) {
      this.renewInherited('itself');
    }
    liveStyles?.tellVariables(this, before, own);

    const said = saidByStyle(own);
    const { position, display, hints } = said;
    let isPlacedAnew = false;
    if (position !== this.ownPosition || (isApart(this) && placesDiffer(before, own))) {
      this.ownPosition = position;
      isPlacedAnew = true;
    }
    if (!this.isOver && said.isOver) {
      this.isOver = true;
      isPlacedAnew = true;
    }
    if (display !== this.ownDisplay) {
      this.ownDisplay = display;
      isPlacedAnew = true;
    }
    if (hints !== this.ownHints) {
      this.ownHints = hints;
      this.flow?.classesChanged();
      isPlacedAnew ||= this.flow === undefined;
    }
    if (isPlacedAnew) {
      this.parentNode?.flow?.update(this);
    }

    this.seeToSize(said.hasClip || before.includes('clip-path'), said.hasEdge || before.includes('border'));
    if (hasPiles()) {
      if (said.hasLevel) {
        levelMayDiffer(this);
      }
      if (said.isLayer) {
        mayBeLayer(this);
      }
    }
  }

  /**
   * `style`, which the page worked out in the place of what the rules say of `hint`. It counts over them where they say it with
   * `!important` too, and the element's own `style` counts over both where they do not.
   */
  private overRules(style: string, hint: keyof Hints): string {
    return style === '' || importantHintsOf(this)?.[hint] === undefined ? style : overAll(style);
  }

  /** Animate the element, as on the web (`animate.ts`). */
  animate(frames: Frames, options?: number | AnimateOptions): PlayedAnimation {
    if (this.element === undefined) {
      if (animateShape !== undefined && this.localName !== '') {
        return animateShape(this, frames, options);
      }
      throw new TypeError(`auwla: <${this.localName}> is not shown, so it cannot be animated.`);
    }
    if (this.bare !== 0) {
      // What moves has to be there.
      this.dressNow();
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
      if (this.bare === 1) {
        // Whatever it shows goes by these too: it is looked at again.
        this.stood = undefined;
      } else {
        this.applyClasses();
      }
    }
  }

  /** The classes for what is in it (`styles/has.ts`). */
  setHasClasses(classes: string): void {
    if (classes !== this.hasClasses) {
      this.hasClasses = classes;
      if (this.isPage) {
        tellPage(classes);
      } else if (this.bare !== 0) {
        this.waitAgain();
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

  /** The classes for how its table is laid out. */
  setRowClasses(classes: string): void {
    if (classes !== this.rowClasses) {
      this.rowClasses = classes;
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

  /** Something that its classes go by is another now: its state, its place, or what it stands in. */
  applyClasses(): void {
    if (this.bare === 0) {
      this.showClasses(this.classesNow());
    } else if (this.bare === 2) {
      // What it is built of may have been worked out by now.
      this.asked |= BUILT;
      this.knowClasses();
    }
  }

  /** Know the classes it is to have. Lynx is told nothing of them yet. */
  private knowClasses(): void {
    const all = withStates(this.classesNow());
    if (all !== this.shownClasses) {
      this.shownClasses = all;
      if (this.flow !== undefined || this.localName === DRAWING_TAG) {
        this.allClasses = all;
      }
      insideMayDiffer(this);
    }
  }

  /** The classes that it has by now, for whoever goes by those of others (`styles/has.ts`), whether Lynx was told of them or not. */
  get knownClasses(): string {
    return this.bare === 1 ? withStates(this.classesNow()) : this.shownClasses;
  }

  /**
   * Lynx classes: those of its tag, its scope classes, then the authored class, then `aw-disabled` while disabled, and
   * `aw-current` while a link leads to the page shown. Then those of its state and of its place.
   */
  private classesNow(): string {
    if (this.generatedAs !== undefined) {
      return this.generatedClasses(this.generatedAs);
    }

    const { attributes, field, localName, template } = this;
    const written = template !== undefined && attributes === template.attributes ? template.written : writtenIn(attributes, HTML_TAGS.has(localName));
    let classes = written.first;
    if (this.typing !== undefined) {
      classes += this.typing === 'here' ? ` ${FOCUS_CLASS} ${FOCUS_WITHIN_CLASS}` : ` ${FOCUS_WITHIN_CLASS}`;
    }
    classes += written.current;
    if (field !== undefined && field.sort !== 'button') {
      if (field.checked) {
        classes += ` ${CHECKED_CLASS}`;
      }
      if (field.sort === 'text' && selectsPlaceholder() && this.hasAttribute('placeholder') && field.value === '') {
        classes += ' aw-placeholder-shown';
      }
    }
    if (this.placeClasses !== '') {
      classes += ` ${this.placeClasses}`;
    }
    if (this.hasClasses !== '') {
      classes += ` ${this.hasClasses}`;
    }
    if (this.sizeClasses !== '') {
      classes += ` ${this.sizeClasses}`;
    }
    if (this.rowClasses !== '') {
      classes += ` ${this.rowClasses}`;
    }
    if (this.isHovered) {
      classes += ` ${HOVER_CLASS}`;
    }
    if (this.across !== undefined) {
      classes += ` ${this.across}`;
    }
    if (this.isLaidOut) {
      classes += ' aw-laid-out';
    }
    if (this.flow?.scrolls !== undefined) {
      classes += ` ${HOLDS_LAYERS}`;
    }
    if (localName === 'textarea' && this.getAttribute('rows') === '1') {
      classes += ' aw-one-row';
    }
    if (this.isPiece) {
      classes += ' aw-piece';
    }
    classes += written.last;

    const tag = classesOfTag(localName);
    if (field === undefined || field.sort === 'button') {
      return tag === '' ? classes.slice(1) : tag + classes;
    }
    const own = field.classes;
    const all = [tag, ...own].join(' ') + classes;
    // An app may draw a toggle itself (`appearance: none`).
    return field.isToggle && hintsOf({ allClasses: all, shownClasses: all, parentNode: this.parentNode }).plain === true ? tag + classes : all;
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
    insideMayDiffer(this);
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
    if (before !== '' && tellsThoseWithin(before, all)) {
      this.tellThoseWithin();
      liveStyles?.renewWithin(this);
    }
    if (before !== '' && tellsThoseAfter(before, all)) {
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
    this.frame?.showClasses(all);
    touchActionChanged(this);
    liveStyles?.changed(this);
    this.sizeMayCount();
    watchHover(this);
    const marks = marksOf(all);
    if (hasPiles()) {
      if ((marks & HAS_LEVEL) !== 0 && hintsAt(this).zIndex === true) {
        levelMayDiffer(this);
      }
      if (!this.isLifted && (marks & LIFTS) !== 0) {
        mayBeLayer(this);
      }
    }
    if (this.generatedAs === undefined && (this.flow !== undefined || this.field?.isToggle === true)) {
      if (this.generated.size > 0 || (marks & GENERATES) !== 0 || this.localName === 'summary') {
        this.generate('before');
        this.generate('after');
      }
      // Which one an item has is its list's to say, and how it looks goes by the item's classes.
      this.generated.get('marker')?.applyClasses();
    }
  }

  /**
   * It has come by a color or a font of its own, or what is in it has. Lynx has to make its copy of the others anew
   * (`styles/inherited.ts`), which it does only for what is on the page: for the rest, whatever holds it is told.
   */
  renewInherited(reach: Reach): void {
    if (this.bare !== 0) {
      // There is no such copy yet.
      return;
    }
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
    if (
      askedContainers().length > 0
      || this.clip !== undefined
      || this.roundBox !== undefined
      || this.sizes !== undefined
      || (marksOf(this.shownClasses) & GOES_BY_SIZE) !== 0
    ) {
      sizeChecks.add(this);
      if (!sizeCheckScheduled) {
        sizeCheckScheduled = true;
        beforeFlush(runSizeChecks);
      }
    }
  }

  /** It has come to the page, with all that is in it. */
  private sizesArrived(): void {
    this.hasUnplacedSize = false;
    if (unplaced.delete(this)) {
      this.sizeMayCount();
    }
    const shown = this.shownNodes;
    for (let i = 0; i < shown.length; i++) {
      const child = shown[i]!;
      if (child.hasUnplacedSize) {
        child.sizesArrived();
      }
    }
  }

  /** Other styles may count for it now: a picture, a film and a field work out what they themselves make of them. */
  private stylesChanged(): void {
    this.kind?.stylesChanged?.(this);
    this.picture?.fit();
    this.picture?.follow();
    this.field?.follow();
  }

  /**
   * Classes that styles of the elements within ask for have come or gone: those may be built another way now,
   * and drawn in another color.
   */
  tellThoseWithin(): void {
    for (const child of this.shownNodes) {
      if (child.nodeType === TEXT) {
        if (child.element !== undefined && stylesChangeLetters()) {
          child.showText();
        }
        continue;
      }
      if (child.nodeType !== ELEMENT) {
        continue;
      }
      if (child.bare !== 0) {
        // It is worked out with all that is in it, once it is looked at again.
        child.stood = undefined;
        this.flow?.update(child);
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
    if (this.kind !== undefined && this.element !== undefined && this.bare === 0) {
      this.isUndressed = true;
      this.shownClasses = '';
      insideMayDiffer(this);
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
    mediaMayDiffer();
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
    } else if (this.bare !== 0) {
      this.waitAgain();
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
    const { allClasses } = this.parentNode!;
    const key = `${place} ${allClasses}`;
    let classes = knownGenerated.get(key);
    if (classes === undefined) {
      const elements = allClasses.split(' ').map((name) => generatedClass(name, place));
      classes = [HTML_CLASS, tagClass(this.localName), `aw-${place}`, ...elements].join(' ');
      if (knownGenerated.size >= 128) {
        knownGenerated.clear();
      }
      knownGenerated.set(key, classes);
    }
    return classes;
  }

  /**
   * Have the `::before` or the `::after` that the CSS gives an element with these classes, or none. It is a `<span>`
   * that the app knows nothing of: it is laid out with the children and is none of them.
   */
  generate(place: GeneratedPlace): void {
    if (this.bare === 1) {
      // Which rules are for it is not known yet.
      return;
    }
    const marker = place === 'marker' ? itemMarker(this) : place === 'before' ? markerOf(this) : undefined;
    const content = place === 'marker' && marker === undefined ? undefined : generatedIn(this, place) ?? marker;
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

    const words = content.map((part) => (typeof part === 'string' ? part : this.getAttribute(part.attribute) ?? '')).join('');
    if (box === undefined) {
      box = NativeNode.make('span', this.pageId!, words !== '');
      box.generatedAs = place;
      box.parentNode = this;
      this.generated = withEntry(this.generated, place, box);
      this.flow?.update();
    }
    if (words !== box.textContent) {
      box.replaceChildren(...(words === '' ? [] : [nativeText(words)]));
    }
    if (place === 'marker') {
      showBeside(this, box);
    }
    if (box.bare === 0) {
      box.applyClasses();
    } else if (this.flow !== undefined) {
      box.waitAgain();
    } else {
      // A toggle lays nothing out itself: Lynx has the box straight in it.
      box.dress();
      __AppendElement(this.element!, box.element!);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------------------------

  /**
   * Listen for one of Auwla's events: `click`, `pointerdown`, `input`, `submit`. The runtime
   * calls this with its own batched listener (`runtime/src/setters.ts`), as it would on a DOM
   * element. An app's own code may give options too (`listener-options.ts`).
   */
  addEventListener(event: string, listener: ListenerOrObject | null, options?: ListenerOptions): void {
    if (listener === null) {
      return;
    }
    if (this.isShape) {
      throw new Error(`auwla: a <${this.localName}> inside an <svg> takes no "${event}" on a native host. Listen on the <svg>, or on a <div> around it.`);
    }
    if (event === 'refresh' && this.flow !== undefined) {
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
    if (event === 'refresh' && this.flow !== undefined) {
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

/** How a transition is started. That file knows of this one, so it says so itself (`pages/view-transition.ts`). */
let startTransition: (asked?: unknown) => unknown = () => {
  throw new Error('auwla: this page has no view transitions.');
};

export function startTransitionsBy(start: typeof startTransition): void {
  startTransition = start;
}

/**
 * What the runtime asks the environment's document for. Compiled templates come through the
 * runtime module's `cloneTemplate` (`native-runtime.ts`); the runtime's own code makes an element
 * itself in a few places, such as a list whose rows are elements of data that is still loading
 * (`@auwla/data`, `createSourceComponentValue`), with `createElement`.
 */
const nativeDocument = {
  /** Where `<Transition>` asks whether the person wants motion at all. */
  get defaultView(): typeof globalThis {
    return globalThis;
  },
  startViewTransition: (asked?: unknown): unknown => startTransition(asked),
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

/** A text node. It gets its Lynx text with its place (`flow.ts`). */
export function nativeText(value: string): NativeNode {
  return new NativeNode(TEXT, undefined, '', value);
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
