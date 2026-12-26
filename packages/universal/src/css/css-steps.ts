/**
 * The steps of an animation that take a value from a variable: `@keyframes in { to { left: var(--far) } }`.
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
