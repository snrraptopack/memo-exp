/**
 * How much a selector weighs against others.
 *
 * In CSS an id wins over any classes, a class over any tags, and `:where()` weighs nothing. Here all of these are classes,
 * and Lynx counts those. So a class is written as often as it takes to win over the tags, and an id over the classes. How
 * often that is goes by the app's own selectors: `nav ul li a` has four tags, so a class has to count for five.
 */
import { generate, parse, walk, type CssNode, type Rule, type Selector } from 'css-tree';
import { SHAPE_TAGS } from '../shared/drawings.ts';
import { DRAWING_TAG, HTML_TAGS, tagClass } from '../shared/html-tags.ts';
import { HTML_CLASS, SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';
import { hasMark } from './css-queries.ts';
import { scopeAttribute } from './css-selectors.ts';

/** How often each is written. What stands in a `:where()`, and the class of a component's scope, is written once. */
export interface CssScale {
  readonly tag: number;
  /** For a class, and for an attribute and a place, `:first-child`, which weigh the same. */
  readonly class: number;
  readonly id: number;
}

/** How it is for most apps, and what the page goes by where it is told nothing else (`weightOf`, `lynx/styles/style-notes.ts`). */
const USUAL: CssScale = { tag: 1, class: 3, id: 12 };

/** What a selector names, as CSS counts it. */
interface Named {
  readonly ids: number;
  readonly classes: number;
  readonly tags: number;
  /** What weighs nothing in CSS, and has to be a class here all the same. */
  readonly light: number;
}

const NOTHING: Named = { ids: 0, classes: 0, tags: 0, light: 0 };

/** A part that weighs nothing: what stands in a `:where()` (`choicesOf`, `css-classes.ts`), and the class for `*`. */
type LightPart = CssNode & { readonly isLight?: boolean };

export function isLight(part: LightPart): boolean {
  return part.isLight === true;
}

/** `part`, weighing nothing. It says so until it is written, whatever class it becomes meanwhile. */
export function lightened<T extends CssNode>(part: T): T {
  const light: T & { isLight: boolean } = { ...part, isLight: true };
  return light;
}

/**
 * The selectors of a rule as text that still says which parts weigh nothing: each stands in a `:where()` again. To tell two rules
 * apart by, `.a` and `:where(.a)`, and to write a rule with (`rulesOf`).
 */
export function selectorsAsText(prelude: Rule['prelude']): string {
  return prelude.type !== 'SelectorList' ? generate(prelude) : prelude.children.toArray().map((selector) => (
    selector.type === 'Selector' ? partsAsText(selector.children.toArray()) : generate(selector)
  )).join(',');
}

/** The same for some parts of a selector. */
export function partsAsText(parts: readonly CssNode[]): string {
  return parts.map((part) => (isLight(part) ? `:where(${generate(part)})` : generate(part))).join('');
}

/** The rules of a style sheet that is written with `selectorsAsText`. */
export function rulesOf(css: string): CssNode[] {
  const ast = parse(css);
  walk(ast, {
    visit: 'PseudoClassSelector',
    enter(node, item, list) {
      const choices = node.name === 'where' && scopeAttribute(node) === null ? node.children?.first : null;
      const choice = choices?.type === 'SelectorList' ? choices.children.first : null;
      if (choice?.type === 'Selector' && choice.children.first !== null && item !== null && list !== null) {
        list.replace(item, list.createItem(lightened(choice.children.first)));
      }
    },
  });
  return ast.type === 'StyleSheet' ? ast.children.toArray() : [];
}

/** The most conditions that are classes here which stand around one rule: a `@media` for the page, a `@container` (`css-media.ts`). */
export function marksIn(files: readonly string[]): number {
  let [now, most] = [0, 0];
  for (const css of files) {
    if (/@(?:media|container)\b/.test(css)) {
      const count = (by: number) => (node: CssNode): void => {
        if (node.type === 'Atrule' && hasMark(node)) {
          now += by;
          most = Math.max(most, now);
        }
      };
      walk(parse(css, { parseValue: false, parseCustomProperty: false, parseRulePrelude: false }), { visit: 'Atrule', enter: count(1), leave: count(-1) });
    }
  }
  return most;
}

/** The scale for an app with these styles. */
export function scaleOf(files: readonly string[]): CssScale {
  let [classes, tags, light, beside] = [0, 0, 0, 0];
  const each: Named[] = [];
  for (const css of files) {
    walk(parse(css, { parseValue: false, parseCustomProperty: false }), {
      visit: 'Rule',
      enter(rule) {
        if (rule.prelude.type === 'SelectorList' && this.atrule?.name.endsWith('keyframes') !== true) {
          each.push(...rule.prelude.children.toArray().map((selector) => (selector.type === 'Selector' ? namedIn(selector) : NOTHING)));
        }
      },
    });
  }
  for (const named of each) {
    classes = Math.max(classes, named.classes);
    tags = Math.max(tags, named.tags);
    // A scope alone is no reason to write a class more often: it weighs a little more, as it always did.
    light = Math.max(light, named.light);
  }
  const usesWhere = files.some((css) => /:where\((?!\s*\[data-aw-s)/.test(css)) && light > 0;
  // Any rule may weigh so much more, to keep its place behind one with a condition.
  const marks = marksIn(files);
  if (tags === 0 && !usesWhere && marks === 0) {
    return { tag: 1, class: 1, id: USUAL.id };
  }
  const tag = (usesWhere ? light : 0) + marks + 1;
  for (const named of each) {
    beside = Math.max(beside, named.tags * tag + named.light + marks);
  }
  const ofClass = Math.max(USUAL.class, beside + 1);
  return { tag, class: ofClass, id: Math.max(USUAL.id, (classes + 1) * ofClass) };
}

/** How much `selector` weighs, as the app wrote it. */
export function weightInCss(selector: Selector, scale: CssScale): number {
  const { ids, classes, tags, light } = namedIn(selector);
  return ids * scale.id + classes * scale.class + tags * scale.tag + light;
}

function namedIn(selector: Selector): Named {
  return selector.children.toArray().map(namedBy).reduce(plus, NOTHING);
}

function namedBy(part: CssNode): Named {
  switch (part.type) {
    case 'IdSelector':
      return { ...NOTHING, ids: 1 };
    case 'ClassSelector':
    case 'AttributeSelector':
      return { ...NOTHING, classes: 1 };
    case 'TypeSelector':
      return part.name === '*' ? NOTHING : { ...NOTHING, tags: HTML_TAGS.has(part.name) ? 1 : 0 };
    case 'PseudoElementSelector':
      // As a tag in CSS. Two for the same part of an element both have it, so it needs no classes written more often.
      return { ...NOTHING, light: 1 };
    case 'PseudoClassSelector': {
      const list = part.children?.first;
      if (list?.type !== 'SelectorList') {
        return { ...NOTHING, classes: 1 };
      }
      // As its choices weigh: the heaviest counts.
      const inside = list.children.toArray().map((one) => (one.type === 'Selector' ? namedIn(one) : NOTHING));
      const most = inside.reduce((one, other) => (isMore(other, one) ? other : one), NOTHING);
      return part.name === 'where' ? { ...NOTHING, light: scopeAttribute(part) === null ? most.ids + most.classes + most.tags + most.light : 1 } : most;
    }
    default:
      return NOTHING;
  }
}

function plus(one: Named, other: Named): Named {
  return { ids: one.ids + other.ids, classes: one.classes + other.classes, tags: one.tags + other.tags, light: one.light + other.light };
}

function isMore(one: Named, other: Named): boolean {
  return (one.ids - other.ids || one.classes - other.classes || one.tags - other.tags || one.light - other.light) > 0;
}

/** The class of each tag. An element never changes its tag, so these say nothing of what may change around another. */
export const TAG_CLASSES: ReadonlySet<string> = new Set([...HTML_TAGS, DRAWING_TAG, ...SHAPE_TAGS].map(tagClass));

/** Those that are written as often as what they stand for weighs. */
const IS_WEIGHED = /^aw-(?:next|not|id)-/;

/** How often a class is written that stands here once. A box that a style adds, `.card::before`, has its element's classes with a word behind them. */
export function weightOfClass(part: CssNode, scale: CssScale): number {
  if (part.type !== 'ClassSelector') {
    return 0;
  }
  if (isLight(part) || part.name.startsWith(SCOPE_CLASS_PREFIX) || IS_WEIGHED.test(part.name)) {
    return 1;
  }
  const [ofElement] = part.name.split('--');
  return TAG_CLASSES.has(ofElement!) || /^aw-(?:before|after)$/.test(part.name) ? scale.tag : scale.class;
}

/** A class that stands for `part`, written so often. */
export function classFor(part: CssNode, name: string, times: number): CssNode[] {
  return Array.from({ length: isLight(part) ? 1 : times }, () => {
    const node: CssNode = { type: 'ClassSelector', name };
    return isLight(part) ? lightened(node) : node;
  });
}

/** How much the parts of a selector weigh, once what they stand for is classes. */
export function weightOfParts(parts: readonly CssNode[], scale: CssScale): number {
  return parts.reduce((sum, part) => sum + weightOfClass(part, scale), 0);
}

/** How much of a class a tag is, for `cssWeight`: a selector never names so many of them that they make one. */
const TAG_IN_CSS = 0.01;

/** How much a selector that is classes by now weighs as CSS has it, in classes. For rules that are only weighed against each other (`css-drawings.ts`). */
export function cssWeight(selector: Selector, scale: CssScale): number {
  const weight = selector.children.toArray().reduce((sum, part) => {
    if (isLight(part)) {
      return sum;
    }
    if (part.type !== 'ClassSelector') {
      return sum + (part.type === 'TypeSelector' && part.name !== '*' ? TAG_IN_CSS : part.type === 'PseudoClassSelector' ? 1 : 0);
    }
    if (part.name.startsWith(SCOPE_CLASS_PREFIX)) {
      return sum;
    }
    // Some are written as often as they weigh.
    return sum + (IS_WEIGHED.test(part.name) ? 1 / scale.class : TAG_CLASSES.has(part.name) ? TAG_IN_CSS : 1);
  }, 0);
  return Math.round(weight * 1000) / 1000;
}

/** The scale that the page weighs rules by. Where an app needs no more than one of each class, a scope still weighs less. */
function scaleOfPage(scale: CssScale): CssScale {
  return scale.class === 1 ? USUAL : scale;
}

/** What the page has to be told of the scale: nothing, for most apps. */
export function notedScale(scale: CssScale): { readonly scale?: Pick<CssScale, 'tag' | 'class'> } {
  const { tag, class: ofClass } = scaleOfPage(scale);
  return tag === USUAL.tag && ofClass === USUAL.class ? {} : { scale: { tag, class: ofClass } };
}

/** What each selector weighs, for those the page would weigh in another way (`notedWeight`). */
const weights = new WeakMap<CssNode, number>();

/**
 * Work out what the page has to know of the weight of a rule's selectors. It weighs a rule itself by the classes that this names, each
 * once: an id is one of them, and so is what is written more often to win over an earlier `@layer`.
 */
export function noteWeights(rule: Rule, scale: CssScale): void {
  if (rule.prelude.type === 'SelectorList') {
    rule.prelude.children.forEach((selector) => selector.type === 'Selector' && noteWeight(selector, scale));
  }
}

function noteWeight(selector: Selector, scale: CssScale): void {
  const own = scaleOfPage(scale);
  const names = new Set<string>();
  let [weight, assumed] = [0, 0];
  let isSubject = true;
  for (const written of selector.children.toArray().reverse()) {
    const part: CssNode = written.type === 'TypeSelector' && written.name === DRAWING_TAG ? { type: 'ClassSelector', name: tagClass(DRAWING_TAG) } : written;
    if (part.type === 'Combinator') {
      names.clear();
      isSubject = false;
    }
    // The page leaves out the scope of what stands around the element.
    if (part.type !== 'ClassSelector' || (!isSubject && part.name.startsWith(SCOPE_CLASS_PREFIX))) {
      continue;
    }
    const isWeighed = IS_WEIGHED.test(part.name);
    // Where a class is written once, one that is written so often weighs as much as so many classes.
    weight += isWeighed ? own.class / scale.class : weightOfClass(part, own);
    if (!names.has(part.name)) {
      names.add(part.name);
      assumed += isWeighed ? own.class : part.name === HTML_CLASS ? 1 : weightOfClass({ type: 'ClassSelector', name: part.name }, own);
    }
  }
  if (weight === assumed) {
    weights.delete(selector);
  } else {
    weights.set(selector, weight);
  }
}

/** The weight to note with a rule for `selector`, where the page would get it wrong. */
export function notedWeight(selector: CssNode): { readonly weight?: number } {
  const weight = weights.get(selector);
  return weight === undefined ? {} : { weight };
}
