/**
 * How long the outline of a shape is, and how much room it takes: for `pathLength`, `getTotalLength()`, `getPointAtLength()`
 * and a `transform-box: fill-box` on a `<path>`.
 *
 * Lynx tells none of it. So a path is read as a canvas reads one (`elements/canvas/path.ts`), and followed in short lines.
 * Only the pages of apps that ask for one of these have this file (`src/build/native-build.ts`). It says so to `measured.ts`
 * as it loads.
 */
import { Path2D, type Step } from '../canvas/path';
import { outlineOf } from './outlines';
import { measurePathsBy, type MeasuredPath } from './measured';

/** In how many lines a curve is followed. */
const LINES = 24;

type Point = readonly [x: number, y: number];

/** The paths that were followed, by their `d`. */
const known = new Map<string, MeasuredPath>();
const MOST_KNOWN = 200;

function measured(tag: string, attributes: ReadonlyMap<string, string>): MeasuredPath | undefined {
  const path = pathOf(tag, attributes);
  if (path === undefined) {
    return undefined;
  }
  let found = known.get(path);
  if (found === undefined) {
    found = follow(new Path2D(path).steps);
    if (known.size >= MOST_KNOWN) {
      known.clear();
    }
    known.set(path, found);
  }
  return found;
}

/** A shape as the `d` of a path. */
function pathOf(tag: string, attributes: ReadonlyMap<string, string>): string | undefined {
  const at = (name: string) => Number.parseFloat(attributes.get(name) ?? '') || 0;
  switch (tag) {
    case 'path':
      return attributes.get('d')?.replace(/^path\(\s*["']|["']\s*\)$/g, '');
    case 'line':
      return `M${at('x1')} ${at('y1')} L${at('x2')} ${at('y2')}`;
    case 'polyline':
    case 'polygon':
      return `M${attributes.get('points') ?? ''}${tag === 'polygon' ? 'Z' : ''}`;
    case 'rect':
      return outlineOf(tag, attributes) ?? `M${at('x')} ${at('y')} h${at('width')} v${at('height')} h${-at('width')}Z`;
    default:
      return outlineOf(tag, attributes);
  }
}

function follow(steps: readonly Step[]): MeasuredPath {
  // Where each line ends, and how long the way is until there. A part that begins elsewhere adds nothing.
  const points: { readonly at: Point; readonly length: number }[] = [];
  let here: Point = [0, 0];
  let start: Point = here;
  let length = 0;
  const goTo = (to: Point, isDrawn = true) => {
    length += isDrawn ? Math.hypot(to[0] - here[0], to[1] - here[1]) : 0;
    here = to;
    points.push({ at: to, length });
  };
  for (const [name, ...numbers] of steps) {
    if (name === 'M') {
      start = [numbers[0]!, numbers[1]!];
      goTo(start, false);
    } else if (name === 'Z') {
      goTo(start);
    } else if (name === 'L') {
      goTo([numbers[0]!, numbers[1]!]);
    } else {
      const from = here;
      for (let line = 1; line <= LINES; line++) {
        goTo(alongCurve(from, numbers, line / LINES));
      }
    }
  }
  const [across, down] = [points.map(({ at }) => at[0]), points.map(({ at }) => at[1])];
  const [left, top] = [Math.min(...across), Math.min(...down)];
  return {
    length,
    box: points.length === 0 ? [0, 0, 0, 0] : [left, top, Math.max(...across) - left, Math.max(...down) - top],
    pointAt(distance) {
      const next = points.findIndex((point) => point.length >= distance);
      const after = points[next === -1 ? points.length - 1 : next];
      const before = points[next - 1];
      if (after === undefined || before === undefined || after.length === before.length) {
        return after?.at ?? [0, 0];
      }
      const share = (distance - before.length) / (after.length - before.length);
      return [before.at[0] + (after.at[0] - before.at[0]) * share, before.at[1] + (after.at[1] - before.at[1]) * share];
    },
  };
}

/** The point at `share` of a curve with one or two points of its own, and its end behind them. */
function alongCurve(from: Point, numbers: readonly number[], share: number): Point {
  const rest = 1 - share;
  const at = (axis: 0 | 1) => {
    const [first, second, third] = [numbers[axis]!, numbers[axis + 2]!, numbers[axis + 4]];
    return third === undefined
      ? rest * rest * from[axis] + 2 * rest * share * first + share * share * second
      : rest ** 3 * from[axis] + 3 * rest * rest * share * first + 3 * rest * share * share * second + share ** 3 * third;
  };
  return [at(0), at(1)];
}

measurePathsBy(measured);
