/**
 * Grids of one column, said as a column of flexbox. Lynx's own grid gives such rows the wrong height.
 */
import type { CssNode, Rule } from 'css-tree';
import type { RowPlaces } from './css-areas.ts';
import { isAlso, isRelated, rulesIn, takeDeclaration, type ReadRule } from './css-read.ts';
import { mayOverlap, rowShares, sharesOf, type RowShares } from './css-rows.ts';
import { declarationOf, type Pair } from './css-values.ts';

/** What says where the things in a grid stand. */
const PLACES = ['align-items', 'justify-items', 'align-content', 'justify-content'] as const;

/** Notes whether a rule's grid is a column of flexbox here (`StyleHint.stack`), and what its rows take of its height. */
export type NoteStack = (rule: Rule, media: string, isStack: boolean | undefined, rows?: RowShares | false) => void;

/**
 * The columns and rows that a class of their own gives, which may stand beside the one that makes the grid:
 *
 *     .grid { display: grid }  .two { grid-template-columns: 1fr 1fr }  .bars { grid-template-rows: auto 1fr }
 *
 * No rule says that one element has both, and `.grid` alone is a column of flexbox. So what needs a grid says that it is
 * one, and of the rows of a column the page is told.
 */
export function joinLooseTracks(ast: CssNode, heights: Map<string, string>, noteTracks: (rule: Rule, media: string, tracks: RowShares['tracks']) => void): void {
  const rules = rulesIn(ast);
  const grids = rules.filter(({ said }) => said.get('display') === 'grid');
  const loose = grids.length === 0 ? [] : rules.filter((rule) => (
    !rule.said.has('display') && [...rule.said.keys()].some((name) => /^grid-(?:template|auto)/.test(name)) && !grids.some((grid) => isRelated(rule, grid))
  ));
  for (const rule of loose) {
    const rows = rule.said.get('grid-template-rows');
    const tracks = rows === undefined ? undefined : sharesOf(rows, true, heights);
    if (tracks === null || needsGrid(rule) || (rule.said.has('grid-template-columns') && !isOneColumn(rule))) {
      rule.block.appendData(declarationOf(['display', 'grid']));
    } else if (tracks !== undefined) {
      noteTracks(rule.rule, rule.media, tracks);
    }
  }
}

/**
 * A grid that no rule gives columns or rows, said as a column of flexbox, which looks the same:
 *
 *     .card { display: grid; gap: 8px }   →   .card { gap: 8px; display: flex; flex-direction: column }
 *
 * Lynx's grid works out how tall a row is before it knows how wide its column is. A text that takes two lines then has
 * the room of one, and the next thing is written over it. Nor does it place a text, as `place-items: center` asks: it
 * makes it as big as its cell.
 *
 * One that may have things over one another stays a grid (`rowPlaces`). One with a height, which its rows share, is for
 * `stackSingleColumns`, unless it says where they stand. And so is one that gets columns in some window.
 */
export function stackPlainGrids(ast: CssNode, overlays: RowPlaces, noteStack: NoteStack): void {
  const rules = rulesIn(ast);

  for (const grid of rules.filter(({ said }) => said.get('display') === 'grid')) {
    const same = rules.filter((rule) => rule === grid || isRelated(rule, grid));
    const hasTracks = same.some(({ said }) => [...said.keys()].some((name) => /^grid-(?:template|auto)/.test(name)));
    const isOverlay = overlays.within.some((classes) => grid.subjects.some((subject) => classes.every((name) => subject.includes(name))));
    const isPlaced = PLACES.some((name) => grid.said.has(name));
    if (hasTracks || isOverlay || (!isPlaced && (overlays.anywhere || same.some(isMoreThanAStack)))) {
      continue;
    }

    stackPlainGrid(grid);
    noteStack(grid.rule, grid.media, true);
    if (!same.some(({ said }) => said.has('flex-direction'))) {
      // Where another rule makes it a flexbox, that is a row still.
      for (const { said, block } of same.filter((rule) => rule !== grid && /flex$/.test(rule.said.get('display') ?? ''))) {
        if (!said.has('flex-direction')) {
          block.appendData(declarationOf(['flex-direction', 'row']));
          (said as Map<string, string>).set('flex-direction', 'row');
        }
      }
    }
  }
}

function stackPlainGrid({ said, block }: ReadRule): void {
  const pairs: Pair[] = [['display', 'flex'], ['flex-direction', 'column']];
  if (PLACES.some((name) => said.has(name))) {
    const across = said.get('justify-items') ?? said.get('justify-content') ?? 'stretch';
    const down = said.get('align-content') ?? said.get('align-items') ?? 'flex-start';
    pairs.push(['align-items', across], ['justify-content', down === 'stretch' ? 'flex-start' : down]);
  }
  for (const name of ['display', ...PLACES]) {
    takeDeclaration(block, name);
  }
  pairs.forEach((pair) => block.appendData(declarationOf(pair)));
}

/** One column that takes all the room there is. */
const ONE_COLUMN = /^(?:1fr|100%|minmax\(0(?:px)?,\s*1fr\))$/;

/** What has a grid of one column share its height among its children, and not only stand them one below the other. */
const MORE_THAN_A_STACK = /^(?:height|min-height|max-height|flex|grid-template-(?:rows|areas)|grid-auto-.+|align-content)$/;

function isMoreThanAStack({ said }: ReadRule): boolean {
  return [...said].some(([name, value]) => MORE_THAN_A_STACK.test(name) && !/^(?:0(?:px)?|auto|none|0 0 auto)$/.test(value));
}

/** Whether a rule asks for what no column of flexbox does: named places, or rows and columns as they come. */
function needsGrid({ said }: ReadRule): boolean {
  return [...said].some(([name, value]) => /^grid-(?:template-areas|auto-.+)$/.test(name) && !/^(?:auto|none|row)$/.test(value));
}

/**
 * A grid of one column, said as a column of flexbox. Phones have most of an app's grids like that:
 *
 *     .cards { display: grid; grid-template-columns: 1fr; @700 { grid-template-columns: 1fr 1fr; } }
 *
 * Lynx's grid works out how tall such a row is before it knows how wide its column is. A picture then counts with its
 * own width, not the one it is shown with, and leaves hundreds of empty pixels below it. In flexbox it does not.
 *
 * A rule for the same elements that asks for several columns, as the one for wide windows does, makes it a grid again. A
 * grid that says nothing of its columns until the window is wide has one column until then.
 *
 * `align-items` is down a grid's row, and across a column of flexbox. So what any of the rules says of it goes to the
 * ones that make a grid, and out of the others, where it would push each child to the start and leave it narrow.
 *
 * One with a height, as the box around a whole page has, shares it among its rows (`css-rows.ts`). It must not stay a
 * grid either. Lynx measures what is in a grid once without a width, and of a box in it with a `max-width` in percent it
 * keeps what that came to: a chat's message then was as wide as its words, had a gap above it, and grew as it was drawn
 * again.
 *
 * The heights of the rows that have one of their own go to `heights`, each by its class.
 */
export function stackSingleColumns(ast: CssNode, heights: Map<string, string>, noteStack: NoteStack): void {
  const rules = rulesIn(ast);
  const grids = new Map<string, OneColumnGrid | null>();
  const gridOf = (subject: readonly string[]) => {
    const name = subject.join(' ');
    if (!grids.has(name)) {
      grids.set(name, oneColumnGrid(subject, rules, heights));
    }
    return grids.get(name)!;
  };

  for (const grid of rules.filter(({ said }) => said.get('display') === 'grid')) {
    for (const subject of grid.subjects) {
      const found = gridOf(subject);
      if (found === null) {
        continue;
      }
      const { same, columns, shares } = found;
      // Without columns of its own at first, the rule that makes it a grid is the one to make it a stack.
      const isUnsaid = found.isUnsaid && grid.media === '' && grid.subjects.every((one) => gridOf(one)?.isUnsaid === true);
      const makers = isUnsaid ? [grid, ...columns] : columns;
      const placesRows = shares !== undefined && same.some(({ said }) => said.has('align-content'));
      for (const rule of makers) {
        const isStack = isOneColumn(rule) || (isUnsaid && rule === grid);
        noteStack(rule.rule, rule.media, isStack, isStack ? shares?.get(rule) : shares && false);
        const pairs: Pair[] = isStack
          ? [['display', 'flex'], ['flex-direction', 'column'], ['align-items', placeThere(rule, 'justify-items', same)]]
          : [['display', 'grid'], ['align-items', placeThere(rule, 'align-items', same)]];
        if (placesRows) {
          pairs.push(['justify-content', placeThere(rule, isStack ? 'align-content' : 'justify-content', same)]);
        }
        for (const [property] of pairs) {
          takeDeclaration(rule.block, property);
        }
        pairs.forEach((pair) => rule.block.appendData(declarationOf(pair)));
      }
      if (isUnsaid || columns.some(isOneColumn)) {
        // The rules that only name its rows, as one for a high window does.
        for (const [rule, rows] of shares ?? []) {
          if (!makers.includes(rule) && rule.said.get('display') !== 'grid') {
            noteStack(rule.rule, rule.media, undefined, rows);
          }
        }
      }

      // The other rules that count whenever the element is there, if they are for no other grid.
      const others = same.filter((rule) => !columns.includes(rule) && !(isUnsaid && rule === grid) && isAlso([subject], rule.subjects));
      for (const rule of others.filter(({ subjects }) => subjects.every((one) => gridOf(one) !== null))) {
        const isGridThere = rule.media !== ''
          && columns.some((one) => !isOneColumn(one) && (one.media === rule.media || startsBefore(one.media, rule.media)));
        if (!isGridThere) {
          takeDeclaration(rule.block, 'align-items');
        }
      }
    }
  }
}

/** The rules of a grid that has one column in some window. */
interface OneColumnGrid {
  /** All rules for its elements. */
  readonly same: readonly ReadRule[];
  /** Those that say its columns. */
  readonly columns: readonly ReadRule[];
  /** Whether it has one column at first only because no rule says how many. */
  readonly isUnsaid: boolean;
  /** What its rows take of its height, by the rules that are to say so, where it has one to share. */
  readonly shares: ReadonlyMap<ReadRule, RowShares> | undefined;
}

/** The elements with these classes as such a grid, or null when they are none, or more than a stack. */
function oneColumnGrid(subject: readonly string[], rules: readonly ReadRule[], heights: Map<string, string>): OneColumnGrid | null {
  const same = rules.filter(({ subjects }) => isAlso(subjects, [subject]));
  const columns = same.filter(({ said }) => said.has('grid-template-columns'));
  const isUnsaid = !columns.some((rule) => rule.media === '' && isAlso([subject], rule.subjects));
  if (!isUnsaid && !columns.some(isOneColumn)) {
    return null;
  }

  // What a rule says for a window where it has several columns, or beside a class that gives it those, is said of a grid.
  // Not what one says that always counts: another then only gives it one column in narrow windows.
  const countsInStack = (rule: ReadRule) => !columns.some((one) => (
    !isOneColumn(one) && (rule.media === ''
      ? one === rule && !isAlso([subject], rule.subjects)
      : one.media === rule.media || startsBefore(one.media, rule.media))
  ));
  const there = same.filter(countsInStack);
  if (there.some(needsGrid)) {
    return null;
  }
  if (!there.some(isMoreThanAStack)) {
    // `stackPlainGrids` has been over those that no rule gives columns.
    return columns.length === 0 ? null : { same, columns, isUnsaid, shares: undefined };
  }
  if (mayOverlap(subject, rules.filter(countsInStack))) {
    return null;
  }
  const makers = same.filter((rule) => isOneColumn(rule) || (isUnsaid && rule.media === '' && rule.said.get('display') === 'grid'));
  const shares = rowShares(makers, there, heights);
  return shares === null ? null : { same, columns, isUnsaid, shares };
}

function isOneColumn({ said }: ReadRule): boolean {
  return ONE_COLUMN.test(said.get('grid-template-columns') ?? '');
}

/** What `property` is where `rule` counts: what the last of the rules that count there too says of it. */
function placeThere(rule: ReadRule, property: (typeof PLACES)[number], same: readonly ReadRule[]): string {
  const there = same.filter((one) => (
    one.said.has(property) && (one === rule || ((one.media === '' || one.media === rule.media) && isAlso(rule.subjects, one.subjects)))
  ));
  return there.at(-1)?.said.get(property) ?? 'stretch';
}

/** Whether one `@media` counts from a narrower window on than another. */
function startsBefore(one: string, other: string): boolean {
  const [from, otherFrom] = [one, other].map((media) => {
    const [, size, unit] = /(?:min-width\s*:|\bwidth\s*>=)\s*([\d.]+)(px|r?em)/.exec(media) ?? [];
    return size === undefined ? undefined : Number(size) * (unit === 'px' ? 1 : 16);
  });
  return from !== undefined && otherFrom !== undefined && from <= otherFrom;
}
