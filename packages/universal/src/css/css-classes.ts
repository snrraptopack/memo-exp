/**
 * Selectors said with classes, as Lynx has those and few others. The native tree gives each element the classes to match.
 */
import { generate, List, walk, type CssNode, type Rule } from 'css-tree';
import type { CssNotes } from './css-notes.ts';
import { SCOPE_ATTRIBUTE_PREFIX, scopeAttribute } from './css-selectors.ts';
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
    const disabled: CssNode = { type: 'Selector', children: new List<CssNode>().fromArray([{ type: 'ClassSelector', name: DISABLED_CLASS }]) };
    return { type: 'PseudoClassSelector', name: 'not', children: new List<CssNode>().fromArray([{ type: 'SelectorList', children: new List<CssNode>().fromArray([disabled]) }]) };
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

  if (node.type === 'TypeSelector' && HTML_TAGS.has(node.name)) {
    return { type: 'ClassSelector', name: tagClass(node.name) };
  }

  if (node.type === 'PseudoClassSelector' && node.name === 'checked') {
    return { type: 'ClassSelector', name: CHECKED_CLASS };
  }

  if (node.type === 'PseudoClassSelector' && /^(?:(?:first|last|only|nth|nth-last)-(?:child|of-type)|empty)$/.test(node.name)) {
    const place = generate(node).slice(1);
    if (/\sof\s/.test(place)) {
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

/** What says no more than that an element has an attribute. */
const ATTRIBUTE_STATES: Readonly<Record<string, string>> = { required: 'required', 'read-only': 'readonly' };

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

/** How many times the class for an `id` is written: more than the classes of any other rule weigh (`weighClasses`). */
const ID_WEIGHT = 12;

/**
 * `#main` is `[id="main"]` in CSS, and wins over any classes. So it becomes a class as an attribute does. Lynx does know
 * ids, but then the page would have to know them too: `#menu.open { display: flex }` was noted for every `.open`.
 */
export function idsAsClasses(ast: CssNode, notes: CssNotes): void {
  walk(ast, {
    visit: 'IdSelector',
    enter({ name }, item, list) {
      if (item !== null && list !== null) {
        const className = attributeClass(notes, ID_CLASS_PREFIX, 'id', name);
        for (let count = 1; count < ID_WEIGHT; count += 1) {
          list.insertData({ type: 'ClassSelector', name: className }, item);
        }
        list.replace(item, list.createItem({ type: 'ClassSelector', name: className }));
      }
    },
  });
}

/** The class of each tag. An element never changes its tag, so these say nothing of what may change around another. */
export const TAG_CLASSES: ReadonlySet<string> = new Set([...HTML_TAGS].map(tagClass));

/**
 * How often a class is written in an app that styles tags: it weighs more than a tag, which is a class here too. What stands
 * for an attribute or a place, `:first-child`, weighs as a class does in CSS. `aw-next-0` and the like are written as often
 * as what they stand for weighs, and an `id` as often as it takes.
 */
export function weightOfClass(name: string): number {
  // A box that a style adds, `.card::before`, has its element's classes with a word behind them (`generatedClass`).
  const [ofElement] = name.split('--');
  return TAG_CLASSES.has(ofElement!) || /^aw-(?:before|after)$/.test(name) || name === HTML_CLASS || name.startsWith(SCOPE_CLASS_PREFIX) ? 1 : 3;
}

const IS_WEIGHED = /^aw-(?:next|not|id)-/;

/** Write each class three times, so that it wins over the class of a tag. */
export function weighClasses(ast: CssNode): void {
  walk(ast, {
    visit: 'ClassSelector',
    enter(node, item, list) {
      if (item !== null && list !== null && weightOfClass(node.name) > 1 && !IS_WEIGHED.test(node.name)) {
        // Before it, where the walk has been already.
        list.insert(list.createItem({ type: 'ClassSelector', name: node.name }), item);
        list.insert(list.createItem({ type: 'ClassSelector', name: node.name }), item);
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
      children: new List<CssNode>().fromArray([...parts.slice(0, -1), { type: 'ClassSelector', name: HTML_CLASS }]),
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
    const chosen = one.type === 'Selector' ? one.children.toArray() : [];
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
