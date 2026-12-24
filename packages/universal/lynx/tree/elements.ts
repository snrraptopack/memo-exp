/**
 * The native element behind each universal built-in, and what it does with attributes and events.
 *
 * The native build lowercases each built-in tag (`@auwla/universal/native`): `<View>` reaches the
 * runtime as `view`, `<TextInput>` as `textinput`. The native tree (`native-tree.ts`) asks this
 * file for the tag's kind, creates its Lynx element, and lets the kind give meaning to the
 * attributes and events it owns. Classes, scope attributes and `disabled` are the tree's own:
 * every kind gets them.
 *
 * Lynx element API: https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { keepTouches } from '../../elements/dialog/layer';
import { mediaAddress } from './media-address';
import { BREAK_TAG, HTML_TAGS } from '../../src/shared/html-tags';
import { DRAWING_TAG, drawingSize } from '../../elements/svg/drawing';
import { afterAnyFlush, afterFlush } from './flush';
import { listen } from './listeners';

/** What Lynx says of the device it runs on, on every thread. */
declare const SystemInfo: { readonly platform: string };

/** One of Auwla's events (the compiler's name, `click`) and the Lynx event behind it. */
export interface NativeEventSource {
  /** The Lynx event: `tap`, `touchstart`, `input`, `confirm`. */
  readonly native: string;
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
  isEcho?(element: ElementRef, event: ElementEvent): boolean;
  /** What the element does once the handlers have run and the page has been flushed. */
  after?(element: ElementRef): void;
}

/**
 * The web's pointer events, by the Lynx events behind them. Lynx reports a finger (and on the
 * desktop, the mouse) as touches, and a press as a `tap`, which is the web's `click`.
 *
 * https://lynxjs.org/api/elements/built-in/view (Events)
 */
export const POINTER_EVENTS: Readonly<Record<string, NativeEventSource>> = {
  click: { native: 'tap', bubbles: true },
  pointerdown: { native: 'touchstart', bubbles: true },
  pointermove: { native: 'touchmove', bubbles: true },
  pointerup: { native: 'touchend', bubbles: true },
  pointercancel: { native: 'touchcancel', bubbles: true },
  // A finger held down. A phone's browser calls it by the mouse's name for the same wish.
  contextmenu: { native: 'longpress', bubbles: true },
};

/** The ends of what an element's CSS plays, and of what `animate()` does. */
const MOTION_EVENTS: Readonly<Record<string, NativeEventSource>> = {
  animationend: { native: 'animationend' },
  transitionend: { native: 'transitionend' },
};

const SHOWN_EVENTS = { ...POINTER_EVENTS, ...MOTION_EVENTS };

/** An input event's `detail.value`: the text the input shows after the edit. */
function typedValue(event: ElementEvent): string {
  const detail = event.detail as { readonly value?: unknown } | undefined;
  return String(detail?.value ?? '');
}

export interface NativeKind {
  /** Make the Lynx element on the page with this unique id. */
  create(pageId: number): ElementRef;
  /** The events this element sends, by the name the compiler gives the author's prop. */
  readonly events: Readonly<Record<string, NativeEventSource>>;
  /** Apply an attribute this element gives meaning to. `null` removes it. */
  applyAttribute?(element: ElementRef, name: string, value: string | null): void;
  /** The CSS some attributes of this element stand for, which goes before its own `style`. */
  attributeStyle?(attribute: (name: string) => string | null): string;
  /** Show `value`, written by the compiled code as the element's `value` property. */
  applyValue?(owner: ElementOwner, value: string): void;
}

/** What has a Lynx element, and may have another in its place later: a node of the tree. */
export interface ElementOwner {
  readonly element?: ElementRef;
}

/** `<View>`: a container, and with `onClick`, something to press. */
const view: NativeKind = {
  create(pageId) {
    return __CreateView(pageId);
  },
  events: SHOWN_EVENTS,
};

/**
 * `<Text>`: words. They are a raw text child (`native-tree.ts`), which updates in place. A `<Text>`
 * inside another is part of its line, for words that look different. `maxLines` cuts it with an
 * ellipsis.
 */
const text: NativeKind = {
  create(pageId) {
    return __CreateText(pageId);
  },
  events: SHOWN_EVENTS,
  applyAttribute(element, name, value) {
    if (name === 'maxlines') {
      __SetAttribute(element, 'text-maxline', value ?? '-1');
    }
  },
};

/**
 * `<TextInput>` and `<TextArea>`: Lynx's `<input>` and `<textarea>`. Neither has a `value`
 * attribute: the text is set with the `setValue` method, and each edit arrives as an `input` event
 * whose `detail.value` is the text. Enter arrives as `confirm`.
 *
 * The text the input shows is remembered per element, so writing back the value the user just
 * typed (the usual `value={draft}` with `onChangeText={(text) => draft = text}`) calls nothing,
 * and only a different value, such as clearing it after a submit, calls `setValue`. Lynx reports
 * that as an `input` too, which a browser does not: one that brings the text already known is no
 * edit, and reaches no handler.
 *
 * https://lynxjs.org/next/api/elements/built-in/input
 */
const shownText = new WeakMap<ElementRef, string>();

/** Who wants to know of each new text in a field (`text-frame.ts`). */
const textFollowers = new WeakMap<ElementRef, (text: string) => void>();

/** Have `follow` told of the text in a field, whenever the person or the app changes it. */
export function followText(element: ElementRef, follow: (text: string) => void): void {
  textFollowers.set(element, follow);
}

function noteText(element: ElementRef, text: string): void {
  shownText.set(element, text);
  textFollowers.get(element)?.(text);
}

function textField(tag: 'input' | 'textarea'): NativeKind {
  // A browser keeps the focus in a text field when Enter submits it. Lynx's `<input>` on Android
  // does too with `confirm-enter`, and the keyboard stays open. The desktop's has no such
  // attribute, and a `<textarea>` with it would no longer take a new line from a real keyboard.
  const keepsFocus = () => tag === 'input' && SystemInfo.platform === 'Android';

  return {
    create(pageId) {
      const element = __CreateElement(tag, pageId);
      if (keepsFocus()) {
        __SetAttribute(element, 'confirm-enter', true);
      }
      shownText.set(element, '');
      return element;
    },
    events: {
      changetext: {
        native: 'input',
        isEcho: (element, event) => typedValue(event) === shownText.get(element),
        argument(element, event) {
          const typed = typedValue(event);
          noteText(element, typed);
          return typed;
        },
      },
      submit: {
        native: 'confirm',
        // Where the field lets the focus go on Enter, it takes it back once the app has handled the
        // submit, after any `setValue` the handler caused.
        after(element) {
          if (!keepsFocus()) {
            __InvokeUIMethod(element, 'focus', {}, () => {});
          }
        },
      },
      focus: { native: 'focus' },
      blur: { native: 'blur' },
    },
    applyAttribute(element, name, value) {
      const attribute = FIELD_ATTRIBUTES[name];
      if (attribute !== undefined) {
        __SetAttribute(element, attribute.native, attribute.read(value));
      }
    },
    applyValue: setInputText,
  };
}

/** The most text a field without `maxLength` takes, in Lynx's terms. */
const NO_LIMIT = 2 ** 31 - 1;

/** The web's field types that Lynx names otherwise, or has no keyboard of their own for. */
const FIELD_TYPES: Readonly<Record<string, string>> = {
  // A browser's `number` takes fractions; Lynx's own `number` takes whole ones only.
  number: 'digit',
  search: 'text',
};

/** The web's attributes of a text field, each with Lynx's name for it and its value there. */
const FIELD_ATTRIBUTES: Readonly<Record<string, { readonly native: string; read(value: string | null): unknown }>> = {
  placeholder: { native: 'placeholder', read: (value) => value ?? '' },
  disabled: { native: 'disabled', read: (value) => value !== null },
  readonly: { native: 'readonly', read: (value) => value !== null },
  maxlength: { native: 'maxlength', read: (value) => (value === null ? NO_LIMIT : Number(value)) },
  // Which keyboard opens, and whether what is typed is hidden.
  type: { native: 'type', read: (value) => FIELD_TYPES[value ?? 'text'] ?? value },
  // What the keyboard's Enter key says.
  enterkeyhint: { native: 'confirm-type', read: (value) => value ?? 'done' },
};

/**
 * `<ScrollView>`: Lynx's `<scroll-view>`, up and down, or sideways when `horizontal`. Give it a height
 * in its class.
 *
 * Each move arrives as Lynx's `scroll`, whose `detail` holds the position. The native tree keeps
 * it on the node before the handlers run (`NativeNode.scrollTop`), so `onScroll` reads it from
 * `event.currentTarget.scrollTop`, as on the web. Like the web's, the event does not bubble.
 */
const scrollView: NativeKind = {
  create(pageId) {
    const element = __CreateScrollView(pageId);
    __SetAttribute(element, 'scroll-orientation', 'vertical');
    return element;
  },
  events: {
    ...SHOWN_EVENTS,
    scroll: { native: 'scroll' },
    scrollend: { native: 'scrollend' },
    // Never Lynx's: one made of `pages` says itself which it has settled on (`pages.ts`).
    pagechange: { native: 'auwla-pagechange', argument: (_element, event) => (event.detail as { readonly page: number }).page },
  },
  applyAttribute(element, name, value) {
    if (name === 'horizontal') {
      __SetAttribute(element, 'scroll-orientation', value === null ? 'vertical' : 'horizontal');
    }
  },
};

/** How `<Image fit>` fills its box, as Lynx's image `mode`. */
const FIT_MODES: Readonly<Record<string, string>> = {
  // Stretched to the box, the default on both the web and Lynx.
  fill: 'scaleToFill',
  // All of the picture, letterboxed.
  contain: 'aspectFit',
  // The box filled, the rest cropped.
  cover: 'aspectFill',
};

/**
 * `<Image>`: Lynx's `<image>`. `src` is its picture, `fit` its `mode`, and `alt` what a screen
 * reader says (an empty `alt` marks a decoration, which a screen reader skips). Give it a size in
 * its class: an image has none of its own until the picture loads.
 *
 * Lynx reports a decoded picture as `load` and a failed one as `error`, which reach `onLoad` and
 * `onError`. Neither bubbles, as on the web. Lynx's own event, with the picture's width and
 * height in its `detail`, is the handler's `event.nativeEvent`.
 *
 * https://lynxjs.org/api/elements/built-in/image
 */
const image: NativeKind = {
  create(pageId) {
    return __CreateImage(pageId);
  },
  events: {
    ...SHOWN_EVENTS,
    load: { native: 'load' },
    error: { native: 'error' },
  },
  applyAttribute(element, name, value) {
    if (name === 'src') {
      __SetAttribute(element, 'src', mediaAddress(value));
    } else if (name === 'fit') {
      __SetAttribute(element, 'mode', FIT_MODES[value ?? 'fill'] ?? 'scaleToFill');
    } else if (name === 'alt') {
      const label = value ?? '';
      __SetAttribute(element, 'accessibility-element', label !== '');
      __SetAttribute(element, 'accessibility-label', label);
    }
  },
};

/**
 * `<svg>`: Lynx's `<svg>`, which draws the shapes written in it (`drawing.ts`). It is pressed as a
 * whole: the shapes are no elements here, so they take no events.
 */
const drawing: NativeKind = {
  create(pageId) {
    return __CreateElement('svg', pageId);
  },
  events: SHOWN_EVENTS,
  attributeStyle: drawingSize,
};

/**
 * `<Video>`: Lynx's `<video>`, on Android. It has no buttons of its own: the app has them, and drives it
 * through a `ref` (`playback.ts`). The desktop's Lynx has none, so there it is an empty view.
 */
const video: NativeKind = {
  create(pageId) {
    return __CreateElement('video', pageId);
  },
  events: {
    ...SHOWN_EVENTS,
    play: { native: 'playing' },
    pause: { native: 'paused' },
    ended: { native: 'ended' },
    timeupdate: { native: 'timeupdate' },
    error: { native: 'error' },
  },
  applyAttribute(element, name, value) {
    if (name === 'src') {
      __SetAttribute(element, 'src', mediaAddress(value));
    } else if (name === 'loop' || name === 'muted') {
      __SetAttribute(element, name, isOn(value));
    } else if (name === 'fit') {
      __SetAttribute(element, 'object-fit', value ?? 'contain');
    }
  },
};

/** Whether an attribute that is there or not is there. */
export function isOn(value: string | null): boolean {
  return value !== null && value !== 'false';
}

/** `<WebView>`: a web page inside the app, in the phone's own browser. */
const webView: NativeKind = {
  create(pageId) {
    // The desktop knows it by its older name.
    return __CreateElement(SystemInfo.platform === 'Android' ? 'webview' : 'x-webview', pageId);
  },
  events: {
    load: { native: 'load' },
    error: { native: 'error' },
  },
  applyAttribute(element, name, value) {
    if (name === 'src' || name === 'html') {
      __SetAttribute(element, name, value ?? '');
    }
  },
};

/** The tag of `<Dialog>`. */
export const DIALOG_TAG = 'diaLog';

/**
 * `<Dialog>`: a view over the whole page, wherever it is written, for as long as it is there. Its class
 * is that whole layer: how it shades the page, and where it puts what is in it.
 *
 * It stands on the page itself (`position: fixed`), and not in Lynx's `<overlay>`. That is a window of
 * its own on Android, as big as the phone's screen, which knows nothing of the space the app's window
 * keeps clear of the keyboard and the bars; and the desktop's Lynx has none.
 *
 * `onClose` runs when the person presses beside what is in it, and for the phone's back button
 * (`NativeNode.closeDialog`).
 */
const dialog: NativeKind = {
  create(pageId) {
    const element = __CreateView(pageId);
    keepTouches(element);
    return element;
  },
  events: {
    ...SHOWN_EVENTS,
    // Never Lynx's: the native tree runs these handlers itself.
    close: { native: 'auwla-close' },
  },
  attributeStyle: () => 'position: fixed; top: 0px; right: 0px; bottom: 0px; left: 0px; z-index: 1000; ',
};

/** The events of an HTML element that Lynx has. It takes any other too, and then never sends it. */
const HTML_EVENTS = {
  ...SHOWN_EVENTS,
  scroll: { native: 'scroll' },
  scrollend: { native: 'scrollend' },
} satisfies Readonly<Record<string, NativeEventSource>>;

/** An HTML element that holds others, or words: a box to begin with (`flow.ts`). */
const htmlBox: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  events: HTML_EVENTS,
};

/** `<audio>`: nothing to see. Its player comes when it is played (`sound.ts`). A native one has no buttons of its own. */
const silent: NativeKind = {
  create: (pageId) => __CreateView(pageId),
  events: {},
};

/** `<br>`: the next line, among words. */
const lineBreak: NativeKind = {
  create: () => __CreateRawText('\n'),
  events: {},
};

/** `<img>`: as `<Image>`, as big as the picture where the CSS gives it no size. */
const htmlImage: NativeKind = {
  ...image,
  create(pageId) {
    const element = image.create(pageId);
    __SetAttribute(element, 'auto-size', true);
    return element;
  },
  events: { ...image.events, ...HTML_EVENTS },
};

/** The part of a field's text that is selected, or twice the place of the cursor. */
export interface TextSelection {
  readonly start: number;
  readonly end: number;
}

/** What is selected in each HTML field, as Lynx last said. */
const selections = new WeakMap<ElementRef, TextSelection>();

/** What is selected in `element`: until Lynx has said, the cursor is after the text, as in a browser. */
export function textSelection(element: ElementRef): TextSelection {
  const { length } = shownText.get(element) ?? '';
  const { start, end } = selections.get(element) ?? { start: length, end: length };
  // The app may have given it a shorter text since.
  return { start: Math.min(start, length), end: Math.min(end, length) };
}

/** Keep what is selected, for the app to read at once: Lynx gives it only in an answer that comes later. */
export function keepTextSelection(element: ElementRef, selection: TextSelection): void {
  selections.set(element, selection);
}

/** An HTML field for text: the same Lynx fields, with the events the web has for them. */
function htmlTextField(tag: 'input' | 'textarea'): NativeKind {
  const field = textField(tag);
  return {
    ...field,
    create(pageId) {
      const element = field.create(pageId);
      listen(element, 'selection', (event) => {
        const { selectionStart: start, selectionEnd: end } = (event.detail ?? {}) as { readonly selectionStart?: number; readonly selectionEnd?: number };
        // Less than 0 in a field that has no cursor.
        if (start !== undefined && end !== undefined && start >= 0 && end >= 0) {
          keepTextSelection(element, { start, end });
        }
      });
      return element;
    },
    events: {
      ...HTML_EVENTS,
      input: {
        native: 'input',
        bubbles: true,
        isEcho: (element, event) => typedValue(event) === shownText.get(element),
        before: (element, event) => {
          noteText(element, typedValue(event));
        },
      },
      // The one key a phone's keyboard says it was: a browser's `keydown` comes for all of them.
      keydown: { native: 'confirm', bubbles: true, more: { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false } },
      focus: { native: 'focus' },
      blur: { native: 'blur' },
    },
  };
}

/** The fields for text an HTML form has. Its other controls are boxes (`fields.ts`). */
export const htmlTextFields = { input: htmlTextField('input'), textarea: htmlTextField('textarea') };
export { htmlBox };

const KINDS: Readonly<Record<string, NativeKind>> = {
  view,
  text,
  textinput: textField('input'),
  textArea: textField('textarea'),
  scrollview: scrollView,
  image,
  [DRAWING_TAG]: drawing,
  [DIALOG_TAG]: dialog,
  video,
  webview: webView,
  [BREAK_TAG]: lineBreak,
  img: htmlImage,
  audio: silent,
  input: htmlTextFields.input,
  textarea: htmlTextFields.textarea,
};

/**
 * Tags that are never shown: a `<head>` block's tags. The runtime's head store reads them from
 * the tree, and the page shows the title as the window's title and the menus in its menu bar
 * (`head.ts`).
 */
export const HEAD_TAGS: ReadonlySet<string> = new Set(['title', 'meta', 'link', 'menu', 'menuitem']);

/** The kind for `tag`. Shared markup only has built-ins, so anything else is a mistake. */
export function nativeKind(tag: string): NativeKind {
  const kind = KINDS[tag] ?? (HTML_TAGS.has(tag) ? htmlBox : undefined);
  if (kind === undefined) {
    throw new Error(
      `auwla: <${tag}> has no native element. There are the usual HTML tags for boxes, words, lists, forms and pictures, <svg>, `
        + 'and the built-in components (View, Text, TextInput, TextArea, ScrollView, Image, Dialog, Video, WebView).',
    );
  }

  return kind;
}

/** The text the input shows, as far as this file knows. */
export function inputText(element: ElementRef): string | undefined {
  return shownText.get(element);
}

/** Show `value` in a text field. */
export function setInputText(owner: ElementOwner, value: string): void {
  const element = owner.element!;
  if (shownText.get(element) === value) {
    return;
  }

  noteText(element, value);
  if (!untold.has(element)) {
    untold.add(element);
    // Lynx answers with an `input` event, perhaps before the call returns (`flush.ts`).
    afterFlush(() => tellText(owner, element));
  }
}

/** The fields whose text Lynx is still to be told. */
const untold = new WeakSet<ElementRef>();

/**
 * Tell Lynx the text of a field, as it is by now. Lynx refuses it for a field that has never been on the page ("node not
 * found"), as those of a form are while the data around it loads. Then the text waits for the flush that brings the
 * field, or for ever if none does. That must not keep the field in memory, so its node is held weakly: Lynx's engine takes
 * no `WeakRef` of an element itself.
 */
function tellText(owner: ElementOwner, element: ElementRef): void {
  untold.delete(element);
  if (owner.element !== element) {
    // It has another now, which has been given its text itself.
    return;
  }
  __InvokeUIMethod(element, 'setValue', { value: shownText.get(element) ?? '' }, ({ code }) => {
    if (code !== 0 && !untold.has(element)) {
      untold.add(element);
      const held = typeof WeakRef === 'function' ? new WeakRef(owner) : { deref: () => owner };
      afterAnyFlush(() => {
        const field = held.deref();
        if (field?.element !== undefined) {
          tellText(field, field.element);
        }
      });
    }
  });
}
