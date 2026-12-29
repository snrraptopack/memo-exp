/**
 * The CSS files that an app imports, its own and those of packages:
 *
 *     import './theme.css';
 *     import 'photoswipe/style.css';
 *
 * They are rewritten for Lynx as the styles in an `.auwla` file are (`css/lynx-css.ts`). So the build reads them itself, and
 * writes them beside the compiled modules. What one file takes from another, `@import './colors.css'`, is a piece of its own,
 * so a message can name the file and the line that something is written on.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { parse } from 'css-tree';
import { nativeFile } from './native-files.ts';
import { importsToRun } from './module-imports.ts';

/** The text of one file, as it goes into the app. */
export interface StylePiece {
  /** The file it is written in. */
  readonly source: string;
  /** Its text. Each line is on the one it has in the file. */
  readonly css: string;
}

/** A CSS file that something imports, with what it takes from others before its own. */
export interface StyleFile {
  /** Where it goes, in the folder that the build works in: `./src/theme.css`. */
  readonly path: string;
  readonly pieces: readonly StylePiece[];
}

/** Where the files of packages go. Not in a folder `node_modules`, where the bundler would look for the packages themselves. */
const PACKAGES_FOLDER = './package-styles';

/** How deep the folder is that a build works in, `.auwla/native`, for the way from a style there to a picture. */
export const WORK_FOLDER = '.auwla/native';

/** The files that `code` imports, a module at `path` in the project `root`, each by how the module calls it. */
export function styleFilesOf(code: string, path: string, root: string): Map<string, StyleFile> {
  const found = new Map<string, StyleFile>();
  // Most modules import none, and need not be read for it.
  if (!/\bimport\s*["']/.test(code)) {
    return found;
  }
  for (const specifier of importsToRun(code)) {
    const file = styleFileAt(specifier, join(root, dirname(path)));
    if (file !== undefined) {
      const at = pathOf(file, root);
      found.set(specifier, { path: at, pieces: piecesOf(file, at, root) });
    }
  }
  return found;
}

/** The CSS file that `specifier` is in a file of `folder`. Undefined for any other kind of file, and where there is none. */
function styleFileAt(specifier: string, folder: string): string | undefined {
  if (/^\.\.?\//.test(specifier)) {
    const file = resolve(folder, specifier);
    return file.endsWith('.css') && existsSync(file) ? file : undefined;
  }
  // Auwla's own packages have no styles behind a name that does not say so.
  if (/^[a-z][a-z\d+.-]*:|^\/|^@auwla\/(?!.*\.css$)/i.test(specifier)) {
    return undefined;
  }
  const file = fileInPackage(specifier, folder);
  return file?.endsWith('.css') === true ? file : undefined;
}

/** The file that a package has for `specifier`: `swiper/css`. */
function fileInPackage(specifier: string, folder: string): string | undefined {
  const require = createRequire(join(folder, 'any.js'));
  try {
    return require.resolve(specifier);
  } catch {
    // One that only names its style for bundlers: `"exports": { "./style.css": { "style": "./dist/style.css" } }`.
  }
  const [name = ''] = /^(?:@[^/]+\/)?[^/]+/.exec(specifier) ?? [];
  const home = (require.resolve.paths(name) ?? []).map((modules) => join(modules, name)).find((at) => existsSync(join(at, 'package.json')));
  if (home === undefined) {
    return undefined;
  }
  const { exports, style } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as { exports?: unknown; style?: string };
  const inside = `.${specifier.slice(name.length)}`;
  const named = firstFile(isRecord(exports) ? exports[inside] : undefined) ?? (inside === '.' ? style : inside);
  const file = named === undefined ? undefined : join(home, named);
  return file !== undefined && existsSync(file) ? file : undefined;
}

/** What a package gives a bundler that asks for styles, out of its conditions. */
function firstFile(target: unknown): string | undefined {
  if (typeof target === 'string') {
    return target;
  }
  return isRecord(target) ? ['style', 'import', 'default'].map((name) => firstFile(target[name])).find((file) => file !== undefined) : undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** Where a file goes in the folder that the build works in. */
function pathOf(file: string, root: string): string {
  const [, inPackage] = /^.*[\\/]node_modules[\\/](.*)$/.exec(file) ?? [];
  const inProject = relative(root, file);
  // One beside the project, in a workspace, goes by its whole path, which no other has.
  const named = inPackage ?? (inProject.startsWith('..') || isAbsolute(inProject) ? file.replace(/^[A-Za-z]:/, '') : undefined);
  return named === undefined ? `./${inProject.replaceAll('\\', '/')}` : `${PACKAGES_FOLDER}/${named.replaceAll('\\', '/').replace(/^\//, '')}`;
}

/** What `file` takes from other files, and its own text, for one that goes to `path`. */
function piecesOf(file: string, path: string, root: string, around: readonly string[] = []): StylePiece[] {
  const source = nativeFile(file);
  const css = readFileSync(source, 'utf8');
  const pieces: StylePiece[] = [];
  let own = css;
  if (/@import\b/i.test(css)) {
    const sheet = parse(css, { positions: true, parseValue: false, parseRulePrelude: false, parseAtrulePrelude: false });
    const rules = sheet.type === 'StyleSheet' ? sheet.children.toArray() : [];
    for (const rule of rules) {
      if (rule.type !== 'Atrule' || rule.name.toLowerCase() !== 'import' || rule.loc === undefined || rule.loc === null) {
        continue;
      }
      const [start, end] = [rule.loc.start.offset, rule.loc.end.offset];
      const imported = importOf(css.slice(start, end));
      const target = imported === undefined ? undefined : styleFileAt(plainSpecifier(imported.specifier, dirname(file)), dirname(file));
      if (imported === undefined || target === undefined || target === file || around.includes(target)) {
        continue;
      }
      pieces.push(...piecesOf(target, path, root, [...around, file]).map((piece) => ({ ...piece, css: `${imported.before}${piece.css}${imported.after}` })));
      // All else stays on its line.
      own = own.slice(0, start) + css.slice(start, end).replace(/[^\n]/g, ' ') + own.slice(end);
    }
  }
  return [...pieces, { source, css: withFilesAt(own, dirname(file), path, root) }];
}

/** `@import 'colors.css'` means the file beside this one, where there is one. */
function plainSpecifier(specifier: string, folder: string): string {
  return !/^(?:\.|\/|[a-z][a-z\d+.-]*:)/i.test(specifier) && existsSync(join(folder, specifier)) ? `./${specifier}` : specifier;
}

/** An `@import`: the file, its layer and that layer's name, the `supports()`, and the screens it is for. */
const IMPORT = /^@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s"');]+))\s*\)?\s*(layer(?:\(\s*([^)]*?)\s*\))?(?![\w-]))?\s*(?:supports\(((?:[^()]|\([^()]*\))*)\))?\s*([^;]*);?$/is;

/** What an `@import` names, and what its styles stand in then: `@import './wide.css' layer(base) (width > 600px)`. */
function importOf(text: string): { readonly specifier: string; readonly before: string; readonly after: string } | undefined {
  const [whole, double, single, bare, layer, inLayer = '', supported, screens = ''] = IMPORT.exec(text) ?? [];
  if (whole === undefined) {
    return undefined;
  }
  const around = [
    ...(layer === undefined ? [] : [`@layer ${inLayer}`]),
    ...(supported === undefined ? [] : [`@supports ${/^\s*(?:\(|not\b)/.test(supported) ? supported : `(${supported})`}`]),
    ...(screens.trim() === '' ? [] : [`@media ${screens.trim()}`]),
  ];
  return {
    specifier: double ?? single ?? bare ?? '',
    before: around.map((one) => `${one}{`).join(''),
    after: '}'.repeat(around.length),
  };
}

/** Where Vite has the files that a page names from the root of its server: `/paper.png`. */
export const PUBLIC_FOLDER = 'public';

/** `css` with another way to each picture and font that it names, `url(./paper.png)`: the style is in another folder now. */
export function withFilesAt(css: string, folder: string, path: string, root: string): string {
  return css.replace(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]*))\s*\)/g, (whole, double?: string, single?: string, bare?: string) => {
    const named = double ?? single ?? bare ?? '';
    const [, file = '', rest = ''] = /^([^?#]*)(.*)$/s.exec(named) ?? [];
    if (file === '' || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(file)) {
      return whole;
    }
    const target = nativeFile(file.startsWith('/') ? join(root, PUBLIC_FOLDER, file) : resolve(folder, file));
    if (!existsSync(target)) {
      return whole;
    }
    const from = posix.join(root.replaceAll('\\', '/'), WORK_FOLDER, posix.dirname(path));
    return `url("${relative(from, target).replaceAll('\\', '/')}${rest}")`;
  });
}
