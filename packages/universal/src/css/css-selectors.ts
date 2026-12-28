/**
 * What a selector is about, by the classes in it: the element itself, and what that has to stand in.
 */
import type { CssNode } from 'css-tree';
import { DRAWING_TAG, tagClass } from '../shared/html-tags.ts';
import { SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';

/**
 * The classes of the element a selector is about: those after its last space, `>` and the like. The class of its
 * component is one of them (`:where([data-aw-s-…])`): two components may each have a `.text` of their own.
 */
export function classesOfSubject(selector: CssNode): string[] {
  if (selector.type !== 'Selector') {
    return [];
  }
  const parts = selector.children.toArray();
  const last = parts.findLastIndex((part) => part.type === 'Combinator');
  return classesIn(parts.slice(last + 1));
}

/**
 * The classes on each element a selector's subject has to stand in, from the outside in: the app's own, and those that
 * stand for a tag, an attribute or a state. Without one of them a rule would count everywhere, as the color of
 * `[data-theme] .btn` did for every button. Only a component's scope is left out, as the subject has it too.
 */
export function classesAround(selector: CssNode): string[][] {
  const around: string[][] = [];
  let parts: CssNode[] = [];
  for (const part of selector.type === 'Selector' ? selector.children.toArray() : []) {
    if (part.type !== 'Combinator') {
      parts.push(part);
      continue;
    }
    // In `.a + .b`, the first stands beside the second and not around it.
    const classes = /^[+~]$/.test(part.name) ? [] : classesIn(parts).filter((name) => !name.startsWith(SCOPE_CLASS_PREFIX));
    if (classes.length > 0) {
      around.push(classes);
    }
    parts = [];
  }
  return around;
}

/** The classes that a part of a selector asks of one element, and that of an `<svg>`, which stays a tag. Each once, though one may stand there more often for its weight. */
export function classesIn(parts: readonly CssNode[]): string[] {
  return [...new Set(parts.flatMap((part) => {
    if (part.type === 'ClassSelector') {
      return [part.name];
    }
    if (part.type === 'TypeSelector' && part.name === DRAWING_TAG) {
      return [tagClass(DRAWING_TAG)];
    }
    const scope = part.type === 'PseudoClassSelector' && part.name === 'where' ? scopeAttribute(part) : null;
    return scope === null ? [] : [SCOPE_CLASS_PREFIX + scope];
  }))];
}

/** Whether a selector is about the page itself: `:root`, `html`, `body.wide`. */
export function isForPage(selector: CssNode): boolean {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  const subject = parts.slice(parts.findLastIndex((part) => part.type === 'Combinator') + 1);
  return subject.some((part) => (part.type === 'PseudoClassSelector' && part.name === 'root') || (part.type === 'TypeSelector' && part.name === 'page'));
}

/**
 * Whether a selector is about something that a browser has in an element, and not about the element:
 * `input::-webkit-search-cancel-button { display: none }` hides the cross in a search field, and not the field.
 */
export function isForPart(selector: CssNode): boolean {
  return selector.type === 'Selector' && selector.children.toArray().some(({ type }) => type === 'PseudoElementSelector');
}

/** Transient pointer/focus pseudo-classes that never apply to an element's resting layout or icon color. */
const TRANSIENT_PSEUDOS = new Set(['hover', 'active', 'focus', 'focus-visible', 'focus-within']);

export function isTransientSelector(selector: CssNode): boolean {
  if (selector.type !== 'Selector') {
    return false;
  }
  return selector.children.toArray().some(isTransientPart);
}

export function isTransientPart(part: CssNode): boolean {
  return part.type === 'PseudoClassSelector' && TRANSIENT_PSEUDOS.has(part.name);
}

export const SCOPE_ATTRIBUTE_PREFIX = 'data-aw-s-';

/**
 * The hash of a `:where([data-aw-s-…])` scope selector: the part after `data-aw-s-`. Null for
 * any other `:where`, which is left as written.
 */
export function scopeAttribute(where: CssNode & { type: 'PseudoClassSelector' }): string | null {
  const selectorList = where.children?.first;
  if (selectorList?.type !== 'SelectorList' || selectorList.children.size !== 1) {
    return null;
  }

  const selector = selectorList.children.first;
  if (selector?.type !== 'Selector' || selector.children.size !== 1) {
    return null;
  }

  const attribute = selector.children.first;
  if (attribute?.type !== 'AttributeSelector' || attribute.matcher !== null) {
    return null;
  }

  const name = attribute.name.name;
  return name.startsWith(SCOPE_ATTRIBUTE_PREFIX) ? name.slice(SCOPE_ATTRIBUTE_PREFIX.length) : null;
}
