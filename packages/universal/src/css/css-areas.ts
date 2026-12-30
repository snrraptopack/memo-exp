/**
 * Grids whose places have names, said with numbers.
 *
 * Lynx's grid knows its lines by number alone. It passes over `grid-template-areas`, over `grid-template` and `grid`,
 * and over columns with names between them, `[main-start] 1fr [main-end]`. An app writes a grid like this, though:
 *
 *     .row { grid-template-areas: "thumb main" "stock stock"; @media (width >= 900px) { grid-template-areas: "thumb main stock" } }
 *     .stock { grid-area: stock }
 *
 * What a name stands for is said by the grid, and may be another place in a wide window. So the rule for the element
 * gets the numbers, and one more rule for each `@media` in which the grid has it elsewhere:
 *
 *     .stock { grid-row: 2 / 3; grid-column: 1 / 3 }
 *     @media (width >= 900px) { .stock { grid-row: 1 / 2; grid-column: 3 / 4 } }
 *
 * A variable that the grid sets would do without the second rule, but Lynx does not look into variables for a line.
 *
 * https://drafts.csswg.org/css-grid/#line-placement
 */
import { generate, List, walk, type CssNode, type ListItem, type Rule } from 'css-tree';
import { mediaOf } from './css-read.ts';
import { declarationOf, valueOf, type Pair } from './css-values.ts';
import { lightened, partsAsText, rulesOf, selectorsAsText } from './css-weights.ts';

type Axis = 'row' | 'column';
/** The number of each line that has a name. A name for an area, `main`, gives the lines `main-start` and `main-end`. */
type Lines = ReadonlyMap<string, number>;

/** A rule that says the places of a grid. */
export interface NamedGrid {
  /** One selector of it. */
  readonly selector: CssNode;
  readonly text: string;
  /** What that asks of the grid itself: `.row.wide` has `.row` and `.wide`. */
  readonly parts: readonly string[];
  /** The condition of the `@media` it is in, or ''. */
  readonly media: string;
  /** The names it gives, by what gives them. Undefined for what it does not say. */
  readonly areas: Readonly<Record<Axis, Lines>> | undefined;
  readonly row: Lines | undefined;
  readonly column: Lines | undefined;
}

/** A string, a list of names in brackets, a function with what is in it, a `/`, or a word. */
const PART = /"[^"]*"|'[^']*'|\[[^\]]*\]|[\w-]+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|\/|[^\s/"'[\]]+/g;

/** The word of a line that is no name: a number, `auto`, or so many columns wide. */
const NO_NAME = /^(?:auto|[+-]?\d+|span\s+\d+|inherit|initial|unset|revert)$|[(]/;

function isName(word: string): boolean {
  return !NO_NAME.test(word);
}

/** Say each `grid-template` and `grid` by its parts, which Lynx knows, all but the areas. */
export function gridByPart(ast: CssNode): void {
  walk(ast, {
    visit: 'Declaration',
    enter(node, item, list) {
      if (node.property !== 'grid-template' && node.property !== 'grid') {
        return;
      }
      const pairs = partsOfTemplate(valueOf(node).trim());
      if (pairs === undefined) {
        return;
      }
      for (const pair of pairs) {
        const written = declarationOf(pair);
        if (written.type === 'Declaration') {
          written.important = node.important;
        }
        list.insert(list.createItem(written), item);
      }
      list.remove(item);
    },
  });
}

/** `"a b" 40px "c c" / 1fr 2fr` as its areas, its rows and its columns. Undefined for what is no such list. */
function partsOfTemplate(value: string): Pair[] | undefined {
  const parts: readonly string[] = value.match(PART) ?? [];
  const slash = parts.indexOf('/');
  const above = slash === -1 ? parts : parts.slice(0, slash);
  const columns = slash === -1 ? [] : parts.slice(slash + 1);

  if (above[0] === 'auto-flow') {
    // `auto-flow 40px / 1fr 1fr`: as many rows as it takes, each so tall.
    const isDense = above[1] === 'dense';
    const height = above.slice(isDense ? 2 : 1);
    return [
      ['grid-auto-flow', isDense ? 'row dense' : 'row'],
      ...(height.length === 0 ? [] : [['grid-auto-rows', height.join(' ')] as const]),
      ['grid-template-columns', columns.join(' ')],
    ];
  }
  if (columns[0] === 'auto-flow') {
    const isDense = columns[1] === 'dense';
    const width = columns.slice(isDense ? 2 : 1);
    return [
      ['grid-auto-flow', isDense ? 'column dense' : 'column'],
      ...(width.length === 0 ? [] : [['grid-auto-columns', width.join(' ')] as const]),
      ['grid-template-rows', above.join(' ')],
    ];
  }

  if (!above.some((part) => /^["']/.test(part))) {
    return slash === -1 && value !== 'none'
      ? undefined
      : [
        ['grid-template-areas', 'none'],
        ['grid-template-rows', above.join(' ')],
        ['grid-template-columns', slash === -1 ? 'none' : columns.join(' ')],
      ];
  }

  const rows: string[] = [];
  above.forEach((part, index) => {
    if (!/^["']/.test(part)) {
      rows.push(part);
    } else if (above[index + 1] === undefined || /^["'[]/.test(above[index + 1]!)) {
      // A row of areas without a height.
      rows.push('auto');
    }
  });
  return [
    ['grid-template-areas', above.filter((part) => /^["']/.test(part)).join(' ')],
    ['grid-template-rows', rows.join(' ')],
    ['grid-template-columns', columns.length === 0 ? 'none' : columns.join(' ')],
  ];
}

/** The lines around each area of `"thumb main" "stock stock"`. */
function linesOfAreas(value: string): Record<Axis, Lines> {
  const row = new Map<string, number>();
  const column = new Map<string, number>();
  (value.match(/"[^"]*"|'[^']*'/g) ?? []).forEach((text, down) => {
    (text.slice(1, -1).match(/[^\s.]+|\.+/g) ?? []).forEach((name, across) => {
      if (name.startsWith('.')) {
        return;
      }
      for (const [lines, at] of [[row, down + 1], [column, across + 1]] as const) {
        lines.set(`${name}-start`, Math.min(at, lines.get(`${name}-start`) ?? at));
        lines.set(`${name}-end`, Math.max(at + 1, lines.get(`${name}-end`) ?? 0));
      }
    });
  });
  return { row, column };
}

/** The lines with a name in `[full-start] 1fr [main-start] minmax(0, 60ch) [main-end]`. */
function linesOfTracks(value: string): Lines {
  const lines = new Map<string, number>();
  let line = 1;
  const read = (tracks: string): boolean => (tracks.match(PART) ?? []).every((part) => {
    if (part.startsWith('[')) {
      for (const name of part.slice(1, -1).match(/\S+/g) ?? []) {
        // Of several lines with one name, the first counts.
        lines.set(name, lines.get(name) ?? line);
      }
      return true;
    }
    const repeated = /^repeat\(\s*([\w-]+)\s*,(.*)\)$/s.exec(part);
    if (repeated === null) {
      line += 1;
      return true;
    }
    // How many `auto-fill` makes is known in the window alone, and so is what comes after.
    return /^\d+$/.test(repeated[1]!) && Array.from({ length: Number(repeated[1]) }).every(() => read(repeated[2]!));
  });
  read(value);
  return lines;
}

/** What each rule for a grid says of its names. */
export function namedGrids(ast: CssNode): NamedGrid[] {
  const grids: NamedGrid[] = [];
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      let areas: NamedGrid['areas'];
      let row: Lines | undefined;
      let column: Lines | undefined;
      rule.block.children.forEach((node) => {
        if (node.type !== 'Declaration') {
          return;
        }
        const value = valueOf(node);
        if (node.property === 'grid-template-areas') {
          areas = linesOfAreas(value);
        } else if (node.property === 'grid-template-rows') {
          row = linesOfTracks(value);
        } else if (node.property === 'grid-template-columns') {
          column = linesOfTracks(value);
        }
      });
      if ((areas ?? row ?? column) === undefined || rule.prelude.type !== 'SelectorList') {
        return;
      }
      const media = mediaOf(this.atrule);
      rule.prelude.children.forEach((selector) => {
        if (selector.type === 'Selector') {
          grids.push({ selector, text: generate(selector), parts: ownParts(selector).map((part) => generate(part)), media, areas, row, column });
        }
      });
    },
  });
  return grids;
}

/** What a selector asks of the element itself, and not of those around it. */
function ownParts(selector: CssNode): CssNode[] {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  return parts.slice(parts.findLastIndex((part) => part.type === 'Combinator') + 1);
}

/** Whether two rules may be for one grid: `.row` and `.row.wide`. */
function isSameGrid(one: NamedGrid, other: NamedGrid): boolean {
  const [fewer, more] = one.parts.length <= other.parts.length ? [one, other] : [other, one];
  return fewer.parts.every((part) => more.parts.includes(part));
}

/** Where an element's rule places it: the word for each side, as `grid-area: main` has `main` for all four. */
type Sides = Partial<Record<`grid-${Axis}-${'start' | 'end'}`, string>>;

/** What a declaration says of the sides. Undefined for any other. */
function sidesOf(property: string, value: string): Sides | undefined {
  const words = value.split('/').map((word) => word.trim());
  /** One left out is the name that its other side has. */
  const orName = (word: string | undefined, name: string) => word ?? (isName(name) ? name : 'auto');
  if (property === 'grid-area') {
    const row = words[0]!;
    const column = orName(words[1], row);
    return {
      'grid-row-start': row,
      'grid-column-start': column,
      'grid-row-end': orName(words[2], row),
      'grid-column-end': orName(words[3], column),
    };
  }
  if (property === 'grid-row' || property === 'grid-column') {
    return { [`${property}-start`]: words[0]!, [`${property}-end`]: orName(words[1], words[0]!) };
  }
  return /^grid-(?:row|column)-(?:start|end)$/.test(property) ? { [property]: value.trim() } : undefined;
}

/** The number of the line that a word stands for in a grid. One it does not have leaves the place to the grid. */
function lineOf(word: string, side: keyof Sides, grid: NamedGrid, base: NamedGrid): string {
  if (!isName(word)) {
    return word;
  }
  const [, axis, end] = side.split('-') as [string, Axis, 'start' | 'end'];
  const sets = [(grid.areas ?? base.areas)?.[axis], grid[axis] ?? base[axis]];
  for (const name of [`${word}-${end}`, word]) {
    const line = sets.map((lines) => lines?.get(name)).find((found) => found !== undefined);
    if (line !== undefined) {
      return String(line);
    }
  }
  return 'auto';
}

/** Both of two conditions. One with commas holds when any of its parts does. */
function bothMedia(one: string, other: string): string {
  if (one === '' || other === '' || one === other) {
    return one || other;
  }
  return one.split(',').flatMap((first) => other.split(',').map((second) => `${first} and ${second}`)).join(',');
}

/** Say each place that has a name with numbers. `elsewhere` are the grids of the app's other styles. */
export function numberPlaces(ast: CssNode, elsewhere: readonly NamedGrid[]): void {
  const own = namedGrids(ast);
  const around: { readonly item: ListItem<CssNode>; readonly list: List<CssNode>; readonly media: string }[] = [];
  /** The rules to add, each after what it is said for. */
  const added: { readonly item: ListItem<CssNode>; readonly list: List<CssNode>; readonly css: string }[] = [];

  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (node.type === 'Atrule' && item !== null && list !== null) {
        around.push({ item, list, media: node.name === 'media' && node.prelude !== null ? generate(node.prelude) : '' });
      } else if (node.type === 'Rule' && item !== null && list !== null) {
        const said = takeNamedPlace(node);
        const grids = said === undefined ? [] : gridsWith(said, own, elsewhere);
        if (said !== undefined) {
          const outer = around.at(-1);
          const after = outer !== undefined && outer.media !== '' ? outer : { item, list };
          added.push(...placesIn(grids, node, said, outer?.media ?? '').map((css) => ({ item: after.item, list: after.list, css })));
        }
      }
    },
    leave(node: CssNode, item: ListItem<CssNode> | null) {
      if (node.type === 'Atrule' && item !== null) {
        around.pop();
      }
    },
  });

  // Each goes right after its rule, so the last first.
  for (const { item, list, css } of added.reverse()) {
    rulesOf(css).forEach((rule) => list.insert(list.createItem(rule), item.next));
  }
}

/** Take the declarations that place an element by a name out of its rule, and give what they say together. */
function takeNamedPlace(rule: Rule): Sides | undefined {
  const { children } = rule.block;
  const placed = children.toArray().flatMap((node) => {
    const sides = node.type === 'Declaration' ? sidesOf(node.property, valueOf(node)) : undefined;
    return sides === undefined ? [] : [sides];
  });
  if (!placed.some((sides) => Object.values(sides).some(isName))) {
    return undefined;
  }
  children.forEach((node, item) => {
    if (node.type === 'Declaration' && sidesOf(node.property, '') !== undefined) {
      children.remove(item);
    }
  });
  return Object.assign({}, ...placed) as Sides;
}

/** The grids that a named place may be in: those of its own style, or else of the others, that have such a name. */
function gridsWith(said: Sides, own: readonly NamedGrid[], elsewhere: readonly NamedGrid[]): NamedGrid[][] {
  const words = Object.values(said).filter(isName);
  const hasOne = (grid: NamedGrid) => [grid.areas?.row, grid.areas?.column, grid.row, grid.column].some((lines) => (
    lines !== undefined && words.some((word) => lines.has(word) || lines.has(`${word}-start`) || lines.has(`${word}-end`))
  ));
  const among = own.some(hasOne) ? own : elsewhere;

  /** All rules for one grid together, by the first of them. */
  const found: NamedGrid[][] = [];
  for (const grid of among) {
    const same = found.find(([first]) => isSameGrid(first!, grid));
    if (same === undefined) {
      found.push([grid]);
    } else {
      same.push(grid);
    }
  }
  return found.filter((grids) => grids.some(hasOne));
}

/** Write the numbers for a place into its rule, and give the rules for where a grid has it elsewhere. */
function placesIn(grids: readonly NamedGrid[][], rule: Rule, said: Sides, media: string): string[] {
  const sides = Object.entries(said) as [keyof Sides, string][];
  const first = grids[0]?.[0];
  if (first === undefined) {
    // No grid has it. What was said with numbers beside it still counts.
    sides.forEach(([side, word]) => rule.block.children.appendData(declarationOf([side, isName(word) ? 'auto' : word])));
    return [];
  }

  const written: string[] = [];
  for (const rules of grids) {
    const base = rules[0]!;
    /** Where the grid's first rule has it, as long as no other has it elsewhere: the same again needs no rule. */
    let settled: string | undefined;
    for (const grid of rules) {
      const numbers = sides.map(([side, word]) => [side, lineOf(word, side, grid, base)] as const);
      const text = numbers.map(([side, line]) => `${side}:${line}`).join(';');
      if (text === settled) {
        continue;
      }
      settled = grid === base && grid.media === '' ? text : '';

      if (grid === first && grid.media === '') {
        numbers.forEach((pair) => rule.block.children.appendData(declarationOf(pair)));
        continue;
      }
      // Another grid than the first has to be named, as the element may be in either.
      const selectors = grid.text === first.text ? selectorsAsText(rule.prelude) : withinGrid(rule, grid);
      const condition = bothMedia(grid.media, media);
      written.push(condition === '' ? `${selectors}{${text}}` : `@media ${condition}{${selectors}{${text}}}`);
    }
  }
  return written;
}

/** The rule's selectors, for its elements straight in that grid only. To name the grid adds nothing to what they weigh. */
function withinGrid(rule: Rule, grid: NamedGrid): string {
  if (rule.prelude.type !== 'SelectorList') {
    return generate(rule.prelude);
  }
  return rule.prelude.children.toArray().map((selector) => {
    const around = grid.selector.type === 'Selector' ? grid.selector.children.toArray() : [];
    const named = around.map((part) => (part.type === 'Combinator' ? part : lightened(part)));
    return `${partsAsText(named)}>${partsAsText(ownParts(selector))}`;
  }).join(',');
}

/** Which grids have things in a row that a rule names by its number, and so perhaps over one another. */
export interface RowPlaces {
  /** The classes of such a grid, where the selector says them: `.stack > *` has `['stack']`. */
  readonly within: readonly (readonly string[])[];
  /** Whether some rule does not say whose child it is for. */
  readonly anywhere: boolean;
}

/** Find the rules that put an element in a row of its choice: `grid-area: 1 / 1` puts one over another. */
export function rowPlaces(ast: CssNode): RowPlaces {
  const within: string[][] = [];
  let anywhere = false;
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      const isPlaced = rule.block.children.toArray().some((node) => (
        node.type === 'Declaration' && /^grid-(?:area|row|row-start)$/.test(node.property) && /^-?\d/.test(valueOf(node))
      ));
      if (!isPlaced || rule.prelude.type !== 'SelectorList') {
        return;
      }
      rule.prelude.children.forEach((selector) => {
        const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
        const last = parts.findLastIndex((part) => part.type === 'Combinator');
        const before = parts.slice(0, Math.max(last, 0));
        const classes = before
          .slice(before.findLastIndex((part) => part.type === 'Combinator') + 1)
          .flatMap((part) => (part.type === 'ClassSelector' ? [part.name] : []));
        if (classes.length === 0) {
          anywhere = true;
        } else {
          within.push(classes);
        }
      });
    },
  });
  return { within, anywhere };
}

/**
 * Take out what Lynx does not know: the areas, the names of lines, for which it would pass over all of the columns, and
 * `none`, which would leave the columns that another rule gives. One column as wide as it takes is the same.
 */
export function dropNames(ast: CssNode): void {
  walk(ast, {
    visit: 'Declaration',
    enter(node, item, list) {
      if (node.property === 'grid-template-areas') {
        list.remove(item);
      } else if (/^grid-template-(?:rows|columns)$/.test(node.property)) {
        const value = valueOf(node);
        const known = value === 'none' ? 'auto' : value.replace(/\s*\[[^\]]*\]\s*/g, ' ').replaceAll('( ', '(').replaceAll(', ', ',').trim();
        if (value === 'none' || value.includes('[')) {
          list.replace(item, list.createItem(declarationOf([node.property, known])));
        }
      }
    },
  });
}
