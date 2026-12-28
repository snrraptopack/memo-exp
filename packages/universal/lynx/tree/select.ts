/**
 * Finding elements by a CSS selector, for `querySelector`: a tag, classes, an id and attributes, alone or together
 * (`button.primary[data-kind="send"]`), the state of a field (`input:checked`), the same for what the element is in
 * (`.nav a`, `ul > li`), and several with commas between.
 */

import { pageDocument } from '../window/document';

/** The part of an element a selector asks about. */
interface Selected {
  readonly localName: string;
  readonly checked?: boolean;
  readonly classList: { contains(name: string): boolean };
  readonly parentNode: Selected | null;
  getAttribute(name: string): string | null;
}

type Test = (element: Selected) => boolean;

/** One element of a selector, with what stands between it and the one before: a space, or `>`. */
interface Step {
  readonly matches: Test;
  readonly isChild: boolean;
}

const PART = /([a-z][\w-]*|\*)|\.([\w-]+)|#([\w-]+)|\[\s*([\w-]+)\s*(?:([~|^$*]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]|:(focus|checked|disabled)(?![\w-])/iy;
/** Between two elements, but not within an attribute's value. */
const BETWEEN = /\s*(>)\s*|\s+/y;
const COMMA = /,(?=(?:[^"']|"[^"]*"|'[^']*')*$)/;

/** Whether an element is one that `selector` asks for. Throws for a selector with more in it than the above. */
export function matcher(selector: string): Test {
  const alternatives = selector.split(COMMA).map((one) => stepsOf(one.trim(), selector));
  return (element) => alternatives.some((steps) => isAtEnd(element, steps, steps.length - 1));
}

/** Whether `element` is what the selector's step `at` asks for, and stands in what the steps before it do. */
function isAtEnd(element: Selected, steps: readonly Step[], at: number): boolean {
  const { matches, isChild } = steps[at]!;
  if (!matches(element)) {
    return false;
  }
  if (at === 0) {
    return true;
  }
  for (let around = element.parentNode; around !== null; around = around.parentNode) {
    if (isAtEnd(around, steps, at - 1)) {
      return true;
    }
    if (isChild) {
      return false;
    }
  }
  return false;
}

function stepsOf(text: string, whole: string): Step[] {
  const steps: Step[] = [];
  let parts: Test[] = [];
  let isChild = false;
  let read = 0;

  const endStep = () => {
    const tests = parts;
    steps.push({ matches: (element) => tests.every((test) => test(element)), isChild });
    parts = [];
  };

  while (read < text.length) {
    PART.lastIndex = read;
    const found = PART.exec(text);
    if (found !== null) {
      parts.push(testOf(found));
      read = PART.lastIndex;
      continue;
    }
    BETWEEN.lastIndex = read;
    const between = BETWEEN.exec(text);
    if (between === null || parts.length === 0) {
      break;
    }
    endStep();
    isChild = between[1] !== undefined;
    read = BETWEEN.lastIndex;
  }
  if (parts.length === 0 || read < text.length) {
    throw new Error(`auwla: a native page finds elements by a tag, a class, an id or an attribute, by \`:checked\`, \`:disabled\` and \`:focus\`, and by what they are in, and "${whole}" asks for more. Use a \`ref\`.`);
  }
  endStep();
  return steps;
}

/** The states of a field that a selector may ask for. */
const STATES: Readonly<Record<string, Test>> = {
  focus: (element) => pageDocument.activeElement === element,
  checked: (element) => element.checked === true,
  disabled: (element) => element.getAttribute('disabled') !== null,
};

function testOf([, tag, className, id, attribute, comparison, double, single, bare, state]: RegExpExecArray): Test {
  if (state !== undefined) {
    return STATES[state.toLowerCase()]!;
  }
  if (tag !== undefined) {
    const name = tag.toLowerCase();
    return (element) => name === '*' || element.localName === name;
  }
  if (className !== undefined) {
    return (element) => element.classList.contains(className);
  }
  if (id !== undefined) {
    return (element) => element.getAttribute('id') === id;
  }
  const wanted = double ?? single ?? bare;
  return (element) => {
    const value = element.getAttribute(attribute!);
    return value !== null && (wanted === undefined || compares(value, comparison ?? '', wanted));
  };
}

/** Whether an attribute's value is as `=`, `^=`, `$=`, `*=`, `~=` or `|=` asks. */
function compares(value: string, comparison: string, wanted: string): boolean {
  switch (comparison) {
    case '^':
      return wanted !== '' && value.startsWith(wanted);
    case '$':
      return wanted !== '' && value.endsWith(wanted);
    case '*':
      return wanted !== '' && value.includes(wanted);
    case '~':
      return value.split(/\s+/).includes(wanted);
    case '|':
      return value === wanted || value.startsWith(`${wanted}-`);
    default:
      return value === wanted;
  }
}
