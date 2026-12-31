/** The pictures of `public/` in the bundle of an app without a server (`src/build/public-files.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { givePublicFiles, mediaAddress } from '../lynx/tree/media-address';
import { drawingsOf, publicPictures } from '../src/build/public-files.ts';

const root = mkdtempSync(join(tmpdir(), 'auwla-public-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
for (const file of ['logo.png', 'other.png', 'flags/gh.svg', 'flags/ke.svg', 'people/ama.jpg', 'words.txt', 'flags/notes.txt']) {
  mkdirSync(join(root, 'public', dirname(file)), { recursive: true });
  writeFileSync(join(root, 'public', file), '');
}

it('has each picture that the code names, and no other', () => {
  expect(publicPictures('["img", ["src", "/logo.png"]]; load("/words.txt")', root)).toEqual(['/logo.png']);
  expect(publicPictures('const a = "logo.png";', root)).toEqual([]);
  expect(publicPictures('const a = "/elsewhere.png";', root)).toEqual([]);
});

it('has a whole folder where only the page knows which of it is shown', () => {
  expect(publicPictures('src = `/flags/${code}.svg`', root)).toEqual(['/flags/gh.svg', '/flags/ke.svg']);
  expect(publicPictures("src = '/flags/' + code + '.svg'", root)).toEqual(['/flags/gh.svg', '/flags/ke.svg']);
  // A link to a page is no folder of pictures, and the root is no folder that all of it goes with.
  expect(publicPictures('`/people/ama`; `/${page}`', root)).toEqual([]);
});

it('finds what is in the drawings of an app: those it imports, and those of `public/` that it names', () => {
  const chart = join(root, 'chart.svg').replaceAll('\\', '/');
  writeFileSync(chart, '<svg><text>March</text></svg>');
  writeFileSync(join(root, 'public', 'flags', 'gh.svg'), '<svg><image/></svg>');
  const modules = [`import chart from ${JSON.stringify(chart)};`, 'src = "/flags/gh.svg"; import gone from "/gone.svg";'];
  expect(drawingsOf(modules, root)).toBe('<svg><text>March</text></svg>\n<svg><image/></svg>');
  expect(drawingsOf(['import logo from "./logo.svg";'], root)).toBe('');
});

it('gives the page such a picture by the address that it has in a browser', () => {
  givePublicFiles({ '/logo.png': 'data:image/png;base64,AAAA' });
  expect(mediaAddress('/logo.png')).toBe('data:image/png;base64,AAAA');
  expect(mediaAddress('/logo.png?v=2')).toBe('data:image/png;base64,AAAA');
  expect(mediaAddress('/logo2.png')).toBe('/logo2.png');
  expect(mediaAddress(null)).toBe('');
});
