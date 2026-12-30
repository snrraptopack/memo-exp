/**
 * How an event of Lynx's reaches the app's handlers.
 *
 * The compiler's event sites (`click`, `pointerdown`, `input`) listen through `addEventListener`, as on a DOM
 * element. The element's kind names the Lynx event behind each (`native-kind.ts`). A pointer event reaches the handlers as
 * a web-shaped event (`native-events.ts`) and bubbles: from the element Lynx reports, up through its ancestors,
 * until a handler calls `stopPropagation()`. Lynx's own bubbling is caught at the first element
 * listening, so each handler runs once, in the web's order.
 *
 * What a browser then does itself, such as following a link, is in `default-actions.ts`.
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { commit, runWithApplicationRuntime } from '@auwla/runtime/client';
import { HTML_TAGS } from '../../src/shared/html-tags';
import { isPhone } from '../platform';
import type { Event } from '../web-platform/events';
import { pageDocument, setActiveElement } from '../window/document';
import { isHeardOutside, windowEvents } from '../window/outside-events';
import { afterDrawing, isSentWhileDrawing } from './after-drawing';
import { ancestorsOf } from './ancestors';
import { actOn, PRESSED_TAGS } from './default-actions';
import { dropEntry, withEntry } from './entries';
import { afterFlush, flushPage, isFlushing } from './flush';
import { isLift, isMove, MOVES, notePlace, untoldMove } from './last-move';
import { listen, unlisten } from './listeners';
import { isMouseEvent, isMouseHeld } from './mouse';
import { AT_TARGET, BUBBLING_PHASE, CAPTURING_PHASE, NativeEvent } from './native-events';
import { POINTER_EVENTS, type NativeEventSource } from './native-kind';
import type { NativeNode } from './native-tree';
import { nodeWithId } from './node-ids';
import { releaseCapture } from './pointer-capture';
import { scrollingOf } from './scrolling';
import { noteEvent } from './touch-notes';

export type Listener = (this: NativeNode, argument?: unknown) => void;

/** A Lynx event that is listened for, and the options for it. */
interface HeardEvent {
  readonly name: string;
  readonly options: { readonly bind_type?: number };
}

/** A native element's listeners for one of Auwla's events, and the Lynx listener behind them. */
export interface EventBinding {
  readonly listeners: Set<Listener>;
  /** Those that hear of an event before the elements within this one (`{ capture: true }`). */
  capturing?: Set<Listener>;
  readonly native: (event: ElementEvent) => void;
  /** The Lynx events it hears. None for an event that Lynx never sends, which the page sends itself. */
  readonly heard: readonly HeardEvent[];
}

/**
 * Lynx's binding that handles an event at the element and stops it there (`ElementEventBindType`
 * in `@lynx-js/type-element-api`, whose enum is only declared). The native tree passes a pointer
 * event on to the ancestors itself.
 */
const BUBBLE_CATCH = 4;

/** How soon a second press makes two a double click. */
const DOUBLE_CLICK = 300;

// ---- Listening -----------------------------------------------------------------------------------

const NOOP = (): void => {};
const NO_HEARD: readonly HeardEvent[] = [];
const EMPTY_OPTIONS: { readonly bind_type?: number } = {};
const CATCH_OPTIONS: { readonly bind_type?: number } = { bind_type: BUBBLE_CATCH };
const phoneHeard = new WeakMap<NativeEventSource, Map<string, readonly HeardEvent[]>>();
const desktopHeard = new WeakMap<NativeEventSource, Map<string, readonly HeardEvent[]>>();

export function addListener(node: NativeNode, event: string, listener: Listener, capture = false): void {
  let binding = node.events.get(event);
  if (binding === undefined && (node.isLogicalElement || (HTML_TAGS.has(node.localName) && node.kind?.events[event] === undefined))) {
    // One the page sends itself (`change`, `submit`, a menu's `select`), or one a phone never does (`mouseenter`, `drop`).
    binding = { listeners: new Set(), native: NOOP, heard: NO_HEARD };
    node.events = withEntry(node.events, event, binding);
  }
  binding ??= bind(node, event);
  (capture ? binding.capturing ??= new Set() : binding.listeners).add(listener);
  if (event === 'dblclick' && !node.events.has('click')) {
    bind(node, 'click');
  }
}

export function dropListener(node: NativeNode, event: string, listener: Listener): void {
  const binding = node.events.get(event);
  if (binding === undefined) {
    return;
  }

  binding.listeners.delete(listener);
  binding.capturing?.delete(listener);
  // A link's and a scroll view's own stays for the element itself.
  const elementsOwn = (PRESSED_TAGS.has(node.localName) && event === 'click') || node.flow?.scrolls !== undefined || node.field?.sort === 'text' || node.events.has('dblclick');
  if (binding.listeners.size === 0 && (binding.capturing?.size ?? 0) === 0 && !elementsOwn && binding.heard.length > 0) {
    unbind(node, event, binding);
  }
}

/** Take the Lynx listener of a binding away, also from what the node takes up again as it comes back to the page. */
export function unbind(node: NativeNode, event: string, { native, heard }: EventBinding): void {
  node.away = node.away?.map((one) => ({ ...one, all: one.all.filter(({ listener }) => listener !== native) }));
  for (const { name } of heard) {
    unlisten(node.element!, name, native);
  }
  dropEntry(node.events, event);
}

/** Have a binding's Lynx listener hear its events on `element`. */
export function listenFor(element: ElementRef, { native, heard }: EventBinding): void {
  for (const { name, options } of heard) {
    listen(element, name, native, options);
  }
}

/** Keep a binding with the node's others, for each Lynx element that this comes to have. A new one hears of nothing until it is dressed (`NativeNode.bare`). */
export function keepBinding(node: NativeNode, key: string, binding: EventBinding): void {
  node.events = withEntry(node.events, key, binding);
  if (node.bare === 0) {
    listenFor(node.element!, binding);
  }
}

/** The Lynx events behind one of Auwla's, on this device. */
function heardFor(event: string, source: NativeEventSource): readonly HeardEvent[] {
  const phone = isPhone();
  const cache = phone ? phoneHeard : desktopHeard;
  let byEvent = cache.get(source);
  if (byEvent === undefined) {
    byEvent = new Map();
    cache.set(source, byEvent);
  }
  const cached = byEvent.get(event);
  if (cached !== undefined) {
    return cached;
  }
  const heard: HeardEvent[] = [];
  if (source.native !== '') {
    // A bubbling event is caught at the element, so Lynx does not deliver it to an ancestor too: the ancestors'
    // handlers run from `deliver`, in order. For a tap that is not enough (`isHeardCloser`).
    heard.push({ name: source.native, options: source.bubbles === true ? CATCH_OPTIONS : EMPTY_OPTIONS });
  }
  if (isMove(event)) {
    // For the last move (`last-move.ts`). An ancestor may listen for the lift itself, so it is not caught.
    heard.push({ name: 'touchend', options: EMPTY_OPTIONS });
  }
  if (source.mouse !== undefined && !phone) {
    // Several of Auwla's are made from one of these, and an ancestor may listen for another of them: none is caught.
    heard.push({ name: source.mouse, options: EMPTY_OPTIONS });
  }
  byEvent.set(event, heard);
  return heard;
}

/** Register the Lynx listener behind one of an element's events. */
export function bind(node: NativeNode, event: string): EventBinding {
  const source = node.kind?.events[event];
  if (node.element === undefined || source === undefined) {
    throw new Error(`auwla: <${node.localName}> sends no "${event}" event on a native host.`);
  }

  const listeners = new Set<Listener>();
  const isScroll = event === 'scroll';
  const whileDrawing = isSentWhileDrawing(event);
  const native = isScroll
    ? (lynxEvent: ElementEvent) => {
      if (!scrollingOf(node).keep(lynxEvent)) {
        return;
      }
      if (whileDrawing) {
        afterDrawing(listeners, () => hear(node, event, source, listeners, lynxEvent));
      } else {
        hear(node, event, source, listeners, lynxEvent);
      }
    }
    : whileDrawing
      ? (lynxEvent: ElementEvent) => afterDrawing(listeners, () => hear(node, event, source, listeners, lynxEvent))
      : (lynxEvent: ElementEvent) => hear(node, event, source, listeners, lynxEvent);

  const binding = { listeners, native, heard: heardFor(event, source) };
  keepBinding(node, event, binding);
  return binding;
}

// ---- Hearing -------------------------------------------------------------------------------------

/** For each event that bubbles: which elements were around the last one told of it, when its handlers were done, and what it happened on. */
const lastHeard = new Map<string, { readonly by: readonly NativeNode[]; readonly at: number; readonly stamp: unknown; readonly on: unknown }>();

/** Lynx's number for the element an event happened on, where it says so. */
const numberOf = (lynxEvent: ElementEvent) => (lynxEvent.target as { uid?: unknown } | undefined)?.uid;

/** `node` was told of a press that Lynx knows as one on something else, such as the layer around a dialog. The page is not told again. */
export function noteTold(node: NativeNode, event: string): void {
  lastHeard.set(event, { by: ancestorsOf(node).slice(1), at: Date.now(), stamp: undefined, on: undefined });
}

/** Lynx goes on to the next element at once. Nobody touches twice within this many milliseconds. */
const SAME_EVENT = 40;

/** Lynx has told `node` of an event: run its handlers, and show what they changed. */
function hear(node: NativeNode, event: string, source: NativeEventSource, listeners: ReadonlySet<Listener>, lynxEvent: ElementEvent): void {
  if (isMouseEvent(lynxEvent) && (isMouseHeld() || source.isMouses?.(lynxEvent) === false)) {
    return;
  }
  tellNode(node, event, source, listeners, lynxEvent);
}

/** The mouse is `node`'s for itself (`pointer-capture.ts`), and did `lynxEvent` anywhere on the page. */
export function hearHeld(node: NativeNode, events: readonly string[], lynxEvent: ElementEvent): void {
  for (const event of events) {
    tellNode(node, event, POINTER_EVENTS[event]!, NO_LISTENERS, lynxEvent, true);
  }
}

const NO_LISTENERS: ReadonlySet<Listener> = new Set();

/** Run what `node` does at an event. With `isHeld` it happened to `node`, wherever Lynx says that it was. */
function tellNode(
  node: NativeNode,
  event: string,
  source: NativeEventSource,
  listeners: ReadonlySet<Listener>,
  lynxEvent: ElementEvent,
  isHeld = false,
): void {
  if (isFlushing()) {
    afterFlush(() => tellNode(node, event, source, listeners, lynxEvent, isHeld));
    return;
  }
  if (source.bubbles === true && !isHeld && isHeardCloser(node, event, lynxEvent)) {
    return;
  }
  // Input can still be queued for a view that has left the page.
  if (!node.isConnected || ancestorsOf(node).some(({ inert }) => inert) || source.isEcho?.(node.element!, lynxEvent, node) === true) {
    return;
  }

  if (event === 'scroll') {
    if (node.pull?.allow(scrollingOf(node).top <= 0) === true) {
      flushPage();
    }
    // Most scroll views have no listener, and hear of each step all the same.
    if (listeners.size === 0 && !isHeardOnTheWay(node, event)) {
      return;
    }
  }

  const began = Date.now();
  // As they are now: a handler may take this element off the page.
  const ancestorsBefore = source.bubbles === true ? ancestorsOf(node).slice(1) : [];
  runWithApplicationRuntime(node.runtime!, () => {
    notePlace(event, lynxEvent);
    if (isLift(lynxEvent)) {
      tellLastMove(lynxEvent, (move, source) => deliver(node, move, source, lynxEvent, isHeld));
      if (isMove(event)) {
        return;
      }
    }
    source.before?.(node.element!, lynxEvent);
    if (event === 'focus' || event === 'blur') {
      node.field?.focused(event === 'focus');
      showFocus(node, event === 'focus');
    }
    deliver(node, event, source, lynxEvent, isHeld);
    if (event === 'focus' || event === 'blur') {
      // The two that bubble, for whoever follows the focus from outside, as a menu that closes as it leaves.
      fire(node, event === 'focus' ? 'focusin' : 'focusout', true);
    }
    // What the handlers wrote settles now, not a moment later, so the flush shows it.
    commit();
  });

  if (event === 'pointerup' || event === 'pointercancel') {
    releaseCapture(node);
  }

  // Show what the handlers changed now, before the next frame.
  flushPage();
  noteEvent(event, node, lynxEvent, Date.now() - began);

  if (source.bubbles === true) {
    lastHeard.set(event, { by: ancestorsBefore, at: Date.now(), stamp: lynxEvent.timestamp, on: numberOf(lynxEvent) });
  }
}

/** A finger was lifted at a place that the app has not heard of: tell of the move there first, as a browser does. */
function tellLastMove(lift: ElementEvent, tell: (move: string, source: NativeEventSource) => void): void {
  const timeStamp = untoldMove(lift);
  if (timeStamp === undefined) {
    return;
  }
  for (const move of MOVES) {
    tell(move, { ...POINTER_EVENTS[move]!, more: { timeStamp } });
  }
  // It is an event of its own: what it changed has settled as the lift is told of.
  commit();
}

/**
 * Whether an element closer to where it happened listens for this event too. That one was told of it before, and has
 * passed it on to this one.
 *
 * Lynx delivers a tap to each element that listens, though the first one catches it. Each would pass it on again, so
 * the button of a panel, in a page that listens for clicks as well, opened its panel and closed it with one press.
 * (`__StopPropagation` is no way out: Lynx answers some events with an error, and the handlers never ran.)
 */
function isHeardCloser(node: NativeNode, event: string, lynxEvent: ElementEvent): boolean {
  // Right after an element within this one was told. That one may have left the page by now, as a menu does.
  const last = lastHeard.get(event);
  if (last !== undefined && last.by.includes(node)) {
    // A mouse moves on to the next element sooner than that, and Lynx gives one event of it the same time everywhere.
    const isSame = isMouseEvent(lynxEvent)
      ? last.stamp === lynxEvent.timestamp
      : Date.now() - last.at < SAME_EVENT && (last.on === undefined || last.on === numberOf(lynxEvent));
    if (isSame) {
      return true;
    }
  }
  const path = ancestorsOf(targetOf(node, lynxEvent));
  return path.slice(0, path.indexOf(node)).some((closer) => (closer.events.get(event)?.heard.length ?? 0) > 0);
}

/**
 * The element a Lynx event happened on, which may be a child that does not listen itself. One Lynx
 * names that is not inside `node`, or not known, leaves `node` as the target.
 */
function targetOf(node: NativeNode, lynxEvent: ElementEvent): NativeNode {
  const named = nodeWithId(numberOf(lynxEvent));
  // A press on what a style added is one on its element.
  const target = named?.isGenerated === true ? named.parentNode! : named;
  return target !== undefined && ancestorsOf(target).includes(node) ? target : node;
}

/** The person types in this field, or no more: `:focus` on it, and `:focus-within` on all it stands in. */
function showFocus(field: NativeNode, has: boolean): void {
  setActiveElement(has ? field : null);
  for (const node of ancestorsOf(field)) {
    if (!node.isPage) {
      node.typing = has ? (node === field ? 'here' : 'within') : undefined;
      node.applyClasses();
    }
  }
}

// ---- Telling the handlers ------------------------------------------------------------------------

/**
 * Hand `lynxEvent` to the handlers as a web-shaped event: those of `node`, then, for a bubbling
 * event, each ancestor's that listens, until a handler stops it. A disabled element's handlers
 * do not run, and neither do its ancestors': a press on a disabled control is no press at all.
 */
function deliver(node: NativeNode, type: string, source: NativeEventSource, lynxEvent: ElementEvent, isHeld: boolean): void {
  const bubbles = source.bubbles === true;
  const target = bubbles && !isHeld ? targetOf(node, lynxEvent) : node;
  const event = Object.assign(new NativeEvent(type, lynxEvent, target, { bubbles }), source.more);

  // From the target up. The elements below this one do not listen (Lynx would have stopped the
  // event at them), but a disabled one among them still stops it.
  const path = ancestorsOf(target);
  const pressedOff = travel(event, path, bubbles ? path : [node]);
  if (type === 'click') {
    clickedTwice(target);
  }
  if (!event.defaultPrevented && !pressedOff) {
    actOn(type, node, path);
  }
}

/** Send an event of the web's own, which Lynx knows nothing of: `change`, `submit`. False when it was prevented. */
export function fire(node: NativeNode, type: string, bubbles: boolean, more: Readonly<Record<string, unknown>> = {}): boolean {
  const event = Object.assign(new NativeEvent(type, {}, node, { bubbles }), more);
  const path = ancestorsOf(node);
  travel(event, path, bubbles ? path : [node]);
  return !event.defaultPrevented;
}

/** Send an event that code has made itself: `element.dispatchEvent(new CustomEvent('added'))`. False when it was prevented. */
export function dispatch(node: NativeNode, event: Event): boolean {
  if (event.eventPhase !== 0) {
    throw new Error('auwla: the event is already being dispatched.');
  }
  event.target = node as unknown as Event['target'];
  const path = ancestorsOf(node);
  const pressedOff = travel(event, path, event.bubbles ? path : [node]);
  event.finish();
  // Of what a browser does by itself, it does this for a click alone.
  if (event.type === 'click' && !event.defaultPrevented && !pressedOff) {
    actOn('click', node, path);
  }
  return !event.defaultPrevented;
}

/** Whether something around `node` listens for `event` on the way down to it: an element, `document` or the window. */
function isHeardOnTheWay(node: NativeNode, event: string): boolean {
  return windowEvents.isFirstToHear(event) || pageDocument.isFirstToHear(event)
    || ancestorsOf(node).some(({ events }) => (events.get(event)?.capturing?.size ?? 0) > 0);
}

/**
 * Take `event` along `route`, and through the window and `document` around it, to every handler for it. Gives whether
 * something disabled stopped it.
 */
function travel(event: NativeEvent | Event, path: NativeNode[], route: readonly NativeNode[]): boolean {
  const { type } = event;
  let stoppedByDisabled = false;
  event.path = path;
  let off: boolean | undefined;
  const isOff = () => (off ??= path.some((one) => one.disabled && one.localName !== 'fieldset'));
  const goesOutside = isHeardOutside(type);

  // On the way down first, for the few that listen there.
  if (goesOutside && !isOff()) {
    pageDocument.passDown(event);
  }
  for (let at = path.length - 1; at >= 0 && !event.propagationStopped; at--) {
    const node = path[at]!;
    const capturing = node.events.get(type)?.capturing;
    if (capturing !== undefined && capturing.size > 0 && !isOff()) {
      event.reach(node, at === 0 ? AT_TARGET : CAPTURING_PHASE);
      runAll(node, capturing, event);
    }
  }

  for (const node of event.propagationStopped ? [] : route) {
    if (node.disabled && node.localName !== 'fieldset') {
      stoppedByDisabled = true;
      break;
    }

    const listeners = node.events.get(type)?.listeners;
    if (listeners !== undefined) {
      event.reach(node, node === path[0] ? AT_TARGET : BUBBLING_PHASE);
      runAll(node, listeners, event);
    }

    if (event.propagationStopped) {
      break;
    }
  }

  if (goesOutside && event.bubbles && !stoppedByDisabled) {
    pageDocument.passUp(event);
  }
  if (event instanceof NativeEvent) {
    event.finish();
  }
  return stoppedByDisabled;
}

/** Run `listeners` of `node`, until one stops the event right there. */
function runAll(node: NativeNode, listeners: ReadonlySet<Listener>, event: NativeEvent | Event): void {
  for (const listener of [...listeners]) {
    listener.call(node, event);
    if (event.immediatePropagationStopped) {
      return;
    }
  }
}

/** When each element was last clicked. */
const lastClicks = new WeakMap<NativeNode, number>();

/** Two presses close together are a `dblclick` too, for whoever listens for one. */
function clickedTwice(target: NativeNode): void {
  const now = Date.now();
  if (now - (lastClicks.get(target) ?? 0) < DOUBLE_CLICK) {
    lastClicks.delete(target);
    fire(target, 'dblclick', true);
  } else {
    lastClicks.set(target, now);
  }
}

/**
 * Something listens on `document` or `window` for this. An element with a listener passes the event on itself
 * (`deliver`). One that nothing on the page wants comes to the page's own element.
 */
export function listenOnPage(page: NativeNode, type: string): void {
  const source = POINTER_EVENTS[type];
  if (source === undefined) {
    return;
  }
  const native = (lynxEvent: ElementEvent) => {
    if (isMouseEvent(lynxEvent) && (isMouseHeld() || source.isMouses?.(lynxEvent) === false)) {
      return;
    }
    // The desktop's Lynx tells the page of a press that an element has passed on too, by a mouse and by a tap.
    if (isHeardCloser(page, type, lynxEvent)) {
      return;
    }
    const runtime = page.childNodes.find((child) => child.runtime !== undefined)?.runtime;
    if (runtime === undefined) {
      return;
    }
    const tell = (heard: string, { more }: NativeEventSource) => {
      const target = targetOf(page, lynxEvent);
      const event = Object.assign(new NativeEvent(heard, lynxEvent, target, { bubbles: true }), more);
      event.path = ancestorsOf(target);
      pageDocument.passDown(event);
      pageDocument.passUp(event);
      event.finish();
    };
    runWithApplicationRuntime(runtime, () => {
      notePlace(type, lynxEvent);
      if (isLift(lynxEvent)) {
        tellLastMove(lynxEvent, tell);
      }
      if (!isLift(lynxEvent) || !isMove(type)) {
        tell(type, source);
      }
      commit();
    });
    flushPage();
  };
  for (const { name } of heardFor(type, source)) {
    listen(page.element!, name, native);
  }
}
