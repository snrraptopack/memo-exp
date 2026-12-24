/**
 * What stands after another element, `.a + .b` and `.a ~ .b`, selected by a class.
 */
import { List, type CssNode, type Rule } from 'css-tree';
import type { CssNotes } from './css-notes.ts';

/**
 * Select by a class what stands after another element: `input:checked + .chip` as `.aw-next-0.chip`, and `.a ~ .b` the
 * same way. The page gives the class to each element that has such a one before it (`Flow.markPlaces`).
 *
 * Lynx knows both, but not as an app needs them. It goes by its own elements, where words and boxes in one line have a
 * box around them that the app never wrote, so the two may not stand side by side there. And as an element's classes
 * change it looks again at that element and at what is in it, never at the one after it: a chosen size was not marked.
 */
export function siblingsAsClasses(rule: Rule, notes: CssNotes, stylesTags: boolean): void {
  if (rule.prelude.type !== 'SelectorList' || notes.siblings === undefined) {
    return;
  }
  const { siblings } = notes;
  rule.prelude.children.forEach((selector) => {
    if (selector.type !== 'Selector' || !selector.children.some(isSiblingCombinator)) {
      return;
    }
    // From the left, so that in `.a + .b + .c` the second has its class as the third asks for it.
    let done: CssNode[] = [];
    let rest = selector.children.toArray();
    while (rest.length > 0) {
      const at = rest.findIndex(isSiblingCombinator);
      if (at === -1) {
        done.push(...rest);
        break;
      }
      const before = [...done, ...rest.slice(0, at)];
      const begins = before.findLastIndex((part) => part.type === 'Combinator') + 1;
      const asked = classesAsked(before.slice(begins));
      const isAfterAnother = begins > 0 && isSiblingCombinator(before[begins - 1]!);
      if (asked === null || isAfterAnother) {
        // It asks for more than classes, as `:hover` does. Lynx has a try at it.
        done = [...before, rest[at]!];
        rest = rest.slice(at + 1);
        continue;
      }

      const anywhere = (rest[at] as { name: string }).name === '~';
      // Each once: one may stand there more often for its weight.
      const needs = [...new Set(asked.needs)];
      let known = siblings.find((one) => (
        one.anywhere === anywhere && one.needs.join(' ') === needs.join(' ') && one.lacks.join(' ') === asked.lacks.join(' ')
      ));
      if (known === undefined) {
        known = { needs, lacks: asked.lacks, anywhere, className: `aw-next-${siblings.length}` };
        siblings.push(known);
      }
      // As many times as the classes it stands for weigh (`weighClasses`), so the rule wins over the same ones as before.
      const weight = asked.needs.reduce((sum, name) => sum + (stylesTags && !name.startsWith('aw-') ? 3 : 1), 0);
      const marks = Array.from({ length: Math.max(1, weight) }, (): CssNode => ({ type: 'ClassSelector', name: known.className }));
      const after = rest.slice(at + 1);
      const isStar = after[0]?.type === 'TypeSelector' && after[0].name === '*';
      done = before.slice(0, begins);
      rest = [...marks, ...(isStar ? after.slice(1) : after)];
    }
    selector.children = new List<CssNode>().fromArray(done);
  });
}

function isSiblingCombinator(node: CssNode): boolean {
  return node.type === 'Combinator' && /^[+~]$/.test(node.name);
}

/** The classes that `parts` ask of one element, and those it must not have. Null if they ask for anything else. */
function classesAsked(parts: readonly CssNode[]): { readonly needs: string[]; readonly lacks: string[] } | null {
  const needs: string[] = [];
  const lacks: string[] = [];
  for (const part of parts) {
    if (part.type === 'ClassSelector') {
      needs.push(part.name);
    } else if (part.type === 'PseudoClassSelector' && part.name === 'not' && part.children?.first?.type === 'SelectorList') {
      for (const selector of part.children.first.children.toArray()) {
        const [only, ...more] = selector.type === 'Selector' ? selector.children.toArray() : [];
        if (only?.type !== 'ClassSelector' || more.length > 0) {
          return null;
        }
        lacks.push(only.name);
      }
    } else if (part.type !== 'TypeSelector' || part.name !== '*') {
      return null;
    }
  }
  return { needs, lacks };
}
