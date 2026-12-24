/**
 * `<svg>`: a drawing, written as on the web.
 *
 *     <svg viewBox="0 0 24 24" class="icon" fill="none" stroke="currentColor">
 *       <path d="M5 12h14" />
 *     </svg>
 *
 * Lynx draws one with a single element, which takes the whole drawing as a text (`content`), and
 * nothing in it is an element of its own. So the shapes inside an `<svg>` are nodes of the native
 * tree only, and the `<svg>` is given their text: once they are all there, and again with the flush
 * after any of them changes (`redraw.ts`). It is pressed as a whole: a shape takes no events.
 *
 * https://lynxjs.org/api/elements/built-in/svg
 */
import { SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';

/** The tag of the drawing itself. */
export const DRAWING_TAG = 'svg';

export const drawing: NativeKind = {
  create(pageId) {
    return __CreateElement('svg', pageId);
  },
  events: SHOWN_EVENTS,
  attributeStyle: drawingSize,
};

/** The part of a `NativeNode` a drawing is written from. */
export interface DrawnNode {
  readonly localName: string;
  readonly nodeName: string;
  readonly data: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly childNodes: readonly DrawnNode[];
}

/**
 * What an `<svg>`'s own attributes mean for the element, and not for the drawing in it: its classes
 * and size, which the page lays out, and what a screen reader says.
 */
const ELEMENTS_OWN = /^(?:class|style|id|role|width|height|xmlns|disabled|aria-.*)$/;

/** What only the page's CSS reads on a shape: a `<style>`'s marks, which select nothing in a drawing. */
const MARKS = /^(?:class|data-.*)$/;

/** The text of the drawing in `svg`. It fills the element's box, by the rules of its `viewBox`. */
export function drawingOf(svg: DrawnNode): string {
  const attributes = [...svg.attributes].filter(([name]) => !ELEMENTS_OWN.test(name) && !MARKS.test(name));
  return `<svg xmlns="http://www.w3.org/2000/svg"${written(attributes)}>${svg.childNodes.map(shapeOf).join('')}</svg>`;
}

/** The text of one shape and all it holds, or of the words in a `<text>`. */
function shapeOf(node: DrawnNode): string {
  if (node.nodeName === '#text') {
    return escaped(node.data);
  }
  if (node.localName === '') {
    // A comment, which the runtime marks a place with.
    return '';
  }

  const attributes = [...node.attributes].filter(([name]) => !MARKS.test(name));
  const open = `<${node.localName}${written(attributes)}`;
  const inside = node.childNodes.map(shapeOf).join('');
  return inside === '' ? `${open}/>` : `${open}>${inside}</${node.localName}>`;
}

function written(attributes: readonly (readonly [string, string])[]): string {
  return attributes.map(([name, value]) => ` ${name}="${escaped(value)}"`).join('');
}

/** `text` as XML holds it. */
function escaped(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}

/**
 * The size `width="24" height="24"` give an `<svg>`, as the variables its rule in
 * `initial-values.css` reads. A browser lets any CSS rule win over those attributes, and an inline
 * style of their own would win over every rule instead.
 */
export function drawingSize(attribute: (name: string) => string | null): string {
  return ['width', 'height'].map((side) => {
    const size = attribute(side)?.trim();
    if (size === undefined || size === '') {
      return '';
    }
    // A bare number is in pixels.
    return `--auwla-svg-${side}: ${/^[\d.]+$/.test(size) ? `${size}px` : size}; `;
  }).join('');
}
