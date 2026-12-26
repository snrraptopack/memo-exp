/**
 * The kind of native element behind each tag (`native-kind.ts`).
 *
 * The native build lowercases each built-in tag (`@auwla/universal/native`): `<View>` reaches the
 * runtime as `view`, `<TextInput>` as `textinput`. The native tree (`native-tree.ts`) asks this
 * file for the tag's kind, creates its Lynx element, and lets the kind give meaning to the
 * attributes and events it owns. Classes, scope attributes and `disabled` are the tree's own:
 * every kind gets them.
 *
 * The kinds that are only a box or some words are here. An element with more to it has a folder in `elements/`, with
 * its kind and all it does beside that.
 */
import { details } from '../../elements/details/details';
import { dialog } from '../../elements/dialog/dialog';
import { htmlDialog } from '../../elements/dialog/modal';
import { button, fieldset, input, select, textarea } from '../../elements/form/controls';
import { textFields } from '../../elements/form/text-field';
import { htmlImage, image } from '../../elements/image/image';
import { drawing, DRAWING_TAG } from '../../elements/svg/drawing';
import { audio, video } from '../../elements/video/video';
import { webView } from '../../elements/webview/webview';
import { BREAK_TAG, HTML_TAGS } from '../../src/shared/html-tags';
import { DIALOG_TAG, htmlBox, SHOWN_EVENTS, type NativeKind } from './native-kind';
import { scrollingOf } from './scrolling';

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
 * `<ScrollView>`: Lynx's `<scroll-view>`, up and down, or sideways when `horizontal`. Give it a height
 * in its class.
 *
 * Each move arrives as Lynx's `scroll`, whose `detail` holds the position. It is kept before the handlers run
 * (`scrolling.ts`), so `onScroll` reads it from
 * `event.currentTarget.scrollTop`, as on the web. Like the web's, the event does not bubble.
 */
const scrollView: NativeKind = {
  create(pageId) {
    const element = __CreateScrollView(pageId);
    __SetAttribute(element, 'scroll-orientation', 'vertical');
    return element;
  },
  made(node) {
    scrollingOf(node).follow();
  },
  events: {
    ...SHOWN_EVENTS,
    scroll: { native: 'scroll' },
    scrollend: { native: 'scrollend' },
    // Never Lynx's: one made of `pages` says itself which it has settled on (`paged-view.ts`).
    pagechange: { native: 'auwla-pagechange', argument: (_element, event) => (event.detail as { readonly page: number }).page },
  },
  applyAttribute(element, name, value) {
    if (name === 'horizontal') {
      __SetAttribute(element, 'scroll-orientation', value === null ? 'vertical' : 'horizontal');
    }
  },
};

/** `<br>`: the next line, among words. */
const lineBreak: NativeKind = {
  create: () => __CreateRawText('\n'),
  events: {},
};

const KINDS: Record<string, NativeKind> = {
  view,
  text,
  textinput: textFields.input,
  textArea: textFields.textarea,
  scrollview: scrollView,
  image,
  [DRAWING_TAG]: drawing,
  [DIALOG_TAG]: dialog,
  video,
  webview: webView,
  // The HTML tags that are more than a box. An app that writes no HTML does without their code.
  ...(__AUWLA_HTML__ ? { [BREAK_TAG]: lineBreak, img: htmlImage, audio, input, textarea, select, button, fieldset, details, dialog: htmlDialog } : {}),
};

/** Have `kind` be behind `tag`, for an element whose code comes only to an app that has one: `<canvas>`. */
export function addKind(tag: string, kind: NativeKind): void {
  KINDS[tag] = kind;
}

/**
 * Tags that are never shown: a `<head>` block's tags. The runtime's head store reads them from
 * the tree, and the page shows the title as the window's title and the menus in its menu bar
 * (`head.ts`). The last four are what code puts in `document.head` itself (`window/document-elements.ts`).
 */
export const HEAD_TAGS: ReadonlySet<string> = new Set(['title', 'meta', 'link', 'menu', 'menuitem', 'head', 'style', 'script', 'base']);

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
