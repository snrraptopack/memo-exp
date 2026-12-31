/**
 * Which styles of an app a native page does not show, so that the build can name the line of each (`build/unseen-styles.ts`).
 *
 * Lynx passes over what it does not know, in silence. So does a browser, but it knows nearly all. What is told here is not a
 * list of all that Lynx lacks. Each style goes through the same steps as in a build, and then counts as shown when one of
 * these is so:
 *
 * - what came out of it is a property that Lynx draws (`shared/style-names.ts`)
 * - the page was told something of it (`css-notes.ts`), and does it itself
 *
 * So a style that this build learns to say in other words is no longer told of, with nothing to change here. Two things
 * have to be written down: the styles that say nothing of how a page looks (`SAYS_NOTHING`), and the values that Lynx takes
 * and does not show (`NOT_AS_WRITTEN`). The second are also in `verse/reference/limits.md`.
 */
import { isForDrawing } from '../shared/drawings.ts';
import { isDrawnStyle } from '../shared/style-names.ts';
import { commaParts, words } from '../shared/value-parts.ts';
import { cssContext } from './css-context.ts';
import { filterByPart } from './css-filters.ts';
import { plainName } from './css-names.ts';
import { cssNotes } from './css-notes.ts';
import { plainCss, toLynxCss } from './lynx-css.ts';

/** A style that is not shown, or not as it is written. */
export interface Unseen {
  /** The line it is on, from 1. */
  readonly line: number;
  /** The style: `columns: 2`, or `.lead::first-letter`. */
  readonly text: string;
  /** Where it is so, if not everywhere. */
  readonly on?: 'desktop' | 'Android';
}

/** One piece of a style sheet: what stands before a `{`, or a declaration. */
interface Said {
  readonly line: number;
  /** What stands before each `{` around it, from the outside in. */
  readonly around: readonly string[];
  /** Each block has a number, by which the declarations of one are found. */
  readonly block: number;
  readonly prelude?: string;
  readonly property?: string;
  readonly value?: string;
}

/** Styles of what a person does, of paper, of how fast a browser draws, and of what no native page has: a scroll bar, a selection. */
const SAYS_NOTHING = new RegExp(`^(?:-.*|${[
  'user-select', 'will-change', 'contain(?:-.*)?', 'content-visibility', 'backface-visibility', 'color-scheme', 'cursor', 'pointer-events',
  'touch-action', 'app-region', 'scroll-behavior', 'scroll-(?:margin|padding).*', 'scroll-snap-stop', 'scrollbar-.*', 'overscroll-behavior.*', 'overflow-anchor',
  'overflow-wrap', 'word-wrap', 'line-break', 'text-rendering', 'text-size-adjust', 'font-(?:kerning|synthesis.*|smooth)', 'unicode-bidi',
  '(?:print-|forced-)?color-adjust', 'page', '(?:page-)?break-.*', 'orphans', 'widows', 'speak.*', 'image-orientation', 'view-transition-.*',
  'isolation', 'appearance', 'text-decoration-skip.*', 'mask-type', 'ime-mode', 'behavior', 'src', 'resize', 'font-smoothing',
  'osx-font-smoothing', 'tap-highlight-color', 'touch-callout', 'overflow-scrolling', 'box-orient',
  // Told by the rules of the elements in it (`css-areas.ts`).
  'grid-template-areas',
  // Of a table, which the page lays out by them (`css-tables.ts`), and of nothing else.
  'border-collapse', 'border-spacing', 'table-layout', 'caption-side',
].join('|')})$`);

/** A value by which a property says no more than what is so without it. */
const AS_WITHOUT = /^(?:none|normal|auto|inherit|initial|unset|revert|revert-layer|0(?:px)?|1|100%|flat|visible|separate|mixed|horizontal-tb|top|show|stable|pretty|nowrap|wrap|scroll)$/;

/** Values that Lynx takes for a property that it has, and shows something else for, or nothing. */
const NOT_AS_WRITTEN: readonly { readonly of: RegExp; readonly value: RegExp; readonly on?: Unseen['on'] }[] = [
  { of: /^(?:background|background-image|mask|mask-image)$/, value: /\burl\(\s*["']?(?:data:image\/svg|[^)"']*\.svg\b)/i },
  { of: /^background-attachment$/, value: /\bfixed\b/ },
  { of: /^grid-template-(?:columns|rows)$|^grid-template$|^grid$/, value: /\bsubgrid\b/ },
  { of: /^display$/, value: /^(?:ruby|grid-lanes)/ },
  { of: /^content$/, value: /\bcounters?\(/ },
  { of: /^perspective$/, value: /^(?!none$)/ },
  { of: /^transform$/, value: /\bperspective\(/ },
  { of: /^transition(?:-property)?$/, value: /\bclip-path\b/ },
  { of: /^vector-effect$/, value: /^(?!none$)/ },
  { of: /^text-decoration(?:-style)?$/, value: /\b(?:dotted|wavy)\b/, on: 'desktop' },
  { of: /^text-decoration-thickness$/, value: /^(?!auto$|from-font$)/, on: 'desktop' },
  { of: /^offset-(?:path|distance)$/, value: /^(?!none$|0$)/, on: 'desktop' },
  // The desktop's `blur-view` is a plain box.
  { of: /^backdrop-filter$/, value: /^(?!none$)(?!.*\b(?:blur|var)\()/s },
  { of: /^backdrop-filter$/, value: /^(?!none$)/, on: 'desktop' },
];

/** Parts of a selector for what no native page has, or that the browser keeps to itself. */
const NEVER_SO = /^::?(?:-.*|visited|selection|target-text|host.*|part|slotted|cue.*|fullscreen|autofill|picture-in-picture|modal|view-transition.*|global|local|defined|popover-open|(?:grammar|spelling)-error)\b/;

/** At-rules that have no styles of elements in them, or styles for another place than a screen. */
const OTHER_RULES = /^@(?:font-face|font-feature-values|font-palette-values|property|counter-style|page|view-transition|namespace|charset)\b|^@media\s+(?:only\s+)?print\b|^@supports\s+not\b/i;

/** At-rules that count for nothing here. */
const LOST_RULES = /^@(?:starting-style|scope|position-try)\b|^@container\b.*\b(?:style|scroll-state)\(/i;

/** The styles in `css` that a native page does not show. A part of the text may be blank, and each keeps its line. */
export function unseenIn(css: string): Unseen[] {
  const all = piecesOf(css);
  const blocks = new Map<number, Said[]>();
  for (const one of all) {
    if (one.property !== undefined) {
      blocks.set(one.block, [...blocks.get(one.block) ?? [], one]);
    }
  }
  return all.flatMap((one): Unseen[] => {
    const { line, prelude, property, value, around } = one;
    if (around.some((outer) => OTHER_RULES.test(outer) || LOST_RULES.test(outer))) {
      return [];
    }
    if (prelude !== undefined) {
      return LOST_RULES.test(prelude) ? [{ line, text: prelude }] : prelude.startsWith('@') || isSteps(around) ? [] : lostSelectors(prelude).map((text) => ({ line, text }));
    }
    const beside = blocks.get(one.block)!;
    const name = plainName(property!);
    // An older way of saying something stands before the one that counts.
    if (beside.slice(beside.indexOf(one) + 1).some((later) => plainName(later.property!) === name)) {
      return [];
    }
    // Two values with a condition between them, in an `.auwla` file: `16px @.expanded:32px`.
    const values = value!.split(/\s+(?=@)/).map((part) => part.replace(/^@.*:\s*(?=\S)/s, ''));
    for (const each of values) {
      const lost = lostValue(name, each, beside, isSteps(around));
      if (lost !== undefined) {
        return [{ line, text: `${property}: ${value!.replace(/\s+/g, ' ')}`, ...(lost.on === undefined ? {} : { on: lost.on }) }];
      }
    }
    return [];
  });
}

function isSteps(around: readonly string[]): boolean {
  return around.some((outer) => /^@(?:-\w+-)?keyframes\b/.test(outer));
}

/** Whether a declaration is lost, and where. `beside` is all that its rule says. */
function lostValue(name: string, written: string, beside: readonly Said[], inSteps: boolean): { readonly on?: Unseen['on'] } | undefined {
  const value = written.replace(/\s*!\s*important$/i, '').trim();
  if (name.startsWith('--') || SAYS_NOTHING.test(name) || value === '') {
    return undefined;
  }
  if (inSteps && name === 'clip-path') {
    return {};
  }
  if (inSteps && isForDrawing(name) && name !== 'vector-effect') {
    return undefined;
  }
  if (name === 'filter') {
    return lostFilter(value, beside);
  }
  if (name === 'box-shadow' && commaParts(value).some(isSoftWithin)) {
    return { on: 'desktop' };
  }
  const known = NOT_AS_WRITTEN.find((one) => one.of.test(name) && one.value.test(value));
  if (known !== undefined) {
    return known;
  }
  return isDrawnStyle(name) || AS_WITHOUT.test(value) || isSaidOtherwise(name, value) || countsWith(name, beside) ? undefined : {};
}

function asText(declarations: readonly Said[]): string {
  return declarations.map((one) => `${one.property}:${one.value}`).join(';');
}

/** Whether a style counts for something with the others of its rule: `outline-offset`, where there is an `outline`. */
function countsWith(name: string, beside: readonly Said[]): boolean {
  const drawn = (all: readonly Said[]) => [...toLynx(asText(all)).css.matchAll(/[{;]\s*([\w-]+)\s*:[^;}]*/g)]
    .filter(([, left]) => isDrawnStyle(left!)).map(([whole]) => whole.slice(1).trim()).sort().join(';');
  return beside.length > 1 && drawn(beside) !== drawn(beside.filter((one) => plainName(one.property!) !== name));
}

/** Lynx draws one function of a `filter`, and the desktop only two of them all. */
function lostFilter(value: string, beside: readonly Said[]): { readonly on?: Unseen['on'] } | undefined {
  if (!value.includes('(') || value.includes('var(')) {
    return undefined;
  }
  // The shadow of a box or of words is one that Lynx has (`shadowOfBox`, `css-declarations.ts`).
  if (/^drop-shadow\([^]*\)$/.test(value) && toLynx(asText(beside)).css.match(/(?:box|text)-shadow/) !== null) {
    return undefined;
  }
  const [[, kept = ''] = []] = filterByPart(value);
  const asked = words(value.replace(/\)(?=[a-z])/gi, ') ')).filter((one) => !one.startsWith('opacity(') && filterByPart(one)[0]?.[1] !== 'none');
  if (asked.length > 1 || (asked.length === 1 && !/^(?:blur|grayscale|brightness|contrast|saturate)\(/.test(kept))) {
    return {};
  }
  return /^(?:brightness|contrast|saturate)\(/.test(kept) ? { on: 'desktop' } : undefined;
}

/** A shadow on the inside of a box whose edge is soft: `inset 0 2px 8px #0003`. */
function isSoftWithin(shadow: string): boolean {
  const parts = words(shadow);
  const sizes = parts.filter((part) => /^-?[\d.]+(?:[a-z]+)?$/.test(part));
  return parts.includes('inset') && sizes.length > 2 && Number.parseFloat(sizes[2]!) !== 0;
}

/** What this build makes of some declarations, and whether it noted something of them for the page. */
function toLynx(declarations: string): { readonly css: string; readonly isNoted: boolean } {
  const [plain = ''] = plainCss([`.a{${declarations}}`]);
  const context = cssContext([plain]);
  const css = toLynxCss(plain, context);
  const { hints, ...others } = context.notes;
  const { hints: _none, ...empty } = cssNotes();
  return { css, isNoted: hints.some((hint) => Object.keys(hint).length > 1) || JSON.stringify(others) !== JSON.stringify({ ...empty, ...onlyScale(others) }) };
}

/** What `cssContext` always notes. */
function onlyScale(notes: object): object {
  return Object.fromEntries(Object.entries(notes).filter(([name]) => /^(?:scale|moving)$/.test(name)));
}

const known = new Map<string, boolean>();

/** Whether a style that Lynx has no name for becomes one that it has, or one that the page takes care of. */
function isSaidOtherwise(name: string, value: string): boolean {
  const key = `${name}:${value}`;
  let isSaid = known.get(key);
  if (isSaid === undefined) {
    const { css, isNoted } = toLynx(key);
    isSaid = isNoted || [...css.matchAll(/[{;]\s*([\w-]+)\s*:/g)].some(([, left]) => left!.startsWith('--') || isDrawnStyle(left!) || left!.startsWith('linear'));
    known.set(key, isSaid);
  }
  return isSaid;
}

/** The selectors of a rule that never count here: `.lead::first-letter`. */
function lostSelectors(prelude: string): string[] {
  return commaParts(prelude).filter((selector) => (selector.match(PSEUDO) ?? []).some((part) => {
    if (NEVER_SO.test(part)) {
      return false;
    }
    let isLost = known.get(part);
    if (isLost === undefined) {
      const [plain = ''] = plainCss([`.a${part.replaceAll('&', '.b')}{top:0}`]);
      isLost = toLynxCss(plain) === '';
      known.set(part, isLost);
    }
    return isLost;
  }));
}

/** `:hover`, `::before` and `:not(.a:hover)`, with what is in the brackets. */
const PSEUDO = /::?[\w-]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?/g;

/**
 * The parts of a style sheet, each with its line. By its braces and semicolons alone, as an app writes rules within rules, and
 * an `.auwla` file has some words of its own in between.
 */
function piecesOf(css: string): Said[] {
  // Comments and texts may hold any sign. They keep their length, and so all else its place.
  const plain = css.replace(/\/\*[^]*?\*\/|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'/g, (part) => (
    part.startsWith('/*') ? part.replace(/[^\n]/g, ' ') : `${part[0]}${part.slice(1, -1).replace(/[{};:()]/g, '_')}${part.at(-1)}`
  ));
  const pieces: Said[] = [];
  const open: { readonly prelude: string; readonly block: number }[] = [];
  let blocks = 0;
  let from = 0;
  let line = 1;
  let brackets = 0;
  const take = (end: number, isPrelude: boolean) => {
    const text = plain.slice(from, end);
    const begins = text.search(/\S/);
    const said = begins === -1 ? '' : css.slice(from + begins, end).trim();
    const at = line + (text.slice(0, Math.max(begins, 0)).match(/\n/g)?.length ?? 0);
    line += text.match(/\n/g)?.length ?? 0;
    from = end + 1;
    if (said === '') {
      return said;
    }
    const around = open.map(({ prelude }) => prelude);
    const block = open.at(-1)?.block ?? 0;
    if (isPrelude) {
      pieces.push({ line: at, around, block, prelude: said.replace(/\s+/g, ' ') });
      return said;
    }
    const [, property, value] = /^(-{0,2}[a-z][\w-]*)\s*:\s*([^]+)$/i.exec(said) ?? [];
    if (property !== undefined) {
      pieces.push({ line: at, around, block, property: property.startsWith('--') ? property : property.toLowerCase(), value: value!.trim() });
    }
    return said;
  };
  for (let index = 0; index < plain.length; index += 1) {
    const sign = plain[index];
    if (sign === '(') {
      brackets += 1;
    } else if (sign === ')') {
      brackets = Math.max(0, brackets - 1);
    } else if (brackets === 0 && sign === ';') {
      take(index, false);
    } else if (brackets === 0 && sign === '{') {
      const prelude = take(index, true);
      open.push({ prelude, block: blocks += 1 });
    } else if (sign === '}') {
      brackets = 0;
      take(index, false);
      open.pop();
    }
  }
  take(plain.length, false);
  return pieces;
}
