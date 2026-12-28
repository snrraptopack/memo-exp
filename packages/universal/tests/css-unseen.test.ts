/** Which styles a native build says are not shown, and where (`src/css/css-unseen.ts`, `src/build/unseen-styles.ts`). */
import { afterAll, afterEach, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unseenStyles, warnOfUnseen } from '../src/build/unseen-styles.ts';
import { unseenIn } from '../src/css/css-unseen.ts';

const said = (css: string) => unseenIn(css).map(({ line, text, on }) => `${line}: ${text}${on === undefined ? '' : ` (${on})`}`);

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function projectOf(files: Readonly<Record<string, string>>): { root: string; pieces: { source: string; css: string }[] } {
  const root = mkdtempSync(join(tmpdir(), 'auwla-unseen-'));
  folders.push(root);
  const pieces = Object.entries(files).map(([path, css]) => {
    const source = join(root, path);
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, css);
    return { source, css };
  });
  return { root, pieces };
}

it('names each style that Lynx has nothing for, by its line', () => {
  expect(said('.a { color: red; columns: 2 }\n.b {\n  float: left;\n  mix-blend-mode: multiply;\n}')).toEqual([
    '1: columns: 2', '3: float: left', '4: mix-blend-mode: multiply',
  ]);
  expect(said('.a { /* columns: 2; */\n content: "; float: left";\n .b & { tab-size: 2 } }')).toEqual(['3: tab-size: 2']);
  // In an `.auwla` file one value may stand for more than one size of window.
  expect(said('.a { float: none @.wide:left; padding: 1px @.wide:2px }')).toEqual(['1: float: none @.wide:left']);
});

it('says nothing of a style that the build writes in other words, or that the page takes care of', () => {
  expect(said(`
    .a { inset: 0; place-items: center; inline-size: 10px; border-block: 1px solid red; outline: 2px solid red; outline-offset: 2px }
    .b { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; background: linear-gradient(red, blue); -webkit-background-clip: text }
    .c { grid-template-areas: "a b"; position: sticky; top: 0; font: inherit; all: unset; container-type: inline-size }
    .d { filter: drop-shadow(0 1px 2px red); background: white }
    .e { filter: drop-shadow(0 1px 2px red); font-size: 40px }
    .a:focus-visible, .a:not(:first-child), .a::before, .a:has(.b), .a:checked { color: red }
    @media (width > 600px) { .a { --any: 1 } }
    @supports (display: grid) { .a { gap: 1px } }
  `)).toEqual([]);
});

it('says nothing of a style that has no look, or that is for elsewhere', () => {
  expect(said(`
    .a { cursor: pointer; user-select: none; will-change: transform; -webkit-font-smoothing: antialiased; touch-action: none; float: none; columns: auto }
    .a::-webkit-scrollbar, .a::selection, .a:visited { color: red }
    @media print { .a { float: left } }
    @font-face { font-family: Own; src: url(a.woff2); font-display: swap }
  `)).toEqual([]);
  // The one that counts comes after an older way.
  expect(said('.a { width: 10px; mask: url(a.svg); mask: url(a.png) }')).toEqual([]);
});

it('names the values that Lynx takes and shows as something else, and where it does so', () => {
  expect(said('.a { background: url("a.svg#x") }\n.b { grid-template-columns: subgrid }\n.c { filter: blur(2px) sepia(1) }')).toEqual([
    '1: background: url("a.svg#x")', '2: grid-template-columns: subgrid', '3: filter: blur(2px) sepia(1)',
  ]);
  expect(said('.a { box-shadow: inset 0 2px 8px red; filter: brightness(1.2) }')).toEqual([
    '1: box-shadow: inset 0 2px 8px red (desktop)', '1: filter: brightness(1.2) (desktop)',
  ]);
  expect(said('.a { -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px) }\n.b { backdrop-filter: saturate(2) }\n.c { backdrop-filter: none }')).toEqual([
    '1: backdrop-filter: blur(4px) (desktop)', '2: backdrop-filter: saturate(2)',
  ]);
  // Half of what it needs.
  expect(said('.a { outline-offset: 2px }')).toEqual(['1: outline-offset: 2px']);
});

it('knows the styles of a drawing, and how they move', () => {
  expect(said('.a { fill: none; stroke: currentColor; stroke-width: 2px } .a path { opacity: .5; stop-color: red } circle { r: 4px; transform: rotate(4deg) }')).toEqual([]);
  expect(said('.a { transition: fill .2s; vector-effect: non-scaling-stroke }\n@keyframes draw { to { stroke-dashoffset: 0; opacity: 1 } }')).toEqual(['1: vector-effect: non-scaling-stroke']);
});

it('names the selectors and rules that never count', () => {
  expect(said('.a::first-letter, .a { color: red }\n@starting-style { .a { opacity: 0 } }')).toEqual(['1: .a::first-letter', '2: @starting-style']);
});

it('has a line for each style of a file, and calls a file of a package by the name it is imported by', () => {
  const { root, pieces } = projectOf({
    'src/App.auwla': 'component App() {\n  <p class="a">"float: left; {"</p>\n}\n\n<style>\n  .a { float: left }\n  .b { float: left }\n</style>\n',
    'node_modules/fancy-cards/dist/style.css': '.card { mix-blend-mode: multiply }',
  });
  expect(unseenStyles(pieces, root)).toEqual([
    'src/App.auwla:6, 7: float: left',
    'fancy-cards/dist/style.css:1: mix-blend-mode: multiply',
  ]);
});

const warn = spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => warn.mockClear());

it('warns once of each style, however often the app is built again', () => {
  const { root, pieces } = projectOf({ 'a.css': '.a { float: left }' });
  warnOfUnseen(pieces, root);
  expect(warn.mock.calls).toEqual([['auwla: a native page does not show these styles as they are written:\n  a.css:1: float: left']]);

  // It is on another line after a change, and there is one more.
  writeFileSync(pieces[0]!.source, '\n.a { float: left }\n.b { columns: 2 }');
  warnOfUnseen(pieces, root);
  warnOfUnseen(pieces, root);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls[1]).toEqual(['auwla: a native page does not show these styles as they are written:\n  a.css:3: columns: 2']);
});

it('lists the first twenty, and counts the rest', () => {
  const { root, pieces } = projectOf({ 'a.css': Array.from({ length: 23 }, (_, index) => `.a { columns: ${index + 2} }`).join('\n') });
  warnOfUnseen(pieces, root);
  const lines = String(warn.mock.calls[0]![0]).split('\n');
  expect(lines).toHaveLength(22);
  expect(lines.at(-1)).toBe('  and 3 more');
});
