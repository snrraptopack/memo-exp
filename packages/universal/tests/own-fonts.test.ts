/** The fonts an app brings itself, with `@font-face`, in its native build (`src/build/own-fonts.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ownFonts, withoutFaces } from '../src/build/own-fonts.ts';
import { withFilesAt } from '../src/build/style-files.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A font with nothing in it but, for one with all weights, the axis that says so. */
function fontFile(hasWeights: boolean): Buffer {
  const font = Buffer.alloc(12 + 16 + 16 + 20);
  font.writeUInt32BE(0x00010000, 0);
  if (hasWeights) {
    font.writeUInt16BE(1, 4);
    font.write('fvar', 12);
    font.writeUInt32BE(28, 20);
    font.writeUInt16BE(16, 28 + 4);
    font.writeUInt16BE(1, 28 + 8);
    font.writeUInt16BE(20, 28 + 10);
    font.write('wght', 44);
  }
  return font;
}

/** What the CSS of `src/App.auwla` brings, in a project with these files. Those named `all-…` have all weights. */
function fontsOf(css: string, files: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), 'auwla-own-fonts-'));
  folders.push(root);
  for (const file of files) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), fontFile(basename(file).startsWith('all-')));
  }
  const path = './src/App.auwla.css';
  return ownFonts([{ css: withFilesAt(css, join(root, 'src'), path, root), path }], root).map(({ family, path: file, styles = {} }) => ({
    family, file: basename(file), styles: Object.fromEntries(Object.entries(styles).map(([style, at]) => [style, basename(at)])), path: file,
  }));
}

const face = (family: string, file: string, rest = '') => `@font-face { font-family: ${family}; src: url(${file}); ${rest} }\n`;

it('has the regular file for a family, with the real bold and italic beside it', () => {
  const files = ['light', 'regular', 'bold', 'black', 'italic', 'bold-italic'].map((name) => `src/${name}.woff2`);
  const css = [
    face("'My Own'", './light.woff2', 'font-weight: 300'), face('"My Own"', './regular.woff2', 'font-weight: normal'),
    face('My Own', './black.woff2', 'font-weight: 900'), face('My Own', './bold.woff2', 'font-weight: bold'),
    face('My Own', './italic.woff2', 'font-style: italic'), face('My Own', './bold-italic.woff2', 'font-style: oblique 10deg; font-weight: 700'),
  ].join('');
  expect(fontsOf(css, files)).toMatchObject([
    { family: 'My Own', file: 'regular.woff2', styles: { bold: 'bold.woff2', italic: 'italic.woff2', bold_italic: 'bold-italic.woff2' } },
  ]);
});

it('has a file with all weights as its own bold', () => {
  const css = face('Own', './all-upright.ttf', 'font-weight: 100 900') + face('Own', './all-slanted.ttf', 'font-weight: 100 900; font-style: italic') + face('Own', './bold.ttf', 'font-weight: 700');
  expect(fontsOf(css, ['src/all-upright.ttf', 'src/all-slanted.ttf', 'src/bold.ttf'])).toMatchObject([
    { file: 'all-upright.ttf', styles: { italic: 'all-slanted.ttf' } },
  ]);
});

it('has the part with the Latin letters of a font that is split by them', () => {
  const css = face('Own', './greek.woff2', 'unicode-range: U+0370-03FF') + face('Own', './latin.woff2', 'unicode-range: U+0000-00FF, U+0131');
  expect(fontsOf(css, ['src/greek.woff2', 'src/latin.woff2'])).toMatchObject([{ file: 'latin.woff2', styles: {} }]);
  // One for signs alone has none, and is taken as it is.
  expect(fontsOf(face('Signs', './signs.woff2', 'unicode-range: U+E0??'), ['src/signs.woff2'])).toMatchObject([{ file: 'signs.woff2' }]);
});

it('takes the first file that a native page can have, from `public/` and out of the CSS itself too', () => {
  const css = '@font-face{font-family:Old;src:url(old.eot);src:url("old.eot?#iefix") format("embedded-opentype"),url(old.svg#old) format("svg"),url("old.woff?v=2") format("woff"),url(old.ttf)}'
    + `${face('Shared', '/fonts/shared.woff2')}@media screen{${face('Arrows', `data:application/font-woff;charset=utf-8;base64,${fontFile(false).toString('base64')}`)}}`;
  const fonts = fontsOf(css, ['src/old.eot', 'src/old.svg', 'src/old.woff', 'src/old.ttf', 'public/fonts/shared.woff2']);
  expect(fonts).toMatchObject([{ family: 'Old', file: 'old.woff' }, { family: 'Shared', file: 'shared.woff2' }, { family: 'Arrows' }]);
  expect(readFileSync(fonts[2]!.path)).toEqual(fontFile(false));
});

it('leaves a font alone that is not on this PC, and takes away the rules of those it has', () => {
  const css = `${face('Far', 'https://example.com/far.woff2')}.a{top:0}\n${face('"Own"', './own.ttf')}.b{top:1px}`;
  expect(fontsOf(css, ['src/own.ttf']).map(({ family }) => family)).toEqual(['Own']);
  const left = withoutFaces(css, new Set(['Own']));
  expect(left).toContain('far.woff2');
  expect(left).not.toContain('own.ttf');
  expect(left).toContain('.a{top:0}\n');
  expect(left).toContain('.b{top:1px}');
  expect(left.split('\n')).toHaveLength(css.split('\n').length);
});
