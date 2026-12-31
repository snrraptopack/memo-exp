/**
 * `<text>` in an `<svg>`, on the desktop: the labels of a chart.
 *
 *     <text x="50%" y="20" text-anchor="middle">Monday <tspan font-weight="700">12</tspan></text>
 *
 * Lynx's desktop shows no words in a drawing. So they are written as paths, the outlines of their letters, as on a canvas
 * there (`../canvas/words.ts`). A drawing whose letters are not here yet is shown without its words first, and drawn again
 * once they are. A phone's Lynx draws words itself.
 *
 * Not there: `<textPath>`, `rotate`, `textLength`, and more than one number in an `x`, `y`, `dx` or `dy`.
 *
 * Only a desktop's page has this file, and only of an app with such words (`src/build/native-build.ts`).
 *
 * https://www.w3.org/TR/SVG2/text.html
 */
import { isPhone } from '../../lynx/platform';
import { fontPending, outlinesOf } from '../canvas/words';
import type { Font } from '../canvas/paint';
import { short, stepsThrough, written, type Step } from '../canvas/path';
import { drawingSize } from './placing';
import { rewriteDrawingsBy } from './redraw';
import { attributesIn, plainWords, tagPattern, writtenAttributes } from './written-tags';

/** How words look, which an element hands on to those in it. */
interface Look {
  readonly font: Font;
  readonly spacing: number;
  readonly anchor: string;
  readonly baseline: string;
}

/** What nothing says otherwise. */
const FIRST: Look = { font: { size: 16, weight: 400, italic: false, families: 'sans-serif' }, spacing: 0, anchor: 'start', baseline: 'auto' };

/** What says where a `<text>` stands and how its words look, and has no meaning for a path. */
const OF_WORDS = /^(?:x|y|dx|dy|rotate|textLength|lengthAdjust|text-anchor|font(?:-.*)?|letter-spacing|(?:dominant|alignment)-baseline|text-rendering|xml:space)$/;

/** What each path says itself. Everything else is said once, of all the words together: a `transform`, an `opacity`. */
const OF_PATHS = /^(?:fill|stroke)(?:-|$)|^paint-order$/;

type Size = readonly [width: number, height: number];

/** What a length comes to: `12`, `12px`, `1.2em`, `50%`. Of several the first counts. */
function lengthOf(value: string | undefined, fontSize: number, whole: number): number | undefined {
  const [, number, unit] = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|r?em|ex|pt|%)?/i.exec(value ?? '') ?? [];
  if (number === undefined) {
    return undefined;
  }
  const times = { px: 1, em: fontSize, rem: 16, ex: fontSize / 2, pt: 4 / 3, '%': whole / 100 }[unit?.toLowerCase() ?? 'px'];
  return Number(number) * times!;
}

function lookOf(attributes: ReadonlyMap<string, string>, around: Look): Look {
  const said = (name: string) => {
    const value = attributes.get(name);
    return value === undefined || value === 'inherit' ? undefined : value;
  };
  const { font } = around;
  const size = lengthOf(said('font-size'), font.size, font.size) ?? font.size;
  const weight = said('font-weight');
  const style = said('font-style');
  const family = said('font-family');
  return {
    font: {
      size,
      weight: weight === undefined ? font.weight : ({ normal: 400, bold: 700, bolder: 700, lighter: 300 }[weight] ?? (Number(weight) || font.weight)),
      italic: style === undefined ? font.italic : /^(?:italic|oblique)/.test(style),
      families: family === undefined ? font.families : plainWords(family),
    },
    spacing: said('letter-spacing') === 'normal' ? 0 : lengthOf(said('letter-spacing'), size, size) ?? around.spacing,
    anchor: said('text-anchor') ?? around.anchor,
    baseline: said('dominant-baseline') ?? said('alignment-baseline') ?? around.baseline,
  };
}

/** How far the line that the letters stand on is below the point they are placed at. */
function below(baseline: string, size: number, [up, down]: readonly [number, number]): number {
  switch (baseline) {
    case 'middle':
      // The middle of a small letter.
      return size * 0.26;
    case 'central':
      return size * (up - down) / 2;
    case 'hanging':
      return size * up * 0.8;
    case 'text-before-edge':
    case 'before-edge':
    case 'text-top':
    case 'top':
      return size * up;
    case 'text-after-edge':
    case 'after-edge':
    case 'ideographic':
    case 'text-bottom':
    case 'bottom':
      return -size * down;
    default:
      return 0;
  }
}

/** Some words as they are painted, from the beginning of their line on. */
interface Piece {
  readonly steps: readonly Step[];
  readonly x: number;
  readonly y: number;
  readonly paint: string;
}

/** One `<text>`: its words, laid out one after the other. */
class Line {
  readonly pending: Promise<void>[] = [];
  private readonly paths: string[] = [];
  /** What stands together since the last `x` or `y`, which `text-anchor` moves as one. */
  private pieces: Piece[] = [];
  private anchor = 'start';
  /** Where these begin, how wide they are, and where the next one goes. */
  private left = 0;
  private wide = 0;
  private y = 0;
  /** How wide the space at the end is, which counts for nothing where nothing follows. Undefined after a letter. */
  private space: number | undefined = 0;

  constructor(private readonly size: Size) {}

  /** An element begins, which may say where its words stand. */
  place(attributes: ReadonlyMap<string, string>, { font }: Look): void {
    const at = (name: string, whole: number) => lengthOf(attributes.get(name), font.size, whole);
    const [x, y] = [at('x', this.size[0]), at('y', this.size[1])];
    if (x !== undefined || y !== undefined) {
      const end = this.left + this.wide;
      this.finish();
      this.left = x ?? end;
      this.y = y ?? this.y;
    }
    this.wide += at('dx', this.size[0]) ?? 0;
    this.y += at('dy', this.size[1]) ?? 0;
  }

  add(text: string, look: Look, paint: ReadonlyMap<string, string>): void {
    // Spaces and new lines are one space, and none at the beginning.
    const joined = text.replace(/[ \t\r\n]+/g, ' ');
    const words = plainWords(this.space !== undefined ? joined.replace(/^ /, '') : joined);
    if (words === '') {
      return;
    }
    const { font, spacing } = look;
    if (this.pieces.length === 0) {
      this.anchor = look.anchor;
    }
    const paints = writtenAttributes(paint);
    for (const part of spacing === 0 ? [words] : words) {
      const outlines = outlinesOf(part, font);
      if (outlines === undefined) {
        const pending = fontPending(font, part);
        if (pending !== undefined) {
          this.pending.push(pending);
        }
        continue;
      }
      this.pieces.push({ steps: outlines.steps, x: this.wide, y: this.y + below(look.baseline, font.size, outlines.reach), paint: paints });
      this.wide += outlines.width + spacing;
    }
    this.space = words.endsWith(' ') ? (outlinesOf(' ', font)?.width ?? 0) + spacing : undefined;
  }

  /** What stands together is complete. */
  private finish(): void {
    const before = this.anchor === 'middle' ? this.wide / 2 : this.anchor === 'end' ? this.wide : 0;
    for (const { steps, x, y, paint } of this.pieces) {
      if (steps.length > 0) {
        this.paths.push(pathOf(steps, this.left + x - before, y, paint));
      }
    }
    this.left += this.wide;
    this.wide = 0;
    this.pieces = [];
  }

  /** All of it, as paths. */
  end(): string {
    this.wide -= this.space ?? 0;
    this.finish();
    return this.paths.join('');
  }
}

/** Paths as text. The same words have the same steps wherever they stand. */
const known = new WeakMap<readonly Step[], string>();

function pathOf(steps: readonly Step[], x: number, y: number, paint: string): string {
  if (paint.includes('url(')) {
    // A gradient stays where it is, and would move with the path.
    return `<path d="${written(stepsThrough([1, 0, 0, 1, x, y], steps))}"${paint}/>`;
  }
  let text = known.get(steps);
  if (text === undefined) {
    text = written(steps);
    known.set(steps, text);
  }
  return `<path d="${text}"${paint} transform="matrix(1 0 0 1 ${short(x)} ${short(y)})"/>`;
}

/** The words `inside` a `<text>`, as paths in a group with what is said of all of them. */
function drawnWords(attributes: ReadonlyMap<string, string>, inside: string, around: Look, size: Size, after: (pending: Promise<unknown>) => void): string {
  const look = lookOf(attributes, around);
  const line = new Line(size);
  const paintOf = (more: ReadonlyMap<string, string>, before: ReadonlyMap<string, string> = new Map()) => (
    new Map([...before, ...[...more].filter(([name]) => OF_PATHS.test(name))])
  );
  line.place(attributes, look);

  // The elements that are open, the innermost at the end. `isSeen` is false in what says something and shows nothing.
  const open = [{ look, paint: paintOf(attributes), isSeen: true }];
  const tags = tagPattern();
  let from = 0;
  const addUntil = (end: number) => {
    const { look: own, paint, isSeen } = open.at(-1)!;
    if (isSeen && end > from) {
      line.add(inside.slice(from, end), own, paint);
    }
  };
  for (let tag = tags.exec(inside); tag !== null; tag = tags.exec(inside)) {
    const [whole, closes, name, said = '', isEmpty] = tag;
    addUntil(tag.index);
    from = tag.index + whole.length;
    if (closes !== '') {
      if (open.length > 1) {
        open.pop();
      }
    } else if (isEmpty === '') {
      const { look: outer, paint, isSeen } = open.at(-1)!;
      const own = attributesIn(said);
      const inner = lookOf(own, outer);
      const isShown = isSeen && (name === 'tspan' || name === 'a');
      if (isShown) {
        line.place(own, inner);
      }
      open.push({ look: inner, paint: paintOf(own, paint), isSeen: isShown });
    }
  }
  addUntil(inside.length);

  const paths = line.end();
  if (line.pending.length > 0) {
    after(Promise.all(line.pending));
    return '';
  }
  const group = new Map([...attributes].filter(([name]) => !OF_WORDS.test(name) && !OF_PATHS.test(name)));
  return group.size === 0 ? paths : `<g${writtenAttributes(group)}>${paths}</g>`;
}

const END = '</text>';

rewriteDrawingsBy('words in drawings', (text, drawing, after) => {
  if (!text.includes('<text') || isPhone()) {
    return text;
  }
  const size = drawingSize(drawing);
  const open: Look[] = [FIRST];
  const tags = tagPattern();
  let drawn = '';
  let from = 0;
  for (let tag = tags.exec(text); tag !== null; tag = tags.exec(text)) {
    const [whole, closes, name, said = '', isEmpty] = tag;
    if (closes !== '') {
      if (open.length > 1) {
        open.pop();
      }
      continue;
    }
    const attributes = attributesIn(said);
    if (name !== 'text') {
      if (isEmpty === '') {
        open.push(lookOf(attributes, open.at(-1)!));
      }
      continue;
    }
    drawn += text.slice(from, tag.index);
    const start = tag.index + whole.length;
    const end = isEmpty === '' ? text.indexOf(END, start) : -1;
    if (end !== -1) {
      drawn += drawnWords(attributes, text.slice(start, end), open.at(-1)!, size, after);
    }
    from = end === -1 ? start : end + END.length;
    tags.lastIndex = from;
  }
  return drawn + text.slice(from);
});
