/** The Google Fonts an app links to, in its native build (`src/google-fonts.ts`). No test asks Google. */
import { afterEach, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fontStyles, linkedFamilies } from '../src/google-fonts.ts';

const folders: string[] = [];
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'auwla-fonts-'));
  folders.push(made);
  return made;
};
afterEach(() => {
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true });
});

it('finds the families a page and its styles ask for', () => {
  expect(linkedFamilies([
    '<link href="https://fonts.googleapis.com" rel="preconnect"><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,400;1,400&amp;family=IBM+Plex+Mono:wght@400&display=swap" rel="stylesheet">',
    '@import url("https://fonts.googleapis.com/css?family=Syne:700|Fraunces");',
  ])).toEqual(['Fraunces', 'IBM Plex Mono', 'Syne']);
  expect(linkedFamilies(['<html></html>'])).toEqual([]);
});

it('puts the font in the styles, and asks for it once', async () => {
  const root = folder();
  const asked: string[] = [];
  const get = (async (address: string) => {
    asked.push(address);
    return new Response(address.includes('css2') ? '@font-face{src: url(https://fonts.gstatic.com/s/syne.ttf) format("truetype")}' : 'font');
  }) as never;
  const css = '@font-face{font-family:"Syne";src:url(data:font/ttf;base64,Zm9udA==) format("truetype")}';
  expect(await fontStyles(['Syne'], root, get)).toBe(css);
  expect(await fontStyles(['Syne'], root, get)).toBe(css);
  expect(asked).toEqual(['https://fonts.googleapis.com/css2?family=Syne', 'https://fonts.gstatic.com/s/syne.ttf']);
});

it('builds without a font it cannot have, and says so', async () => {
  const warned = spyOn(console, 'warn').mockImplementation(() => {});
  const get = (async () => new Response('', { status: 403 })) as never;
  expect(await fontStyles(['Fraunces'], folder(), get)).toBe('');
  expect(warned.mock.calls[0]![0]).toContain('"Fraunces" could not be had');
  warned.mockRestore();
});
