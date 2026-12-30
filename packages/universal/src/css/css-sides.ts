/**
 * What a box takes beside its width: its padding and its edges, left and right.
 *
 *     .page { max-width: 1100px; margin: 0 auto; padding: 0 20px; }
 *
 * A browser gives this box the room there is, padding included. In Lynx a box in the middle has to be told how wide it
 * is (`acrossOf`, `lynx/layout/flow.ts`), and `100%` with the padding beside it is wider than the screen: what is in it ran
 * over both edges. So the page has to know what to take off.
 *
 * A box that scrolls needs all four sides of its padding, as two elements share its size and its padding here
 * (`lynx/layout/scroller-pads.ts`).
 *
 * Only an app with one of the two needs it, and not one whose boxes all count their padding in their width.
 */
import { generate, type CssNode, type Declaration, type Rule } from 'css-tree';

/** What a rule says of the sides of a box. */
export interface SideHints {
  readonly padLeft?: string;
  readonly padRight?: string;
  readonly padAbove?: string;
  readonly padBelow?: string;
  readonly edgeLeft?: string;
  readonly edgeRight?: string;
  /** Whether its width has all that in it: `box-sizing: border-box`. */
  readonly sidesWithin?: boolean;
}

const PUTS_IN_THE_MIDDLE = /\bmargin(?:-left|-inline(?:-start)?)?\s*:[^;}]*\bauto\b/;
const SCROLLS = /\boverflow(?:-[xy])?\s*:[^;}]*\b(?:auto|scroll)\b/;

/** Whether the page has to know the sides of this app's boxes. */
export function needsSides(files: readonly string[], rules: readonly Rule[]): boolean {
  return (hasScrollers(files) || files.some((css) => PUTS_IN_THE_MIDDLE.test(css))) && !rules.some(isForEveryBox);
}

export function hasScrollers(files: readonly string[]): boolean {
  return files.some((css) => SCROLLS.test(css));
}

/** Whether a rule is `* { box-sizing: border-box }`. */
function isForEveryBox(rule: Rule): boolean {
  if (rule.prelude.type !== 'SelectorList' || !declarationsOf(rule).some((node) => node.property === 'box-sizing' && generate(node.value) === 'border-box')) {
    return false;
  }
  return rule.prelude.children.toArray().some((selector) => generate(selector) === '*');
}

/** The sides that a rule gives a box, by its declarations in their order. */
export function sidesOf(rule: Rule, variables: ReadonlyMap<string, string>): SideHints {
  const said: { -readonly [Key in keyof SideHints]: SideHints[Key] } = {};
  for (const node of declarationsOf(rule)) {
    if (node.property === 'box-sizing') {
      said.sidesWithin = generate(node.value) === 'border-box';
      continue;
    }

    const upright = /^padding(?:-(top|bottom|block|block-start|block-end))?$/.exec(node.property);
    if (upright !== null) {
      const parts = partsOf(node, variables);
      const [above = '0px', second = above, third = above] = parts;
      if (!/(?:bottom|end)$/.test(node.property)) {
        said.padAbove = inSum(above);
      }
      if (!/(?:top|start)$/.test(node.property)) {
        said.padBelow = inSum(upright[1] === undefined ? third : upright[1] === 'block' ? second : above);
      }
    }

    const [, sort, on = ''] = /^(padding|border)(?:-(left|right|inline|inline-start|inline-end))?(?:-width)?$/.exec(node.property) ?? [];
    if (sort === undefined) {
      continue;
    }
    const parts = partsOf(node, variables);
    // `padding: 1px 2px 3px 4px` and `border-width` say all four, `padding-inline` two, and any other the same for each.
    const isEach = sort === 'padding' || node.property.endsWith('-width');
    const edge = isEach ? undefined : edgeOf(parts, variables);
    const [first = '0px', second = first, , fourth = second] = parts;
    const [left, right] = edge !== undefined ? [edge, edge]
      : on === '' ? [fourth, second]
        : on === 'inline' ? [first, second]
          : [first, first];
    if (on !== 'right' && on !== 'inline-end') {
      said[sort === 'padding' ? 'padLeft' : 'edgeLeft'] = inSum(left);
    }
    if (on !== 'left' && on !== 'inline-start') {
      said[sort === 'padding' ? 'padRight' : 'edgeRight'] = inSum(right);
    }
  }
  return said;
}

/**
 * A size as part of a sum, where Lynx takes brackets but no function. A `max()` that is still here has a variable in it:
 * Lynx takes that for nothing, and pads by the plain length beside it.
 */
function inSum(size: string): string {
  const sum = size.replaceAll('calc(', '(');
  return /\b(?:min|max|clamp)\(/.test(sum) ? /(?<![\w.-])[\d.]+(?:px|r?em)\b/.exec(sum)?.[0] ?? '0px' : sum;
}

function declarationsOf(rule: Rule): Declaration[] {
  return rule.block.children.toArray().filter((node) => node.type === 'Declaration');
}

const VARIABLE = /^var\((--[\w-]+)\)$/;

/** The parts of a value, with those of a variable that stands for several: `padding: var(--page-pad)`. */
function partsOf(node: Declaration, variables: ReadonlyMap<string, string>): string[] {
  if (node.value.type !== 'Value') {
    return [];
  }
  return node.value.children.toArray().filter((part: CssNode) => part.type !== 'WhiteSpace').flatMap((part) => {
    const text = generate(part);
    const parts = variables.get(VARIABLE.exec(text)?.[1] ?? '')?.trim().split(/\s+(?![^(]*\))/);
    return parts === undefined || parts.length === 1 ? [text] : parts;
  });
}

const NAMED_EDGES: Readonly<Record<string, string>> = { thin: '1px', medium: '3px', thick: '5px' };
const LENGTH = /^[\d.]+(?:[a-z]+)?$/;

/** How wide the edge is that `1px solid red` draws. */
function edgeOf(parts: readonly string[], variables: ReadonlyMap<string, string>): string {
  if (parts.length === 0 || parts.some((part) => part === 'none' || part === 'hidden')) {
    return '0px';
  }
  const width = parts.find((part) => part in NAMED_EDGES || LENGTH.test(part) || LENGTH.test(variables.get(VARIABLE.exec(part)?.[1] ?? '')?.trim() ?? ''));
  return width === undefined ? NAMED_EDGES.medium! : NAMED_EDGES[width] ?? width;
}
