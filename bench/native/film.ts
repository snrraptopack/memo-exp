/**
 * What the phone's screen shows after a press, picture by picture: an app that never stops may still open a blank page.
 *
 * `screenrecord` gives each picture as plain points, 180 by 400 of them, which is enough to tell a message from nothing. It has
 * no times, so each has the one it came in at.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { png } from './pictures.ts';

export const WIDTH = 180;
export const HEIGHT = 400;
const POINTS = WIDTH * HEIGHT * 3;
/** Its length, width, height, the length of a row and the kind of points, four bytes each. */
const HEAD = 20;

interface Picture {
  /** When it came, by this PC's clock. */
  readonly at: number;
  readonly points: Buffer;
}

export class Film {
  readonly pictures: Picture[] = [];
  private readonly recorder: ChildProcess;
  private rest = Buffer.alloc(0);

  constructor(private readonly adb: string, private readonly device: readonly string[]) {
    this.endRecorders();
    this.recorder = spawn(adb, [...device, 'exec-out', `screenrecord --output-format=frames --size ${WIDTH}x${HEIGHT} --time-limit 5 -`], { stdio: ['ignore', 'pipe', 'ignore'] });
    this.recorder.stdout!.on('data', (data: Buffer) => {
      this.rest = Buffer.concat([this.rest, data]);
      while (this.rest.length >= HEAD + POINTS) {
        this.pictures.push({ at: performance.now(), points: Buffer.from(this.rest.subarray(HEAD, HEAD + POINTS)) });
        this.rest = this.rest.subarray(HEAD + POINTS);
      }
    });
  }

  stop(): void {
    this.recorder.kill();
    this.endRecorders();
  }

  /** One goes on on the phone after its reader is gone, and while it does, the next gives no pictures. */
  private endRecorders(): void {
    spawnSync(this.adb, [...this.device, 'shell', 'pkill screenrecord'], { timeout: 4000 });
  }
}

/** How much of the page two pictures show otherwise, from 0 to 1. Not the phone's own bars, nor the corner with the square that turns. */
function difference(one: Buffer, other: Buffer): number {
  let others = 0;
  let all = 0;
  for (let y = 22; y < HEIGHT - 12; y += 2) {
    for (let x = 0; x < WIDTH - 12; x += 2) {
      const at = (y * WIDTH + x) * 3;
      all += 1;
      if (Math.abs(one[at]! - other[at]!) + Math.abs(one[at + 1]! - other[at + 1]!) + Math.abs(one[at + 2]! - other[at + 2]!) > 36) {
        others += 1;
      }
    }
  }
  return others / all;
}

/** How much of what is under the page's bar is of one color only: 1 is a blank page. */
function emptiness(points: Buffer): number {
  const colors = new Map<number, number>();
  let all = 0;
  for (let y = 60; y < HEIGHT - 50; y += 2) {
    for (let x = 0; x < WIDTH; x += 2) {
      const at = (y * WIDTH + x) * 3;
      const color = (points[at]! >> 3 << 10) | (points[at + 1]! >> 3 << 5) | (points[at + 2]! >> 3);
      colors.set(color, (colors.get(color) ?? 0) + 1);
      all += 1;
    }
  }
  return Math.max(...colors.values()) / all;
}

export interface Shown {
  /** Until the page looked as it stays, in milliseconds after the press. */
  readonly whole: number;
  /** How long a blank page was on the screen, by a page that ends up with something on it. */
  readonly blank: number;
}

/** What `pictures` say of a press at `press`, by this PC's clock. */
export function shownAfter(pictures: readonly Picture[], press: number): Shown {
  const after = pictures.filter(({ at }) => at >= press);
  const last = after.at(-1);
  if (last === undefined) {
    return { whole: Number.NaN, blank: Number.NaN };
  }
  const whole = after[after.findLastIndex(({ points }) => difference(points, last.points) > 0.02) + 1] ?? last;
  const endsEmpty = emptiness(last.points) > 0.97;
  let blank = 0;
  after.forEach(({ at, points }, index) => {
    if (!endsEmpty && index > 0 && emptiness(points) > 0.97) {
      blank += at - after[index - 1]!.at;
    }
  });
  return { whole: whole.at - press, blank };
}

/** The pictures at every `step` milliseconds after the press, side by side. */
export function strip(pictures: readonly Picture[], press: number, step: number, count: number): Buffer {
  const shown = Array.from({ length: count }, (_, index) => pictures.findLast(({ at }) => at <= press + index * step) ?? pictures[0]!);
  const gap = 6;
  const width = count * (WIDTH + gap);
  const rows = Buffer.alloc(HEIGHT * (1 + width * 3));
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = y * (1 + width * 3) + 1;
    shown.forEach(({ points }, index) => points.copy(rows, row + index * (WIDTH + gap) * 3, y * WIDTH * 3, (y + 1) * WIDTH * 3));
  }
  return png(width, HEIGHT, rows);
}
