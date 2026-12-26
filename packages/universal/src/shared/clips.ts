/**
 * The shapes of a `clip-path` in Lynx's words: it has no `polygon()`, knows no `closest-side`, and takes the percentage of a
 * `circle()` for a part of the shorter side. For a box of a known size, the first is a `path()` and the others have a number.
 */
import { commaParts, words } from './value-parts.ts';
import { workOut } from './sums.ts';

const SHAPE = /^(polygon|circle|ellipse)\((.*)\)$/is;

/** Whether a `clip-path` has to be said anew for the size of its box. */
export function isClipBySize(value: string): boolean {
  const [, shape, inside = ''] = SHAPE.exec(value.trim()) ?? [];
  return shape !== undefined && (shape.toLowerCase() === 'polygon' || /-side/.test(inside) || !/^\s*[\d.]+(?:px|rem)/.test(inside) && shape.toLowerCase() === 'circle' || inside.trim() === '' || /^\s*at\b/.test(inside));
}

/** `text`, a length or a percentage of `whole`, in pixels. */
function pixels(text: string, whole: number): number | undefined {
  const known: Readonly<Record<string, number>> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 };
  const percent = known[text];
  if (percent !== undefined) {
    return (percent * whole) / 100;
  }
  const inPixels = text.replace(/(-?[\d.]+)(%|r?em)/g, (_all, size: string, unit: string) => `${unit === '%' ? (Number(size) * whole) / 100 : Number(size) * 16}px`);
  const [, number] = /^(-?[\d.]+)(?:px)?$/.exec(workOut(inPixels) ?? inPixels) ?? [];
  return number === undefined ? undefined : Number(number);
}

const rounded = (size: number) => Math.round(size * 100) / 100;

/** `value` for a box of this size. `none` for one that is not known. */
export function clipFor(value: string, width: number, height: number): string {
  const [, shape, inside = ''] = SHAPE.exec(value.trim()) ?? [];
  if (shape === undefined) {
    return value;
  }
  if (shape.toLowerCase() === 'polygon') {
    const points = commaParts(inside).filter((part) => !/^(?:nonzero|evenodd)$/.test(part)).map((part) => {
      const [x, y] = words(part);
      return [pixels(x ?? '', width), pixels(y ?? '', height)] as const;
    });
    return points.length < 3 || points.some(([x, y]) => x === undefined || y === undefined) ? 'none'
      : `path("M${points.map(([x, y]) => `${rounded(x!)} ${rounded(y!)}`).join(' L')} Z")`;
  }

  const [said = '', at = ''] = inside.split(/\bat\b/);
  const [across = 'center', down = 'center'] = words(at);
  const isTurned = /^(?:top|bottom)$/.test(across) || /^(?:left|right)$/.test(down);
  const x = pixels(isTurned ? down : across, width);
  const y = pixels(isTurned ? across : down, height);
  if (x === undefined || y === undefined) {
    return 'none';
  }
  const radii = words(said);
  /** How far to a side, for `closest-side`, or how far it says. `whole` is what a percentage is of. */
  const radius = (text: string, sides: readonly number[], whole: number) => (
    text === 'farthest-side' ? Math.max(...sides) : text === 'closest-side' ? Math.min(...sides) : pixels(text, whole)
  );
  const [sidesAcross, sidesDown] = [[Math.abs(x), Math.abs(width - x)], [Math.abs(y), Math.abs(height - y)]];
  if (shape.toLowerCase() === 'circle') {
    const far = radius(radii[0] ?? 'closest-side', [...sidesAcross, ...sidesDown], Math.hypot(width, height) / Math.SQRT2);
    return far === undefined ? 'none' : `circle(${rounded(far)}px at ${rounded(x)}px ${rounded(y)}px)`;
  }
  const [wide, tall] = [radius(radii[0] ?? 'closest-side', sidesAcross, width), radius(radii[1] ?? 'closest-side', sidesDown, height)];
  return wide === undefined || tall === undefined ? 'none' : `ellipse(${rounded(wide)}px ${rounded(tall)}px at ${rounded(x)}px ${rounded(y)}px)`;
}
