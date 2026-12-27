/**
 * The Google Fonts an app links to, brought into its native build.
 *
 * A browser follows the `<link>` in `index.html`, or an `@import` in the CSS. A native page has neither, so the build
 * reads the same address, gets the fonts itself, and puts them in the app: they are there without a network.
 *
 * Lynx takes one file for a family. For a family that the app asks more weights of than the regular one, that is the
 * file with all of them, a "variable" font, and `font-weight` picks one (`weightByAxis` in `css-companions.ts`). Google's own
 * address gives a file for each weight only, so this one comes from where Google keeps its fonts, on GitHub. Without
 * such a file, or with a very large one, it is the regular one, which Lynx makes a bold of by itself.
 *
 * That file often has more to it than weights, such as how wide it is, or a cut for small text and one for posters
 * (`opsz`), and may begin at the far end of one. Google gives a browser each at its usual place, unless the address
 * names another. So does this: `axesOf` has the places where the file would begin at another one.
 *
 * The files are kept in `node_modules/.cache/auwla-fonts`, so only the first build with a font needs a network.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { axesIn, USUAL_PLACES } from '../../apis/letters/font-weights.js';
import { partsAt } from '../../apis/letters/font-file.js';
import { unpackedFont } from './web-font.ts';

/** An address that asks for fonts: `https://fonts.googleapis.com/css2?family=Syne:wght@600&family=Fraunces`. */
const FONT_ADDRESS = /https:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)<>]+/g;

/** Where Google keeps its fonts: a folder for each family, by its license. */
const FONT_FOLDERS = ['ofl', 'apache', 'ufl'].map((license) => `https://raw.githubusercontent.com/google/fonts/main/${license}`);

/** The largest file with all weights that goes in, in bytes. Each one makes the app that much larger. */
const LARGEST = 700_000;

const BOLD_WEIGHT = 700;

/** Where fonts are kept from one build to the next, in the project. */
export const FONTS_CACHE = 'node_modules/.cache/auwla-fonts';

/** How long to wait for an answer, in milliseconds. */
const PATIENCE = 15_000;

/** A font family that an app asks Google for. */
export interface AskedFont {
  readonly family: string;
  /** Whether it asks for more weights than the regular one. */
  readonly weights: boolean;
  /** The places on its other axes that the address names: `{ opsz: 96 }`. */
  readonly places?: Readonly<Record<string, number>>;
}

/** Letters that a family may have a file of its own for, by what Android's Lynx calls them. */
export type FontStyle = 'bold' | 'italic' | 'bold_italic';

/** The file of a font family, on this PC. */
export interface FontFile {
  readonly family: string;
  readonly path: string;
  /** Its other files, for a host that takes more than one: Android. */
  readonly styles?: Readonly<Partial<Record<FontStyle, string>>>;
  readonly places?: Readonly<Record<string, number>>;
}

/** The families that `texts`, an app's `index.html` and its CSS, ask Google for, each once. */
export function linkedFonts(texts: readonly string[]): AskedFont[] {
  const fonts = new Map<string, AskedFont>();
  for (const text of texts) {
    for (const [address] of text.matchAll(FONT_ADDRESS)) {
      const { searchParams } = new URL(address.replaceAll('&amp;', '&'));
      // The newer address has a `family` for each, the older one all of them in one, with a `|` between.
      for (const asked of searchParams.getAll('family').flatMap((value) => value.split('|'))) {
        const [name = '', styles = ''] = asked.split(':');
        const family = name.trim();
        if (family !== '') {
          const before = fonts.get(family);
          const places = { ...namedPlaces(styles), ...before?.places };
          fonts.set(family, {
            family,
            weights: before?.weights === true || asksForWeights(styles),
            ...(Object.keys(places).length === 0 ? {} : { places }),
          });
        }
      }
    }
  }
  return [...fonts.values()];
}

/** The places that `opsz,wght@96,700` names besides the weight: `{ opsz: 96 }`. A range, `12..96`, names none. */
function namedPlaces(styles: string): Record<string, number> {
  const [axes = '', values = ''] = styles.split('@');
  const first = values.split(';')[0]!.split(',');
  return Object.fromEntries(axes.split(',').flatMap((axis, index) => {
    const place = Number(first[index] || NaN);
    return axis === 'wght' || axis === 'ital' || Number.isNaN(place) ? [] : [[axis, place]];
  }));
}

/**
 * What `font-variation-settings` has to say besides the weight, for these fonts to look as in a browser:
 * `, "opsz" 14, "wdth" 100`. Empty when their files begin there by themselves.
 *
 * It is said for all text. A font without such an axis passes over it. Of two fonts that want another place on the same
 * axis, the first one has it.
 */
export function axesOf(fonts: readonly FontFile[]): string {
  const said = new Map<string, number>();
  for (const { path, places = {} } of fonts) {
    for (const { tag, least, own, most } of axesAt(path)) {
      const usual = places[tag] ?? USUAL_PLACES[tag];
      const place = usual === undefined ? own : Math.min(most, Math.max(least, usual));
      if (tag !== 'wght' && place !== own && !said.has(tag)) {
        said.set(tag, place);
      }
    }
  }
  return [...said].map(([tag, place]) => `, "${tag}" ${place}`).join('');
}

/** The axes of the files that were read, each with when that file was saved: `--watch` asks for them on every save. */
const knownAxes = new Map<string, { readonly saved: number; readonly axes: ReturnType<typeof axesIn> }>();

/** The axes of the font in a file: how heavy it can be, how wide, and others. */
function axesAt(path: string): ReturnType<typeof axesIn> {
  const saved = statSync(path).mtimeMs;
  const before = knownAxes.get(path);
  if (before?.saved === saved) {
    return before.axes;
  }
  const file = unpackedFont(readFileSync(path));
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  const part = partsAt(view, 0, 0).get('fvar');
  const axes = part === undefined ? [] : axesIn(view, part.offset);
  knownAxes.set(path, { saved, axes });
  return axes;
}

/** Whether the file has all weights of its font. */
export function hasWeights(path: string): boolean {
  return axesAt(path).some(({ tag }) => tag === 'wght');
}

/** Whether `ital,wght@0,400;0,600`, `wght@400;500` or the older `400,700` names a weight other than the regular one. */
function asksForWeights(styles: string): boolean {
  const [axes, values] = styles.includes('@') ? styles.split('@') as [string, string] : ['wght', styles.replaceAll(',', ';')];
  const place = axes.split(',').indexOf('wght');
  return place !== -1 && values.split(';').some((value) => {
    const weight = value.split(',')[place] ?? '';
    return /^\d+\.\.|^[1-9]\d\d/.test(weight) && !/^400(?!\.\.)/.test(weight);
  });
}

/** The fonts this command has asked for already: `--watch` builds again on each save, and does not wait for one twice. */
const known = new Map<string, Promise<FontFile | undefined>>();

/**
 * The files of `fonts`, for a project in `root`. A font that cannot be had is left out with a warning, and its text is
 * shown in the next font of its `font-family`: a build must work without a network too.
 */
export async function fontFiles(fonts: readonly AskedFont[], root: string, get: typeof fetch = fetch): Promise<FontFile[]> {
  const cache = join(root, FONTS_CACHE);
  const files = await Promise.all(fonts.map((font) => {
    const key = join(cache, `${font.family} ${font.weights}`);
    const file = known.get(key) ?? fontFile(font, cache, get);
    known.set(key, file);
    return file;
  }));
  return files.flatMap((file, index) => {
    const { places } = fonts[index]!;
    return file === undefined ? [] : [places === undefined ? file : { ...file, places }];
  });
}

/** The files of the fonts that the project in `root` links to in its `index.html`, or in `styles`. */
export async function projectFonts(root: string, styles: readonly string[] = []): Promise<FontFile[]> {
  const page = join(root, 'index.html');
  return await fontFiles(linkedFonts([...(existsSync(page) ? [readFileSync(page, 'utf8')] : []), ...styles]), root);
}

/**
 * The bytes of a font, as they go into an app. A font with all weights says that it is a bold one: Android thickens the
 * letters of a font that says it is lighter than the text asks for, and here each weight is drawn as it was designed,
 * by the font itself (`weightByAxis`, `css-companions.ts`).
 */
export function fontBytes({ path }: Pick<FontFile, 'path'>): Buffer {
  const font = unpackedFont(readFileSync(path));
  const view = new DataView(font.buffer, font.byteOffset, font.length);
  const parts = partsAt(view, 0, 0);
  const [axes, about] = [parts.get('fvar'), parts.get('OS/2')];
  if (axes !== undefined && about !== undefined && axesIn(view, axes.offset).some(({ tag }) => tag === 'wght')) {
    view.setUint16(about.offset + 4, BOLD_WEIGHT);
  }
  return font;
}

/** The folder for an app's fonts: where it is built, and then beside its bundle. */
export const FONTS_FOLDER = 'fonts';

/**
 * The file of a font, in the folder that the app is built in: `fonts/Space-Grotesk.ttf`. A canvas on the desktop knows the
 * family by it (`familyAt`, `apis/letters/desktop.js`), as an app may call a font as it likes.
 */
export function fontFilePath({ family }: FontFile): string {
  return `${FONTS_FOLDER}/${family.replace(/[\\/:*?"<>|%#]/g, '').replaceAll('-', '--').replaceAll(' ', '-')}.ttf`;
}

/** The CSS that names these fonts, by their files. The bundler gives each the address that it ends up at. */
export function fontStyles(fonts: readonly FontFile[]): string {
  return fonts.map((font) => `@font-face{font-family:"${font.family}";src:url(./${fontFilePath(font)}) format("truetype")}`).join('\n');
}

/** The file of one family: the one kept from an earlier build, or Google's. Nothing when it cannot be had. */
async function fontFile({ family, weights }: AskedFont, cache: string, get: typeof fetch): Promise<FontFile | undefined> {
  const name = family.replace(/[^\w-]+/g, '-');
  const regular = join(cache, `${name}.ttf`);
  // Which file it came to be is only settled once GitHub has answered, so it has a name of its own.
  const settled = join(cache, `${name}-weights.ttf`);
  const kept = weights ? settled : regular;
  if (existsSync(kept)) {
    return { family, path: kept };
  }

  try {
    let path = kept;
    let font: Buffer | undefined;
    if (weights) {
      try {
        font = await variableFont(family, get);
      } catch {
        // No answer. The regular one for now, and the next build asks again.
        path = regular;
      }
    }
    if (font === undefined && existsSync(regular)) {
      font = readFileSync(regular);
    }
    font ??= await regularFont(family, get);
    mkdirSync(cache, { recursive: true });
    writeFileSync(path, font);
    return { family, path };
  } catch (error) {
    console.warn(`auwla: the font "${family}" could not be had from Google Fonts, so the app shows the next one of its \`font-family\`. ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** The font with all weights of a family. Nothing when there is none, or only a very large one. Throws without an answer. */
async function variableFont(family: string, get: typeof fetch): Promise<Buffer | undefined> {
  const folder = family.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const folders of FONT_FOLDERS) {
    const about = await ask(`${folders}/${folder}/METADATA.pb`, get);
    if (about === undefined) {
      continue;
    }
    // Its files, as in `filename: "Syne[wght].ttf"`, the upright one first.
    const file = [...(await about.text()).matchAll(/filename: "([^"]+\[[^"\]]*wght[^"\]]*\]\.ttf)"/g)]
      .map(([, name]) => name!)
      .find((name) => !name.includes('-Italic'));
    const answer = file === undefined ? undefined : await ask(`${folders}/${folder}/${encodeURIComponent(file)}`, get);
    const font = answer === undefined ? undefined : Buffer.from(await answer.arrayBuffer());
    return font === undefined || font.length > LARGEST ? undefined : font;
  }
  return undefined;
}

/** The regular font of a family, as Google Fonts gives it. */
async function regularFont(family: string, get: typeof fetch): Promise<Buffer> {
  const read = async (address: string): Promise<Response> => {
    const answer = await ask(address, get);
    if (answer === undefined) {
      throw new Error(`There is nothing at ${address}.`);
    }
    return answer;
  };
  const css = await (await read(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}`)).text();
  const file = /url\((https:\/\/[^)]+\.ttf)\)/.exec(css)?.[1];
  if (file === undefined) {
    throw new Error('Its styles name no TrueType file.');
  }
  return Buffer.from(await (await read(file)).arrayBuffer());
}

/** What is at `address`, or nothing when nothing is. Throws for any other answer, and for none. */
async function ask(address: string, get: typeof fetch): Promise<Response | undefined> {
  const answer = await get(address, {
    signal: AbortSignal.timeout(PATIENCE),
    // Google looks at who asks. A browser gets a format that Lynx cannot read, and a plain tool gets TrueType.
    headers: { 'user-agent': 'auwla' },
  });
  if (answer.status === 404) {
    return undefined;
  }
  if (!answer.ok) {
    throw new Error(`${address} answered with ${answer.status}.`);
  }
  return answer;
}
