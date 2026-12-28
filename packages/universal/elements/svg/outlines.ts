/**
 * Circles, ellipses and rounded boxes with a dashed line, as paths.
 *
 * Dashes are counted from where an outline begins. A browser begins a circle and an ellipse on their right, and a rounded box
 * behind its first corner. Lynx on an Android phone begins an ellipse at the top and such a box before the corner, by its
 * source. The library that draws for it on the emulator (`android/debug/EmulatorSvg.java`) begins a circle at the top too, so
 * a progress ring showed the wrong part there. A path begins where it says, everywhere the same.
 *
 * https://www.w3.org/TR/SVG2/shapes.html
 */

/** One of them with all that it holds, as a drawing's text has it. */
const ROUND = /<(circle|ellipse|rect)\b((?:\s+[\w:-]+="[^"]*")*)\s*(?:\/>|>([^]*?)<\/\1>)/g;

/** The text of a drawing, with those that may be dashed as paths. */
export function withOutlines(text: string): string {
  if (!text.includes('stroke-dasharray')) {
    return text;
  }
  return text.replace(ROUND, (whole, tag: string, written: string, inside: string | undefined) => {
    const attributes = new Map([...written.matchAll(/\s([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!]));
    const outline = outlineOf(tag, attributes);
    if (outline === undefined) {
      return whole;
    }
    const kept = written.replace(/\s+(?:c[xy]|r[xy]?|x|y|width|height)="[^"]*"/g, '');
    return `<path d="${outline}"${kept}${inside === undefined ? '/>' : `>${inside}</path>`}`;
  });
}

/** The outline of a round shape as the `d` of a path. Undefined for one with corners, and for sizes that only the drawing's own would tell. */
export function outlineOf(tag: string, attributes: ReadonlyMap<string, string>): string | undefined {
  const names = tag === 'rect' ? ['x', 'y', 'width', 'height', 'rx', 'ry'] : ['cx', 'cy', 'r', 'rx', 'ry'];
  if (names.some((name) => attributes.get(name)?.endsWith('%'))) {
    return undefined;
  }
  const at = (name: string) => Number.parseFloat(attributes.get(name) ?? '') || 0;
  if (tag !== 'rect') {
    const [x, y] = [at('cx'), at('cy')];
    const [rx, ry] = tag === 'circle' ? [at('r'), at('r')] : [at('rx'), at('ry')];
    return rx <= 0 || ry <= 0 ? undefined : `M${x + rx} ${y}A${rx} ${ry} 0 0 1 ${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
  }

  const [x, y, width, height] = [at('x'), at('y'), at('width'), at('height')];
  // One that is not said is as the other.
  const rx = Math.min(attributes.has('rx') ? at('rx') : at('ry'), width / 2);
  const ry = Math.min(attributes.has('ry') ? at('ry') : at('rx'), height / 2);
  if (rx <= 0 || ry <= 0) {
    return undefined;
  }
  const corner = (toX: number, toY: number) => `A${rx} ${ry} 0 0 1 ${toX} ${toY}`;
  return `M${x + rx} ${y}H${x + width - rx}${corner(x + width, y + ry)}V${y + height - ry}${corner(x + width - rx, y + height)}`
    + `H${x + rx}${corner(x, y + height - ry)}V${y + ry}${corner(x + rx, y)}Z`;
}
