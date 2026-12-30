/**
 * What limits a part of a drawing to some of it, a clip or a mask, written so that Lynx limits it once and by as much as a
 * browser does. For an app's own `<svg>` (`drawing.ts`) and for what is painted on a `<canvas>` (`../canvas/as-svg.ts`).
 *
 * Lynx's svg does five things here that no browser does. The first two are in its code, `SrSVGNode::Render` in
 * `lynx-family/serval-kit`, and the others were found by trying each kind of mask in each place (Lynxtron 0.0.34):
 *
 * - All that is in a group with a mask or a clip has it too, each thing for itself. A mask over 60 lines so took 60 layers
 *   as large as the drawing, 3.4 GB, and one that lets half through let a quarter through where it came twice.
 * - Both are applied before the element's own `transform`, so they lie elsewhere.
 * - A mask over something that has a mask itself goes by how opaque its shapes are, and not by how bright: black shapes,
 *   which are to hide, hide nothing.
 * - One over anything else goes by how bright they are, and not by how opaque: a white one that is half opaque hides nothing.
 * - A mask whose own shapes have a mask does nothing. There is no cure for that here.
 *
 * And Android's knows no filter, and no `mask-type="alpha"`, a mask that goes by how opaque its shapes are and by nothing
 * else.
 *
 * So each is on a group of its own that has nothing else, and what is in it says that it has none. A mask over no other is
 * applied twice, once in each of the two ways, which together is what a browser does. One over others is given shapes that
 * are as opaque as they are bright, and goes by that. To a browser all of this means the same.
 */

/** The mask around nothing. It is the same each time, so it does not matter which of them Lynx takes. */
const INNERMOST = 'aw-innermost';

/** What is `inside`, as far as the clip that `reference` names, such as `url(#name)`. */
export function clippedBy(reference: string, inside: string): string {
  return `<g clip-path="${reference}"><g clip-path="none">${inside}</g></g>`;
}

/** Whether something may have a mask in it. What a `<use>` shows is elsewhere. */
export function hasMask(inside: string): boolean {
  return inside.includes('mask="url(') || inside.includes('<use ');
}

/**
 * What is `inside`, as much as the mask called `name` lets through. `byOpacity` says that this is as much as its shapes are
 * opaque: those of `maskOverMasks()`, which it has to be if something `inside` has a mask.
 */
export function maskedBy(name: string, inside: string, byOpacity: boolean): string {
  if (!byOpacity) {
    return `<g mask="url(#${name})"><g><g mask="none">${inside}</g></g></g>`;
  }
  // With a mask around nothing in it, as small as can be, it goes by how opaque its shapes are, whatever there is.
  return `<mask id="${INNERMOST}" maskUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"/>`
    + `<g mask="url(#${name})"><g mask="url(#${INNERMOST})"/><g mask="none">${inside}</g></g>`;
}

/** Where a mask has any shapes: `x, y, width, height`. Lynx leaves a filter out whose area is much larger than a screen. */
export type Area = readonly [x: number, y: number, width: number, height: number];

/** The shapes in the mask `name` over other masks: white, and as opaque as they are bright. */
export function maskOverMasks(name: string, shapes: string, area: Area): string {
  const [x, y, width, height] = area;
  // On black, a shape that is half opaque is half as bright.
  const black = `<path d="M${x} ${y}h${width}v${height}h-${width}Z" fill="#000" fill-opacity="1" stroke="none"/>`;
  return whitened(name, black + shapes, area, '.2126 .7152 .0722 0 0');
}

/** The shapes in the mask `name` that goes by how opaque they are: white, and as opaque as they are. `fill` is what they inherit. */
export function maskByOpacity(name: string, shapes: string, area: Area, fill?: string): string {
  // Android has no filter, which only a gradient needs.
  const white = shapes.replace(/ (fill|stroke)="(?!none"|url\()[^"]*"/g, ' $1="#fff"');
  return whitened(name, fill === 'none' ? white : `<g fill="#fff">${white}</g>`, area, '0 0 0 1 0');
}

/** `opacity` is how much each of red, green, blue and opacity counts for how opaque a point is in the end. */
function whitened(name: string, shapes: string, [x, y, width, height]: Area, opacity: string): string {
  return `<filter id="${name}-bright" filterUnits="userSpaceOnUse" x="${x}" y="${y}" width="${width}" height="${height}" color-interpolation-filters="sRGB">`
    + `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 ${opacity}"/></filter>`
    + `<g filter="url(#${name}-bright)">${shapes}</g>`;
}
