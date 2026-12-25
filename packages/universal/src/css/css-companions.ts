/**
 * Variables that the build sets beside what the app writes, for what Lynx does not work out by itself.
 *
 * - **The weight of a font.** Lynx draws the weights of a font that holds them all by its `wght` axis, which a number in
 *   the style names. Where `font-weight` is a variable, the build cannot tell the number. So each place that sets the
 *   variable sets the axis too, in a variable of its own:
 *
 *       .shop { --heavy: 700 }                 →   .shop { --aw-wght-heavy: "wght" 700; --heavy: 700 }
 *       h1 { font-weight: var(--heavy) }       →   h1 { font-variation-settings: var(--aw-wght-heavy); … }
 *
 * - **`currentColor`**, the color of the words where it is used. Lynx draws nothing for it. So each rule that sets a
 *   `color` sets `--aw-color` too, which is then what `currentColor` was. An edge, an outline or a shadow without a color
 *   has that color as well. Only an app that uses one of these has the variable.
 *
 * - **`line-height: 1.5`** is one and a half times the letters of whatever it reaches. Lynx passes the number down, but
 *   takes the size of the letters around an element for it, where the element has a size of its own: a small label
 *   stood in lines as high as those of the page. It is right for a height that a rule for the element itself says. So
 *   each `line-height` is in `--aw-line-height` too, and each rule with a `font-size` asks for it:
 *
 *       body { line-height: 1.5 }              →   body { --aw-line-height: 1.5; line-height: 1.5 }
 *       .label { font-size: 11px }             →   .label { line-height: var(--aw-line-height, normal); font-size: 11px }
 */
import type { CssNode, List } from 'css-tree';
import { commaParts } from './css-sizes.ts';
import { declarationOf, valueOf, words } from './css-values.ts';
import { COLOR_VARIABLE, LINE_HEIGHT_HERE, LINE_HEIGHT_VARIABLE } from '../shared/lynx-names.ts';

/** What sets the axis of a phone's bold: nothing, as the phone makes the bold itself (`lynx/layout/sticky.ts`). */
const BOLD = '--aw-bold';

/** From this weight on, a font without its own bold is made bold. */
const LEAST_BOLD = 600;

const NAMED_WEIGHTS: Readonly<Record<string, string>> = { normal: '400', bold: '700', bolder: '700', lighter: '300' };

/** A variable as a whole value, and what stands in for it. */
const ONE_VARIABLE = /^var\(\s*(--[\w-]+)\s*(?:,(.*))?\)$/s;

/** The variables that `values` name, with those that these hold, and so on. */
export function variablesWithin(values: Iterable<string>, definitions: ReadonlyMap<string, readonly string[]>): Set<string> {
  const found = new Set<string>();
  const waiting = [...values];
  for (let value = waiting.pop(); value !== undefined; value = waiting.pop()) {
    for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
      if (!found.has(name!)) {
        found.add(name!);
        waiting.push(...(definitions.get(name!) ?? []));
      }
    }
  }
  return found;
}

/** The `font-variation-settings` for a weight, where it is one: a number, a name, or a variable. */
function axisOf(weight: string): string | undefined {
  const [, name, instead] = ONE_VARIABLE.exec(weight.trim()) ?? [];
  if (name !== undefined) {
    const other = instead === undefined ? undefined : axisOf(instead);
    return `var(${axisVariable(name)}${other === undefined ? '' : `, ${other}`})`;
  }

  const number = Number(NAMED_WEIGHTS[weight.trim()] ?? weight);
  if (!(number >= 1 && number <= 1000)) {
    return undefined;
  }
  const axis = `"wght" ${number}`;
  return number < LEAST_BOLD ? axis : `var(${BOLD}, ${axis})`;
}

function axisVariable(name: string): string {
  return `--aw-wght-${name.slice(2)}`;
}

/**
 * Lynx has one file for a font family, and makes only a bold from it. Where that file holds all weights
 * (`google-fonts.ts`), it draws the one that the font's `wght` axis asks for: `font-weight: 500`, a real 700.
 *
 * Android would make a real bold bolder still, so a phone keeps the bold it makes (`--aw-bold`, `lynx/layout/sticky.ts`).
 *
 * `weights` are the variables that some `font-weight` takes its number from.
 */
export function weightByAxis(declarations: List<CssNode>, weights: ReadonlySet<string>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const isWeight = node.property === 'font-weight';
    if (!isWeight && !weights.has(node.property)) {
      return;
    }
    const axis = axisOf(valueOf(node));
    if (axis !== undefined) {
      const property = isWeight ? 'font-variation-settings' : axisVariable(node.property);
      declarations.insert(declarations.createItem(declarationOf([property, axis])), item);
    }
  });
}

/** What is not to be read for a color's name: a text, and an address, such as a drawing written out in one. */
const CURRENT_COLOR = /url\((?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"]*"|'[^']*'|\bcurrentcolor\b/gi;

const EDGE = /^(?:border(?:-(?:top|right|bottom|left))?|outline)$/;
const EDGE_WIDTH = /^(?:[\d.]+(?:[a-z]+)?|thin|medium|thick)$/;
const EDGE_STYLE = /^(?:solid|dashed|dotted|double|groove|ridge|inset|outset)$/;

/** The color of the words where it is used. Black where no style gives a color, as in a browser. */
const COLOR_HERE = `var(${COLOR_VARIABLE}, black)`;

/** `value` with the color of the words said by its variable. The same text where it does not ask for that color. */
function withColorHere(property: string, value: string): string {
  // The page fills these in a drawing itself, and `color` is what the variable follows.
  if (/^(?:color|fill|stroke)$/.test(property)) {
    return value;
  }
  const named = value.replace(CURRENT_COLOR, (found) => (/^currentcolor$/i.test(found) ? COLOR_HERE : found));
  if (named !== value) {
    return named;
  }

  // Left out, it is the color of the words too.
  if (EDGE.test(property)) {
    const parts = words(value);
    const isWithout = parts.some((part) => EDGE_STYLE.test(part)) && parts.every((part) => EDGE_STYLE.test(part) || EDGE_WIDTH.test(part));
    return isWithout ? `${value} ${COLOR_HERE}` : value;
  }
  if (property === 'box-shadow') {
    const shadows = commaParts(value);
    const isWithout = (shadow: string) => words(shadow).length > 1 && words(shadow).every((part) => part === 'inset' || /^-?[\d.]+[a-z]*$/.test(part));
    return shadows.some(isWithout) ? shadows.map((shadow) => (isWithout(shadow) ? `${shadow} ${COLOR_HERE}` : shadow)).join(', ') : value;
  }
  return value;
}

/** Whether a declaration draws something in the color of the words. */
export function takesColorHere(property: string, value: string): boolean {
  return withColorHere(property, value) !== value;
}

/** A value that takes what is around the element, which is there without being asked for. */
const FROM_AROUND = /^(?:inherit|unset)$/i;

/** Have a rule's `line-height` in the variable too, and a rule with another size of letters take it from there. */
export function followLines(declarations: List<CssNode>): void {
  const said = declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [node.property] : []));
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || FROM_AROUND.test(valueOf(node))) {
      return;
    }
    if (node.property === 'line-height') {
      const written = declarationOf([LINE_HEIGHT_VARIABLE, valueOf(node)]);
      if (written.type === 'Declaration') {
        written.important = node.important;
      }
      declarations.insert(declarations.createItem(written), item);
    } else if (node.property === 'font-size' && !said.includes('line-height')) {
      // Another rule for the element may say its height. That is in the variable too, so this is what that one says.
      declarations.insert(declarations.createItem(declarationOf(['line-height', LINE_HEIGHT_HERE])), item);
    }
  });
}

/** Have a rule's `color` in the variable too, and what it draws in that color take it from there. */
export function followColor(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const value = valueOf(node).trim();
    if (node.property === 'color') {
      if (!/^(?:inherit|initial|unset|revert|currentcolor)$/i.test(value)) {
        insertAs(node.important, [COLOR_VARIABLE, value]);
      }
      return;
    }
    const followed = withColorHere(node.property, value);
    if (followed !== value) {
      insertAs(node.important, [node.property, followed]);
      declarations.remove(item);
    }

    function insertAs(important: string | boolean, pair: readonly [string, string]): void {
      const written = declarationOf(pair);
      if (written.type === 'Declaration') {
        written.important = important;
      }
      declarations.insert(declarations.createItem(written), item);
    }
  });
}
