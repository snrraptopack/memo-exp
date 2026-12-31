/**
 * The kind of native element behind each tag (`native-kind.ts`).
 *
 * The native tree (`native-tree.ts`) asks this file for a tag's kind, creates its Lynx element, and lets the kind give
 * meaning to the attributes and events it owns. Classes, scope attributes and `disabled` are the tree's own: every kind
 * gets them.
 *
 * Most HTML tags are a box or some words, and `flow.ts` finds out which. An element with more to it has a folder in
 * `elements/`, with its kind and all it does beside that.
 */
import { details } from '../../elements/details/details';
import { htmlDialog } from '../../elements/dialog/modal';
import { button, fieldset, input, select, textarea } from '../../elements/form/controls';
import { image } from '../../elements/image/image';
import { drawing } from '../../elements/svg/drawing';
import { audio, video } from '../../elements/video/video';
import { iframe } from '../../elements/webview/webview';
import { BREAK_TAG, DRAWING_TAG, HTML_TAGS } from '../../src/shared/html-tags';
import { htmlBox, type NativeKind } from './native-kind';

/** `<br>`: the next line, among words. */
const lineBreak: NativeKind = {
  create: () => __CreateRawText('\n'),
  events: {},
};

/** The tags that are more than a box. */
const KINDS: Record<string, NativeKind> = {
  [BREAK_TAG]: lineBreak,
  [DRAWING_TAG]: drawing,
  img: image,
  video,
  audio,
  iframe,
  input,
  textarea,
  select,
  button,
  fieldset,
  details,
  dialog: htmlDialog,
};

/**
 * The kinds whose new elements can wait with all they are told until they are put in their place (`NativeNode.bare`): their
 * attributes mean nothing beyond their classes, their styles and what a screen reader says.
 */
const WAITING_KINDS: Set<NativeKind> = new Set([htmlBox, lineBreak, drawing, button]);

export function canWait(kind: NativeKind): boolean {
  return WAITING_KINDS.has(kind);
}

/** Have `kind` be behind `tag`, for an element whose code comes only to an app that has one: `<canvas>`. `waits`: whether it can (above). */
export function addKind(tag: string, kind: NativeKind, waits = false): void {
  KINDS[tag] = kind;
  if (waits) {
    WAITING_KINDS.add(kind);
  }
}

/**
 * Tags that are never shown: a `<head>` block's tags. The runtime's head store reads them from
 * the tree, and the page shows the title as the window's title and the menus in its menu bar
 * (`head.ts`). The last four are what code puts in `document.head` itself (`window/document-elements.ts`).
 */
export const HEAD_TAGS: ReadonlySet<string> = new Set(['title', 'meta', 'link', 'menu', 'menuitem', 'head', 'style', 'script', 'base']);

/** The kind for `tag`. */
export function nativeKind(tag: string): NativeKind {
  const kind = KINDS[tag] ?? (HTML_TAGS.has(tag) ? htmlBox : undefined);
  if (kind === undefined) {
    throw new Error(`auwla: <${tag}> has no native element. A native app has the usual HTML tags for boxes, words, lists, forms, pictures and films, and <svg>.`);
  }

  return kind;
}
