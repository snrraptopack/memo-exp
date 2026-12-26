/**
 * A `calc()` where Lynx has none: it works a sum out for a length alone, and leaves out an `opacity`, an angle, a time or a
 * color with one. The build works out what never changes. One with a variable in it depends on the element, so the page does
 * that one: the rule takes it from a variable of ours, and the notes say which elements need it.
 *
 *     .row { animation-delay: calc(var(--i) * 80ms) }   →   .row { animation-delay: var(--aw-sum-0, 0ms) }
 */
import type { CssNode, List, Rule } from 'css-tree';
import type { CssContext } from './css-context.ts';
import { classesOfSubject, isForPage, isForPart } from './css-selectors.ts';
import { declarationOf, valueOf } from './css-values.ts';
import { movesInRule, moveVariable, type Move } from '../shared/moves.ts';
import { isLostSum, sumsIn, withSumsWorkedOut } from '../shared/sums.ts';

/** Say the sums of a rule that Lynx would leave out. `inSteps` is for one of an animation, which no element is known for. */
export function nameSums(rule: Rule, { notes, variables, sums, summed }: CssContext, inSteps: boolean): void {
  const named = new Map<string, string>();
  rule.block.children.forEach((node, item, list: List<CssNode>) => {
    if (node.type !== 'Declaration' || node.property.startsWith('--')) {
      return;
    }
    const value = valueOf(node);
    if (!value.includes('(')) {
      return;
    }
    const written = withSums(node.property, value, summed, (sum) => {
      const known = withSumsWorkedOut(withKnown(sum, variables));
      const still = known.includes('var(') || known.includes('calc(') ? undefined : known;
      if (inSteps || !sum.includes('var(')) {
        return still;
      }
      const name = sums.get(sum) ?? `--aw-sum-${sums.size}`;
      sums.set(sum, name);
      named.set(name, sum);
      return `var(${name}${still === undefined ? '' : `, ${still}`})`;
    });
    if (written !== value) {
      const declaration = declarationOf([node.property, written]);
      if (declaration.type === 'Declaration') {
        declaration.important = node.important;
      }
      list.replace(item, list.createItem(declaration));
    }
  });
  if (named.size > 0 && rule.prelude.type === 'SelectorList') {
    rule.prelude.children.forEach((selector) => {
      // Whatever state or place the rule is for: the element has the sum ready.
      const classes = isForPage(selector) || isForPart(selector) ? [] : classesOfSubject(selector);
      if (classes.length > 0) {
        notes.sums?.push({ classes, sums: Object.fromEntries(named) });
      }
    });
  }
}

/** What the sums of a declaration ask for, of those that the page has to work out. */
export function askedBySums(property: string, value: string, summed: ReadonlySet<string>): string[] {
  const asked: string[] = [];
  if (!property.startsWith('--') && value.includes('var(')) {
    withSums(property, value, summed, (sum) => {
      asked.push(sum);
      return undefined;
    });
  }
  return asked;
}

/** `value` with what `say` gives for each sum in it that Lynx has nothing for. */
function withSums(property: string, value: string, summed: ReadonlySet<string>, say: (sum: string) => string | undefined): string {
  const moves = property === 'transform' ? movesInRule(value) : undefined;
  if (moves !== undefined) {
    // Lynx reads no function with a variable in it as what counts where another variable is not set. So the page gives it whole.
    return Object.entries(moves.said).map(([name, said]) => (
      `var(${moveVariable(name as Move, moves.group)}, ${said.includes('var(') ? say(said) ?? said : said})`
    )).join(' ');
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
  const known = sum.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (whole, name: string, instead?: string) => {
    const value = variables.get(name) ?? instead?.trim();
    return value === undefined ? whole : `(${value})`;
  });
  return known === sum || depth > 4 ? known : withKnown(known, variables, depth + 1);
}
