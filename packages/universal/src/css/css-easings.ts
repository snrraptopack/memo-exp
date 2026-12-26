/**
 * The easing of an animation with more than two steps. A browser goes from each step to the next with it:
 *
 *     .badge { animation: pop 0.4s ease-out }   @keyframes pop { 0% { … } 60% { … } 100% { … } }
 *
 * slows down before 60%, and again at the end. Lynx on Android takes it for the whole animation at once, so the badge is at
 * another place all the way. What a step says of its own easing is taken for the way to the next one everywhere. So here the
 * steps say it, and the animation itself is `linear`. One that two rules use with a different easing gets steps for each.
 *
 * All of an app's files are looked at together, as an animation often stands in another one than its elements.
 */
import { generate, parse, walk, type Atrule, type CssNode, type List, type Rule } from 'css-tree';
import { saysInCode } from './css-moves.ts';
import { isRelated, rulesIn, type ReadRule } from './css-read.ts';
import { isAnimation, placesOf, stepsOf } from './css-steps.ts';
import { declarationOf, valueOf } from './css-values.ts';
import { isEasing } from '../shared/easings.ts';
import { commaParts, words } from '../shared/value-parts.ts';

const OF_STEP = 'animation-timing-function';

interface Animation {
  readonly atrule: Atrule;
  readonly list: List<CssNode>;
}

export function easeBetweenSteps(files: readonly string[], code = ''): string[] {
  if (!files.some((css) => /@[\w-]*keyframes\b/.test(css))) {
    return [...files];
  }
  const asts = files.map((css) => parse(css));
  const animations = new Map<string, Animation>();
  asts.forEach((ast) => walk(ast, {
    visit: 'Atrule',
    enter(atrule, _item, list) {
      if (isAnimation(atrule) && list !== null) {
        animations.set(generate(atrule.prelude!), { atrule, list });
      }
    },
  }));
  const known = knownVariables(asts, code);
  animations.forEach(({ atrule }) => stepsOf(atrule).forEach((step) => sayKnownEasing(step, known)));

  const steps = new Set([...animations.values()].flatMap(({ atrule }) => stepsOf(atrule)));
  const rules = asts.flatMap(rulesIn).filter(({ rule }) => !steps.has(rule));
  const copies = new Map<string, string>();
  for (const rule of rules.filter(({ said }) => said.has('animation'))) {
    easeRule(rule, { animations, rules, known, code, copies });
  }
  dropUnused(animations, rules, code, [...animations.keys(), ...copies.values()]);
  return asts.map((ast) => generate(ast));
}

interface Known {
  readonly animations: ReadonlyMap<string, Animation>;
  readonly rules: readonly ReadRule[];
  readonly known: ReadonlyMap<string, string>;
  readonly code: string;
  /** The name of the steps for each animation, easing and start. */
  readonly copies: Map<string, string>;
}

function easeRule(rule: ReadRule, app: Known): void {
  // Another rule may give the same element the other half.
  const isApart = app.rules.some((other) => (
    (other.said.has(OF_STEP) || other.said.has('animation-name')) && (other === rule || mayMeet(rule, other))
  ));
  if (isApart) {
    return;
  }
  rule.block.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property !== 'animation') {
      return;
    }
    const before = valueOf(node);
    const value = commaParts(before).map((part) => easePart(part, rule, app)).join(', ');
    if (value !== commaParts(before).join(', ')) {
      const written = declarationOf(['animation', value]);
      if (written.type === 'Declaration') {
        written.important = node.important;
      }
      rule.block.replace(item, rule.block.createItem(written));
    }
  });
}

/** One of the animations of a rule, `pop 0.4s ease-out`, with its easing in the steps. */
function easePart(part: string, rule: ReadRule, app: Known): string {
  const said = words(part);
  const name = said.find((word) => app.animations.has(word));
  const at = said.findIndex((word) => isEasing(withKnown(word, app.known)));
  const easing = at === -1 ? 'ease' : withKnown(said[at]!, app.known);
  // One in a variable that is not the same everywhere.
  const isUnsure = said.some((word, index) => index !== at && word.startsWith('var('));
  if (name === undefined || isUnsure || easing === 'linear') {
    return part;
  }
  const { atrule, list } = app.animations.get(name)!;
  const places = new Set([0, 100, ...stepsOf(atrule).flatMap(placesOf)]);
  // One that takes a value from a variable is written with more steps (`css-steps.ts`).
  const start = places.size > 2 || /\bvar\(/.test(generate(atrule.block!)) ? startOf(atrule, rule, app) : undefined;
  if (start === undefined) {
    return part;
  }

  const key = [name, easing, ...start].join(';');
  let copy = app.copies.get(key);
  if (copy === undefined) {
    copy = `${name}-aw-eased${app.copies.size === 0 ? '' : app.copies.size}`;
    app.copies.set(key, copy);
    list.appendData(easedSteps(atrule, copy, easing, start));
  }
  return [...said.filter((_word, index) => index !== at).map((word) => (word === name ? copy : word)), 'linear'].join(' ');
}

/**
 * What the first step leaves out: what the element has by itself, which the way from there needs an easing for as well.
 * Undefined where that is not sure.
 */
function startOf(atrule: Atrule, rule: ReadRule, { rules, code }: Known): string[] | undefined {
  const steps = stepsOf(atrule);
  const first = new Set(steps.filter((step) => placesOf(step).includes(0)).flatMap(propertiesOf));
  const missing = [...new Set(steps.flatMap(propertiesOf))].filter((name) => !first.has(name));
  const start = missing.map((name) => {
    const isSaid = rules.some((other) => other !== rule && other.said.has(name) && mayMeet(rule, other))
      || saysInCode(name, code);
    const value = rule.said.get(name) ?? AT_REST[name];
    return isSaid || value === undefined ? undefined : `${name}:${value}`;
  });
  return start.includes(undefined) ? undefined : start as string[];
}

/** What an element has where no rule says it. */
const AT_REST: Readonly<Record<string, string>> = { transform: 'none', opacity: '1' };

function propertiesOf(step: Rule): string[] {
  return step.block.children.toArray().flatMap((node) => (
    node.type === 'Declaration' && node.property !== OF_STEP && !node.property.startsWith('--') ? [node.property] : []
  ));
}

function easedSteps(atrule: Atrule, name: string, easing: string, start: readonly string[]): CssNode {
  const copy = parse(`@${atrule.name} ${name}${generate(atrule.block!)}`) as CssNode & { children: List<CssNode> };
  const made = copy.children.first as Atrule;
  if (start.length > 0) {
    const first = stepsOf(made).find((step) => placesOf(step).includes(0) && placesOf(step).length === 1);
    if (first === undefined) {
      // One for several places, `0%, 100%`, has none of it at the others.
      made.block!.children.prependData(parse(`0%{${start.join(';')}}`, { context: 'rule' }));
    } else {
      start.forEach((text) => first.block.children.appendData(parse(text, { context: 'declaration' })));
    }
  }
  for (const step of stepsOf(made)) {
    if (placesOf(step).some((at) => at < 100) && !step.block.children.toArray().some((node) => node.type === 'Declaration' && node.property === OF_STEP)) {
      step.block.children.appendData(declarationOf([OF_STEP, easing]));
    }
  }
  return made as CssNode;
}

/** Whether an element of one rule may be one of the other. One for a tag alone may be for any. */
function mayMeet(rule: ReadRule, other: ReadRule): boolean {
  return isRelated(rule, other) || other.subjects.some((classes) => classes.length === 0) || other.subjects.some((classes) => (
    // `.big` and `.badge` may stand on one element.
    !classes.some((name) => rule.subjects.flat().includes(name)) && classes.length === 1 && other.arounds.flat().length === 0
      && isOneScope(classes, rule)
  ));
}

function isOneScope(classes: readonly string[], rule: ReadRule): boolean {
  const scopes = (names: readonly string[]) => names.filter((name) => name.startsWith('aw-s-')).join();
  return rule.subjects.some((own) => scopes(own) === scopes(classes));
}

// ---- Variables -----------------------------------------------------------------------------------

/** The variables that hold the same everywhere, and that no code names. */
function knownVariables(asts: readonly CssNode[], code: string): Map<string, string> {
  const found = new Map<string, string | undefined>();
  asts.forEach((ast) => walk(ast, {
    visit: 'Declaration',
    enter(node) {
      if (node.property.startsWith('--')) {
        const value = valueOf(node).trim();
        found.set(node.property, found.has(node.property) && found.get(node.property) !== value ? undefined : value);
      }
    },
  }));
  return new Map([...found].flatMap(([name, value]) => (value === undefined || code.includes(name) ? [] : [[name, value] as const])));
}

function withKnown(value: string, known: ReadonlyMap<string, string>, depth = 0): string {
  const name = /^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/s.exec(value)?.[1];
  const found = name === undefined ? undefined : known.get(name);
  return found === undefined || depth > 4 ? value : withKnown(found, known, depth + 1);
}

/** Say the easing of a step as it is: Lynx takes none from a variable there. */
function sayKnownEasing(step: Rule, known: ReadonlyMap<string, string>): void {
  step.block.children.forEach((node, item, list) => {
    if (node.type === 'Declaration' && node.property === OF_STEP && valueOf(node).includes('var(')) {
      const easing = withKnown(valueOf(node).trim(), known);
      if (isEasing(easing)) {
        list.replace(item, list.createItem(declarationOf([OF_STEP, easing])));
      } else {
        list.remove(item);
      }
    }
  });
}

/** Take out the animations that only had to be copied, here or for what stands beside them (`css-moves.ts`). `names` has the copies too. */
function dropUnused(animations: ReadonlyMap<string, Animation>, rules: readonly ReadRule[], code: string, names: readonly string[]): void {
  const said = rules.flatMap(({ block }) => block.toArray().flatMap((node) => (node.type === 'Declaration' ? words(valueOf(node).replaceAll(',', ' ')) : [])));
  for (const name of animations.keys()) {
    if (!names.some((other) => other.startsWith(`${name}-aw`))) {
      continue;
    }
    if (!said.includes(name) && !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(code)) {
      const { atrule, list } = animations.get(name)!;
      list.forEach((node, item) => {
        if (node === atrule as CssNode) {
          list.remove(item);
        }
      });
    }
  }
}
