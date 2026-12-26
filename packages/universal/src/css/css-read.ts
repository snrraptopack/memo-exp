/**
 * The rules of a style file, read to compare them with each other: what one says may count for the elements of another.
 */
import { generate, walk, type Atrule, type CssNode, type List, type ListItem, type Rule } from 'css-tree';
import { classesAround, classesOfSubject } from './css-selectors.ts';
import { valueOf } from './css-values.ts';

/** The condition of the `@media` that `around` is, or '': for `this.atrule`, what the walk over a style file is in. */
export function mediaOf(around: Atrule | null): string {
  return around?.name === 'media' && around.prelude !== null ? generate(around.prelude) : '';
}

/** A rule as it is read to compare it with others: what it says, and the classes of the elements it is for. */
export interface ReadRule {
  readonly said: ReadonlyMap<string, string>;
  readonly subjects: readonly (readonly string[])[];
  /** For each of those, the classes on the elements it has to stand in (`classesAround`). */
  readonly arounds: readonly (readonly (readonly string[])[])[];
  readonly item: ListItem<CssNode>;
  readonly list: List<CssNode>;
  readonly block: List<CssNode>;
  /** The condition of the `@media` it is in, or ''. */
  readonly media: string;
  readonly rule: Rule;
  /** What `rulesIn` was given: the file it is in. */
  readonly file: CssNode;
}

export function rulesIn(ast: CssNode): ReadRule[] {
  const rules: ReadRule[] = [];
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      const media = mediaOf(this.atrule);
      if (rule.prelude.type === 'SelectorList' && item !== null && list !== null) {
        const said = new Map(rule.block.children.toArray().flatMap((node) => (
          node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : []
        )));
        const selectors = rule.prelude.children.toArray();
        rules.push({
          said,
          subjects: selectors.map(classesOfSubject),
          arounds: selectors.map(classesAround),
          item,
          list,
          block: rule.block.children,
          media,
          rule,
          file: ast,
        });
      }
    },
  });
  return rules;
}

/** Whether an element of `one` may be one of `other` too: `.cards.wide` is a `.cards`. */
export function isAlso(one: ReadRule['subjects'], other: ReadRule['subjects']): boolean {
  return one.some((classes) => other.some((needed) => needed.length > 0 && needed.every((name) => classes.includes(name))));
}

/** Whether an element of one may be one of the other. */
export function isRelated(one: ReadRule, other: ReadRule): boolean {
  return isAlso(one.subjects, other.subjects) || isAlso(other.subjects, one.subjects);
}

/** Take what a rule says of `property` out of it. */
export function takeDeclaration(declarations: List<CssNode>, property: string): void {
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === property) {
      declarations.remove(item);
    }
  });
}
