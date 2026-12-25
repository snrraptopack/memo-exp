/**
 * `Path2D`, and the path a canvas's context has of its own: lines and curves.
 *
 * Every arc, ellipse and rounded corner becomes Bézier curves here. So what draws a path, Android's canvas, an `<svg>` or
 * `raster.ts`, knows only five things: go there, a line, two sorts of curve, and close.
 *
 * https://html.spec.whatwg.org/multipage/canvas.html#building-paths
 */
import { markHandle } from '@auwla/runtime/client';
import { combined, placed, undoing, UNCHANGED, type Matrix } from './matrix';

/** One step of a path, written as SVG has it: `['C', x1, y1, x2, y2, x, y]`. */
export type Step = readonly ['M' | 'L' | 'Q' | 'C' | 'Z', ...number[]];

/** A quarter of a circle is the most that one curve follows closely. */
const QUARTER = Math.PI / 2;

export class Path2D {
  /** @internal */
  steps: Step[] = [];
  /** @internal What the coordinates go through as they come: a context's transform, which later ones do not change. */
  through: Matrix = UNCHANGED;
  /** Where the part being drawn began, and where it is now, as the steps have them. */
  private start: readonly [number, number] | undefined;
  private here: readonly [number, number] | undefined;

  constructor(from?: Path2D | string) {
    markHandle(this);
    if (from instanceof Path2D) {
      this.steps = [...from.steps];
      this.start = from.start;
      this.here = from.here;
    } else if (from !== undefined) {
      readSvgPath(String(from), this);
    }
  }

  addPath(path: Path2D, transform?: { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number }): void {
    const moved: Matrix = transform === undefined ? UNCHANGED : [transform.a, transform.b, transform.c, transform.d, transform.e, transform.f];
    const all = combined(this.through, moved);
    this.steps = this.steps.concat(stepsThrough(all, path.steps));
    this.start = path.start === undefined ? this.start : placed(all, ...path.start);
    this.here = path.here === undefined ? this.here : placed(all, ...path.here);
  }

  moveTo(x: number, y: number): void {
    if (areNumbers(x, y)) {
      this.start = this.put('M', x, y);
    }
  }

  lineTo(x: number, y: number): void {
    if (areNumbers(x, y)) {
      this.put(this.here === undefined ? 'M' : 'L', x, y);
      this.start ??= this.here;
    }
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    if (areNumbers(x1, y1, x, y)) {
      this.beginAt(x1, y1);
      this.put('Q', x1, y1, x, y);
    }
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    if (areNumbers(x1, y1, x2, y2, x, y)) {
      this.beginAt(x1, y1);
      this.put('C', x1, y1, x2, y2, x, y);
    }
  }

  closePath(): void {
    if (this.start !== undefined) {
      this.steps.push(['Z']);
      this.here = this.start;
    }
  }

  rect(x: number, y: number, width: number, height: number): void {
    if (areNumbers(x, y, width, height)) {
      this.moveTo(x, y);
      this.lineTo(x + width, y);
      this.lineTo(x + width, y + height);
      this.lineTo(x, y + height);
      this.closePath();
    }
  }

  roundRect(x: number, y: number, width: number, height: number, radii: number | readonly number[] = 0): void {
    if (!areNumbers(x, y, width, height)) {
      return;
    }
    const given = typeof radii === 'number' ? [radii] : radii;
    const [topLeft = 0, topRight = topLeft, bottomRight = topLeft, bottomLeft = topRight] = given;
    // Corners that do not fit beside each other are all made smaller alike.
    const [w, h] = [Math.abs(width), Math.abs(height)];
    const room = (side: number, both: number) => (both > side ? side / both : 1);
    const fit = Math.min(room(w, topLeft + topRight), room(w, bottomLeft + bottomRight), room(h, topLeft + bottomLeft), room(h, topRight + bottomRight));
    const [across, down] = [Math.sign(width), Math.sign(height)];
    const corner = (cornerX: number, cornerY: number, radius: number, fromX: number, fromY: number, toX: number, toY: number) => {
      const r = radius * fit;
      const left = 1 - KAPPA;
      this.lineTo(cornerX + fromX * r, cornerY + fromY * r);
      this.bezierCurveTo(cornerX + fromX * r * left, cornerY + fromY * r * left, cornerX + toX * r * left, cornerY + toY * r * left, cornerX + toX * r, cornerY + toY * r);
    };
    this.moveTo(x + across * topLeft * fit, y);
    corner(x + width, y, topRight, -across, 0, 0, down);
    corner(x + width, y + height, bottomRight, 0, -down, -across, 0);
    corner(x, y + height, bottomLeft, across, 0, 0, -down);
    corner(x, y, topLeft, 0, down, across, 0);
    this.closePath();
  }

  arc(x: number, y: number, radius: number, from: number, to: number, counterclockwise = false): void {
    this.ellipse(x, y, radius, radius, 0, from, to, counterclockwise);
  }

  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, from: number, to: number, counterclockwise = false): void {
    if (!areNumbers(x, y, radiusX, radiusY, rotation, from, to)) {
      return;
    }
    if (radiusX < 0 || radiusY < 0) {
      throw new DOMException('a radius is less than zero.', 'IndexSizeError');
    }

    const turn = turned(from, to, counterclockwise);
    const parts = Math.max(1, Math.ceil(Math.abs(turn) / QUARTER - 1e-9));
    const part = turn / parts;
    // How far along its edge a curve's own points lie, for it to follow that part of the circle.
    const reach = (4 / 3) * Math.tan(part / 4);
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    const at = (unitX: number, unitY: number): readonly [number, number] => [
      x + unitX * radiusX * cos - unitY * radiusY * sin,
      y + unitX * radiusX * sin + unitY * radiusY * cos,
    ];

    let angle = from;
    this.lineTo(...at(Math.cos(angle), Math.sin(angle)));
    for (let done = 0; done < parts; done++) {
      const next = angle + part;
      const [c0, s0, c1, s1] = [Math.cos(angle), Math.sin(angle), Math.cos(next), Math.sin(next)];
      this.bezierCurveTo(...at(c0 - reach * s0, s0 + reach * c0), ...at(c1 + reach * s1, s1 - reach * c1), ...at(c1, s1));
      angle = next;
    }
  }

  /** A line towards the corner (`x1`, `y1`), and round it towards (`x2`, `y2`). */
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    if (!areNumbers(x1, y1, x2, y2, radius)) {
      return;
    }
    this.beginAt(x1, y1);
    const back = undoing(this.through);
    if (back === undefined) {
      return;
    }
    const [x0, y0] = placed(back, ...this.here!);
    const [inX, inY, outX, outY] = [x0 - x1, y0 - y1, x2 - x1, y2 - y1];
    const [inLength, outLength] = [Math.hypot(inX, inY), Math.hypot(outX, outY)];
    const cross = inX * outY - inY * outX;
    if (inLength === 0 || outLength === 0 || radius === 0 || Math.abs(cross) < 1e-9 * inLength * outLength) {
      // There is no corner to round.
      this.lineTo(x1, y1);
      return;
    }

    const half = Math.acos(Math.max(-1, Math.min(1, (inX * outX + inY * outY) / (inLength * outLength)))) / 2;
    const alongEdge = radius / Math.tan(half);
    const toCentre = radius / Math.sin(half);
    const [midX, midY] = [inX / inLength + outX / outLength, inY / inLength + outY / outLength];
    const midLength = Math.hypot(midX, midY);
    const [centreX, centreY] = [x1 + (midX / midLength) * toCentre, y1 + (midY / midLength) * toCentre];
    const angleTo = (x: number, y: number) => Math.atan2(y - centreY, x - centreX);
    this.arc(
      centreX,
      centreY,
      radius,
      angleTo(x1 + (inX / inLength) * alongEdge, y1 + (inY / inLength) * alongEdge),
      angleTo(x1 + (outX / outLength) * alongEdge, y1 + (outY / outLength) * alongEdge),
      cross > 0,
    );
  }

  /** A curve with nothing before it begins at its own first point. */
  private beginAt(x: number, y: number): void {
    if (this.here === undefined) {
      this.moveTo(x, y);
    }
  }

  /** Add a step, and give where it ends. */
  private put(name: 'M' | 'L' | 'Q' | 'C', ...numbers: number[]): readonly [number, number] {
    const step: [typeof name, ...number[]] = [name];
    for (let index = 0; index < numbers.length; index += 2) {
      step.push(...placed(this.through, numbers[index]!, numbers[index + 1]!));
    }
    this.steps.push(step);
    this.here = [step[step.length - 2] as number, step[step.length - 1] as number];
    return this.here;
  }
}

/** Where a curve's own points lie for a quarter of a circle, as a part of its radius. */
const KAPPA = 0.5522847498;

/** The browser leaves a call alone that has something else than numbers in it. */
function areNumbers(...values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

/** How far an arc goes from one angle to the other: at most once round. */
function turned(from: number, to: number, counterclockwise: boolean): number {
  const round = 2 * Math.PI;
  const way = counterclockwise ? from - to : to - from;
  const turn = way >= round ? round : ((way % round) + round) % round;
  return counterclockwise ? -turn : turn;
}

/** `steps`, each point put where `matrix` puts it. */
export function stepsThrough(matrix: Matrix, steps: readonly Step[]): readonly Step[] {
  if (matrix === UNCHANGED) {
    return steps;
  }
  return steps.map(([name, ...numbers]) => {
    const step: [typeof name, ...number[]] = [name];
    for (let index = 0; index < numbers.length; index += 2) {
      step.push(...placed(matrix, numbers[index]!, numbers[index + 1]!));
    }
    return step;
  });
}

/** A path as SVG writes it: `M 0 0 L 10 0 Z`. */
export function written(steps: readonly Step[]): string {
  return steps.map(([name, ...numbers]) => (numbers.length === 0 ? name : `${name} ${numbers.map(short).join(' ')}`)).join(' ');
}

/** A number without the digits nobody could see. */
export function short(value: number): number {
  return Number.isInteger(value) ? value : Math.round(value * 1000) / 1000;
}

// ---- Reading a path that is a text ---------------------------------------------------------------

/** How many numbers each letter of an SVG path takes. */
const NUMBERS_OF: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Draw an SVG path, such as `M5 12h14`, into `path`. It ends where the text makes no sense any more, as in a browser. */
function readSvgPath(text: string, path: Path2D): void {
  let [x, y, startX, startY] = [0, 0, 0, 0];
  // The second point of the curve before, which `S` and `T` go on from.
  let bend: readonly [string, number, number] = ['', 0, 0];

  for (const [, letter, rest] of text.matchAll(/([a-z])([^a-df-z]*)/gi)) {
    let name = letter!.toUpperCase();
    const count = NUMBERS_OF[name];
    if (count === undefined) {
      return;
    }
    const numbers = numbersIn(rest!, name === 'A');
    const isRelative = letter !== name;
    let from = 0;
    do {
      if (from + count > numbers.length) {
        return;
      }
      const given = numbers.slice(from, from + count);
      from += count;
      const [dx, dy] = isRelative ? [x, y] : [0, 0];
      const point = (index: number): [number, number] => [given[index]! + dx, given[index + 1]! + dy];
      // The point across from the last curve's own, or where the pen is after anything else.
      const across = (...after: readonly string[]): [number, number] => (after.includes(bend[0]) ? [2 * x - bend[1], 2 * y - bend[2]] : [x, y]);
      const before: readonly [number, number] = [x, y];

      switch (name) {
        case 'M':
          [x, y] = point(0);
          [startX, startY] = [x, y];
          path.moveTo(x, y);
          break;
        case 'H':
          x = given[0]! + dx;
          path.lineTo(x, y);
          break;
        case 'V':
          y = given[0]! + dy;
          path.lineTo(x, y);
          break;
        case 'L':
          [x, y] = point(0);
          path.lineTo(x, y);
          break;
        case 'C':
        case 'S': {
          const first = name === 'C' ? point(0) : across('C', 'S');
          const second = point(count - 4);
          [x, y] = point(count - 2);
          path.bezierCurveTo(...first, ...second, x, y);
          bend = [name, ...second];
          break;
        }
        case 'Q':
        case 'T': {
          const middle = name === 'Q' ? point(0) : across('Q', 'T');
          [x, y] = point(count - 2);
          path.quadraticCurveTo(...middle, x, y);
          bend = [name, ...middle];
          break;
        }
        case 'A':
          [x, y] = point(5);
          arcBetween(path, before, given, [x, y]);
          break;
        default:
          path.closePath();
          [x, y] = [startX, startY];
      }
      if (!/[CSQT]/.test(name)) {
        bend = ['', 0, 0];
      }
      if (name === 'M') {
        // More points after a move are lines.
        name = 'L';
      }
    } while (count > 0 && from < numbers.length);
  }
}

/** The numbers of a path's text, which may stand without a space between: `1-2.5.5`. The two flags of an arc may too: `a1 1 0 011 1`. */
function numbersIn(text: string, isArc: boolean): number[] {
  const numbers: number[] = [];
  const pattern = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;
  let match = pattern.exec(text);
  while (match !== null) {
    const place = numbers.length % 7;
    if (isArc && (place === 3 || place === 4)) {
      // A flag is one digit, and the next number may follow at once.
      numbers.push(Number(match[0][0]));
      pattern.lastIndex = match.index + 1;
    } else {
      numbers.push(Number(match[0]));
    }
    match = pattern.exec(text);
  }
  return numbers;
}

/** The arc of an SVG path, which says where it ends, as one round a centre. https://www.w3.org/TR/SVG2/implnote.html#ArcConversionEndpointToCenter */
function arcBetween(path: Path2D, [x0, y0]: readonly [number, number], given: readonly number[], [x, y]: readonly [number, number]): void {
  let [rx, ry] = [Math.abs(given[0]!), Math.abs(given[1]!)];
  if (rx === 0 || ry === 0) {
    path.lineTo(x, y);
    return;
  }
  if (x0 === x && y0 === y) {
    return;
  }
  const tilt = (given[2]! * Math.PI) / 180;
  const [isLong, isClockwise] = [given[3] !== 0, given[4] !== 0];
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const [halfX, halfY] = [(x0 - x) / 2, (y0 - y) / 2];
  const [px, py] = [cos * halfX + sin * halfY, cos * halfY - sin * halfX];
  // Radii that do not reach from one end to the other grow until they do.
  const lack = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2);
  if (lack > 1) {
    rx *= lack;
    ry *= lack;
  }
  const below = (rx * py) ** 2 + (ry * px) ** 2;
  const factor = (isLong === isClockwise ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - below) / below));
  const [cx, cy] = [(factor * rx * py) / ry, (-factor * ry * px) / rx];
  path.ellipse(
    cos * cx - sin * cy + (x0 + x) / 2,
    sin * cx + cos * cy + (y0 + y) / 2,
    rx,
    ry,
    tilt,
    Math.atan2((py - cy) / ry, (px - cx) / rx),
    Math.atan2((-py - cy) / ry, (-px - cx) / rx),
    !isClockwise,
  );
}
