/**
 * The fonts that an app brings itself, with `@font-face` in its own CSS or in a package's:
 *
 *     @font-face { font-family: Own; src: url(./own.woff2) format('woff2'); font-weight: 100 900 }
 *
 * They go into the native build as those of Google do (`google-fonts.ts`), and take the place of such rules: Lynx takes one
 * file for a family, whatever a rule says of its weight or its letters, and reads no `.woff2`.
 *
 * **The one file** is the upright one nearest to the regular weight. Of a font that is split by its letters
 * (`unicode-range`), it is the part with the Latin ones. A file with all weights is used for each. Otherwise a real bold and
 * italic go along for Android, which takes one for each, and the desktop makes a bold and an italic of the regular one.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse, walk, type Atrule, type CssNode } from 'css-tree';
import { FONTS_CACHE, hasWeights, type FontFile, type FontStyle } from './google-fonts.ts';
import { WORK_FOLDER, type StylePiece } from './style-files.ts';

/** A file that a rule names, and what the rule says of it. */
interface Face {
  readonly path: string;
  readonly isItalic: boolean;
  /** The lightest and the heaviest weight it is for. */
  readonly weights: readonly [number, number];
  readonly hasLatin: boolean;
}

const REGULAR = 400;
const BOLD = 700;
/** The lightest weight that is shown in bold letters. */
const LEAST_BOLD = 600;

const FONT_FACE = /@font-face\b/i;

/** The kinds of file that can be brought in. */
const FONT_NAME = /\.(?:ttf|otf|woff2?)$/i;
const FONT_IN_TEXT = /^data:[^,]*(?:font|octet-stream)[^,]*;base64,/i;

/** The fonts of an app in `root`, by its styles, each with where it goes (`path`). */
export function ownFonts(sheets: readonly (Pick<StylePiece, 'css'> & { readonly path: string })[], root: string): FontFile[] {
  const families = new Map<string, Face[]>();
  for (const { css, path } of sheets) {
    for (const rule of facesIn(css)) {
      const { family, face } = faceOf(rule, join(root, WORK_FOLDER, dirname(path)), root);
      if (family !== '' && face !== undefined) {
        families.set(family, [...families.get(family) ?? [], face]);
      }
    }
  }
  return [...families].map(([family, faces]) => fontOf(family, faces));
}

/** `css` without the rules for fonts of `families`. All else stays on its line. */
export function withoutFaces(css: string, families: ReadonlySet<string>): string {
  let result = css;
  for (const rule of facesIn(css)) {
    if (families.has(plainText(saidIn(rule).get('font-family') ?? ''))) {
      const [start, end] = [rule.loc!.start.offset, rule.loc!.end.offset];
      result = result.slice(0, start) + css.slice(start, end).replace(/[^\n]/g, ' ') + result.slice(end);
    }
  }
  return result;
}

/** The `@font-face` rules in `css`. */
function facesIn(css: string): Atrule[] {
  const found: Atrule[] = [];
  if (FONT_FACE.test(css)) {
    walk(parse(css, { positions: true, parseValue: false, parseRulePrelude: false, parseAtrulePrelude: false }), {
      visit: 'Atrule',
      enter(rule: CssNode) {
        if (rule.type === 'Atrule' && rule.name.toLowerCase() === 'font-face') {
          found.push(rule);
        }
      },
    });
  }
  return found;
}

/** What a rule says, by the names of its properties. */
function saidIn(rule: Atrule): Map<string, string> {
  return new Map((rule.block?.children.toArray() ?? []).flatMap((node) => (
    node.type === 'Declaration' && node.value.type === 'Raw' ? [[node.property.toLowerCase(), node.value.value.trim()] as const] : []
  )));
}

/** The family that a rule is for, and its file if there is one on this PC that can be read. `folder` is where its style goes. */
function faceOf(rule: Atrule, folder: string, root: string): { readonly family: string; readonly face?: Face } {
  const said = saidIn(rule);
  const family = plainText(said.get('font-family') ?? '');
  const path = [...(said.get('src') ?? '').matchAll(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]*))\s*\)/gi)]
    .map(([, double, single, bare]) => fileOf(double ?? single ?? bare ?? '', folder, root))
    .find((file) => file !== undefined);
  if (path === undefined) {
    return { family };
  }
  const weights = (said.get('font-weight') ?? '').split(/\s+/).map((weight) => ({ normal: REGULAR, bold: BOLD })[weight] ?? Number(weight || NaN));
  const [from = REGULAR, to = from] = weights.filter((weight) => !Number.isNaN(weight));
  return {
    family,
    face: { path, isItalic: /^(?:italic|oblique)/i.test(said.get('font-style') ?? ''), weights: [from, to], hasLatin: hasLatin(said.get('unicode-range')) },
  };
}

/** The file that a rule names. One written into the CSS itself, as Swiper has its arrows, becomes a file. */
function fileOf(named: string, folder: string, root: string): string | undefined {
  if (FONT_IN_TEXT.test(named)) {
    const font = Buffer.from(named.slice(named.indexOf(',') + 1), 'base64');
    const cache = join(root, FONTS_CACHE);
    const path = join(cache, `${createHash('sha256').update(font).digest('hex').slice(0, 16)}.font`);
    if (!existsSync(path)) {
      mkdirSync(cache, { recursive: true });
      writeFileSync(path, font);
    }
    return path;
  }
  const [file = ''] = named.split(/[?#]/);
  const path = resolve(folder, file);
  return FONT_NAME.test(file) && !/^[a-z][a-z\d+.-]+:/i.test(file) && existsSync(path) ? path : undefined;
}

/** Whether a rule is for the letter A: `U+0000-00FF, U+0131`, or `U+4?`. Without such a list it is for all. */
function hasLatin(ranges: string | undefined): boolean {
  return ranges === undefined || ranges.split(',').some((range) => {
    const [from = '', to = from] = range.trim().replace(/^u\+/i, '').split('-');
    const letter = 0x41;
    return parseInt(from.replaceAll('?', '0'), 16) <= letter && letter <= parseInt(to.replaceAll('?', 'F'), 16);
  });
}

/** The font of a family, out of all files that rules have for it. */
function fontOf(family: string, all: readonly Face[]): FontFile {
  const latin = all.filter((face) => face.hasLatin);
  const faces = latin.length > 0 ? latin : all;
  const [upright, italic] = [false, true].map((isItalic) => faces.filter((face) => face.isItalic === isItalic)) as [Face[], Face[]];
  const { path } = nearest(upright.length > 0 ? upright : italic, REGULAR)!;

  const styles: Partial<Record<FontStyle, string>> = {};
  const add = (style: FontStyle, face: Face | undefined) => {
    if (face !== undefined && face.path !== path && !Object.values(styles).includes(face.path)) {
      styles[style] = face.path;
    }
  };
  const isBold = ({ weights }: Face) => weights[1] >= LEAST_BOLD;
  // A file with all weights is its own bold.
  if (!hasWeights(path)) {
    add('bold', nearest(upright.filter(isBold), BOLD));
  }
  if (upright.length > 0) {
    add('italic', nearest(italic, REGULAR));
    if (styles.italic === undefined || !hasWeights(styles.italic)) {
      add('bold_italic', nearest(italic.filter(isBold), BOLD));
    }
  }
  return { family, path, ...(Object.keys(styles).length === 0 ? {} : { styles }) };
}

/** The one for `weight`, or the nearest to it. The first of two as near. */
function nearest(faces: readonly Face[], weight: number): Face | undefined {
  const away = ({ weights: [from, to] }: Face) => Math.max(from - weight, weight - to, 0);
  return faces.reduce<Face | undefined>((best, face) => (best === undefined || away(face) < away(best) ? face : best), undefined);
}

/** `"Space Grotesk"` and `Space Grotesk` as the name. */
function plainText(name: string): string {
  return name.trim().replace(/^(["'])(.*)\1$/s, '$2').replace(/\s+/g, ' ');
}
