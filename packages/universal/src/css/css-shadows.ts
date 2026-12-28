/**
 * Smooth edges for a box with a shadow, on the desktop.
 *
 * Its Lynx draws the shadow of a box after its background, with the shape of the box cut out, and that cut has hard edges.
 * So a white card with a visible shadow has steps in its corners, though without the shadow it is smooth. One more shadow
 * on top, a ring in the color of the box and too thin to be seen, has smooth edges and lies over the steps:
 *
 *     .card { background: #fff; box-shadow: 0 8px 24px #0003 }   →   box-shadow: 0 0 0 0.3px #fff, 0 8px 24px #0003
 *
 * The color may stand in another rule for the element, and a third may say another one, for a dark window or a card that is
 * picked. Where the box always has one and the same, the ring has that. Otherwise each sets it in a variable beside its
 * background.
 *
 * A phone draws the edge smoothly, so only the desktop's bundle has this (`compiledApp`). An app without such shadows is
 * left as it is. What an element's own `style` says is not looked at.
 */
import { generate, parse, type CssNode } from 'css-tree';
import { colorFrom } from '../shared/colors.ts';
import { SCOPE_CLASS_PREFIX } from '../shared/lynx-names.ts';
import { commaParts, partsBy, words } from '../shared/value-parts.ts';
import { rulesIn, type ReadRule } from './css-read.ts';
import { classesIn } from './css-selectors.ts';
import { declarationOf, valueOf } from './css-values.ts';

/** The variable with the color of a box that has a shadow. */
const FILL = '--aw-fill';

/** Thin enough that nobody sees it, and as wide as what a smooth edge covers. */
const RING = '0 0 0 0.3px';

const GRADIENT = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/s;

/** A variable as a whole value, and what stands in for it. */
const ONE_VARIABLE = /^var\(\s*(--[\w-]+)\s*(?:,(.*))?\)$/s;

type Variables = ReadonlyMap<string, readonly string[]>;

interface Read {
  readonly rule: ReadRule;
  readonly subjects: readonly Subject[];
}

export function smoothShadows(files: readonly string[]): string[] {
  if (!files.some((css) => /\bbox-shadow\s*:/.test(css))) {
    return [...files];
  }
  const asts = files.map((css) => parse(css, { parseCustomProperty: false }));
  const rules = asts.flatMap(rulesIn).map((rule): Read => ({ rule, subjects: subjectsOf(rule) }));
  const variables = variablesOf(rules);
  const shadows = rules.filter(({ rule }) => isAround(rule.said.get('box-shadow') ?? '', variables));
  if (shadows.length === 0) {
    return [...files];
  }

  const filled = rules.flatMap((read) => {
    const color = fillOf(read.rule.said, variables);
    return color === undefined ? [] : [{ read, color }];
  });
  const byVariable = new Map<ReadRule, string>();
  for (const shadow of shadows) {
    const fills = filled.filter(({ read }) => mayMeet(read.subjects, shadow.subjects));
    const [color, ...others] = new Set(fills.map((fill) => fill.color));
    if (color === undefined || (others.length === 0 && color === 'transparent')) {
      continue;
    }
    const isOne = others.length === 0 && fills.some(({ read }) => isAlways(shadow, read));
    if (!isOne) {
      fills.forEach((fill) => byVariable.set(fill.read.rule, fill.color));
    }
    const ring = `${RING} ${isOne ? color : `var(${FILL}, transparent)`}`;
    shadow.rule.block.forEach((node, item, list) => {
      if (node.type === 'Declaration' && node.property === 'box-shadow') {
        list.replace(item, list.createItem(written('box-shadow', `${ring}, ${valueOf(node)}`, node.important)));
      }
    });
  }
  byVariable.forEach((color, { block }) => {
    const last = block.toArray().findLast((node) => node.type === 'Declaration' && /^background(?:-color)?$/.test(node.property));
    block.appendData(written(FILL, color, last?.type === 'Declaration' && last.important));
  });
  return asts.map((ast) => generate(ast));
}

function written(property: string, value: string, important: string | boolean): CssNode {
  const declaration = declarationOf([property, value]);
  if (declaration.type === 'Declaration') {
    declaration.important = important;
  }
  return declaration;
}

function variablesOf(rules: readonly Read[]): Variables {
  const variables = new Map<string, string[]>();
  for (const { rule } of rules) {
    rule.said.forEach((value, name) => {
      if (name.startsWith('--')) {
        variables.set(name, [...(variables.get(name) ?? []), value.trim()]);
      }
    });
  }
  return variables;
}

/** Whether `is` holds for a value. For one in a variable it has to hold for all that this may be. */
function holds(value: string, variables: Variables, is: (value: string) => boolean, depth = 0): boolean {
  const [, name, instead] = ONE_VARIABLE.exec(value) ?? [];
  if (name === undefined) {
    return is(value);
  }
  const values = [...(variables.get(name) ?? []), ...(instead === undefined ? [] : [instead.trim()])];
  return depth < 8 && values.length > 0 && values.every((one) => holds(one, variables, is, depth + 1));
}

/** Whether a `box-shadow` is one around the box. A `none` cannot stand beside another one, so a variable must never be that. */
function isAround(value: string, variables: Variables): boolean {
  return holds(value.trim(), variables, (shadow) => (
    words(shadow).length > 1 && commaParts(shadow).some((one) => !words(one).includes('inset'))
  ));
}

/** The color that a rule gives its boxes, `transparent` where there is something to see through. Undefined where it gives none. */
function fillOf(said: ReadonlyMap<string, string>, variables: Variables): string | undefined {
  const whole = said.get('background');
  const color = said.get('background-color');
  const image = said.get('background-image');
  if (whole === undefined && color === undefined) {
    return image === undefined ? undefined : firstOf(image, variables);
  }
  const plain = color ?? partsBy(/[\s,]/, whole!).find((part) => isColor(part, variables));
  if (plain !== undefined && isSolid(plain, variables)) {
    return plain;
  }
  return firstOf(image ?? whole ?? '', variables) ?? 'transparent';
}

/** The color that a gradient begins with, which is near enough for so thin a line. */
function firstOf(images: string, variables: Variables): string | undefined {
  const [, inside] = GRADIENT.exec(words(commaParts(images).at(-1) ?? '').find((part) => GRADIENT.test(part)) ?? '') ?? [];
  return inside === undefined ? undefined : partsBy(/[\s,]/, inside).find((part) => isSolid(part, variables));
}

const isColor = (value: string, variables: Variables) => holds(value, variables, (one) => /^color-mix\(/i.test(one) || colorFrom(one) !== undefined);

const isSolid = (value: string, variables: Variables) => holds(value, variables, (one) => (
  /^color-mix\(/i.test(one) ? !/\btransparent\b/i.test(one) : colorFrom(one)?.[3] === 1
));

/** What a selector asks of its element. */
interface Subject {
  /** Its classes and its tag. */
  readonly names: readonly string[];
  /** The class of its component. Two of them may each have a `.card`. */
  readonly scope: string | undefined;
  /** The box that it adds: `before` of `.card::before`. */
  readonly part: string | undefined;
  /** Whether it asks no more than that: no state, no attribute and nothing of what is around. */
  readonly isPlain: boolean;
}

function subjectsOf({ rule }: ReadRule): Subject[] {
  const selectors = rule.prelude.type === 'SelectorList' ? rule.prelude.children.toArray() : [];
  return selectors.flatMap((selector) => {
    if (selector.type !== 'Selector') {
      return [];
    }
    const parts = selector.children.toArray();
    const last = parts.slice(parts.findLastIndex((part) => part.type === 'Combinator') + 1);
    const classes = classesIn(last);
    return [{
      names: [...classes.filter((name) => !isScope(name)), ...last.flatMap((part) => (part.type === 'TypeSelector' ? [part.name] : []))],
      scope: classes.find(isScope),
      part: last.find((part) => part.type === 'PseudoElementSelector')?.name,
      isPlain: last.length === parts.length && last.every((part) => (
        /^(?:Class|Type|PseudoElement)Selector$/.test(part.type) || (part.type === 'PseudoClassSelector' && part.name === 'where')
      )),
    }];
  });
}

const isScope = (name: string) => name.startsWith(SCOPE_CLASS_PREFIX);

const isAlike = (one: Subject, other: Subject) => (
  one.part === other.part && (one.scope === undefined || other.scope === undefined || one.scope === other.scope)
);

/** Whether one element may have both, by a class or a tag that they share. */
function mayMeet(one: readonly Subject[], other: readonly Subject[]): boolean {
  return one.some((subject) => other.some((others) => (
    isAlike(subject, others) && subject.names.some((name) => others.names.includes(name))
  )));
}

/** Whether each element of `one` has what `other` says as well, whatever is around it and at any time. */
function isAlways(one: Read, other: Read): boolean {
  return one === other || (other.rule.media === '' && one.subjects.every((subject) => other.subjects.some((others) => (
    others.isPlain && others.names.length > 0 && isAlike(subject, others) && others.names.every((name) => subject.names.includes(name))
  ))));
}
