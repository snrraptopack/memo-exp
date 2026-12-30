/** The Google Fonts an app links to, in its native build (`src/build/google-fonts.ts`). No test asks Google. */
import { afterEach, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { axesOf, fontBytes, fontFiles, fontStyles, linkedFonts } from '../src/build/google-fonts.ts';

const folders: string[] = [];
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'auwla-fonts-'));
  folders.push(made);
  return made;
};
afterEach(() => {
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true });
});

/** A stand-in for the network: what is at each address, by the end of it. Every other has nothing. */
function network(answers: Readonly<Record<string, string>>) {
  const asked: string[] = [];
  const get = (async (address: string) => {
    asked.push(address);
    const found = Object.entries(answers).find(([end]) => address.endsWith(end));
    return found === undefined ? new Response('', { status: 404 }) : new Response(found[1]);
  }) as never;
  return { asked, get };
}

const REGULAR = { 'css2?family=Syne': '@font-face{src: url(https://fonts.gstatic.com/s/syne.ttf) format("truetype")}', '/s/syne.ttf': 'regular' };

it('finds the families a page and its styles ask for, and whether they ask for more weights', () => {
  expect(linkedFonts([
    '<link href="https://fonts.googleapis.com" rel="preconnect"><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,400;1,400&amp;family=IBM+Plex+Mono:wght@400;500&family=Inter:wght@100..900&family=Lora&display=swap" rel="stylesheet">',
    '@import url("https://fonts.googleapis.com/css?family=Syne:700|Fraunces|Cardo:400");',
  ])).toEqual([
    { family: 'Fraunces', weights: false },
    { family: 'IBM Plex Mono', weights: true },
    { family: 'Inter', weights: true },
    { family: 'Lora', weights: false },
    { family: 'Syne', weights: true },
    { family: 'Cardo', weights: false },
  ]);
  expect(linkedFonts(['<html></html>'])).toEqual([]);
});

/** A font file with nothing in it but its axes: the name, the least, the font's own place, the most. */
function fontWith(...axes: readonly (readonly [string, number, number, number])[]): string {
  const view = new DataView(new ArrayBuffer(12 + 16 + 16 + axes.length * 20));
  const write = (at: number, text: string) => [...text].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  view.setUint32(0, 0x00010000);
  view.setUint16(4, 1);
  write(12, 'fvar');
  view.setUint32(20, 28);
  view.setUint16(28 + 4, 16);
  view.setUint16(28 + 8, axes.length);
  view.setUint16(28 + 10, 20);
  axes.forEach(([tag, ...places], index) => {
    write(44 + index * 20, tag);
    places.forEach((place, turn) => view.setInt32(48 + index * 20 + turn * 4, place * 65536));
  });
  const path = join(folder(), 'font.ttf');
  writeFileSync(path, new Uint8Array(view.buffer));
  return path;
}

it('has a font at the places where a browser gets it, and not where its file begins', () => {
  // Bricolage Grotesque begins at its cut for posters, where the letters stand close together.
  const bricolage = fontWith(['opsz', 12, 96, 96], ['wght', 200, 800, 800], ['wdth', 75, 100, 100]);
  expect(axesOf([{ family: 'Bricolage Grotesque', path: bricolage }])).toBe(', "opsz" 14');
  // A font that has no such place is as near to it as it goes, and one that begins there needs nothing.
  expect(axesOf([{ family: 'A', path: fontWith(['opsz', 18, 144, 144]) }])).toBe(', "opsz" 18');
  expect(axesOf([{ family: 'A', path: fontWith(['opsz', 14, 14, 32], ['wght', 100, 400, 900], ['SOFT', 0, 0, 100]) }])).toBe('');
  expect(axesOf([])).toBe('');
});

it('packs a font with all weights as a bold one, so that Android does not thicken it', () => {
  const claim = (font: Buffer) => font.readUInt16BE(12 + 2 * 16 + 4);
  // `OS/2` says how heavy a font is, and `fvar` which weights it has.
  const fontOf = (axis: string): string => {
    const font = Buffer.alloc(12 + 2 * 16 + 8 + 36);
    font.writeUInt32BE(0x00010000, 0);
    font.writeUInt16BE(2, 4);
    font.write('OS/2', 12);
    font.writeUInt32BE(44, 20);
    font.write('fvar', 28);
    font.writeUInt32BE(52, 36);
    font.writeUInt16BE(400, 48);
    font.writeUInt16BE(16, 52 + 4);
    font.writeUInt16BE(1, 52 + 8);
    font.writeUInt16BE(20, 52 + 10);
    font.write(axis, 68);
    const path = join(folder(), 'font.ttf');
    writeFileSync(path, font);
    return path;
  };
  const path = fontOf('wght');
  expect(claim(fontBytes({ family: 'A', path }))).toBe(700);
  // The file kept for the next build stays as Google has it.
  expect(claim(readFileSync(path))).toBe(400);
  // Without weights of its own, a bold is Android's to make.
  expect(claim(fontBytes({ family: 'A', path: fontOf('wdth') }))).toBe(400);
});

it('has a font at the place that its address names', () => {
  const [asked] = linkedFonts(['https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@48,500;48,800']);
  expect(asked).toEqual({ family: 'Bricolage Grotesque', weights: true, places: { opsz: 48 } });
  const path = fontWith(['opsz', 12, 96, 96], ['wght', 200, 800, 800]);
  expect(axesOf([{ ...asked!, path }])).toBe(', "opsz" 48');
  // A range names none.
  expect(linkedFonts(['https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,100..900'])).toEqual([{ family: 'Inter', weights: true }]);
});

it('gets the regular font, once, and puts it in the styles', async () => {
  const root = folder();
  const { asked, get } = network(REGULAR);
  const fonts = await fontFiles([{ family: 'Syne', weights: false }], root, get);
  expect(await fontFiles([{ family: 'Syne', weights: false }], root, get)).toEqual(fonts);
  expect(fontStyles([...fonts, { ...fonts[0]!, family: 'Space Grotesk' }])).toBe(
    '@font-face{font-family:"Syne";src:url(./fonts/Syne.ttf) format("truetype")}\n'
    + '@font-face{font-family:"Space Grotesk";src:url(./fonts/Space-Grotesk.ttf) format("truetype")}',
  );
  expect(asked).toHaveLength(2);
});

it('gets the font with all weights for an app that asks for more than one', async () => {
  const { get } = network({
    ...REGULAR,
    'ofl/syne/METADATA.pb': 'filename: "Syne-Italic[wght].ttf"\nfilename: "Syne[wght].ttf"',
    'ofl/syne/Syne%5Bwght%5D.ttf': 'all weights',
  });
  const [font] = await fontFiles([{ family: 'Syne', weights: true }], folder(), get);
  expect(readFileSync(font!.path, 'utf8')).toBe('all weights');
});

it('takes the regular one where there is none with all weights, or a very large one', async () => {
  const about = { 'ofl/syne/METADATA.pb': 'filename: "Syne[wght].ttf"' };
  for (const answers of [REGULAR, { ...REGULAR, ...about, 'Syne%5Bwght%5D.ttf': 'x'.repeat(800_000) }]) {
    const [font] = await fontFiles([{ family: 'Syne', weights: true }], folder(), network(answers).get);
    expect(readFileSync(font!.path, 'utf8')).toBe('regular');
    expect(basename(font!.path)).toBe('Syne-weights.ttf');
  }
});

it('builds without a font it cannot have, and says so', async () => {
  const warned = spyOn(console, 'warn').mockImplementation(() => {});
  const get = (async () => new Response('', { status: 403 })) as never;
  expect(await fontFiles([{ family: 'Fraunces', weights: true }], folder(), get)).toEqual([]);
  expect(warned.mock.calls[0]![0]).toContain('"Fraunces" could not be had');
  warned.mockRestore();
});
