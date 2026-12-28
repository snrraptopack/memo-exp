/**
 * Selectors said with classes, as Lynx has those and few others. The native tree gives each element the classes to match.
 */
import { generate, List, walk, type CssNode, type Rule } from 'css-tree';
import type { CssNotes } from './css-notes.ts';
import { SCOPE_ATTRIBUTE_PREFIX, scopeAttribute } from './css-selectors.ts';
import { classFor, lightened, weightOfClass, type CssScale } from './css-weights.ts';
import { SHAPE_TAGS } from '../shared/drawings.ts';
import { HTML_TAGS, placeClass, tagClass } from '../shared/html-tags.ts';
import { FOCUS_CLASS, FOCUS_WITHIN_CLASS, HOVER_CLASS, HTML_CLASS, SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';

const DISABLED_CLASS = 'aw-disabled';
const CURRENT_CLASS = 'aw-current';
const CHECKED_CLASS = 'aw-checked';
const PLACEHOLDER_CLASS = 'aw-placeholder-shown';
const DOCUMENT_ELEMENTS = new Set(['body', 'html']);

/** The native counterpart of one simple selector, or null to keep it as written. */
export function nativeSelector(node: CssNode, notes: CssNotes): CssNode | null {
  if (node.type === 'PseudoClassSelector' && node.name === 'where') {
    const scope = scopeAttribute(node);
    return scope === null ? null : { type: 'ClassSelector', name: SCOPE_CLASS_PREFIX + scope };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'disabled') {
    return { type: 'ClassSelector', name: DISABLED_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'hover') {
    return { type: 'ClassSelector', name: HOVER_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && /^focus(?:-visible|-within)?$/.test(node.name)) {
    return { type: 'ClassSelector', name: node.name === 'focus-within' ? FOCUS_WITHIN_CLASS : FOCUS_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'enabled') {
    return notOfClass(DISABLED_CLASS);
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'optional') {
    return notOfClass(attributeClass(notes, ATTRIBUTE_CLASS_PREFIX, 'required', null));
  }

  if (isAriaDisabled(node)) {
    return { type: 'ClassSelector', name: DISABLED_CLASS };
  }

  if (isAttributeEqualTo(node, 'aria-current', 'page')) {
    return { type: 'ClassSelector', name: CURRENT_CLASS };
  }

  if (node.type === 'TypeSelector' && DOCUMENT_ELEMENTS.has(node.name)) {
    return { type: 'TypeSelector', name: 'page' };
  }

  if (node.type === 'TypeSelector' && (HTML_TAGS.has(node.name) || SHAPE_TAGS.has(node.name))) {
    return { type: 'ClassSelector', name: tagClass(node.name) };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'checked') {
    return { type: 'ClassSelector', name: CHECKED_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && /^(?:(?:first|last|only|nth|nth-last)-(?:child|of-type)|empty)$/.test(node.name)) {
    const place = generate(node).slice(1);
    if (/\sof\b/.test(place)) {
      return null;
    }
    if (!notes.places.includes(place)) {
      notes.places.push(place);
    }
    return { type: 'ClassSelector', name: placeClass(place) };
  }

  if (node.type === 'PseudoClassSelector' && ATTRIBUTE_STATES[node.name] !== undefined) {
    return { type: 'ClassSelector', name: attributeClass(notes, ATTRIBUTE_CLASS_PREFIX, ATTRIBUTE_STATES[node.name]!, null) };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'placeholder-shown') {
    notes.showsPlaceholder = true;
    return { type: 'ClassSelector', name: PLACEHOLDER_CLASS };
  }

  if (node.type === 'AttributeSelector' && !node.name.name.startsWith(SCOPE_ATTRIBUTE_PREFIX)) {
    const { name } = node.name;
    const value = node.value === null ? null : node.value.type === 'String' ? node.value.value : node.value.name;
    const by = node.matcher === null || node.matcher === '=' ? undefined : node.matcher;
    return { type: 'ClassSelector', name: attributeClass(notes, ATTRIBUTE_CLASS_PREFIX, name, value, by) };
  }

  return null;
}

/** `:not(.name)`, which a later step makes a class of its own of (`css-states.ts`). */
function notOfClass(name: string): CssNode {
  const listOf = (...nodes: CssNode[]) => new List<CssNode>().fromArray(nodes);
  const selector: CssNode = { type: 'Selector', children: listOf({ type: 'ClassSelector', name }) };
  return { type: 'PseudoClassSelector', name: 'not', children: listOf({ type: 'SelectorList', children: listOf(selector) }) };
}

/** What says no more than that an element has an attribute. */
const ATTRIBUTE_STATES: Readonly<Record<string, string>> = { required: 'required', 'read-only': 'readonly', link: 'href', 'any-link': 'href', open: 'open' };

/**
 * Whether `node` is `[aria-disabled="true"]` (or `[aria-disabled=true]`): how a style selects a
 * disabled `View` or `Text`, which a browser shows as a `<div>` or `<span>` with that attribute.
 */
function isAriaDisabled(node: CssNode): boolean {
  return isAttributeEqualTo(node, 'aria-disabled', 'true');
}

/** Whether `node` is the attribute selector `[name="value"]`, the value quoted or not. */
function isAttributeEqualTo(node: CssNode, name: string, expected: string): boolean {
  if (node.type !== 'AttributeSelector' || node.name.name !== name || node.matcher !== '=') {
    return false;
  }

  const value = node.value;
  if (value?.type === 'String') {
    return value.value === expected;
  }
  return value?.type === 'Identifier' && value.name === expected;
}

/** What the class begins with that stands for an attribute some style selects by, and that for an `id`. */
export const ATTRIBUTE_CLASS_PREFIX = 'aw-at-';
export const ID_CLASS_PREFIX = 'aw-id-';

/** The class that stands for an attribute, noted for the page, which gives it to the elements that have that. */
function attributeClass({ attributes }: CssNotes, prefix: string, name: string, value: string | null, by?: string): string {
  let known = attributes.find((attribute) => attribute.name === name && attribute.value === value && attribute.by === by && attribute.className.startsWith(prefix));
  if (known === undefined) {
    known = { name, value, ...(by === undefined ? {} : { by }), className: `${prefix}${attributes.length}` };
    attributes.push(known);
  }
  return known.className;
}

/**
 * `#main` is `[id="main"]` in CSS, and wins over any classes. So it becomes a class as an attribute does. Lynx does know
 * ids, but then the page would have to know them too: `#menu.open { display: flex }` was noted for every `.open`.
 */
export function idsAsClasses(ast: CssNode, notes: CssNotes, { id }: CssScale): void {
  walk(ast, {
    visit: 'IdSelector',
    enter(node, item, list) {
      if (item !== null && list !== null) {
        const className = attributeClass(notes, ID_CLASS_PREFIX, 'id', node.name);
        classFor(node, className, id).forEach((one) => list.insertData(one, item));
        list.remove(item);
      }
    },
  });
}

/** What Lynx selects by itself, of what a selector may have after a `:`. All else is a class by the time that this is asked. */
const KNOWN_PARTS = /^(?:active|root|placeholder|selection)$/;

/**
 * Take out the selectors that count for nothing here: `.lead::first-letter`. Lynx leaves out the whole rule for one that it
 * does not know, and with it the others in the same list. The app need not have written them so: rules that say the same
 * become one when the CSS is made short (`flatCss`).
 */
export function dropLostSelectors(ast: CssNode): void {
  walk(ast, {
    visit: 'Rule',
    enter(rule, item, list) {
      if (rule.prelude.type !== 'SelectorList' || item === null || list === null) {
        return;
      }
      const { children } = rule.prelude;
      children.forEach((selector, selectorItem) => {
        const isLost = selector.type === 'Selector' && selector.children.some((part) => (
          (part.type === 'PseudoClassSelector' || part.type === 'PseudoElementSelector') && !KNOWN_PARTS.test(part.name)
        ));
        if (isLost) {
          children.remove(selectorItem);
        }
      });
      if (children.isEmpty) {
        list.remove(item);
      }
    },
  });
}

/** Write each class as often as it weighs, so that it wins over the class of a tag. */
export function weighClasses(ast: CssNode, scale: CssScale): void {
  walk(ast, {
    visit: 'ClassSelector',
    enter(node, item, list) {
      if (item !== null && list !== null) {
        for (let count = weightOfClass(node, scale); count > 1; count -= 1) {
          // Before it, where the walk has been already.
          list.insert(list.createItem({ type: 'ClassSelector', name: node.name }), item);
        }
      }
    },
  });
}

/**
 * `*` weighs nothing, and the first styles of HTML's tags are a class here (`lynx/styles/html.css`), which would win
 * over it. So a rule for `*` is one for that class too.
 */
export function starsForTags(rule: Rule): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  const { children } = rule.prelude;
  children.forEach((selector, item) => {
    if (selector.type !== 'Selector' || selector.children.last?.type !== 'TypeSelector' || selector.children.last.name !== '*') {
      return;
    }
    const parts = selector.children.toArray();
    children.insert(children.createItem({
      type: 'Selector',
      children: new List<CssNode>().fromArray([...parts.slice(0, -1), lightened({ type: 'ClassSelector', name: HTML_CLASS })]),
    }), item);
  });
}

/**
 * Lynx has no `:is()`, which nested rules become when several stand around several:
 *
 *     .field { :is(input, textarea) { … } }   →   .field input, .field textarea
 *
 * So each choice is written out as a selector of its own.
 */
export function writeOutChoices(ast: CssNode): void {
  walk(ast, {
    visit: 'SelectorList',
    leave(list: CssNode) {
      if (list.type !== 'SelectorList') {
        return;
      }
      list.children.forEach((selector, item) => {
        const written = choicesOf(selector);
        if (written.length > 1 || written[0] !== selector) {
          written.forEach((one) => list.children.insert(list.children.createItem(one), item));
          list.children.remove(item);
        }
      });
    },
  });
}

/** The selectors that one with an `:is()` or a `:where()` in it stands for. The compiler's own `:where()`, for its scopes, is no such choice. */
function choicesOf(selector: CssNode): CssNode[] {
  const parts = selector.type === 'Selector' ? selector.children.toArray() : [];
  const at = parts.findIndex((part) => part.type === 'PseudoClassSelector' && (part.name === 'is' || (part.name === 'where' && scopeAttribute(part) === null)));
  const choice = parts[at];
  if (choice?.type !== 'PseudoClassSelector') {
    return [selector];
  }
  const list = choice.children?.first;
  if (list?.type !== 'SelectorList') {
    return [selector];
  }
  return list.children.toArray().flatMap((one) => {
    const chosen = one.type === 'Selector' ? one.children.toArray().map((part) => (choice.name === 'where' ? asLight(part) : part)) : [];
    // What is written beside the choice belongs to the last element of it: `:is(.a .b).c` is `.a .b.c`.
    // A tag has to stand first in its element: `.c:is(button)` is `button.c`.
    const begins = parts.slice(0, at).findLastIndex((part) => part.type === 'Combinator') + 1;
    // And so does what is written before it: `.c:is(.dark *)` is `.dark .c`.
    const beside = parts.slice(begins, at);
    const last = chosen.findLastIndex((part) => part.type === 'Combinator') + 1;
    const [first, ...others] = chosen.slice(last);
    const joined = first?.type !== 'TypeSelector' ? [...beside, ...chosen.slice(last)] : first.name === '*' && beside.length > 0 ? [...beside, ...others] : [first, ...beside, ...others];
    const [outer, around] = [parts.slice(0, begins), chosen.slice(0, last)];
    // What stands around the choice and what stands around the element may be around each other in either way.
    const ways = outer.length > 0 && around.length > 0 && outer.at(-1)!.type === 'Combinator' ? [[...outer, ...around], [...around, ...outer]] : [[...outer, ...around]];
    return ways.flatMap((way) => choicesOf({ type: 'Selector', children: new List<CssNode>().fromArray([...way, ...joined, ...parts.slice(at + 1)]) }));
  });
}

/** What stands in a `:where()` weighs nothing, and goes on as such when it becomes a class (`weightOfClass`, `css-weights.ts`). */
function asLight(part: CssNode): CssNode {
  return part.type === 'Combinator' ? part : lightened(part);
}
