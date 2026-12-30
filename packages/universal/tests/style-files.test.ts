/** The CSS files that an app imports, as the native build reads them (`src/build/style-files.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { styleFilesOf } from '../src/build/style-files.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** What `code` in `src/App.auwla` imports, in a project with these files. */
function stylesOf(code: string, files: Readonly<Record<string, string>>): { path: string; pieces: string[]; from: string[] }[] {
  const root = mkdtempSync(join(tmpdir(), 'auwla-style-files-'));
  folders.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return [...styleFilesOf(code, './src/App.auwla', root).values()].map(({ path, pieces }) => ({
    path, pieces: pieces.map(({ css }) => css), from: pieces.map(({ source }) => relative(root, source).replaceAll('\\', '/')),
  }));
}

it('reads a file of the app, and passes over what is no style', () => {
  expect(stylesOf("import './theme.css';\nimport './other.ts';\nimport './missing.css';\n", { 'src/theme.css': '.a{top:0}', 'src/other.ts': '' })).toEqual([
    { path: './src/theme.css', pieces: ['.a{top:0}'], from: ['src/theme.css'] },
  ]);
});

it('reads the styles of packages, whichever way a package names them', () => {
  const files = {
    'node_modules/plain/package.json': '{"name":"plain"}',
    'node_modules/plain/dist/a.css': '.plain{}',
    'node_modules/@own/cards/package.json': '{"name":"@own/cards","exports":{"./css":{"style":"./cards.css"}}}',
    'node_modules/@own/cards/cards.css': '.card{}',
    'node_modules/@auwla/looks/package.json': '{"name":"@auwla/looks"}',
    'node_modules/@auwla/looks/looks.css': '.look{}',
  };
  // Auwla's own packages say it by the name of the file.
  expect(stylesOf("import '@auwla/looks/looks.css';\nimport '@auwla/looks';\n", files).map(({ pieces }) => pieces)).toEqual([['.look{}']]);
  expect(stylesOf("import 'plain/dist/a.css';\nimport '@own/cards/css';\n", files)).toEqual([
    { path: './package-styles/plain/dist/a.css', pieces: ['.plain{}'], from: ['node_modules/plain/dist/a.css'] },
    { path: './package-styles/@own/cards/cards.css', pieces: ['.card{}'], from: ['node_modules/@own/cards/cards.css'] },
  ]);
});

it('puts what a file imports before its own, in the layer and for the screens it is asked for', () => {
  const [file] = stylesOf("import './theme.css';", {
    'src/theme.css': "@import './colors.css';\n@import url(\"wide.css\") layer(base) supports(display: grid) (width > 600px);\n.own{}",
    'src/colors.css': '.colors{}',
    'src/wide.css': '.wide{}',
  });
  expect(file!.from).toEqual(['src/colors.css', 'src/wide.css', 'src/theme.css']);
  expect(file!.pieces[0]).toBe('.colors{}');
  expect(file!.pieces[1]).toBe('@layer base{@supports (display: grid){@media (width > 600px){.wide{}}}}');
  // Its own styles stay on their lines.
  expect(file!.pieces[2]!.split('\n')[2]).toBe('.own{}');
  expect(file!.pieces[2]).not.toContain('@import');
});

it('ends where two files import each other', () => {
  const [file] = stylesOf("import './a.css';", { 'src/a.css': "@import './b.css';.a{}", 'src/b.css': "@import './a.css';.b{}" });
  expect(file!.from).toEqual(['src/b.css', 'src/a.css']);
});

it('names a picture by its way from where the style goes', () => {
  const [file] = stylesOf("import './theme.css';", { 'src/theme.css': '.a{background:url(./paper.png)}.b{background:url(https://a.test/b.png)}', 'src/paper.png': '' });
  expect(file!.pieces[0]).toBe('.a{background:url("../../../src/paper.png")}.b{background:url(https://a.test/b.png)}');
});

it('finds a picture that is named from the root of the server, in `public/`', () => {
  const [file] = stylesOf("import './theme.css';", { 'src/theme.css': '.a{background:url(/paper.png)}.b{background:url(//a.test/b.png)}.c{background:url("/gone.png")}', 'public/paper.png': '' });
  expect(file!.pieces[0]).toBe('.a{background:url("../../../public/paper.png")}.b{background:url(//a.test/b.png)}.c{background:url("/gone.png")}');
});
