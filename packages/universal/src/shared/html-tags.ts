/**
 * The HTML tags a native app may use, by what they are on a page. The build reads them for the CSS that
 * names a tag (`lynx-css.ts`), and the native tree for what to make of each (`lynx/tree/elements.ts`).
 */

/**
 * Tags that a browser makes something of that a native page has no counterpart for. Each is a plain box here, one below
 * the other, so what is in it still shows. The build says so where an app has one (`tagsWithoutNative`).
 */
export const PLAIN_TAGS = ['datalist', 'embed', 'meter', 'object', 'optgroup', 'progress'] as const;

/** The tags of a table and its parts (`elements/table/`). */
const TABLE_TAGS = ['caption', 'col', 'colgroup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr'] as const;

/** Tags that begin a line of their own. */
export const BLOCK_TAGS = [
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dd', 'dialog', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'search', 'section', 'summary', 'ul',
  ...PLAIN_TAGS, ...TABLE_TAGS,
] as const;

/** Tags that are part of a line, as words are. */
export const INLINE_TAGS = [
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'ins', 'kbd', 'label', 'mark', 'output', 'picture', 'q', 's',
  'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var',
] as const;

/** Tags that show nothing themselves: a `<picture>` shows its `<img>`, whatever its sources are. */
export const SILENT_TAGS: ReadonlySet<string> = new Set(['source', 'track', 'wbr']);

/** Tags the person does something with, or that show something of their own. They stand in a line too. */
export const CONTROL_TAGS = ['audio', 'button', 'canvas', 'iframe', 'img', 'input', 'option', 'select', 'textarea', 'video'] as const;

/** A tag that breaks the line. */
export const BREAK_TAG = 'br';

/** Every tag, for a type selector: `h1 { … }`. */
export const HTML_TAGS: ReadonlySet<string> = new Set([...BLOCK_TAGS, ...INLINE_TAGS, ...CONTROL_TAGS]);

/** The tag of a drawing. Lynx has an element of that name, so in its CSS it stays a tag, and it is a class as well for what the page is told of a rule. */
export const DRAWING_TAG = 'svg';

/** The class an element of this tag has on a native page, as Lynx knows none of these tags by name. */
export function tagClass(tag: string): string {
  return `aw-${tag}`;
}

/** The class an element has in a place some style selects by: `nth-child(2n+1)` gives `aw-nth-child-2n-1`. */
export function placeClass(place: string): string {
  return `aw-${place.replace(/[^\w-]+/g, '-').replace(/-$/, '')}`;
}
