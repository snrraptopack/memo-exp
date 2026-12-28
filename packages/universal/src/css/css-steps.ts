/**
 * `@keyframes`: which of several with one name counts (`withLastSteps`), and the steps that take a value from a variable:
 * `@keyframes in { to { left: var(--far) } }`.
 *
 * Between two steps Lynx knows what the variable is. Right on one it uses the words `var(--far)`, which say nothing to it, so
 * the element stays as the last picture had it: a little before its end, or at rest while the animation waits to start.
 *
 * So each such step is said twice, a hair apart, with a way from one to the other that is never at either end. Halfway
 * between two that are the same is that same value:
 *
 *     to { left: var(--far) }   →   99.99% { left: var(--far); <somewhere between> } 100% { left: var(--far) }
 */
import { generate, parse, walk, type Atrule, type CssNode, type List, type Rule } from 'css-tree';
import { valueOf } from './css-values.ts';
import { commaParts, words } from '../shared/value-parts.ts';

/** How far the two are from each other, in percent: a tenth of a millisecond for an animation of a second. */
const HAIR = 0.01;

const EASING = 'animation-timing-function';

/** At the first moment this is halfway, and so it stays. */
const FROM_THE_START = 'steps(1, jump-both)';

/** One that is not at its end when its time is over. A browser would take none like it. */
const TO_THE_END = 'cubic-bezier(1.5, 0.5, 1.5, 0.5)';

export function holdSteps(ast: CssNode): void {
  walk(ast, {
    visit: 'Atrule',
    enter(atrule) {
      if (isAnimation(atrule)) {
        holdStepsOf(atrule.block!.children);
      }
    },
  });
}

/** An `@keyframes`, by the name it gives. An old one for a single browser, `@-webkit-keyframes`, has something in front. */
const NAMED_STEPS = /@(?:-\w+-)?keyframes\s+["']?([^\s"'{]+)/g;

/**
 * An app's style files, in the order a browser applies them, with one `@keyframes` for each name: the last, as in a browser.
 * Two parts of an app may each have a `rise` of their own, and Lynx takes the first of them.
 */
export function withLastSteps(files: readonly string[]): string[] {
  const names = files.flatMap((css) => [...css.matchAll(NAMED_STEPS)].map(([, name]) => name!));
  const twice = new Set(names.filter((name, index) => names.indexOf(name) !== index));
  if (twice.size === 0) {
    return [...files];
  }
  const asts = files.map((css) => ([...twice].some((name) => css.includes(name)) ? parse(css, { parseCustomProperty: false }) : undefined));
  const shown = new Map<string, Atrule>();
  // Those in a condition, `@media (prefers-reduced-motion)`, take no other's place: the condition may not hold.
  const all = asts.map((ast) => (ast?.type === 'StyleSheet' ? ast.children.toArray().filter((node): node is Atrule => node.type === 'Atrule' && isAnimation(node)) : []));
  for (const atrule of all.flat()) {
    const before = shown.get(nameOf(atrule));
    // One for a single browser is there for old ones, and gives way to one for all.
    if (before === undefined || atrule.name === 'keyframes' || before.name !== 'keyframes') {
      shown.set(nameOf(atrule), atrule);
    }
  }
  return asts.map((ast, index) => {
    if (ast?.type !== 'StyleSheet' || all[index]!.every((atrule) => shown.get(nameOf(atrule)) === atrule)) {
      return files[index]!;
    }
    ast.children.forEach((node, item, list) => {
      if (node.type === 'Atrule' && isAnimation(node) && shown.get(nameOf(node)) !== node) {
        list.remove(item);
      }
    });
    return generate(ast);
  });
}

function nameOf({ prelude }: Atrule): string {
  return generate(prelude!).replace(/^["']|["']$/g, '');
}

export function isAnimation(atrule: Atrule): boolean {
  return atrule.name.endsWith('keyframes') && atrule.prelude !== null && atrule.block !== null;
}

export function stepsOf({ block }: Atrule): Rule[] {
  return block!.children.toArray().filter((node): node is Rule => node.type === 'Rule');
}

/** Which of the animations that are `known` an `animation` or `animation-name` gives an element. */
export function animationsIn(value: string, known: { has(name: string): boolean }): string[] {
  return commaParts(value).flatMap((one) => words(one).filter((word) => known.has(word)));
}

/** Where a step stands, in percent: `from`, `40%`, or several. */
export function placesOf(step: Rule): number[] {
  return generate(step.prelude).split(',').map((text) => (text.trim() === 'from' ? 0 : text.trim() === 'to' ? 100 : parseFloat(text)));
}

function holdStepsOf(steps: List<CssNode>): void {
  const taken = new Set(steps.toArray().flatMap((step) => (step.type === 'Rule' ? placesOf(step) : [])));
  steps.forEach((step, item) => {
    if (step.type !== 'Rule' || !asksForVariable(step)) {
      return;
    }
    const isEasing = (node: CssNode) => node.type === 'Declaration' && node.property === EASING;
    const { children } = step.block;
    const own = children.toArray().filter(isEasing).map((node) => generate(node));
    const said = children.toArray().filter((node) => !isEasing(node)).map((node) => generate(node));
    const write = (at: number, easing?: string) => {
      const place = Number(at.toFixed(4));
      // Nothing comes after the last one.
      const eased = easing !== undefined ? [`${EASING}:${easing}`] : place === 100 ? [] : own;
      steps.insert(steps.createItem(parse(`${place}%{${[...said, ...eased].join(';')}}`, { context: 'rule' })), item);
    };
    for (const at of placesOf(step)) {
      const isLast = at === 100;
      const other = isLast ? at - HAIR : at + HAIR;
      if (taken.has(Number(other.toFixed(4)))) {
        write(at);
      } else if (isLast) {
        write(other, TO_THE_END);
        write(at);
      } else {
        write(at, FROM_THE_START);
        write(other);
      }
    }
    steps.remove(item);
  });
}

function asksForVariable({ block }: Rule): boolean {
  return block.children.toArray().some((node) => node.type === 'Declaration' && !node.property.startsWith('--') && valueOf(node).includes('var('));
}
