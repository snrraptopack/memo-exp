/**
 * The styles of a drawing, `fill` and `stroke` and those beside them. Lynx draws an `<svg>` from a text and reads no CSS for
 * what is in it. So the build notes the rules (`src/css/css-drawings.ts`), and the page writes what they say into that text
 * (`elements/svg/drawing-styles.ts`).
 */

/**
 * What only an `<svg>` has in it. The three that a page has too, `<a>`, `<image>` and `<text>`, are not among them, nor is the
 * `<svg>` itself: Lynx has elements of its own by two of these names.
 */
export const SHAPE_TAGS: ReadonlySet<string> = new Set([
  'circle', 'clipPath', 'defs', 'ellipse', 'filter', 'foreignObject', 'g', 'line', 'linearGradient', 'marker', 'mask', 'path', 'pattern',
  'polygon', 'polyline', 'radialGradient', 'rect', 'stop', 'symbol', 'textPath', 'tspan', 'use',
]);

/** What a drawing takes from what is around it, also from an element that the whole of it stands in. */
export const PASSED_ON: ReadonlySet<string> = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'clip-rule', 'text-anchor',
]);

/** What says something of a shape and of nothing else, so that a rule with it is for a drawing. */
export function isForDrawing(property: string): boolean {
  return PASSED_ON.has(property) || ONLY_IN_DRAWINGS.test(property);
}

const ONLY_IN_DRAWINGS = /^(?:stop-(?:color|opacity)|flood-(?:color|opacity)|mask-type|vector-effect|dominant-baseline|c[xy]|r[xy]?|[dxy])$/;

/** What says how words look. Those in a drawing take it from what is around them, also from the page. */
export function isForWords(property: string): boolean {
  return /^(?:font-(?:size|family|weight|style)|letter-spacing)$/.test(property);
}

/** Whether some code has a `<text>`, in a template or in a drawing that is a text: `["text", ["x", "12"], "Mon"]`. */
export const HAS_WORDS_IN_DRAWINGS = /\[\s*["'`]text["'`]\s*[,\]]|<text\b/;

/** What says how something moves. The page moves the shapes itself (`elements/svg/shape-motion.ts`). */
export function isTiming(property: string): boolean {
  return /^(?:transition|animation)(?:-|$)/.test(property);
}

/** What says something of any element, and so of a shape too. */
export function isForShapesToo(property: string): boolean {
  return isTiming(property) || /^(?:opacity|transform(?:-origin|-box)?|display|visibility|color|width|height|clip-path|mask|filter|font-(?:size|family|weight|style)|letter-spacing)$/.test(property);
}
