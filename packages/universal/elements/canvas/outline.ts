/**
 * Paths as polygons, for the pixels made here (`raster.ts`): curves in short straight pieces, and lines as the shapes
 * that their width gives them.
 */
import { placed, UNCHANGED, type Matrix } from './matrix';
import type { FillRule, Line } from './paint';
import type { Step } from './path';

/** `x, y` after `x, y`. The last point leads back to the first. */
export type Polygon = readonly number[];

/** One part of a path: its points, and whether it ends where it began. */
interface Part {
  readonly points: readonly (readonly [number, number])[];
  readonly closed: boolean;
}

/** The parts of a path. `scale` is how much larger they will be shown, so that a curve has the pieces it needs. */
function partsOf(steps: readonly Step[], scale: number): Part[] {
  const parts: Part[] = [];
  let points: [number, number][] = [];
  const end = (closed: boolean) => {
    if (points.length > 0) {
      parts.push({ points, closed });
    }
    points = [];
  };
  // A place gone to, with no line from it, is no part.
  const endOpen = () => {
    if (points.length > 1) {
      end(false);
    }
  };

  for (const [name, ...n] of steps) {
    if (name === 'Z') {
      const first = points[0];
      end(true);
      if (first !== undefined) {
        // What comes next goes on from there.
        points = [first];
      }
      continue;
    }
    if (name === 'M') {
      endOpen();
      points = [[n[0]!, n[1]!]];
      continue;
    }

    const [x0, y0] = points.at(-1) ?? [n[0]!, n[1]!];
    if (name === 'L') {
      points.push([n[0]!, n[1]!]);
      continue;
    }
    // Both sorts of curve as the one with two points of its own.
    const [x, y] = [n[n.length - 2]!, n[n.length - 1]!];
    const [x1, y1, x2, y2] = name === 'C'
      ? [n[0]!, n[1]!, n[2]!, n[3]!]
      : [x0 + (2 / 3) * (n[0]! - x0), y0 + (2 / 3) * (n[1]! - y0), x + (2 / 3) * (n[0]! - x), y + (2 / 3) * (n[1]! - y)];
    const length = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x - x2, y - y2);
    const pieces = Math.min(100, Math.max(2, Math.ceil(Math.sqrt(length * scale) * 1.2)));
    for (let piece = 1; piece <= pieces; piece++) {
      const t = piece / pieces;
      const s = 1 - t;
      const [p0, p1, p2, p3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      points.push([p0 * x0 + p1 * x1 + p2 * x2 + p3 * x, p0 * y0 + p1 * y1 + p2 * y2 + p3 * y]);
    }
  }
  endOpen();
  return parts;
}

/** The polygons that a filled path covers, where `matrix` puts them. */
export function filled(steps: readonly Step[], matrix: Matrix, scale: number): Polygon[] {
  return partsOf(steps, scale).map(({ points }) => points.flatMap(([x, y]) => placed(matrix, x, y)));
}

/** The polygons that a path drawn as a line covers, where `matrix` puts them. They lie over each other, and are filled as one. */
export function lined(steps: readonly Step[], line: Line, matrix: Matrix, scale: number): Polygon[] {
  const half = line.width / 2;
  const polygons: Polygon[] = [];
  /** Each polygon goes round the same way, or one over another would be a hole. */
  const add = (...points: readonly (readonly [number, number])[]) => {
    const turned = areaOf(points) < 0 ? [...points].reverse() : points;
    polygons.push(turned.flatMap(([x, y]) => placed(matrix, x, y)));
  };
  const disc = ([x, y]: readonly [number, number]) => {
    const corners = Math.min(64, Math.max(8, Math.ceil(Math.sqrt(half * scale) * 6)));
    add(...Array.from({ length: corners }, (_, index): [number, number] => {
      const angle = (index / corners) * 2 * Math.PI;
      return [x + half * Math.cos(angle), y + half * Math.sin(angle)];
    }));
  };

  for (const { points: given, closed } of partsOf(steps, scale).flatMap((part) => dashed(part, line))) {
    const points = given.filter(([x, y], index) => index === 0 || x !== given[index - 1]![0] || y !== given[index - 1]![1]);
    if (closed && points.length > 1 && points[0]![0] === points.at(-1)![0] && points[0]![1] === points.at(-1)![1]) {
      points.pop();
    }
    if (points.length === 1) {
      const [x, y] = points[0]!;
      if (line.cap === 'round') {
        disc(points[0]!);
      } else if (line.cap === 'square') {
        add([x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]);
      }
      continue;
    }

    const count = closed ? points.length : points.length - 1;
    /** Which way each piece goes, as a line one pixel long. */
    const ways = Array.from({ length: count }, (_, index): readonly [number, number] => {
      const [[x0, y0], [x1, y1]] = [points[index]!, points[(index + 1) % points.length]!];
      const length = Math.hypot(x1 - x0, y1 - y0);
      return [(x1 - x0) / length, (y1 - y0) / length];
    });

    ways.forEach(([dx, dy], index) => {
      let [x0, y0] = points[index]!;
      let [x1, y1] = points[(index + 1) % points.length]!;
      if (line.cap === 'square' && !closed) {
        if (index === 0) {
          [x0, y0] = [x0 - dx * half, y0 - dy * half];
        }
        if (index === count - 1) {
          [x1, y1] = [x1 + dx * half, y1 + dy * half];
        }
      }
      const [sideX, sideY] = [-dy * half, dx * half];
      add([x0 + sideX, y0 + sideY], [x1 + sideX, y1 + sideY], [x1 - sideX, y1 - sideY], [x0 - sideX, y0 - sideY]);
    });

    for (let index = closed ? 0 : 1; index < count; index++) {
      const [corner, before, after] = [points[index]!, ways[(index + count - 1) % count]!, ways[index]!];
      if (line.join === 'round') {
        disc(corner);
      } else {
        joinAt(corner, before, after);
      }
    }
    if (line.cap === 'round' && !closed) {
      disc(points[0]!);
      disc(points.at(-1)!);
    }
  }
  return polygons;

  /** Fill the gap on the outer side of a corner: to its tip, or straight across. */
  function joinAt([x, y]: readonly [number, number], [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): void {
    const outer = (ax * by - ay * bx > 0 ? -1 : 1) * half;
    const [oneX, oneY, otherX, otherY] = [-ay * outer, ax * outer, -by * outer, bx * outer];
    const along = 1 + ax * bx + ay * by;
    const corner: (readonly [number, number])[] = [[x, y], [x + oneX, y + oneY]];
    if (line.join === 'miter' && along > 1e-6 && Math.sqrt(2 / along) <= line.miter) {
      corner.push([x + (oneX + otherX) / along, y + (oneY + otherY) / along]);
    }
    add(...corner, [x + otherX, y + otherY]);
  }
}

/** A part as the pieces that its line's dash leaves of it. */
function dashed(part: Part, { dash, dashOffset }: Line): Part[] {
  const round = dash.reduce((sum, length) => sum + length, 0);
  if (round === 0) {
    return [part];
  }
  // Where in the dash the line begins.
  let place = 0;
  let left = ((dashOffset % round) + round) % round;
  while (left >= dash[place]!) {
    left -= dash[place]!;
    place = (place + 1) % dash.length;
  }
  left = dash[place]! - left;

  const pieces: Part[] = [];
  const points = part.closed ? [...part.points, part.points[0]!] : part.points;
  let piece: (readonly [number, number])[] = [points[0]!];
  for (let index = 1; index < points.length; index++) {
    let [x, y] = points[index - 1]!;
    const [endX, endY] = points[index]!;
    let length = Math.hypot(endX - x, endY - y);
    while (length > left) {
      x += ((endX - x) / length) * left;
      y += ((endY - y) / length) * left;
      length -= left;
      if (place % 2 === 0) {
        pieces.push({ points: [...piece, [x, y]], closed: false });
      }
      piece = [[x, y]];
      place = (place + 1) % dash.length;
      left = dash[place]!;
    }
    left -= length;
    piece.push([endX, endY]);
  }
  if (place % 2 === 0 && piece.length > 1) {
    pieces.push({ points: piece, closed: false });
  }
  return pieces;
}

function areaOf(points: readonly (readonly [number, number])[]): number {
  return points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length]!;
    return sum + x * nextY - nextX * y;
  }, 0);
}

/** Whether a point is in a path. */
export function holds(steps: readonly Step[], rule: FillRule, x: number, y: number): boolean {
  const turns = filled(steps, UNCHANGED, 1).reduce((sum, polygon) => sum + turnsRound(polygon, x, y), 0);
  return rule === 'evenodd' ? turns % 2 !== 0 : turns !== 0;
}

/** How often a polygon goes round a point: 0 for one that is not in it. */
export function turnsRound(polygon: Polygon, x: number, y: number): number {
  let turns = 0;
  for (let index = 0; index < polygon.length; index += 2) {
    const next = (index + 2) % polygon.length;
    const [x0, y0, x1, y1] = [polygon[index]!, polygon[index + 1]!, polygon[next]!, polygon[next + 1]!];
    if ((y0 <= y) !== (y1 <= y) && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) {
      turns += y1 > y0 ? 1 : -1;
    }
  }
  return turns;
}
