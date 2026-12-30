/**
 * `:has()`: a class for an element while there is another one in it, `.card:has(img)`, or after it (`src/css/css-states.ts`).
 *
 * What it says of an element is changed by something else, anywhere in it. So before a flush that shows other classes, or
 * other elements, the page looks at all those that some rule asks this of. An app without such a rule does none of it.
 */
import type { HasNote, HasStep } from '../../src/css/css-notes';
import { attachedPage } from '../tree/attached-page';
import { beforeFlush } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';
import { hasRules } from './style-notes';

const ELEMENT = 1;

let willLook = false;

/** Gives the page the classes for what is in it. */
export let tellPage: (classes: string) => void = () => {};

/** The page takes its classes from `<html>` (`window/html-element.ts`). */
export function onPageHas(tell: typeof tellPage): void {
  tellPage = tell;
}

/** Some element has other classes, has come or has gone. */
export function withinChanged(): void {
  if (!willLook && hasRules().length > 0) {
    willLook = true;
    beforeFlush(look);
  }
}

function look(): void {
  willLook = false;
  const page = attachedPage();
  const rules = hasRules().map((rule) => ({ rule, isFor: matcherOf(rule.needs) }));
  const visit = (node: NativeNode) => {
    for (const child of node.childNodes) {
      if (child.nodeType === ELEMENT) {
        // The innermost first: `.a:has(.b:has(.c))` asks for the class that another one gives.
        visit(child);
        const given = rules.filter(({ rule, isFor }) => rule.isPage !== true && isFor(child) && leadsFrom(child, rule.ways)).map(({ rule }) => rule.className).join(' ');
        child.setHasClasses(given);
      }
    }
  };
  if (page !== undefined) {
    visit(page);
    page.setHasClasses(rules.filter(({ rule }) => rule.isPage === true && leadsFrom(page, rule.ways)).map(({ rule }) => rule.className).join(' '));
  }
}

function matcherOf(classes: readonly string[]): (node: NativeNode) => boolean {
  return (node) => {
    if (classes.length === 0) {
      return true;
    }
    // One that shows nothing counts too, whose Lynx element was told of no classes.
    const { knownClasses } = node;
    if (!knownClasses.includes(classes[0]!)) {
      return false;
    }
    const own = knownClasses.split(' ');
    return classes.every((name) => own.includes(name));
  };
}

function leadsFrom(node: NativeNode, ways: HasNote['ways']): boolean {
  return ways.some((steps) => goes(node, steps, 0));
}

/** Whether the steps from the one at `at` on lead from `node` to an element. */
function goes(node: NativeNode, steps: readonly HasStep[], at: number): boolean {
  const step = steps[at];
  if (step === undefined) {
    return true;
  }
  const [by, ...classes] = step;
  const isIt = matcherOf(classes);
  const fits = (one: NativeNode) => isIt(one) && goes(one, steps, at + 1);
  if (by === '>') {
    return node.childNodes.some((child) => child.nodeType === ELEMENT && fits(child));
  }
  if (by === ' ') {
    const isWithin = (one: NativeNode): boolean => one.childNodes.some((child) => child.nodeType === ELEMENT && (fits(child) || isWithin(child)));
    return isWithin(node);
  }
  const beside = node.parentNode?.childNodes.filter((one) => one.nodeType === ELEMENT) ?? [];
  const after = beside.slice(beside.indexOf(node) + 1);
  return (by === '+' ? after.slice(0, 1) : after).some(fits);
}
