/** The Google Fonts an app links to, in its native build (`src/build/google-fonts.ts`). No test asks Google. */
import { afterEach, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fontFiles, fontStyles, linkedFonts } from '../src/build/google-fonts.ts';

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

it('gets the regular font, once, and puts it in the styles', async () => {
  const root = folder();
  const { asked, get } = network(REGULAR);
  const fonts = await fontFiles([{ family: 'Syne', weights: false }], root, get);
  expect(await fontFiles([{ family: 'Syne', weights: false }], root, get)).toEqual(fonts);
  expect(fontStyles(fonts)).toBe(`@font-face{font-family:"Syne";src:url(data:font/ttf;base64,${btoa('regular')}) format("truetype")}`);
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
