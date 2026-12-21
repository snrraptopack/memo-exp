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

/** One of Auwla's events (the compiler's name, `press`) and the Lynx event behind it. */
export interface NativeEventSource {
  /** The Lynx event: `tap`, `input`, `confirm`. */
  readonly native: string;
  /** What the author's handler receives, read from the Lynx event. Nothing when absent. */
  argument?(element: ElementRef, event: ElementEvent): unknown;
  /** What the element does once the handlers have run and the page has been flushed. */
  after?(element: ElementRef): void;
}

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
  /** Show `value`, written by the compiled code as the element's `value` property. */
  applyValue?(element: ElementRef, value: string): void;
}

/** `<View>`: a container. */
const view: NativeKind = {
  create(pageId) {
    return __CreateView(pageId);
  },
  events: {},
};

/** `<Text>`: a label. Its text is a raw text child (`native-tree.ts`), which updates in place. */
const text: NativeKind = {
  create(pageId) {
    return __CreateText(pageId);
  },
  events: {},
};

/** `<Pressable onPress>`: a view that reports a tap as `press`. */
const pressable: NativeKind = {
  create(pageId) {
    return __CreateView(pageId);
  },
  events: {
    press: { native: 'tap' },
  },
};

/**
 * `<TextInput>`: Lynx's `<input>`. It has no `value` attribute; its text is set with the
 * `setValue` method and each edit arrives as an `input` event whose `detail.value` is the text.
 * Enter arrives as `confirm`.
 *
 * The text the input shows is remembered per element, so writing back the value the user just
 * typed (the usual `value={draft}` with `onChangeText={(text) => draft = text}`) calls nothing,
 * and only a different value, such as clearing it after a submit, calls `setValue`.
 *
 * https://lynxjs.org/next/api/elements/built-in/input
 */
const shownText = new WeakMap<ElementRef, string>();

const textInput: NativeKind = {
  create(pageId) {
    const element = __CreateElement('input', pageId);
    shownText.set(element, '');
    return element;
  },
  events: {
    changetext: {
      native: 'input',
      argument(element, event) {
        const typed = typedValue(event);
        shownText.set(element, typed);
        return typed;
      },
    },
    submit: {
      native: 'confirm',
      // A browser keeps the focus in a text field when Enter submits it. Lynx's input lets it go
      // on confirm, so it takes the focus back once the app has handled the submit, after any
      // `setValue` the handler caused.
      after(element) {
        __InvokeUIMethod(element, 'focus', {}, () => {});
      },
    },
  },
  applyAttribute(element, name, value) {
    if (name === 'placeholder') {
      __SetAttribute(element, 'placeholder', value ?? '');
    } else if (name === 'disabled') {
      __SetAttribute(element, 'disabled', value !== null);
    }
  },
  applyValue(element, value) {
    if (shownText.get(element) === value) {
      return;
    }

    shownText.set(element, value);
    __InvokeUIMethod(element, 'setValue', { value }, () => {});
  },
};

/** `<ScrollView>`: Lynx's vertical `<scroll-view>`. Give it a height in its class. */
const scrollView: NativeKind = {
  create(pageId) {
    const element = __CreateScrollView(pageId);
    __SetAttribute(element, 'scroll-orientation', 'vertical');
    return element;
  },
  events: {},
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
 * Lynx reports a decoded picture as `load` (its width and height) and a failed one as `error`.
 * The smoke checks listen for them; the author's API has no handler for them yet.
 *
 * https://lynxjs.org/api/elements/built-in/image
 */
const image: NativeKind = {
  create(pageId) {
    return __CreateImage(pageId);
  },
  events: {
    load: {
      native: 'load',
      argument(_element, event) {
        return event.detail;
      },
    },
    error: {
      native: 'error',
      argument(_element, event) {
        return event.detail;
      },
    },
  },
  applyAttribute(element, name, value) {
    if (name === 'src') {
      __SetAttribute(element, 'src', value ?? '');
    } else if (name === 'fit') {
      __SetAttribute(element, 'mode', FIT_MODES[value ?? 'fill'] ?? 'scaleToFill');
    } else if (name === 'alt') {
      const label = value ?? '';
      __SetAttribute(element, 'accessibility-element', label !== '');
      __SetAttribute(element, 'accessibility-label', label);
    }
  },
};

const KINDS: Readonly<Record<string, NativeKind>> = {
  view,
  text,
  pressable,
  textinput: textInput,
  scrollview: scrollView,
  image,
};

/**
 * Tags that are never shown: a `<head>` block's tags. The runtime's head store reads them from
 * the tree, and the page shows the title as the window's title and the menus in its menu bar
 * (`head.ts`).
 */
export const HEAD_TAGS: ReadonlySet<string> = new Set(['title', 'meta', 'link', 'menu', 'menuitem']);

/** The kind for `tag`. Shared markup only has built-ins, so anything else is a mistake. */
export function nativeKind(tag: string): NativeKind {
  const kind = KINDS[tag];
  if (kind === undefined) {
    throw new Error(
      `auwla: <${tag}> has no native element. Shared markup uses the built-in components `
        + '(View, Text, Pressable, TextInput, ScrollView); keep web-only elements out of it.',
    );
  }

  return kind;
}

/** The text the input shows, as far as this file knows: for checks. */
export function inputText(element: ElementRef): string | undefined {
  return shownText.get(element);
}
