/**
 * The letters of the PC's fonts, for words on a `<canvas>` (`elements/canvas/words.ts`). Lynx shows words on a desktop only
 * as an element of its own, and in no drawing. So a canvas draws them as shapes: the outline of each letter, which the page
 * gets from here.
 */
import { open, readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { familiesIn, Font, fontsIn, lookIn, partsAt, UNITS } from './font-file.js';
import { weightsIn } from './font-weights.js';

const { env, platform } = process;

/** Where a system has its fonts, and the person's own. */
const FOLDERS = {
  win32: [join(env.WINDIR ?? 'C:\\Windows', 'Fonts'), join(env.LOCALAPPDATA ?? homedir(), 'Microsoft', 'Windows', 'Fonts')],
  darwin: ['/System/Library/Fonts', '/Library/Fonts', join(homedir(), 'Library', 'Fonts')],
  linux: ['/usr/share/fonts', '/usr/local/share/fonts', join(homedir(), '.fonts'), join(homedir(), '.local', 'share', 'fonts')],
}[platform] ?? [];

/** The families that a browser takes for the names that stand for any font of a kind. The first that is there. */
const KINDS = {
  win32: { 'sans-serif': ['arial'], serif: ['times new roman'], monospace: ['consolas', 'courier new'], cursive: ['comic sans ms'], fantasy: ['impact'], 'system-ui': ['segoe ui'] },
  darwin: { 'sans-serif': ['helvetica', 'arial'], serif: ['times', 'times new roman'], monospace: ['menlo', 'courier new'], cursive: ['apple chancery'], fantasy: ['papyrus'], 'system-ui': ['system font', '.sf ns', 'helvetica neue'] },
}[platform] ?? {
  'sans-serif': ['noto sans', 'liberation sans', 'dejavu sans', 'arial'], serif: ['noto serif', 'liberation serif', 'dejavu serif'],
  monospace: ['noto sans mono', 'liberation mono', 'dejavu sans mono'], 'system-ui': ['ubuntu', 'cantarell', 'noto sans', 'dejavu sans'],
};

/** Where a letter is looked for that none of the named fonts has: signs, emoji, and the letters of other languages. */
const WIDE_FAMILIES = [
  'segoe ui', 'segoe ui symbol', 'segoe ui emoji', 'segoe ui historic', 'microsoft yahei', 'yu gothic', 'malgun gothic', 'microsoft jhenglei', 'nirmala ui', 'leelawadee ui', 'ebrima',
  'arial unicode ms', 'apple symbols', 'hiragino sans', 'apple sd gothic neo', 'stheiti',
  'noto sans', 'noto sans symbols', 'noto sans symbols2', 'dejavu sans', 'freesans',
];

/** The letters that nearly every text is made of. They come with the first question about a font. */
const FIRST_LETTERS = [...Array.from({ length: 95 }, (_, index) => 32 + index), ...Array.from({ length: 96 }, (_, index) => 160 + index), 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac];

/** What says how the letters beside it look, and is none itself. */
const isUnseen = (letter) => letter === 0x200d || (letter >= 0xfe00 && letter <= 0xfe0f) || letter < 32;

/** The files of the usual fonts: of `KINDS`, by what they are called on each system. */
const USUAL_FILES = /^(?:arial|times|segoeui|consola|helvetica|menlo|notosans-|notoserif-|liberation|dejavusans)/i;

/** The fonts of each family, `{ file, start, weight, isItalic, weights }`: of all files, and of the usual ones. */
let families;
let usual;

/** The app's own fonts, which the build puts beside its bundle. */
let ownFolder;

export function fontsBeside(folder) {
  ownFolder = folder;
}

export const methods = {
  /**
   * The letters in `text` for a font: `{ ascent, descent, bold, slanted, letters: { A: [width, path] } }`, all in the same
   * units. `bold` and `slanted` say what the page has to make of them itself, as there is no font that looks so. With
   * `isFirst` the usual ones come too.
   */
  async outlines({ families: names, weight, italic, text, isFirst }) {
    const wanted = namesIn(names).flatMap((name) => (KINDS[name] ?? [name]));
    const fontsOf = (known) => [...wanted, ...KINDS['sans-serif'], ...WIDE_FAMILIES]
      .map((name) => known.get(name))
      .filter((fonts) => fonts !== undefined)
      .map((fonts) => nearest(fonts, weight, italic));
    const near = await usualFamilies();
    let found = fontsOf(near);
    if (found.length === 0 || (wanted.length > 0 && !near.has(wanted[0]))) {
      found = fontsOf(await allFamilies());
    }
    if (found.length === 0) {
      throw new Error('this PC has no font that can be read.');
    }

    const first = await fontOf(found[0]);
    const letters = {};
    for (const letter of new Set([...(isFirst ? FIRST_LETTERS : []), ...Array.from(text, (one) => one.codePointAt(0))])) {
      const outline = await outlineOf(letter, found, weight) ?? await outlineOf(letter, fontsOf(await allFamilies()), weight);
      // Or the box that a font has for what it does not have.
      letters[String.fromCodePoint(letter)] = outline ?? first.letter(letter, weight);
    }
    const { isItalic, weight: own, weights } = found[0];
    return {
      units: UNITS,
      ascent: first.ascent,
      descent: first.descent,
      bold: weight >= 600 && (weights?.[1] ?? own) < 600,
      slanted: italic && !isItalic,
      letters,
    };
  },
};

/** A letter in the first of the fonts that has it, or undefined if none does. */
async function outlineOf(letter, found, weight) {
  if (isUnseen(letter)) {
    return [0, ''];
  }
  for (const about of found) {
    const font = await fontOf(about);
    if (font.has(letter)) {
      return font.letter(letter, weight);
    }
  }
  return undefined;
}

/** `"Space Grotesk", Arial, serif` as names in small letters. */
function namesIn(text) {
  return text.split(',').map((name) => name.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase()).filter((name) => name !== '');
}

/** The font of a family that looks most like what is asked for. https://www.w3.org/TR/css-fonts-4/#font-style-matching */
function nearest(fonts, weight, italic) {
  const distance = ({ isItalic, weight: own, weights = [own, own] }) => {
    const away = weight < weights[0] ? weights[0] - weight : Math.max(0, weight - weights[1]);
    // Of two as near, a light text takes the lighter one and a heavy text the heavier.
    const isOther = weight > 500 ? weights[1] < weight : weights[0] > weight;
    return (isItalic === italic ? 0 : 10_000) + away * 2 + (isOther ? 1 : 0);
  };
  return fonts.reduce((best, font) => (distance(font) < distance(best) ? font : best));
}

/** The fonts that were read, by their files. */
const read = new Map();

function fontOf({ file, start }) {
  const key = `${start} ${file}`;
  if (!read.has(key)) {
    read.set(key, readFile(file).then((bytes) => new Font(bytes, start)));
  }
  return read.get(key);
}

// ---- Which fonts there are -----------------------------------------------------------------------

function allFamilies() {
  families ??= findFamilies(() => true);
  return families;
}

/** The app's own fonts and those that most words are in. A PC has hundreds of others, which take a second or two to find. */
function usualFamilies() {
  usual ??= findFamilies((name) => USUAL_FILES.test(name));
  return usual;
}

/** The fonts of each family, of the app's own files and of those of the system that `isWanted`. */
async function findFamilies(isWanted) {
  const found = new Map();
  // The app's own first, as it may bring another one of the same name.
  const folders = [...(ownFolder === undefined ? [] : [ownFolder]), ...FOLDERS];
  for (const folder of folders) {
    const files = (await readdir(folder, { recursive: true }).catch(() => []))
      .filter((name) => /\.(?:ttf|ttc)$/i.test(name) && (folder === ownFolder || isWanted(basename(name))));
    // Several at once, as there are hundreds, but not all, as a system only opens so many files.
    const abouts = [];
    for (let index = 0; index < files.length; index += 32) {
      abouts.push(...await Promise.all(files.slice(index, index + 32).map((name) => fontsAt(join(folder, name)).catch(() => []))));
    }
    for (const { names, ...about } of abouts.flat()) {
      for (const name of names) {
        const known = found.get(name);
        if (known === undefined) {
          found.set(name, [about]);
        } else if (folder !== ownFolder && known[0].isOwn) {
          // The app's stays alone.
        } else {
          known.push(about);
        }
      }
    }
  }
  return found;
}

/** The family that the app calls one of its own fonts, by its file: `Space-Grotesk.8353c5eb1c.ttf` (`fontFilePath`, `google-fonts.ts`). */
function familyAt(file) {
  return basename(file).replace(/(?:\.[\da-f]+)?\.ttf$/i, '').replace(/--?/g, (dashes) => (dashes === '-' ? ' ' : '-')).toLowerCase();
}

/** What the fonts in a file say of themselves. Only those parts of it are read, as some files have many megabytes. */
async function fontsAt(file) {
  const handle = await open(file);
  try {
    const part = async (offset, length) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset);
      return new DataView(buffer.buffer, buffer.byteOffset, bytesRead);
    };
    const fonts = [];
    for (const start of fontsIn(await part(0, 4096))) {
      const parts = partsAt(await part(start, 2048), start, start);
      if (!['glyf', 'loca', 'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2'].every((name) => parts.has(name))) {
        continue;
      }
      const whole = ({ offset, length }) => part(offset, length);
      const isOwn = ownFolder !== undefined && dirname(file) === ownFolder;
      const weights = parts.has('fvar') ? weightsIn(await whole(parts.get('fvar'))) : undefined;
      fonts.push({
        file, start, names: isOwn ? [familyAt(file)] : familiesIn(await whole(parts.get('name'))), ...lookIn(await whole(parts.get('OS/2'))), weights, isOwn,
      });
    }
    return fonts;
  } finally {
    await handle.close();
  }
}
