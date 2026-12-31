/**
 * Draws the pictures that the benchmark's app shows, so that the repository holds none. They are as large as a photo that
 * a server has made smaller for a phone, and noisy enough that decoding them is real work.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { PICTURES } from './app/server/made-up.ts';

const WIDTH = 720;
const HEIGHT = 720;

const CRC = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc = CRC[(crc ^ byte) & 255]! ^ (crc >>> 8);
  }
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([head, body, tail]);
}

/** A PNG of `rows`: each a zero, and three bytes for each of its points. */
export function png(width: number, height: number, rows: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', new Uint8Array())]);
}

/** Hills under a sky, each picture with colors of its own. */
function draw(index: number): Buffer {
  const rows = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
  const hue = (index * 47) % 255;
  let at = 0;
  let noise = index + 1;
  for (let y = 0; y < HEIGHT; y += 1) {
    rows[at++] = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const hill = HEIGHT * 0.55 + 90 * Math.sin(x / 110 + index) + 40 * Math.sin(x / 37 + index * 2);
      noise = (noise * 1103515245 + 12345) & 0x7fffffff;
      const grain = (noise >> 16) & 7;
      const [red, green, blue] = y < hill ? [hue / 2 + y / 6, 120 + y / 8, 235 - y / 9] : [40 + hue / 4, 170 - (y - hill) / 5, 60 + hue / 5];
      rows[at++] = Math.min(255, red! + grain);
      rows[at++] = Math.min(255, green! + grain);
      rows[at++] = Math.min(255, blue! + grain);
    }
  }
  return png(WIDTH, HEIGHT, rows);
}

/** Draw those that are not there yet into the app's `public` folder. */
export function drawPictures(app: string): void {
  const folder = join(app, 'public', 'pictures');
  mkdirSync(folder, { recursive: true });
  for (let index = 0; index < PICTURES; index += 1) {
    const file = join(folder, `${index}.png`);
    if (!existsSync(file)) {
      writeFileSync(file, draw(index));
    }
  }
}
