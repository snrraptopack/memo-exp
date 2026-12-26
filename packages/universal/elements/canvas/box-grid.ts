/**
 * Boxes of one size that stand in a grid: a drawing of squares, the board of a game, a map of values.
 *
 * Such an app paints all of its squares anew for each change, thousands of them, and nearly all as they were. So they are
 * kept as cells and not as paints: a square painted again in its place is one number set, and only a row that did change
 * is written again for the `<svg>` that shows a canvas on the desktop. Neighbours of one colour are written as one box, and
 * all that has a colour as one path, which Lynx draws four times as fast as a box each.
 */
import { hexOf, type Rgba } from '../../src/shared/colors';
import type { Box } from './paint';
import { short } from './path';

/** The places along one side: how large each is, and how far it is from one to the next, known once there are two. */
class Axis {
  private step = 0;

  constructor(readonly from: number, readonly size: number) {}

  /** Which place begins `at`, counted from the first. Undefined where none does, or it would lie over another. */
  placeOf(at: number): number | undefined {
    const away = at - this.from;
    if (away === 0) {
      return 0;
    }
    if (this.step === 0) {
      const distance = Math.abs(away);
      if (isWhole(distance / this.size)) {
        this.step = this.size;
      } else if (distance > this.size) {
        this.step = distance;
      } else {
        return undefined;
      }
    }
    const place = away / this.step;
    return isWhole(place) ? Math.round(place) : undefined;
  }

  at(place: number): number {
    return this.from + place * this.step;
  }

  /** Whether the places touch, so that some beside each other are one box. */
  get isClosed(): boolean {
    return this.step === this.size;
  }

  /** How many places further along `other` counts, or undefined if its places are others. */
  shiftTo(other: Axis): number | undefined {
    if (this.size !== other.size || this.step !== other.step) {
      return undefined;
    }
    const shift = this.step === 0 ? this.from - other.from : (this.from - other.from) / this.step;
    return isWhole(shift) && (this.step !== 0 || shift === 0) ? Math.round(shift) : undefined;
  }
}

/** `15.625 * 3 / 15.625` is not always 3. */
function isWhole(value: number): boolean {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

interface Row {
  readonly cells: Map<number, Rgba>;
  /** What is written of it, by colour: the part of a path. Undefined once a cell is another. */
  written?: ReadonlyMap<string, string>;
}

export class BoxGrid {
  readonly kind = 'grid';
  /** Whether the pixels made here have all of it (`Sheet.pixels`). */
  isRastered = false;
  /** How many cells there are. */
  count = 0;
  private readonly rows = new Map<number, Row>();
  private text: string | undefined;

  private constructor(private readonly across: Axis, private readonly down: Axis) {}

  /** The grid that both are in, if they are of one size and neither can lie over a part of the other. */
  static with(one: Box, other: Box): BoxGrid | undefined {
    if (one.width !== other.width || one.height !== other.height || one.color[3] !== 1) {
      return undefined;
    }
    const grid = new BoxGrid(new Axis(one.x, one.width), new Axis(one.y, one.height));
    grid.put(one);
    return grid.put(other) ? grid : undefined;
  }

  /** Paint a box, if it is a cell of this grid. */
  put({ x, y, width, height, color }: Box): boolean {
    if (width !== this.across.size || height !== this.down.size || color[3] !== 1) {
      return false;
    }
    const place = this.across.placeOf(x);
    const line = this.down.placeOf(y);
    if (place === undefined || line === undefined) {
      return false;
    }

    let row = this.rows.get(line);
    if (row === undefined) {
      row = { cells: new Map() };
      this.rows.set(line, row);
    }
    const before = row.cells.get(place);
    if (before !== color) {
      row.cells.set(place, color);
      row.written = undefined;
      this.text = undefined;
      this.isRastered = false;
      this.count += before === undefined ? 1 : 0;
    }
    return true;
  }

  /** Each cell as the box that was painted. */
  get boxes(): Box[] {
    const { across: { size: width }, down: { size: height } } = this;
    return [...this.rows].flatMap(([line, { cells }]) => (
      [...cells].map(([place, color]): Box => ({ kind: 'box', x: this.across.at(place), y: this.down.at(line), width, height, color }))
    ));
  }

  /** Take out each cell that `isOut`. */
  leaveOut(isOut: (box: Box) => boolean): void {
    const kept = this.boxes.filter((box) => !isOut(box));
    if (kept.length < this.count) {
      this.rows.clear();
      this.count = 0;
      this.text = undefined;
      kept.forEach((box) => this.put(box));
    }
  }

  /** It as a part of an `<svg>`. `before` is what stood in its place in the drawing shown last, which may have most of it. */
  svg(before: BoxGrid | undefined): string {
    if (this.text !== undefined) {
      return this.text;
    }
    const right = before === undefined ? undefined : this.across.shiftTo(before.across);
    const below = before === undefined ? undefined : this.down.shiftTo(before.down);
    let isSame = before !== undefined && before.rows.size === this.rows.size;
    for (const [line, row] of this.rows) {
      const then = right === undefined || below === undefined ? undefined : before!.rows.get(line + below);
      if (row.written === undefined && then?.written !== undefined && isSameRow(row.cells, then.cells, right!)) {
        row.written = then.written;
      }
      row.written ??= this.write(line, row.cells);
      isSame &&= row.written === then?.written;
    }
    this.text = isSame && before!.text !== undefined ? before!.text : this.joined();
    return this.text;
  }

  private write(line: number, cells: ReadonlyMap<number, Rgba>): Map<string, string> {
    const { across, down } = this;
    const written = new Map<string, string>();
    const places = [...cells.keys()].sort((one, other) => one - other);
    const height = short(down.size);
    for (let index = 0; index < places.length;) {
      const first = places[index]!;
      const color = cells.get(first)!;
      let count = 1;
      while (across.isClosed && places[index + count] === first + count && cells.get(first + count) === color) {
        count++;
      }
      index += count;
      const [name, width] = [hexOf(color), short(count * across.size)];
      written.set(name, `${written.get(name) ?? ''}M${short(across.at(first))} ${short(down.at(line))}h${width}v${height}h-${width}z`);
    }
    return written;
  }

  private joined(): string {
    const paths = new Map<string, string>();
    for (const { written } of this.rows.values()) {
      for (const [color, path] of written!) {
        paths.set(color, (paths.get(color) ?? '') + path);
      }
    }
    return [...paths].map(([color, path]) => `<path d="${path}" fill="${color}"/>`).join('');
  }
}

function isSameRow(now: ReadonlyMap<number, Rgba>, then: ReadonlyMap<number, Rgba>, shift: number): boolean {
  if (now.size !== then.size) {
    return false;
  }
  for (const [place, color] of now) {
    if (then.get(place + shift) !== color) {
      return false;
    }
  }
  return true;
}
