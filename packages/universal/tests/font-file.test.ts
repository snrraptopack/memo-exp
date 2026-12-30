/** Reading the outlines of a TrueType font for words on a desktop's `<canvas>` (`apis/letters/font-file.js`). */
import { expect, it } from 'bun:test';
import { familiesIn, Font, fontsIn, lookIn, partsAt, UNITS } from '../apis/letters/font-file.js';

const two = (...values: readonly number[]) => values.flatMap((value) => [(value >> 8) & 255, value & 255]);
const four = (...values: readonly number[]) => values.flatMap((value) => [(value >>> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255]);

/** A line around a letter: `x, y, whether the point is on it`. */
type Point = readonly [number, number, boolean];

function simple(...contours: readonly (readonly Point[])[]): number[] {
  const points = contours.flat();
  let last = -1;
  const ends = contours.map((contour) => (last += contour.length));
  const steps = (side: 0 | 1) => points.map((point, index) => point[side] - (index === 0 ? 0 : points[index - 1]![side]));
  return [...two(contours.length, 0, 0, 0, 0), ...two(...ends), ...two(0), ...points.map(([, , isOn]) => (isOn ? 1 : 0)), ...two(...steps(0)), ...two(...steps(1))];
}

/** A font of 1000 units with a square for A, a round one for O, and an Á of the A and a smaller O above it. */
function font(): Uint8Array {
  const square = simple([[0, 0, true], [500, 0, true], [500, 500, true], [0, 500, true]]);
  // None of its points is on the line.
  const round = simple([[0, 0, false], [400, 0, false], [400, 400, false], [0, 400, false]]);
  // The first part keeps its place, the second is half as large and moved.
  const made = [...two(-1, 0, 0, 0, 0), ...two(0x0023 | 0x0200, 1, 0, 0), ...two(0x0002 | 0x0008, 2), 100, 120, ...two(8192)];
  const glyphs = [[], square, round, made, []].map((bytes) => (bytes.length % 2 === 0 ? bytes : [...bytes, 0]));
  let end = 0;
  const places = [0, ...glyphs.map((bytes) => (end += bytes.length))];
  // A to Á by their numbers: A, O, Á, and the space, which has no outline.
  const letters: readonly (readonly [number, number])[] = [[32, 4], [65, 1], [79, 2], [193, 3], [0xffff, 0]];
  const size = letters.length * 2;
  const segments = [
    ...two(4, 16 + letters.length * 8, 0, size, 0, 0, 0), ...two(...letters.map(([letter]) => letter)), ...two(0), ...two(...letters.map(([letter]) => letter)),
    ...two(...letters.map(([letter, glyph]) => (glyph - letter) & 0xffff)), ...two(...letters.map(() => 0)),
  ];
  const name = 'Test Sans';
  const parts: Record<string, number[]> = {
    head: [...new Array<number>(18).fill(0), ...two(1000), ...new Array<number>(30).fill(0), ...two(1), ...two(0)],
    maxp: [...four(0x10000), ...two(glyphs.length)],
    hhea: [...four(0x10000), ...two(900, -200), ...new Array<number>(26).fill(0), ...two(4)],
    // The last one has the width of the one before it.
    hmtx: two(100, 0, 600, 0, 500, 0, 700, 0, 0),
    loca: four(...places),
    glyf: glyphs.flat(),
    cmap: [...two(0, 1), ...two(3, 1), ...four(12), ...segments],
    name: [...two(0, 2, 6 + 24), ...two(1, 0, 0, 1, name.length, 0), ...two(3, 1, 0x409, 4, 0, 0), ...Buffer.from(name)],
    'OS/2': [...two(4, 0, 700), ...new Array<number>(56).fill(0), ...two(1)],
  };
  const names = Object.keys(parts).sort();
  let at = 12 + names.length * 16;
  const list: number[] = [];
  const bodies: number[] = [];
  for (const each of names) {
    const body = parts[each]!;
    while (body.length % 4 !== 0) {
      body.push(0);
    }
    list.push(...Buffer.from(each), ...four(0, at, body.length));
    bodies.push(...body);
    at += body.length;
  }
  return Uint8Array.from([...four(0x10000), ...two(names.length, 0, 0, 0), ...list, ...bodies]);
}

const file = font();
const view = new DataView(file.buffer);
const part = (name: string) => {
  const { offset, length } = partsAt(view, 0).get(name)!;
  return new DataView(file.buffer, offset, length);
};
const units = (value: number) => Math.round((value * UNITS) / 1000);

it('knows what a font is called and how it looks', () => {
  expect(familiesIn(part('name'))).toEqual(['test sans']);
  expect(lookIn(part('OS/2'))).toEqual({ weight: 700, isItalic: true });
  expect(fontsIn(view)).toEqual([0]);
  // Several in one file, and what is too short to be one.
  expect(fontsIn(new DataView(Uint8Array.from([...Buffer.from('ttcf'), ...four(0x10000, 2, 100, 5000)]).buffer))).toEqual([100, 5000]);
  expect(fontsIn(new DataView(new ArrayBuffer(3)))).toEqual([]);
  // One whose outlines are of another kind.
  expect(partsAt(new DataView(Uint8Array.from([...Buffer.from('OTTO'), ...two(1, 0, 0, 0)]).buffer), 0).size).toBe(0);
});

it('has the outline of a letter, its width, and which letters there are', () => {
  const read = new Font(file);
  expect([read.has(65), read.has(66), read.has(0x1f600)]).toEqual([true, false, false]);
  expect([read.ascent, read.descent]).toEqual([900 * UNITS / 1000, 200 * UNITS / 1000]);
  expect(read.letter(65, 400)).toEqual([units(600), `M 0 0 L ${units(500)} 0 L ${units(500)} ${units(500)} L 0 ${units(500)} L 0 0 Z`]);
  // A space has only its width, which here is that of the last one that has any.
  expect(read.letter(32, 400)).toEqual([units(700), '']);
});

it('goes through the middle of two points that are not on the line', () => {
  const [half, whole] = [units(200), units(400)];
  expect(new Font(file).letter(79, 400)[1]).toBe(`M 0 ${half} Q 0 0 ${half} 0 Q ${whole} 0 ${whole} ${half} Q ${whole} ${whole} ${half} ${whole} Q 0 ${whole} 0 ${half} Z`);
});

it('makes a letter of others, each in its place and its size, as wide as the first', () => {
  const [width, path] = new Font(file).letter(193, 400);
  expect(width).toBe(units(600));
  expect(path).toStartWith(`M 0 0 L ${units(500)} 0`);
  // Half of the round one, 100 to the right and 120 up.
  expect(path).toContain(`Z M ${units(100)} ${units(220)} Q ${units(100)} ${units(120)} ${units(200)} ${units(120)}`);
});
