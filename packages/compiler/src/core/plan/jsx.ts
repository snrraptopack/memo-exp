/**
 * JSX facts shared by planning: whitespace, names, and which markup the HTML
 * parser would rebuild differently from the JSX tree.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
export { unwrap } from '../syntax';

/** Elements with no closing tag in HTML. */
export const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);

/**
 * Written as DOM properties, as the reference does (`tests/reference/runtime.ts`). `leave` is the
 * runtime's own: what the element does as it leaves, never an attribute (`runtime/src/leave.ts`).
 */
const PROPERTIES = new Set(['value', 'checked', 'selected', 'muted', 'innerHTML', 'leave']);

/**
 * Elements whose `value` is only an attribute, with no state of its own as a field has. As a property it cannot say "none":
 * `progress.value = undefined` throws in a browser, and is how a `<progress>` that waits is written.
 */
const VALUE_IS_ATTRIBUTE = new Set(['button', 'data', 'li', 'meter', 'progress']);

/** Whether `name` on a `<tag>` is written as a DOM property. */
export function isProperty(name: string, tag: string | null): boolean {
  return PROPERTIES.has(name) && !(name === 'value' && tag !== null && VALUE_IS_ATTRIBUTE.has(tag));
}

/** Attributes the renderer handles itself, never written to the DOM. */
export const RESERVED_ATTRIBUTES = new Set(['key', 'children', 'suspend']);

/**
 * HTML attributes whose presence alone means true, the runtime's list
 * (`runtime/src/html-attributes.ts`). `true` writes them empty; on any other attribute, or in SVG,
 * `true` is the text `"true"` (`wiki/compiler/core.md`, "Dynamic attribute values").
 */
const HTML_BOOLEAN_ATTRIBUTES = new Set([
  'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls', 'default', 'defer',
  'disabled', 'download', 'formnovalidate', 'hidden', 'inert', 'ismap', 'itemscope', 'loop', 'multiple', 'muted',
  'nomodule', 'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed', 'selected',
]);

/** HTML's attributes with a word for no and one for yes, the runtime's list too. Left out, they mean neither. */
const WORDS = new Map([
  ['autocorrect', ['off', 'on']],
  ['contenteditable', ['false', 'true']],
  ['draggable', ['false', 'true']],
  ['spellcheck', ['false', 'true']],
  ['translate', ['no', 'yes']],
  ['writingsuggestions', ['false', 'true']],
]);

/**
 * The text an attribute shows for a boolean, as the runtime's setters write it (`booleanText`): its own word where HTML has
 * one. Else `true` is empty on an HTML boolean attribute and `"true"` elsewhere; `false` is `"false"` on `aria-*` and left
 * out (null) elsewhere.
 */
export function booleanAttributeText(name: string, value: boolean, namespace: 'html' | 'svg'): string | null {
  const lower = name.toLowerCase();
  const words = WORDS.get(lower);
  if (words !== undefined) return words[+value]!;
  if (value) return namespace === 'html' && HTML_BOOLEAN_ATTRIBUTES.has(lower) ? '' : 'true';
  return lower.startsWith('aria-') ? 'false' : null;
}

/** A JSX attribute's name as written, with a namespace when it has one: `xlink:href`. */
export function jsxAttributeName(attribute: Extract<Node, { type: 'JSXAttribute' }>): string {
  return is.JSXNamespacedName(attribute.name)
    ? `${attribute.name.namespace.name}:${attribute.name.name.name}`
    : attribute.name.name;
}

export function attributeName(name: string): string {
  if (name === 'className') return 'class';
  if (name === 'htmlFor') return 'for';
  return name;
}

/** Native listener names for explicit JSX attributes, including the alias used by spread props. */
export function eventName(name: string): string | null {
  if (!name.startsWith('on')) return null;

  const event = name.slice(2).toLowerCase();
  return event === 'doubleclick' ? 'dblclick' : event;
}

/** A lowercase tag is a DOM element; anything else is a component. */
export function intrinsicTag(element: Extract<Node, { type: 'JSXElement' }>): string | null {
  const name = element.openingElement.name;
  if (!is.JSXIdentifier(name)) return null;
  return /^[a-z]/.test(name.name) ? name.name : null;
}

/**
 * JSX text as React and Babel read it: lines are trimmed, lines with only
 * whitespace are dropped, and the remaining lines are joined with one space.
 */
export function cleanJsxText(value: string): string {
  const lines = value.split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  for (let index = 0; index < lines.length; index++) {
    if (/[^ \t]/.test(lines[index]!)) lastNonEmpty = index;
  }

  let text = '';
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index]!.replace(/\t/g, ' ');
    if (index !== 0) line = line.replace(/^[ ]+/, '');
    if (index !== lines.length - 1) line = line.replace(/[ ]+$/, '');
    if (line === '') continue;
    if (index !== lastNonEmpty) line += ' ';
    text += line;
  }
  return text;
}

export function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function escapeAttribute(text: string): string {
  return escapeText(text).replaceAll('"', '&quot;');
}

// ---------------------------------------------------------------------------
// Markup the HTML parser would not build as written

/** Their content is parsed by special rules (tables, raw text, forms of select). */
const PARSER_SPECIAL = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'select', 'option', 'optgroup', 'datalist', 'textarea', 'script', 'style', 'template',
  'title', 'iframe', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext',
  'html', 'head', 'body', 'frameset', 'frame',
]);

/** Elements a `<p>` may contain without the parser closing it. */
const PHRASING = new Set([
  'a', 'abbr', 'audio', 'b', 'bdi', 'bdo', 'br', 'button', 'canvas', 'cite', 'code', 'data',
  'del', 'dfn', 'em', 'embed', 'i', 'img', 'input', 'ins', 'kbd', 'label', 'map', 'mark',
  'meter', 'object', 'output', 'picture', 'progress', 'q', 'ruby', 's', 'samp', 'small',
  'span', 'strong', 'sub', 'sup', 'svg', 'time', 'u', 'var', 'video', 'wbr', 'math', 'slot',
]);

/** An element the parser closes when the same kind opens inside it. */
const NOT_SELF_NESTING = new Set(['a', 'form', 'button', 'li', 'dt', 'dd', 'nobr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
export const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

// Only proven ordinary HTML elements use parsing as a creation shortcut.
// Everything else is still accepted and uses native DOM creation. In particular,
// foreign-content parsing can change both nesting and namespaces.
const TEMPLATE_ELEMENTS = new Set([
  'a', 'abbr', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'button',
  'cite', 'code', 'dd', 'del', 'div', 'dl', 'dt', 'em', 'fieldset', 'figcaption',
  'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
  'i', 'img', 'input', 'ins', 'kbd', 'label', 'legend', 'li', 'main', 'mark', 'nav',
  'ol', 'p', 'q', 's', 'samp', 'section', 'small', 'span', 'strong', 'sub', 'sup',
  'time', 'u', 'ul', 'var', 'wbr',
]);

/**
 * Whether a tree of intrinsic tags, parsed as HTML, gives back exactly that
 * tree. When not, the template is built with `createElement` instead.
 */
export function parsesAsWritten(tag: string, ancestors: readonly string[]): boolean {
  if (PARSER_SPECIAL.has(tag)) return false;
  if (!TEMPLATE_ELEMENTS.has(tag)) return false;
  if (ancestors.includes('svg') || ancestors.includes('math')) return false;
  if (ancestors.includes('p') && !PHRASING.has(tag)) return false;
  if (NOT_SELF_NESTING.has(tag)) {
    const sameKind = HEADINGS.has(tag)
      ? ancestors.some((ancestor) => HEADINGS.has(ancestor))
      : ancestors.includes(tag);
    if (sameKind) return false;
  }
  return true;
}
