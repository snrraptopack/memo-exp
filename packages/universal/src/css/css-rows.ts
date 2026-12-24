/**
 * How a grid of one column shares its height among its rows, for the column of flexbox that it is here
 * (`stackSingleColumns`, `css-grids.ts`):
 *
 *     .shell { display: grid; height: 100%; grid-template-rows: auto minmax(0, 1fr) }
 *
 * Which child stands in which row is known once the page is there. So the build notes what each row takes, and the page
 * gives each child a class for its row (`lynx/layout/row-shares.ts`).
 *
 * What a flexbox can't do in the same way stays a grid: a row that may hold more than one thing, a thing in several
 * rows, two rows that share by `fr`, and rows whose size is in a variable.
 */
import { generate, type Rule } from 'css-tree';
import { HTML_CLASS, SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';

/** What a row takes of the height. Any other one is the class that gives it its size, `aw-tall-56px`. */
export type RowShare =
  /** As much as is in it: `auto` beside a `1fr`, which has the rest. */
  | 'own'
  /** That, and its part of what is left: `auto` where no row is a `1fr`. A `1fr` is no less than what is in it either. */
  | 'grow'
  /** What is left, however much is in it: `minmax(0, 1fr)`. */
  | 'fill'
  | `aw-tall-${string}`;

/** The rows of a grid that is a column of flexbox here. */
export interface RowShares {
  /** Its rows from the top. The last one is for all that come after too. */
  readonly tracks: readonly RowShare[];
  /** Where the things in it stand down their rows, if they are not as tall as those: its `align-items`. */
  readonly down?: string;
}

/** A rule for the grid or for what is in it. */
interface RowRule {
  readonly said: ReadonlyMap<string, string>;
  /** The classes of the elements it is for. */
  readonly subjects: readonly (readonly string[])[];
  /** The condition of the `@media` it is in, or ''. */
  readonly media: string;
  readonly rule: Rule;
}

const ROWS = 'grid-template-rows';

/** The values that say nothing of where things stand. */
const STRETCHED = /^(?:normal|stretch|auto)$/;

/** The size of a row that is as tall as it says, whatever is in it. */
const SIZE = /^(?:[\d.]+(?:px|rem|em|vh|vw|%)|calc\(.+\))$/;

/** The parts of a list of rows: words, and functions with what is in their brackets. */
const TRACK = /[\w-]*\((?:[^()]|\([^()]*\))*\)|[^\s()]+/g;

/**
 * What the rows of a grid take, by each of its rules that is to say so: those that make it a `stacks`, and the others
 * among its `rules` that name its rows. Null where a flexbox can't do the same.
 *
 * The rows of a size of their own go to `heights`, each by its class.
 */
export function rowShares<Said extends RowRule>(
  stacks: readonly Said[],
  rules: readonly Said[],
  heights: Map<string, string>,
): ReadonlyMap<Said, RowShares> | null {
  const content = differentValues(rules, 'align-content');
  const down = differentValues(rules, 'align-items');
  if (content.length > 1 || down.length > 1) {
    return null;
  }
  const isAlways = stacks.some(({ media }) => media === '');
  const shares = new Map<Said, RowShares>();
  for (const rule of new Set([...stacks, ...rules])) {
    const isStack = stacks.includes(rule);
    if (!isStack && (!rule.said.has(ROWS) || (rule.media === '' && !isAlways))) {
      continue;
    }
    // One that makes it a stack in some window says the rows that hold there, whichever rule names them.
    const says = rules.findLast((one) => one.said.has(ROWS) && (one === rule || (rule.media !== '' && isStack && (one.media === '' || one.media === rule.media))));
    if (says === undefined && rules.some((one) => one.said.has(ROWS) && one.media === '')) {
      // The other one says so for itself.
      continue;
    }
    const tracks = sharesOf(says?.said.get(ROWS) ?? 'none', content.length === 0, heights);
    // In a row of a size of its own, a thing that is less tall would have to be moved by a part of that size.
    if (tracks === null || (down.length > 0 && tracks.some((share) => share.startsWith('aw-tall-')))) {
      return null;
    }
    shares.set(rule, { tracks, ...(down.length === 0 ? {} : { down: down[0]! }) });
  }
  return shares;
}

/** What the rules say of `property`, but for the value it has anyway. */
function differentValues(rules: readonly RowRule[], property: string): string[] {
  const values = rules.flatMap(({ said }) => said.get(property) ?? []);
  return [...new Set(values)].filter((value) => !STRETCHED.test(value));
}

/**
 * `auto minmax(0, 1fr) 56px`, as what each row takes, or null where a flexbox can't do the same. `stretches`: whether
 * `auto` rows take what is left.
 */
export function sharesOf(written: string, stretches: boolean, heights: Map<string, string>): RowShare[] | null {
  const tracks = written === 'none' ? [] : written.replace(/\[[^\]]*\]/g, ' ').match(TRACK) ?? [];
  const parts = tracks.filter((track) => /fr\b/.test(track) || track === '100%').length;
  if (parts > 1) {
    return null;
  }

  const auto: RowShare = parts === 0 && stretches ? 'grow' : 'own';
  const shares: RowShare[] = [];
  for (const track of tracks) {
    if (track === 'auto') {
      shares.push(auto);
    } else if (/^(?:min|max)-content$/.test(track)) {
      shares.push('own');
    } else if (track === '100%' || /^minmax\(\s*0(?:px)?\s*,\s*[1-9][\d.]*fr\s*\)$/.test(track)) {
      shares.push('fill');
    } else if (/^[1-9][\d.]*fr$/.test(track)) {
      shares.push('grow');
    } else if (SIZE.test(track)) {
      const name = classOfHeight(track);
      heights.set(name, track);
      shares.push(name);
    } else {
      return null;
    }
  }
  return [...shares, auto];
}

/** The class for a row of this size, the same in every file. */
function classOfHeight(size: string): `aw-tall-${string}` {
  return `aw-tall-${size.replace(/[^a-z\d]/gi, (character) => `_${character.charCodeAt(0).toString(16)}`)}`;
}

/** The rules for such classes, as heavy as those in `lynx/styles/html.css`. */
export function heightRules(heights: ReadonlyMap<string, string>): string {
  return [...heights].map(([name, size]) => `${`.${name}`.repeat(8)}{flex:0 0 ${size}}`).join('');
}

/**
 * Whether things may lie over one another in a grid, or in more than one row of it, by the rules that say in which row
 * something stands. A rule that does not say in which grid counts for each. `grid-row: 2` by itself only orders them.
 */
export function mayOverlap(grid: readonly string[], rules: readonly RowRule[]): boolean {
  const taken = new Set<string>();
  for (const { said, rule, subjects } of rules) {
    const [first = '', last = 'auto'] = (said.get('grid-row') ?? '').split('/').map((line) => line.trim());
    const start = said.get('grid-row-start') ?? first;
    const end = said.get('grid-row-end') ?? last;
    if ((/^(?:auto)?$/.test(start) && end === 'auto') || !isPerhapsIn(grid, rule)) {
      continue;
    }

    const isOneRow = /^[1-9]\d*$/.test(start) && (/^(?:auto|span 1)$/.test(end) || Number(end) === Number(start) + 1);
    // `.pile > *`: each of them in that row.
    const isForMany = subjects.some((classes) => classes.every((name) => name === HTML_CLASS || name.startsWith(SCOPE_CLASS_PREFIX)));
    const namesColumn = [...said.keys()].some((name) => name.startsWith('grid-column'));
    if (!isOneRow || isForMany || namesColumn || taken.has(start)) {
      return true;
    }
    taken.add(start);
  }
  return false;
}

/** Whether what a rule is for may stand in this grid: not where it says that it is straight in another. */
function isPerhapsIn(grid: readonly string[], rule: Rule): boolean {
  return generate(rule.prelude).split(',').some((selector) => {
    const parent = /([^\s>+~]+)>[^\s>+~]+$/.exec(selector)?.[1];
    const classes = (parent?.match(/(?<=\.)[\w-]+/g) ?? []).filter((name) => !name.startsWith('aw-'));
    return classes.length === 0 || classes.some((name) => grid.includes(name));
  });
}
