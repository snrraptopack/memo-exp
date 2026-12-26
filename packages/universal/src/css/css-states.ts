/**
 * What an element is not, `.tab:not(.active)`, and what is in it, `.card:has(img)`, selected by a class.
 *
 * Lynx knows neither, and left out the whole rule. So the page gives an element a class while it is so: for the first by
 * the element's other classes (`withStates`, `lynx/styles/style-notes.ts`), and for the second by looking at what is in it
 * (`lynx/styles/has.ts`). By now what a selector asks for is a class, `:not(:first-child)` and `:not([href])` too.
 */
import { List, walk, type CssNode, type Rule } from 'css-tree';
import { weightOfClass } from './css-classes.ts';
import type { CssNotes, HasNote, HasStep } from './css-notes.ts';
import { classesIn } from './css-selectors.ts';
import { HOVER_CLASS } from '../shared/lynx-names.ts';

/** What no element is by itself: that it is not so is always true. */
const PASSING = /^(?:active|visited|target)$/;

export function statesAsClasses(rule: Rule, notes: CssNotes, stylesTags: boolean): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  rule.prelude.children.forEach((selector) => {
    if (selector.type === 'Selector' && selector.children.some(isState)) {
      selector.children = new List<CssNode>().fromArray(withStateClasses(selector.children.toArray(), notes, stylesTags));
    }
  });
}

/** Note whom the page has to watch the mouse for: those that a rule with `:hover` names. */
export function noteHovers(rule: Rule, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  walk(rule.prelude, {
    visit: 'Selector',
    enter(selector) {
      for (const element of elementsIn(selector.children.toArray())) {
        const classes = classesIn(element);
        if (!classes.includes(HOVER_CLASS)) {
          continue;
        }
        const others = classes.filter((name) => name !== HOVER_CLASS);
        const all = notes.hovers ??= [];
        if (!all.some((one) => one.join(' ') === others.join(' '))) {
          all.push(others);
        }
      }
    },
  });
}

function isState(part: CssNode): boolean {
  return part.type === 'PseudoClassSelector' && (part.name === 'not' || part.name === 'has') && part.children?.first?.type === 'SelectorList';
}

/** The parts of a selector with a class for each `:not()` and `:has()` that can be said by one. The others stay. */
function withStateClasses(parts: readonly CssNode[], notes: CssNotes, stylesTags: boolean, around: readonly string[] = []): CssNode[] {
  return elementsIn(parts).flatMap((element) => {
    // A class for a state goes to the elements that the rest of this is about.
    const needs = [...new Set([...around, ...classesIn(element)])];
    const isPage = element.some((part) => (part.type === 'TypeSelector' && part.name === 'page') || (part.type === 'PseudoClassSelector' && part.name === 'root'));
    return element.flatMap((part): CssNode[] => {
      if (!isState(part) || part.type !== 'PseudoClassSelector') {
        return [part];
      }
      const list = part.children!.first!;
      const inside = list.type === 'SelectorList' ? list.children.toArray().map((one) => (
        one.type === 'Selector' ? withStateClasses(one.children.toArray(), notes, stylesTags, part.name === 'not' ? needs : []) : []
      )) : [];
      if (part.name === 'not') {
        return lacking(inside, needs, isPage, notes, stylesTags) ?? [part];
      }
      const ways = inside.map(stepsOf);
      if (ways.some((steps) => steps === undefined)) {
        return [part];
      }
      return classNodes(hasClass({ needs, ways: ways as HasStep[][], ...(isPage ? { isPage } : {}) }, notes), 1);
    });
  });
}

/** `parts` by the elements they are about, each with the space or the `>` before it as its own. */
function elementsIn(parts: readonly CssNode[]): CssNode[][] {
  const elements: CssNode[][] = [[]];
  for (const part of parts) {
    if (part.type === 'Combinator') {
      elements.push([part], []);
    } else {
      elements.at(-1)!.push(part);
    }
  }
  return elements;
}

/** The class for an element that is none of `inside`. Undefined where one of them asks for more than classes of it. */
function lacking(inside: readonly CssNode[][], needs: readonly string[], isPage: boolean, notes: CssNotes, stylesTags: boolean): CssNode[] | undefined {
  const lacks: string[][] = [];
  let weight = 0;
  for (const parts of inside) {
    if (parts.some((part) => part.type === 'PseudoClassSelector' && PASSING.test(part.name))) {
      continue;
    }
    const classes = classesIn(parts);
    if (parts.some((part) => part.type !== 'ClassSelector' && !(part.type === 'TypeSelector' && part.name === '*'))) {
      return undefined;
    }
    lacks.push(classes);
    weight = Math.max(weight, parts.reduce((sum, part) => sum + (part.type !== 'ClassSelector' ? 0 : stylesTags ? weightOfClass(part.name) : 1), 0));
  }
  if (lacks.length === 0) {
    return [];
  }
  const states = notes.states ??= [];
  const asked = JSON.stringify([needs, lacks, isPage]);
  let known = states.find((one) => JSON.stringify([one.needs, one.lacks, one.isPage === true]) === asked);
  if (known === undefined) {
    known = { className: `aw-not-${states.length}`, needs, lacks, ...(isPage ? { isPage } : {}) };
    states.push(known);
  }
  return classNodes(known.className, Math.max(weight, 1));
}

/** The steps from an element to one in it or after it: `> .a .b` is a child, and one anywhere in that. */
function stepsOf(parts: readonly CssNode[]): HasStep[] | undefined {
  const steps: HasStep[] = [];
  let by = ' ';
  for (const element of elementsIn(parts)) {
    const [only] = element;
    if (only === undefined) {
      continue;
    }
    if (only.type === 'Combinator') {
      by = only.name.trim() || ' ';
    } else if (element.every((part) => part.type === 'ClassSelector' || (part.type === 'TypeSelector' && part.name === '*'))) {
      steps.push([by, ...classesIn(element)]);
      by = ' ';
    } else {
      return undefined;
    }
  }
  return steps.length === 0 ? undefined : steps;
}

function hasClass(asked: Omit<HasNote, 'className'>, notes: CssNotes): string {
  const all = notes.has ??= [];
  const written = JSON.stringify(asked);
  let known = all.find(({ className: _className, ...one }) => JSON.stringify(one) === written);
  if (known === undefined) {
    known = { ...asked, className: `aw-has-${all.length}` };
    all.push(known);
  }
  return known.className;
}

function classNodes(name: string, times: number): CssNode[] {
  return Array.from({ length: times }, () => ({ type: 'ClassSelector', name }));
}
