/**
 * A `calc()` where Lynx has none: it works a sum out for a length alone, and leaves out an `opacity`, an angle, a time or a
 * color with one. The build works out what never changes. One with a variable in it depends on the element, so the page does
 * that one: the rule takes it from a variable of ours, and the notes say which elements need it.
 *
 *     .row { animation-delay: calc(var(--i) * 80ms) }   →   .row { animation-delay: var(--aw-sum-0, 0ms) }
 *
 * One in the steps of an animation is for the elements that some rule gives that animation.
 */
import { generate, type Atrule, type CssNode, type List, type Rule } from 'css-tree';
import type { CssContext } from './css-context.ts';
import { classesOfSubject, isForPage, isForPart } from './css-selectors.ts';
import { animationsIn, stepsOf } from './css-steps.ts';
import { declarationOf, valueOf } from './css-values.ts';
import { BESIDE, movesInRule, moveVariable, type Move } from '../shared/moves.ts';
import { asPart, hasSum, isLostSum, SUMS, sumsIn, withSumsWorkedOut } from '../shared/sums.ts';
import { words } from '../shared/value-parts.ts';

/** Say the sums of a rule that Lynx would leave out. `inSteps` is for one of an animation, whose sums `sumsOfSteps` has named. */
export function nameSums(rule: Rule, { notes, variables, sums, summed, stepSums }: CssContext, inSteps: boolean): void {
  const named = new Map<string, string>();
  rule.block.children.forEach((node, item, list: List<CssNode>) => {
    if (node.type !== 'Declaration' || isForLater(node.property)) {
      return;
    }
    const value = valueOf(node);
    const written = !value.includes('(') ? value : withSums(node.property, value, summed, (sum) => {
      const known = withSumsWorkedOut(withKnown(sum, variables));
      const still = known.includes('var(') || known.includes('calc(') ? undefined : known;
      if (!sum.includes('var(') || (inSteps && !sums.has(sum))) {
        return still;
      }
      const name = nameOf(sum, sums);
      named.set(name, sum);
      return `var(${name}${still === undefined ? '' : `, ${still}`})`;
    });
    if (/^animation(?:-name)?$/.test(node.property)) {
      animationsIn(value, stepSums).forEach((name) => stepSums.get(name)!.forEach((sum) => named.set(nameOf(sum, sums), sum)));
    }
    if (written !== value) {
      const declaration = declarationOf([node.property, written]);
      if (declaration.type === 'Declaration') {
        declaration.important = node.important;
      }
      list.replace(item, list.createItem(declaration));
    }
  });
  if (!inSteps && named.size > 0 && rule.prelude.type === 'SelectorList') {
    rule.prelude.children.forEach((selector) => {
      // Whatever state or place the rule is for: the element has the sum ready.
      const classes = isForPage(selector) || isForPart(selector) ? [] : classesOfSubject(selector);
      if (classes.length > 0) {
        notes.sums?.push({ classes, sums: Object.fromEntries(named) });
      }
    });
  }
}

/** The variables that hold a sum, by themselves or by another one: by what the CSS sets them to and what the app's own code does. */
export function variablesWithSums(definitions: ReadonlyMap<string, readonly string[]>, code: string): Set<string> {
  const held = new Set([...code.matchAll(HOLDS_SUM)].map(([, name]) => name!));
  for (let size = -1; size !== held.size;) {
    size = held.size;
    for (const [name, values] of definitions) {
      if (values.some((value) => hasSum(value) || variablesNamed(value).some((one) => held.has(one)))) {
        held.add(name);
      }
    }
  }
  return held;
}

const variablesNamed = (text: string) => [...text.matchAll(/\bvar\(\s*(--[\w-]+)/g)].map(([, name]) => name!);

/** `--delay: calc(` in code, as in a `style` and in `setProperty('--delay', 'calc(…)')`. No `Math.min(`. */
const HOLDS_SUM = new RegExp(`(--[\\w-]+)["']?\\s*[:,]\\s*["'\`]?\\s*(?:${SUMS})\\(`, 'g');
/** What takes a number or a turn in an element's own `style`, up to a sum or a variable in it: `opacity: sin(`, `style.animationDelay = 'var(--delay`. */
const TAKES_SUM = new RegExp(
  '(?:\\b(?:opacity|z-?[iI]ndex|order|flex(?:-?[gG]row|-?[sS]hrink)?|font-?[wW]eight|line-?[hH]eight|aspect-?[rR]atio|filter|(?:animation|transition)[-a-zA-Z]*|scale|rotate|transform)["\']?\\s*[:,=]'
  + '|\\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\\()'
  + `\\s*["'\`]?[^;"'\`]{0,200}?(?:(?<![\\w.-])(?:${SUMS})\\(|\\bvar\\(\\s*(--[\\w-]+))`,
  'g',
);

/** Whether an app's code has a sum in an element's own `style` that Lynx cannot work out. `summed` are the variables that hold one. */
export function writesSums(code: string, summed: ReadonlySet<string>): boolean {
  return [...code.matchAll(TAKES_SUM)].some(([, name]) => name === undefined || summed.has(name));
}

function nameOf(sum: string, sums: Map<string, string>): string {
  const name = sums.get(sum) ?? `--aw-sum-${sums.size}`;
  sums.set(sum, name);
  return name;
}

/** The sums that the page has to work out for each of `animations` that is in `used`, and a name for each in `sums`. */
export function sumsOfSteps(animations: readonly Atrule[], used: ReadonlySet<string>, summed: ReadonlySet<string>, sums: Map<string, string>): Map<string, string[]> {
  return new Map(animations.flatMap((atrule) => {
    const name = generate(atrule.prelude!);
    const asked = !used.has(name) ? [] : stepsOf(atrule).flatMap(({ block }) => (
      block.children.toArray().flatMap((node) => (node.type === 'Declaration' ? askedBySums(node.property, valueOf(node), summed) : []))
    ));
    asked.forEach((sum) => nameOf(sum, sums));
    return asked.length === 0 ? [] : [[name, asked] as const];
  }));
}

/** Whether a declaration is of a variable, whose sum counts where it is used. One of ours is used in the steps of an animation, as a whole. */
function isForLater(property: string): boolean {
  return property.startsWith('--') && !property.startsWith(BESIDE);
}

/** What the sums of a declaration ask for, of those that the page has to work out. */
export function askedBySums(property: string, value: string, summed: ReadonlySet<string>): string[] {
  const asked: string[] = [];
  if (!isForLater(property) && value.includes('var(')) {
    withSums(property, value, summed, (sum) => {
      asked.push(sum);
      return undefined;
    });
  }
  return asked;
}

/** `value` with what `say` gives for each sum in it that Lynx has nothing for. */
function withSums(property: string, value: string, summed: ReadonlySet<string>, say: (sum: string) => string | undefined): string {
  if (property.startsWith(BESIDE)) {
    return value.includes('var(') ? say(value) ?? value : value;
  }
  if (property === 'transform' && movesInRule(value) !== undefined) {
    return words(value).map((part) => {
      const moves = movesInRule(part);
      if (moves === undefined) {
        // Of an animation, which says some of the four itself.
        return withSums('transform', part, summed, say);
      }
      // Lynx reads no function with a variable in it as what counts where another variable is not set. So the page gives it whole.
      const [[name, said]] = Object.entries(moves.said) as [[Move, string]];
      const isAsked = said.includes('var(') && !said.startsWith(`var(${BESIDE}`);
      return `var(${moveVariable(name, moves.group)}, ${isAsked ? say(said) ?? said : said})`;
    }).join(' ');
  }
  let before = '';
  const pieces = sumsIn(value).map(({ text, isSum }) => {
    let written = text;
    if (isSum) {
      written = isLostSum(property, before, text) ? say(text) ?? text : text;
    } else {
      // A variable that holds one: `--delay: calc(var(--i) * 80ms)`.
      written = text.replace(/var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)/g, (whole, name: string, at: number) => (
        summed.has(name) && isLostSum(property, before + text.slice(0, at), '') ? say(whole) ?? whole : whole
      ));
    }
    before += text;
    return written;
  });
  return pieces.join('');
}

/** `sum` with what its variables are first set to. */
function withKnown(sum: string, variables: ReadonlyMap<string, string>, depth = 0): string {
  const known = sum.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (whole, name: string, instead: string | undefined, at: number) => {
    const value = variables.get(name) ?? instead?.trim();
    return value === undefined ? whole : asPart(value, sum.slice(0, at));
  });
  return known === sum || depth > 4 ? known : withKnown(known, variables, depth + 1);
}
