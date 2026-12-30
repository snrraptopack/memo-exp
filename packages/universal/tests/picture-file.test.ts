/** What the desktop's host reads of a picture's file for a `<canvas>` (`apis/pictures/picture-file.js`). */
import { expect, it } from 'bun:test';
import { pictureIn, upright } from '../apis/pictures/picture-file.js';

const bytes = (...parts: readonly (string | readonly number[])[]) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part)))));
const room = (count: number) => new Array<number>(count).fill(0);

/** The start of a JPEG of 300 by 200, with what the camera noted, in either order of bytes. */
function jpeg(turn?: number, isLittle = false): Uint8Array {
  const two = (value: number) => (isLittle ? [value & 255, value >> 8] : [value >> 8, value & 255]);
  const four = (value: number) => (isLittle ? [...two(value), 0, 0] : [0, 0, ...two(value)]);
  const exif = turn === undefined ? [] : [
    0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0'), ...Buffer.from(isLittle ? 'II' : 'MM'), ...two(42), ...four(8),
    ...two(1), ...two(0x0112), ...two(3), ...four(1), ...two(turn), 0, 0, ...four(0),
  ];
  // A table before it, and a byte that only fills.
  return bytes([0xff, 0xd8], exif, [0xff, 0xdb, 0, 4, 1, 2, 0xff], [0xff, 0xc2, 0, 17, 8, 0, 200, 1, 44], room(20));
}

it('reads the type and the size of each', () => {
  const png = bytes([0x89], 'PNG\r\n\u001a\n', [0, 0, 0, 13], 'IHDR', [0, 0, 1, 44, 0, 0, 0, 200], room(9));
  expect(pictureIn(png)).toEqual({ type: 'png', width: 300, height: 200, turn: 1 });
  expect(pictureIn(bytes('GIF89a', [44, 1, 200, 0], room(30)))).toEqual({ type: 'gif', width: 300, height: 200, turn: 1 });
  expect(pictureIn(jpeg())).toEqual({ type: 'jpeg', width: 300, height: 200, turn: 1 });

  const webp = (chunk: string, rest: readonly number[]) => pictureIn(bytes('RIFF', room(4), 'WEBP', chunk, room(4), rest, room(10)));
  const size = { type: 'webp', width: 300, height: 200, turn: 1 };
  expect(webp('VP8X', [0, 0, 0, 0, 43, 1, 0, 199, 0, 0])).toEqual(size);
  // 14 bits each, one less than they are.
  const bits = 299 | (199 << 14);
  expect(webp('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >>> 24])).toEqual(size);
  expect(webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 44, 1, 200, 0])).toEqual(size);
});

it('reads how a camera was held, in either order of bytes', () => {
  expect(pictureIn(jpeg(6))).toEqual({ type: 'jpeg', width: 300, height: 200, turn: 6 });
  expect(pictureIn(jpeg(3, true))).toEqual({ type: 'jpeg', width: 300, height: 200, turn: 3 });
  expect(pictureIn(jpeg(9))?.turn).toBe(1);
});

it('says of anything else that it is none, however it ends', () => {
  expect(pictureIn(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  expect(pictureIn(bytes('GIF8'))).toBeNull();
  const whole = jpeg(6);
  for (let length = 0; length < whole.length; length++) {
    expect(() => pictureIn(whole.slice(0, length))).not.toThrow();
  }
});

it('puts the pixels upright for each way it was held', () => {
  // a b c    as one pixel each, two rows of three.
  // d e f
  const names = 'abcdef';
  const data = Uint8Array.from([...names].flatMap((name) => [name.charCodeAt(0), 0, 0, 255]));
  const turned = (turn: number) => {
    const { data: pixels, width, height } = upright(data, 3, 2, turn);
    const letters = [...names].map((_, index) => String.fromCharCode(pixels[index * 4]!)).join('');
    return Array.from({ length: height }, (_, row) => letters.slice(row * width, (row + 1) * width)).join(' ');
  };
  expect([1, 2, 3, 4, 5, 6, 7, 8].map(turned)).toEqual(['abc def', 'cba fed', 'fed cba', 'def abc', 'ad be cf', 'da eb fc', 'fc eb da', 'cf be ad']);
});
