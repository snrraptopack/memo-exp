/**
 * Colors in the ways that Lynx does not know: `oklch(70% 0.2 30)`, `lab(…)`, `color(display-p3 1 0 0)`. It leaves out what
 * has one, and all of Tailwind's palette is written so. A screen of a phone shows more colors than `rgb()` has, and those
 * become the nearest there is, by cutting off each part, as browsers do.
 */

type Three = readonly [number, number, number];

const WRITTEN = /\b(oklch|oklab|lch|lab|color)\(\s*(?!from\b)([^()]*)\)/gi;

/** `text` with each such color as `#rrggbb`, or `#rrggbbaa` where it is not all there. */
export function plainWideColors(text: string): string {
  return !/\b(?:oklch|oklab|lch|lab|color)\(/i.test(text) ? text : text.replace(WRITTEN, (written, way: string, inside: string) => hexFrom(way.toLowerCase(), inside) ?? written);
}

function hexFrom(way: string, inside: string): string | undefined {
  const [said = '', cover = '1'] = inside.split('/');
  const parts = said.trim().split(/[\s,]+/);
  const space = way === 'color' ? parts.shift()?.toLowerCase() : undefined;
  if (parts.length !== 3 || [...parts, cover.trim()].some((part) => !/^(?:none|[-+]?[\d.]+(?:e-?\d+)?(?:%|deg|turn|rad|grad)?)$/i.test(part))) {
    return undefined;
  }
  /** A part, where 100% is `whole`. */
  const number = (at: number, whole: number) => part(parts[at]!, whole);
  let linear: Three | undefined;
  if (way === 'oklch' || way === 'oklab') {
    const light = number(0, 1);
    linear = fromOklab(way === 'oklab' ? [light, number(1, 0.4), number(2, 0.4)] : [light, ...around(number(1, 0.4), parts[2]!)]);
  } else if (way === 'lch' || way === 'lab') {
    const light = number(0, 100);
    linear = fromLab(way === 'lab' ? [light, number(1, 125), number(2, 125)] : [light, ...around(number(1, 150), parts[2]!)]);
  } else {
    linear = fromSpace(space, [number(0, 1), number(1, 1), number(2, 1)]);
  }
  if (linear === undefined) {
    return undefined;
  }
  const alpha = Math.min(Math.max(part(cover.trim(), 1), 0), 1);
  const bytes = linear.map((one) => Math.round(Math.min(Math.max(curved(one), 0), 1) * 255));
  return `#${[...bytes, ...(alpha === 1 ? [] : [Math.round(alpha * 255)])].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function part(text: string, whole: number): number {
  const number = text.toLowerCase() === 'none' ? 0 : Number.parseFloat(text);
  return text.endsWith('%') ? (number / 100) * whole : number;
}

/** How far a color is from gray, and in which direction, as its two parts. */
function around(far: number, angle: string): readonly [number, number] {
  const number = part(angle, 360);
  const radians = angle.endsWith('grad') ? (number * Math.PI) / 200 : angle.endsWith('rad') ? number : ((angle.endsWith('turn') ? number * 360 : number) * Math.PI) / 180;
  return [far * Math.cos(radians), far * Math.sin(radians)];
}

const times = (rows: readonly Three[], [x, y, z]: Three): Three => rows.map(([a, b, c]) => a * x + b * y + c * z) as unknown as Three;

// The numbers are those of CSS Color 4, https://www.w3.org/TR/css-color-4/#color-conversion-code.
function fromOklab(lab: Three): Three {
  const lms = times([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]], lab).map((one) => one ** 3) as unknown as Three;
  return times([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.707614701]], lms);
}

const XYZ_TO_RGB: readonly Three[] = [[3.2409699419, -1.5373831776, -0.4986107603], [-0.9692436363, 1.8759675015, 0.0415550574], [0.0556300797, -0.2039769589, 1.0569715142]];
const D50_TO_D65: readonly Three[] = [[0.9554734528, -0.0230985369, 0.0632593087], [-0.0283697093, 1.0099954580, 0.0210413990], [0.0123140016, -0.0205076964, 1.3303659366]];

function fromLab([light, a, b]: Three): Three {
  const y = (light + 16) / 116;
  const back = (one: number) => (one ** 3 > 216 / 24389 ? one ** 3 : (116 * one - 16) / (24389 / 27));
  const xyz: Three = [back(y + a / 500) * 0.9642956764, light > 8 ? y ** 3 : light / (24389 / 27), back(y - b / 200) * 0.8251046025];
  return times(XYZ_TO_RGB, times(D50_TO_D65, xyz));
}

function fromSpace(space: string | undefined, parts: Three): Three | undefined {
  switch (space) {
    case 'srgb':
      return parts.map(straight) as unknown as Three;
    case 'srgb-linear':
      return parts;
    case 'display-p3':
      return times([[1.2249401763, -0.2249401763, 0], [-0.0420569547, 1.0420569547, 0], [-0.0196375546, -0.0786360456, 1.0982736001]], parts.map(straight) as unknown as Three);
    default:
      return undefined;
  }
}

const straight = (one: number) => (Math.abs(one) <= 0.04045 ? one / 12.92 : Math.sign(one) * ((Math.abs(one) + 0.055) / 1.055) ** 2.4);
const curved = (one: number) => (one <= 0.0031308 ? one * 12.92 : 1.055 * one ** (1 / 2.4) - 0.055);
