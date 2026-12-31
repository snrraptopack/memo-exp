/**
 * Words on a canvas of the desktop. Its Lynx has them in no drawing, so they are painted as shapes: the outlines of their
 * letters, which the host reads from the PC's fonts (`apis/letters/`). A phone's canvas has words of its own.
 *
 * The letters of a font come once, the usual ones all together. What is painted before they are here waits for them, and
 * all that is painted after it (`Canvas.paint`). To measure words at once an app can wait for them itself, as on the web:
 *
 *     await document.fonts.load('24px Georgia');
 *     const { width } = pen.measureText('Hello');
 *
 * They stand one after the other, each as wide as its font says. So letters that join in a word, as Arabic's do, and pairs
 * that a font sets closer, are not as in a browser, and emoji have one colour.
 */
import { callHost } from '../../lynx/host/host-calls';
import { fontFrom, type TextSize } from './context';
import { combined, type Matrix } from './matrix';
import { isColor, type Font, type Shape, type Words } from './paint';
import { stepsThrough, type Step } from './path';

/** How many texts are kept as shapes: an app that paints everything anew paints the same words each time. */
const MOST_TEXTS = 300;

/** How far to the right a letter that is slanted here goes, for each pixel up. */
const SLANT = 0.21;

/** How much wider the lines of a letter become that is made bold here, for each pixel of its size. */
const BOLDER = 1 / 28;

/** The host's answer: some letters of a font, each its width and its path, with y going up. */
interface HostLetters {
  readonly units: number;
  readonly ascent: number;
  readonly descent: number;
  readonly bold: boolean;
  readonly slanted: boolean;
  readonly letters: Readonly<Record<string, readonly [number, string]>>;
}

interface Letter {
  readonly width: number;
  readonly steps: readonly Step[];
}

/** Some words from 0, 0 on, on the line that they stand on. */
interface Line {
  readonly width: number;
  readonly steps: readonly Step[];
}

/** One font, without its size. */
class FontLetters {
  private about: Omit<HostLetters, 'letters'> | undefined;
  private readonly letters = new Map<string, Letter>();
  /** The questions that are not answered yet, and which letters each is about. */
  private readonly asked = new Set<{ readonly isFirst: boolean; readonly text: string; readonly done: Promise<void> }>();

  constructor(private readonly font: Font) {}

  /** What to wait for before these words can be painted. */
  pendingFor(text: string): Promise<void> | undefined {
    const waited = new Set<Promise<void>>();
    let missing = '';
    for (const letter of text) {
      if (!this.letters.has(letter)) {
        const question = [...this.asked].find((one) => (one.isFirst && isUsual(letter)) || one.text.includes(letter));
        if (question === undefined) {
          missing += letter;
        } else {
          waited.add(question.done);
        }
      }
    }
    if (missing !== '' || (this.about === undefined && this.asked.size === 0)) {
      waited.add(this.ask(missing));
    }
    return waited.size === 0 ? undefined : Promise.all(waited).then(() => {});
  }

  /** All the questions that are not answered. */
  get pending(): Promise<void>[] {
    return [...this.asked].map(({ done }) => done);
  }

  private ask(text: string): Promise<void> {
    const { families, weight, italic } = this.font;
    const isFirst = this.about === undefined && this.asked.size === 0;
    const answer = callHost('letters', 'outlines', { families, weight, italic, text, isFirst }) as Promise<HostLetters>;
    const question = {
      isFirst,
      text,
      done: answer.then(
        ({ letters, ...about }) => {
          this.about ??= about;
          for (const [letter, [width, path]] of Object.entries(letters)) {
            this.letters.set(letter, { width: width / about.units, steps: stepsIn(path, about.units) });
          }
        },
        (error: Error) => {
          console.error(`auwla: a <canvas> cannot draw words in "${families}": ${error.message}`);
        },
      ).then(() => {
        this.asked.delete(question);
        for (const letter of text) {
          if (!this.letters.has(letter)) {
            // The host could not say. It is not asked again for each word.
            this.letters.set(letter, { width: 0.5, steps: [] });
          }
        }
      }),
    };
    this.asked.add(question);
    return question.done;
  }

  /** The words in this size. Undefined while a letter is missing. `isFilled` for words that are not only outlined. */
  line(text: string, size: number, isFilled: boolean): Line | undefined {
    const steps: Step[] = [];
    let at = 0;
    for (const one of text) {
      const letter = this.letters.get(one);
      if (letter === undefined) {
        return undefined;
      }
      if (letter.steps.length > 0) {
        const slant = this.about?.slanted === true ? -SLANT * size : 0;
        // Twice, a little beside itself, is a bolder one.
        const beside = this.about?.bold === true && isFilled ? [-BOLDER / 2, BOLDER / 2] : [0];
        for (const away of beside) {
          steps.push(...stepsThrough([size, 0, slant, size, at + away * size, 0], letter.steps));
        }
      }
      at += letter.width * size;
    }
    return { width: at, steps };
  }

  /** How far the letters go up and down from the line they stand on. */
  get reach(): readonly [number, number] {
    const { units, ascent, descent } = this.about ?? { units: 1, ascent: 0.9, descent: 0.2 };
    return [ascent / units, descent / units];
  }
}

/** Whether the first answer about a font has it (`FIRST_LETTERS`, `apis/letters/desktop.js`). */
function isUsual(letter: string): boolean {
  return (letter >= ' ' && letter <= '~') || (letter >= '\u00a0' && letter <= '\u00ff');
}

/** The host's path, in parts of the font's size, with y going down as on a canvas. */
function stepsIn(path: string, units: number): Step[] {
  const steps: Step[] = [];
  const words = path.split(' ');
  for (let at = 0; at < words.length;) {
    const name = words[at++] as Step[0] | '';
    if (name === '') {
      continue;
    }
    const count = { M: 2, L: 2, Q: 4, C: 6, Z: 0 }[name];
    const numbers: number[] = [];
    for (let index = 0; index < count; index++) {
      numbers.push((Number(words[at++]) / units) * (index % 2 === 0 ? 1 : -1));
    }
    steps.push([name, ...numbers]);
  }
  return steps;
}

const fonts = new Map<string, FontLetters>();

function lettersOf(font: Font): FontLetters {
  const key = `${font.weight} ${font.italic} ${font.families.toLowerCase()}`;
  let letters = fonts.get(key);
  if (letters === undefined) {
    letters = new FontLetters(font);
    fonts.set(key, letters);
  }
  return letters;
}

/** The lines made last, the latest at the end. */
const lines = new Map<string, Line>();

function lineOf(text: string, font: Font, isFilled = true): Line | undefined {
  const key = `${font.size} ${font.weight} ${font.italic} ${isFilled} ${font.families};${text}`;
  const line = lines.get(key) ?? lettersOf(font).line(text, font.size, isFilled);
  if (line !== undefined) {
    lines.delete(key);
    lines.set(key, line);
    if (lines.size > MOST_TEXTS) {
      lines.delete(lines.keys().next().value!);
    }
  }
  return line;
}

/** Some words as outlines, for those in an `<svg>` (`../svg/desktop-words.ts`). Undefined while their letters are not here. */
export function outlinesOf(text: string, font: Font): (Line & { readonly reach: readonly [up: number, down: number] }) | undefined {
  const line = lineOf(text, font);
  return line === undefined ? undefined : { ...line, reach: lettersOf(font).reach };
}

/** What to wait for before these words can be painted, if their letters are not here. */
export function fontPending(font: Font, text: string): Promise<void> | undefined {
  return lineOf(text, font) === undefined ? lettersOf(font).pendingFor(text) : undefined;
}

/** The words as a shape, or undefined for what leaves nothing to see. */
export function shapeOfWords({ text, x, y, font, align, baseline, maxWidth, ...look }: Words): Shape | undefined {
  const { matrix, style, line: outline } = look;
  const words = lineOf(text, font, outline === undefined);
  if (words === undefined || words.steps.length === 0 || (maxWidth !== undefined && !(maxWidth > 0))) {
    return undefined;
  }
  // Narrower letters, as a browser squeezes them.
  const squeeze = maxWidth !== undefined && words.width > maxWidth ? maxWidth / words.width : 1;
  const left = x - words.width * squeeze * partBefore(align);
  const place: Matrix = [squeeze, 0, 0, 1, left, y + below(baseline, lettersOf(font).reach, font.size)];
  // The same steps wherever it stands, so that they are written only once. But a gradient stays in its place, and a line as wide.
  const isMoved = isColor(style) && (outline === undefined || squeeze === 1);
  return {
    ...look,
    kind: 'shape',
    rule: 'nonzero',
    ...(isMoved ? { steps: words.steps, matrix: combined(matrix, place) } : { steps: stepsThrough(place, words.steps) }),
  };
}

/** How much of the words stands before the point they are painted at. */
function partBefore(align: string): number {
  return align === 'center' ? 0.5 : align === 'right' || align === 'end' ? 1 : 0;
}

/** How far the line that the letters stand on is below that point. As in `CanvasPicture.java`. */
function below(baseline: string, [up, down]: readonly [number, number], size: number): number {
  switch (baseline) {
    case 'top':
      return up * size;
    case 'hanging':
      return up * size * 0.8;
    case 'middle':
      return ((up - down) / 2) * size;
    case 'ideographic':
    case 'bottom':
      return -down * size;
    default:
      return 0;
  }
}

/** How large some words are, or about how large while their letters are not here. */
export function sizeOfWords(text: string, font: Font): TextSize {
  const line = lineOf(text, font);
  if (line === undefined) {
    // The next time it knows.
    void lettersOf(font).pendingFor(text);
    return guessedSize(text, font);
  }
  const [up, down] = lettersOf(font).reach;
  return { width: line.width, ascent: up * font.size, descent: down * font.size };
}

declare const lynx: { getTextInfo?(text: string, about: { readonly fontSize: string }): { readonly width: number } } | undefined;

/** About how large some words are, where nothing here knows their letters: as large as in the page's first font. */
export function guessedSize(text: string, { size }: Font): TextSize {
  const asked = typeof lynx === 'undefined' || text === '' ? undefined : lynx.getTextInfo?.(text, { fontSize: `${size}px` });
  return { width: asked?.width ?? text.length * size * 0.5, ascent: size * 0.9, descent: size * 0.2 };
}

/** The web's `document.fonts`, for code that waits for a font before it measures or draws. On a phone all are here. */
export function documentFonts(isHere: () => boolean) {
  const pendingFor = (font: string, text: string) => {
    const read = fontFrom(String(font));
    if (read === undefined) {
      throw new DOMException(`"${font}" is no font.`, 'SyntaxError');
    }
    return isHere() ? undefined : fontPending(read, text);
  };
  return {
    async load(font: string, text = ' '): Promise<never[]> {
      await pendingFor(font, text);
      return [];
    },
    check: (font: string, text = ' ') => pendingFor(font, text) === undefined,
    get ready(): Promise<unknown> {
      return Promise.all([...fonts.values()].flatMap(({ pending }) => pending)).then(() => this);
    },
  };
}
