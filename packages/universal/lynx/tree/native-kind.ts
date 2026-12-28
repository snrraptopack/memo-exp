/**
 * What a kind of native element is: how its Lynx element is made, which events it sends, and what its attributes mean.
 *
 * Each element describes its own kind in its folder (`elements/<name>/`), and `elements.ts` has them by their tags. This
 * file has what they share: the shape of a kind, and the events any element that is shown can send.
 *
 * Lynx element API: https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import type { NativeNode } from './native-tree';

/** One of Auwla's events (the compiler's name, `click`) and the Lynx event behind it. */
export interface NativeEventSource {
  /** The Lynx event: `tap`, `touchstart`, `input`, `confirm`. Empty for one that only a mouse sends. */
  readonly native: string;
  /** The Lynx event of the desktop's mouse for the same thing. A phone sends none (`mouse.ts`). */
  readonly mouse?: string;
  /** Whether an event of the mouse is one of these, where not each is. */
  isMouses?(event: ElementEvent): boolean;
  /**
   * Whether the event goes on to the element's ancestors after its own handlers, as the web's
   * pointer events do. A handler can stop it with `stopPropagation()`.
   */
  readonly bubbles?: boolean;
  /**
   * What the author's handler receives in place of an event, read from the Lynx event: the text
   * a `TextInput` reports. Without it, the handler receives a web-shaped event
   * (`native-events.ts`).
   */
  argument?(element: ElementRef, event: ElementEvent): unknown;
  /** What the event does to the element, before the handlers hear of it. */
  before?(element: ElementRef, event: ElementEvent): void;
  /** What the handlers' event has beside what every event has: a key's name. */
  readonly more?: Readonly<Record<string, unknown>>;
  /** Whether `event` is only Lynx's echo of something the app did, which no handler should hear of. */
  isEcho?(element: ElementRef, event: ElementEvent, node: NativeNode): boolean;
  /** What the element does once the handlers have run and the page has been flushed. */
  after?(element: ElementRef): void;
}

export interface NativeKind {
  /** Make the Lynx element on the page with this unique id. */
  create(pageId: number): ElementRef;
  /** The node is made, with its Lynx element: give it what it keeps beside that, such as a player or a form's state. */
  made?(node: NativeNode): void;
  /** The events this element sends, by the name the compiler gives the author's prop. */
  readonly events: Readonly<Record<string, NativeEventSource>>;
  /** Apply an attribute this element gives meaning to. `null` removes it. HTML does not mind the case of its name, so it comes in lowercase. */
  applyAttribute?(element: ElementRef, name: string, value: string | null): void;
  /** An attribute of the node is another, or gone: for what it means beyond the Lynx element's own attributes. */
  attributeChanged?(node: NativeNode, name: string): void;
  /** The CSS some attributes of this element stand for, which goes before its own `style`. `node` is the element's own. */
  attributeStyle?(attribute: (name: string) => string | null, node: object): string;
  /** Show `value`, written by the compiled code as the element's `value` property. */
  applyValue?(owner: ElementOwner, value: string): void;
}

/** What has a Lynx element, and may have another in its place later: a node of the tree. */
export interface ElementOwner {
  readonly element?: ElementRef;
}

/** The button of a mouse that asks for a menu, by the web's number. */
const SECOND_BUTTON = 2;

/**
 * The web's pointer events, by the Lynx events behind them. Lynx reports a finger as touches, the desktop's mouse by
 * events of its own, and a press of either as a `tap`, which is the web's `click`.
 *
 * https://lynxjs.org/api/elements/built-in/view (Events)
 * https://lynxjs.org/api/lynx-api/event/mouse-event
 */
export const POINTER_EVENTS: Readonly<Record<string, NativeEventSource>> = {
  click: { native: 'tap', bubbles: true },
  pointerdown: { native: 'touchstart', mouse: 'mousedown', bubbles: true },
  pointermove: { native: 'touchmove', mouse: 'mousemove', bubbles: true },
  pointerup: { native: 'touchend', mouse: 'mouseup', bubbles: true },
  pointercancel: { native: 'touchcancel', bubbles: true },
  // A finger held down. A phone's browser calls it by the mouse's name for the same wish.
  contextmenu: { native: 'longpress', mouse: 'mouseup', bubbles: true, isMouses: ({ button }) => button === SECOND_BUTTON },
  // Those of a finger alone, for a package that follows it by these.
  touchstart: { native: 'touchstart', bubbles: true },
  touchmove: { native: 'touchmove', bubbles: true },
  touchend: { native: 'touchend', bubbles: true },
  touchcancel: { native: 'touchcancel', bubbles: true },
  pointerenter: { native: '', mouse: 'mouseenter' },
  pointerleave: { native: '', mouse: 'mouseleave' },
  mousedown: { native: '', mouse: 'mousedown', bubbles: true },
  mousemove: { native: '', mouse: 'mousemove', bubbles: true },
  mouseup: { native: '', mouse: 'mouseup', bubbles: true },
  mouseenter: { native: '', mouse: 'mouseenter' },
  mouseleave: { native: '', mouse: 'mouseleave' },
};

/** What any element that is shown sends: a pointer's events, and the ends of what its CSS or `animate()` plays. */
export const SHOWN_EVENTS: Readonly<Record<string, NativeEventSource>> = {
  ...POINTER_EVENTS,
  animationend: { native: 'animationend' },
  transitionend: { native: 'transitionend' },
};

/** The events of an HTML element that Lynx has. It takes any other too, and then never sends it. */
export const HTML_EVENTS: Readonly<Record<string, NativeEventSource>> = {
  ...SHOWN_EVENTS,
  scroll: { native: 'scroll' },
  scrollend: { native: 'scrollend' },
};

/** The tag of `<Dialog>`, which is told from an HTML `<dialog>` by its case (`elements/dialog/`). */
export const DIALOG_TAG = 'diaLog';

/** An HTML element that holds others, or words: a box to begin with (`flow.ts`). */
export const htmlBox: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  events: HTML_EVENTS,
};

/** Whether an attribute that is there or not is there. */
export function isOn(value: string | null): boolean {
  return value !== null && value !== 'false';
}
