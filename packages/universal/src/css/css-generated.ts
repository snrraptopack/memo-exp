/**
 * The boxes that a style adds to an element: `::before`, `::after` and `::backdrop`, and the triangle of a `<summary>`.
 */
import { List, type CssNode, type Rule } from 'css-tree';
import { notedWeight } from './css-weights.ts';
import type { CssNotes, GeneratedBox } from './css-notes.ts';
import { classesAround, classesOfSubject } from './css-selectors.ts';
import { valueOf } from './css-values.ts';
import { generatedClass, type GeneratedPlace } from '../shared/lynx-names.ts';

/**
 * Lynx has no `::before`, `::after` and `::backdrop`. The page makes each a box of its own (`lynx/tree/native-tree.ts`),
 * whose classes are the element's with the place after them: `.card::before` is `.card--before`. What stands before the
 * last space of a selector stays, as the box is where the element is.
 */
export function generatedAsClasses(rule: Rule, media: string, notes: CssNotes): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }

  let content: GeneratedBox['content'] | undefined;
  let important = false;
  rule.block.children.forEach((node) => {
    if (node.type === 'Declaration' && node.property === 'content') {
      content = contentOf(node);
      important = node.important !== false && node.important !== undefined;
    }
  });

  let isGenerated = false;
  rule.prelude.children.forEach((selector) => {
    if (selector.type !== 'Selector') {
      return;
    }
    const parts = selector.children.toArray();
    const marker = parts.find((part) => (
      (part.type === 'PseudoElementSelector' || part.type === 'PseudoClassSelector') && /^(?:before|after|backdrop|marker)$/.test(part.name)
    ));
    if (marker?.type !== 'PseudoElementSelector' && marker?.type !== 'PseudoClassSelector') {
      return;
    }

    if (marker.name === 'marker' && takesAway(rule)) {
      return;
    }
    isGenerated = true;
    const place = marker.name as GeneratedPlace | 'backdrop';
    const classes = classesOfSubject(selector);
    if (place !== 'backdrop' && content !== undefined) {
      const under = classesAround(selector);
      notes.generated.push({ place, classes, ...notedWeight(selector), ...(important ? { important } : {}), ...(under.length === 0 ? {} : { under }), ...(media === '' ? {} : { media }), content });
    }
    const subject = parts.findLastIndex((part) => part.type === 'Combinator') + 1;
    const own = parts.slice(subject).flatMap((part): CssNode[] => {
      if (part.type === 'ClassSelector') {
        return [{ ...part, name: generatedClass(part.name, place) }];
      }
      return part === marker || part.type === 'TypeSelector' ? [] : [part];
    });
    if (classes.length === 0) {
      own.push({ type: 'ClassSelector', name: `aw-${place}` });
    }
    selector.children = new List<CssNode>().fromArray([...parts.slice(0, subject), ...own]);
  });

  if (isGenerated) {
    rule.block.children.forEach((node, item) => {
      if (node.type === 'Declaration' && node.property === 'content') {
        rule.block.children.remove(item);
      }
    });
  }
}

/** Whether a rule for a marker says that there is none. */
function takesAway(rule: Rule): boolean {
  return rule.block.children.toArray().some((node) => (
    node.type === 'Declaration' && /^(?:display:none|content:(?:none|normal|""|''))$/.test(`${node.property}:${valueOf(node)}`)
  ));
}

/** What a `content` says, in parts. Null for `none`, which makes no box. */
function contentOf(declaration: CssNode & { type: 'Declaration' }): GeneratedBox['content'] {
  if (declaration.value.type !== 'Value' || /^(?:none|normal)$/.test(valueOf(declaration))) {
    return null;
  }
  return declaration.value.children.toArray().flatMap((part): (string | { readonly attribute: string })[] => {
    if (part.type === 'String') {
      return [part.value];
    }
    const name = part.type === 'Function' && part.name === 'attr' ? part.children.first : null;
    return name?.type === 'Identifier' ? [{ attribute: name.name }] : [];
  });
}

/**
 * Take the selectors of a `<summary>`'s triangle out of a rule, and note where it says there is none:
 * `summary::-webkit-details-marker { display: none }`. True when the rule was for nothing else.
 */
export function takeMarkers(rule: Rule, media: string, notes: CssNotes): boolean {
  if (rule.prelude.type !== 'SelectorList') {
    return false;
  }
  const { children } = rule.prelude;
  const isNone = takesAway(rule);
  children.forEach((selector, item) => {
    const isMarker = selector.type === 'Selector' && selector.children.toArray().some((part) => (
      part.type === 'PseudoElementSelector' && /^(?:marker|-webkit-details-marker)$/.test(part.name)
    ));
    if (!isMarker) {
      return;
    }
    children.remove(item);
    const classes = classesOfSubject(selector);
    if (isNone && classes.length > 0) {
      const under = classesAround(selector);
      notes.hints.push({ classes, ...(under.length === 0 ? {} : { under }), ...(media === '' ? {} : { media }), marker: false, list: 'none' });
    }
  });
  return children.isEmpty;
}
