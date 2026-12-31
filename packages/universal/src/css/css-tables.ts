/**
 * What the page has to know of the styles of a table, for the columns that it lays out itself (`elements/table/table.ts`):
 * how wide a cell asks to be, whether its words may break, whether the cells share their edges.
 */
import type { Rule } from 'css-tree';
import { withSumsWorkedOut } from '../shared/sums.ts';
import { declarationOf, valueOf } from './css-values.ts';

/** What a rule says of a table or a cell, in the page's notes. Only in an app that has a table. */
export interface TableHints {
  /** Its `width`: of a cell, in pixels or as a part of the table, `120px`, `40%`. Empty where that is as wide as what is in it. */
  readonly cellWidth?: string;
  /** Whether its `display` leaves it a part of its table. False for a row that the app has as a box, as in a narrow window. */
  readonly asPart?: boolean;
  /** Whether its words stay on one line. */
  readonly noWrap?: boolean;
  /** `border-collapse: collapse`. */
  readonly joined?: boolean;
  /** Its `border-spacing` in pixels, across and down. */
  readonly spaceAcross?: number;
  readonly spaceDown?: number;
  /** `table-layout: fixed`. */
  readonly evenly?: boolean;
  /** How wide its edges are, in pixels. */
  readonly rimTop?: number;
  readonly rimRight?: number;
  readonly rimBottom?: number;
  readonly rimLeft?: number;
}

/** An app with a table, by its compiled code: in a template, `["table",…`, or made by a call. */
export const HAS_TABLE = /\[\s*["'`]table["'`]\s*[,\]]|["']?createElement["']?\s*[(),[\s]+["'`]table["'`]/;

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
type Rim = `rim${(typeof SIDES)[number]}`;

const VARIABLE = /\bvar\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g;
const LENGTH = /^(-?[\d.]+)(px|rem|em)?$/;

/** What a rule's declarations say of it, in their order. */
export function tableHints(rule: Rule, variables: ReadonlyMap<string, string>): TableHints {
  const said: { -readonly [Key in keyof TableHints]: TableHints[Key] } = {};
  const known = (value: string) => {
    let text = value;
    for (let depth = 0; depth < 4 && text.includes('var('); depth++) {
      text = text.replace(VARIABLE, (whole, name: string, otherwise?: string) => variables.get(name) ?? otherwise ?? whole);
    }
    return withSumsWorkedOut(text).trim();
  };
  for (const node of rule.block.children.toArray()) {
    if (node.type !== 'Declaration') {
      continue;
    }
    const { property } = node;
    if (property === 'display' && valueOf(node) !== 'none') {
      said.asPart = /^(?:table|contents|revert|initial|unset)/.test(valueOf(node));
    } else if (property === 'width') {
      said.cellWidth = widthIn(known(valueOf(node)));
    } else if (/^(?:white-space(?:-collapse)?|text-wrap(?:-mode)?)$/.test(property)) {
      said.noWrap = /^(?:nowrap|pre)$/.test(known(valueOf(node)));
    } else if (property === 'border-collapse') {
      said.joined = known(valueOf(node)) === 'collapse';
    } else if (property === 'table-layout') {
      said.evenly = known(valueOf(node)) === 'fixed';
    } else if (property === 'border-spacing') {
      const [across, down = across] = known(valueOf(node)).split(/\s+/).map(pixelsOf);
      if (across !== undefined && down !== undefined) {
        said.spaceAcross = across;
        said.spaceDown = down;
      }
    } else if (property.startsWith('border')) {
      Object.assign(said, rimsBy(property, known(valueOf(node))));
    }
  }
  return said;
}

function widthIn(value: string): string {
  const pixels = pixelsOf(value);
  return pixels !== undefined ? `${pixels}px` : /^(?:auto|initial|unset|(?:fit|min|max)-content)$/.test(value) ? '' : value;
}

/** A length in pixels, as far as it is known here. */
function pixelsOf(value: string): number | undefined {
  const [, count, unit] = LENGTH.exec(value) ?? [];
  return count === undefined || (unit === undefined && Number(count) !== 0) ? undefined : Number(count) * (unit === 'rem' || unit === 'em' ? 16 : 1);
}

const NAMED: Readonly<Record<string, number>> = { thin: 1, medium: 3, thick: 5, none: 0, hidden: 0 };

/** The widths of the edges by `border`, `border-bottom`, `border-width`, `border-left-width`, `border-style: none` and the like. */
function rimsBy(property: string, value: string): { [Key in Rim]?: number } {
  const [, side, part] = /^border(?:-(top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?(?:-(width|style))?$/.exec(property) ?? [];
  if (!/^border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-(?:width|style))?$/.test(property)) {
    return {};
  }
  const words = value.split(/\s+(?![^(]*\))/);
  const widths = words.map((word) => NAMED[word] ?? pixelsOf(word)).filter((width) => width !== undefined);
  if (part === 'style') {
    return words.every((word) => word === 'none' || word === 'hidden') ? Object.fromEntries(sidesOf(side).map((one) => [`rim${one}`, 0])) : {};
  }
  if (part === 'width' && side === undefined) {
    const [top = 0, right = top, bottom = top, left = right] = widths;
    return { rimTop: top, rimRight: right, rimBottom: bottom, rimLeft: left };
  }
  const width = words.some((word) => word === 'none' || word === 'hidden') ? 0 : widths[0] ?? NAMED.medium!;
  return Object.fromEntries(sidesOf(side).map((one) => [`rim${one}`, width]));
}

function sidesOf(side: string | undefined): readonly (typeof SIDES)[number][] {
  switch (side) {
    case undefined: return SIDES;
    case 'inline': return ['Left', 'Right'];
    case 'block': return ['Top', 'Bottom'];
    case 'top': case 'block-start': return ['Top'];
    case 'bottom': case 'block-end': return ['Bottom'];
    case 'left': case 'inline-start': return ['Left'];
    default: return ['Right'];
  }
}

/** Where each `vertical-align` puts what is in a cell. */
const CELL_PLACES: Readonly<Record<string, string>> = {
  top: 'flex-start', baseline: 'flex-start', 'text-top': 'flex-start', middle: 'center', bottom: 'flex-end', 'text-bottom': 'flex-end',
};

/**
 * Say a `vertical-align` as a variable too, which `html.css` has the cells go by. The cells of a row have it from the row, and
 * those of a table from the table, as in a browser. So is it with the side of its caption.
 */
export function placeCells(rule: Rule): void {
  rule.block.children.forEach((node, item, list) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const place = node.property === 'vertical-align' ? CELL_PLACES[valueOf(node)] : undefined;
    if (place !== undefined) {
      list.insert(list.createItem(declarationOf(['--aw-cell-place', place])), item);
    } else if (node.property === 'caption-side') {
      list.replace(item, list.createItem(declarationOf(['--aw-caption-place', /bottom|end/.test(valueOf(node)) ? '1' : '0'])));
    }
  });
}
