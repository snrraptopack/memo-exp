/** A `.woff2` or `.woff` as the font inside it (`src/build/web-font.ts`), on the one that the website is written in. */
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Font, partsAt } from '../apis/letters/font-file.js';
import { unpackedFont } from '../src/build/web-font.ts';

const packed = (name: string) => readFileSync(new URL(`../../../node_modules/@fontsource-variable/${name}`, import.meta.url));
const viewOf = (font: Buffer) => new DataView(font.buffer, font.byteOffset, font.length);
const sumOf = (bytes: Buffer) => {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 4) sum = (sum + bytes.readUInt32BE(index)) >>> 0;
  return sum;
};

it('unpacks a .woff2 to a whole font', () => {
  const file = packed('geist/files/geist-latin-wght-normal.woff2');
  const font = unpackedFont(file);
  const parts = partsAt(viewOf(font), 0);
  expect(['glyf', 'loca', 'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'fvar', 'gvar', 'GSUB'].filter((name) => !parts.has(name))).toEqual([]);
  // What the format says of the whole, which it is only if each part is in its place and has its own sum right.
  expect(sumOf(font)).toBe(0xb1b0afba);

  const letters = new Font(font);
  // Each letter has a width of its own. An H has its twelve corners and no more, and stands on the line.
  const widthOf = (letter: string) => (letters.letter(letter.codePointAt(0)!, 400) as [number, string])[0];
  expect(widthOf('i')).toBeLessThan(widthOf('é'));
  expect(widthOf('é')).toBeLessThan(widthOf('W'));
  const [, h] = letters.letter(0x48, 400) as [number, string];
  expect(h).not.toMatch(/[QC]/);
  expect(h.match(/[ML]/g)!.length).toBeGreaterThanOrEqual(12);
  expect(h).toMatch(/ 0\b/);
  // Heavier letters have more of them black, so the axis works on these outlines.
  expect(letters.letter(0x48, 900)[1]).not.toBe(h);
});

it('unpacks a .woff, and leaves any other font as it is', () => {
  const font = unpackedFont(packed('geist/files/geist-latin-wght-normal.woff2'));
  const parts = [...partsAt(viewOf(font), 0)];
  const head = Buffer.alloc(44 + parts.length * 20);
  head.write('wOFF');
  head.writeUInt32BE(font.readUInt32BE(0), 4);
  head.writeUInt16BE(parts.length, 12);
  const all = [head];
  let start = head.length;
  parts.forEach(([name, { offset, length }], index) => {
    const part = font.subarray(offset, offset + length);
    const smaller = deflateSync(part);
    const bytes = smaller.length < length ? smaller : part;
    const entry = 44 + index * 20;
    head.write(name, entry, 'latin1');
    head.writeUInt32BE(start, entry + 4);
    head.writeUInt32BE(bytes.length, entry + 8);
    head.writeUInt32BE(length, entry + 12);
    all.push(Buffer.from(bytes));
    start += bytes.length;
  });
  expect(unpackedFont(Buffer.concat(all)).equals(font)).toBe(true);
  expect(unpackedFont(font)).toBe(font);
});
