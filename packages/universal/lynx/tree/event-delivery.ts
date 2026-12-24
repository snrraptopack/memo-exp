/**
 * How an event of Lynx's reaches the app's handlers.
 *
 * The compiler's event sites (`click`, `pointerdown`, `changetext`) listen through `addEventListener`, as on a DOM
 * element. The element's kind names the Lynx event behind each (`native-kind.ts`). A pointer event reaches the handlers as
 * a web-shaped event (`native-events.ts`) and bubbles: from the element Lynx reports, up through its ancestors,
 * until a handler calls `stopPropagation()`. Lynx's own bubbling is caught at the first element
 * listening, so each handler runs once, in the web's order.
 *
 * What a browser then does itself, such as following a link, is in `default-actions.ts`.
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { commit, runWithApplicationRuntime } from '@auwla/runtime/client';
import { HTML_TAGS } from '../../src/shared/html-tags';
import { passOutside, setActiveElement } from '../web-platform/device';
import { afterDrawing, isSentWhileDrawing } from './after-drawing';
import { ancestorsOf } from './ancestors';
import { actOn, PRESSED_TAGS } from './default-actions';
import { dropEntry, withEntry } from './entries';
import { afterFlush, flushPage, isFlushing } from './flush';
import { listen, unlisten } from './listeners';
import { NativeEvent } from './native-events';
import { DIALOG_TAG, POINTER_EVENTS, type NativeEventSource } from './native-kind';
import type { NativeNode } from './native-tree';
import { nodeWithId } from './node-ids';
import { releaseCapture } from './pointer-capture';
import { scrollingOf } from './scrolling';
import { noteEvent } from './touch-notes';

export type Listener = (this: NativeNode, argument?: unknown) => void;

/** A native element's listeners for one of Auwla's events, and the Lynx listener behind them. */
export interface EventBinding {
  readonly listeners: Set<Listener>;
  readonly native: (event: ElementEvent) => void;
  /** Empty for an event that Lynx never sends, which the page sends itself. */
  readonly nativeName: string;
  /** The options the Lynx listener was added with, which removing it must repeat. */
  readonly options: { readonly bind_type?: number };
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

export function addListener(node: NativeNode, event: string, listener: Listener): void {
  let binding = node.events.get(event);
  if (binding === undefined && (node.isLogicalElement || (HTML_TAGS.has(node.localName) && node.kind?.events[event] === undefined))) {
    // One the page sends itself (`change`, `submit`, a menu's `select`), or one a phone never does (`mouseenter`, `drop`).
    binding = { listeners: new Set(), native: () => {}, nativeName: '', options: {} };
    node.events = withEntry(node.events, event, binding);
  }
  binding ??= bind(node, event);
  binding.listeners.add(listener);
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
  // A link's and a scroll view's own stays for the element itself.
  const elementsOwn = (PRESSED_TAGS.has(node.localName) && event === 'click') || (node.localName === 'scrollview' && event === 'scroll')
    || node.flow?.scrolls !== undefined || node.field?.sort === 'text' || node.events.has('dblclick');
  if (binding.listeners.size === 0 && !elementsOwn && binding.nativeName !== '') {
    unbind(node, event, binding);
  }
}

/** Take the Lynx listener of a binding away, also from what the node takes up again as it comes back to the page. */
export function unbind(node: NativeNode, event: string, { native, nativeName }: EventBinding): void {
  node.away = node.away?.map((one) => ({ ...one, all: one.all.filter(({ listener }) => listener !== native) }));
  unlisten(node.element!, nativeName, native);
  dropEntry(node.events, event);
}

/** Register the Lynx listener behind one of an element's events. */
export function bind(node: NativeNode, event: string): EventBinding {
  const source = node.kind?.events[event];
  if (node.element === undefined || source === undefined) {
    throw new Error(`auwla: <${node.localName}> sends no "${event}" event on a native host.`);
  }

  const listeners = new Set<Listener>();
  const tell = (lynxEvent: ElementEvent) => hear(node, event, source, listeners, lynxEvent);
  const native = (lynxEvent: ElementEvent) => {
    if (event === 'scroll' && !scrollingOf(node).keep(lynxEvent)) {
      return;
    }
    if (isSentWhileDrawing(event)) {
      afterDrawing(listeners, () => tell(lynxEvent));
    } else {
      tell(lynxEvent);
    }
  };

  // A bubbling event is caught here, so Lynx does not deliver it to an ancestor too: the
  // ancestors' handlers run from `deliver`, in order. For a tap that is not enough (`isHeardCloser`).
  const options = source.bubbles === true ? { bind_type: BUBBLE_CATCH } : {};
  listen(node.element, source.native, native, options);
  const binding = { listeners, native, nativeName: source.native, options };
  node.events = withEntry(node.events, event, binding);
  return binding;
}

// ---- Hearing -------------------------------------------------------------------------------------

/** For each event that bubbles: which elements were around the last one told of it, and when its handlers were done. */
const lastHeard = new Map<string, { readonly by: readonly NativeNode[]; readonly at: number }>();

/** Lynx goes on to the next element at once. Nobody touches twice within this many milliseconds. */
const SAME_EVENT = 40;

/** Lynx has told `node` of an event: run its handlers, and show what they changed. */
function hear(node: NativeNode, event: string, source: NativeEventSource, listeners: ReadonlySet<Listener>, lynxEvent: ElementEvent): void {
  if (isFlushing()) {
    afterFlush(() => hear(node, event, source, listeners, lynxEvent));
    return;
  }
  if (source.bubbles === true && isHeardCloser(node, event, lynxEvent)) {
    return;
  }
  // Input can still be queued for a view that has left the page.
  if (!node.isConnected || ancestorsOf(node).some(({ inert }) => inert) || source.isEcho?.(node.element!, lynxEvent) === true) {
    return;
  }

  if (event === 'scroll') {
    if (node.pull?.allow(node.scrollTop <= 0) === true) {
      flushPage();
    }
    if (listeners.size === 0) {
      return;
    }
  }

  const began = Date.now();
  // As they are now: a handler may take this element off the page.
  const ancestorsBefore = source.bubbles === true ? ancestorsOf(node).slice(1) : [];
  runWithApplicationRuntime(node.runtime!, () => {
    if (event === 'click' && node.localName === DIALOG_TAG && targetOf(node, lynxEvent) === node) {
      runOwnListeners(node, 'close', undefined);
    }
    source.before?.(node.element!, lynxEvent);
    if (event === 'focus' || event === 'blur') {
      node.field?.focused(event === 'focus');
      showFocus(node, event === 'focus');
    }
    if (source.argument !== undefined) {
      runOwnListeners(node, event, source.argument(node.element!, lynxEvent));
    } else {
      deliver(node, event, source, lynxEvent);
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
    lastHeard.set(event, { by: ancestorsBefore, at: Date.now() });
  }

  // Anything the element does after its handlers: a text input keeps the focus on submit.
  source.after?.(node.element!);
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
  if (last !== undefined && Date.now() - last.at < SAME_EVENT && last.by.includes(node)) {
    return true;
  }
  const path = ancestorsOf(targetOf(node, lynxEvent));
  return path.slice(0, path.indexOf(node)).some((closer) => {
    const nativeName = closer.events.get(event)?.nativeName;
    return nativeName !== undefined && nativeName !== '';
  });
}

/**
 * The element a Lynx event happened on, which may be a child that does not listen itself. One Lynx
 * names that is not inside `node`, or not known, leaves `node` as the target.
 */
function targetOf(node: NativeNode, lynxEvent: ElementEvent): NativeNode {
  const named = nodeWithId((lynxEvent.target as { uid?: unknown } | undefined)?.uid);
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

/** Run a node's own listeners for `event` with `argument`, unless it is disabled. */
export function runOwnListeners(node: NativeNode, event: string, argument: unknown): void {
  if (node.disabled) {
    return;
  }

  for (const listener of [...(node.events.get(event)?.listeners ?? [])]) {
    listener.call(node, argument);
  }
}

/**
 * Hand `lynxEvent` to the handlers as a web-shaped event: those of `node`, then, for a bubbling
 * event, each ancestor's that listens, until a handler stops it. A disabled element's handlers
 * do not run, and neither do its ancestors': a press on a disabled control is no press at all.
 */
function deliver(node: NativeNode, type: string, source: NativeEventSource, lynxEvent: ElementEvent): void {
  const bubbles = source.bubbles === true;
  const target = targetOf(node, lynxEvent);
  const event = Object.assign(new NativeEvent(type, lynxEvent, target, { bubbles }), source.more);

  // From the target up. The elements below this one do not listen (Lynx would have stopped the
  // event at them), but a disabled one among them still stops it.
  const path = ancestorsOf(target);
  const pressedOff = travel(event, path, bubbles ? path : [node]);
  if (bubbles && !pressedOff) {
    passOutside(event);
  }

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
  if (bubbles) {
    passOutside(event);
  }
  return !event.defaultPrevented;
}

/** Take `event` along `route`, to every handler for it. Gives whether something disabled stopped it. */
function travel(event: NativeEvent, path: NativeNode[], route: readonly NativeNode[]): boolean {
  const { type } = event;
  let stoppedByDisabled = false;
  event.path = path;

  for (const node of route) {
    if (node.disabled && node.localName !== 'fieldset') {
      stoppedByDisabled = true;
      break;
    }

    const listeners = node.events.get(type)?.listeners;
    if (listeners !== undefined) {
      event.reach(node);
      for (const listener of [...listeners]) {
        listener.call(node, event);
        if (event.immediatePropagationStopped) {
          break;
        }
      }
    }

    // A dialog is a layer of its own: a press in it is no press on what it happens to be written in.
    if (event.propagationStopped || (type === 'click' && node.localName === DIALOG_TAG)) {
      break;
    }
  }

  event.finish();
  return stoppedByDisabled;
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
  listen(page.element!, source.native, (lynxEvent: ElementEvent) => {
    const runtime = page.childNodes.find((child) => child.runtime !== undefined)?.runtime;
    if (runtime === undefined) {
      return;
    }
    runWithApplicationRuntime(runtime, () => {
      const target = targetOf(page, lynxEvent);
      const event = new NativeEvent(type, lynxEvent, target, { bubbles: true });
      event.path = ancestorsOf(target);
      passOutside(event);
      commit();
    });
    flushPage();
  }, {});
}
