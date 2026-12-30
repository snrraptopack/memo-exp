/**
 * What a `\p{…}` in a pattern stands for, once for a whole app.
 *
 *     /[\p{L}\p{N}_]+/gu   →   RegExp("[" + L + N + "_]+", "gu")        import L from '…/unicode/L.js'
 *
 * PrimJS, the engine of a native page, knows no `\p{…}`. Lynx's plugin writes its characters into each pattern: 10 KB for
 * `\p{L}`, and again for each further one, and for each in the code of the second thread. Three patterns made a tenth of an
 * app's bundle. Here each has a module of its own, with the characters themselves, which take a third of the room that their
 * numbers do.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** A pattern as the pieces of an expression: plain text, or the name of a class. */
type Piece = { readonly text: string } | { readonly property: string };

/** The characters of a class that say something else in one, and those that a script cannot hold or a person cannot see. */
const HIDDEN = /[\0-\x2f\x3a-\x40\x5b-\x60\x7b-\xa0\xad\u2028\u2029\ufeff\ufffe\uffff]/;

const [LAST, FIRST_HALF, LAST_HALF] = [0x10ffff, 0xd800, 0xdfff];

function written(code: number): string {
  const character = String.fromCodePoint(code);
  return (code >= FIRST_HALF && code <= LAST_HALF) || HIDDEN.test(character) ? `\\u{${code.toString(16)}}` : character;
}

/** All characters from `first` to `last`, as one text. Halves of characters are none of them. */
const texts = new Map<number, string>();
function charactersFrom(first: number, last: number): string {
  let text = texts.get(first);
  if (text === undefined) {
    const parts: string[] = [];
    for (let code = first; code <= last; code += 0x1000) {
      parts.push(String.fromCodePoint(...Array.from({ length: Math.min(0x1000, last - code + 1) }, (_, index) => code + index)));
    }
    text = parts.join('');
    texts.set(first, text);
  }
  return text;
}

const known = new Map<string, string | undefined>();

/** The characters of `property`, `\p{L}` or `\P{L}`, as they stand between `[` and `]`. Undefined where nobody knows it. */
export function charactersOf(property: string): string | undefined {
  if (!known.has(property)) {
    known.set(property, findCharacters(property));
  }
  return known.get(property);
}

function findCharacters(property: string): string | undefined {
  let some: RegExp;
  try {
    some = new RegExp(`${property}+`, 'gu');
  } catch {
    return undefined;
  }
  const ranges: [number, number][] = [];
  const add = (first: number, last: number) => {
    const before = ranges.at(-1);
    if (before !== undefined && before[1] === first - 1) {
      before[1] = last;
    } else {
      ranges.push([first, last]);
    }
  };
  const addFrom = (first: number, last: number) => {
    for (const [run] of charactersFrom(first, last).matchAll(some)) {
      const begins = run.codePointAt(0)!;
      const end = run.charCodeAt(run.length - 1);
      // The last one may be of two halves.
      add(begins, end >= 0xdc00 && end <= LAST_HALF ? run.codePointAt(run.length - 2)! : end);
    }
  };
  addFrom(0, FIRST_HALF - 1);
  if ('\ud800'.search(some) !== -1) {
    add(FIRST_HALF, LAST_HALF);
  }
  addFrom(LAST_HALF + 1, LAST);
  return ranges.map(([first, last]) => (
    first === last ? written(first) : `${written(first)}${last === first + 1 ? '' : '-'}${written(last)}`
  )).join('');
}

/**
 * A pattern, by its text between the slashes, in pieces. Undefined for one that is left to Lynx's plugin: one that asks for
 * capitals and small letters alike, which are matched in a way of their own, and one with what the plugin rewrites besides:
 * names for its parts, `s` and `y`.
 */
export function piecesOf(pattern: string, flags: string): Piece[] | undefined {
  if (!flags.includes('u') || /[isvy]/.test(flags) || /\(\?<[^=!]/.test(pattern)) {
    return undefined;
  }
  const pieces: Piece[] = [];
  let text = '';
  let isInClass = false;
  for (const [part] of pattern.matchAll(/\\[pP]\{[^}]*\}|\\[^]|[^]/g)) {
    if (!/^\\[pP]\{/.test(part)) {
      isInClass = part === '[' ? true : part === ']' ? false : isInClass;
      text += part;
      continue;
    }
    if (charactersOf(part) === undefined) {
      return undefined;
    }
    pieces.push({ text: isInClass ? text : `${text}[` }, { property: part });
    text = isInClass ? '' : ']';
  }
  return [...pieces, { text }].filter((piece) => !('text' in piece) || piece.text !== '');
}

/** The module with the characters of `property`, in `folder`. It is written by `write` the first time. */
export function classModule(property: string, folder: string, write: (file: string, text: string) => void): string {
  const name = `${property.startsWith('\\P') ? 'not-' : ''}${property.slice(3, -1).replace(/\W+/g, '-')}`;
  const file = join(folder, 'unicode', `${name}.js`);
  if (!existsSync(file)) {
    write(file, `export default ${JSON.stringify(charactersOf(property))};\n`);
  }
  return file.replaceAll('\\', '/');
}
