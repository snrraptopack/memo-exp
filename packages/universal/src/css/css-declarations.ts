/**
 * What a rule's declarations say, in Lynx's words. One declaration by itself is in `css-values.ts`. Here is what takes
 * several of them, or the variables of the app.
 */
import type { CssNode, List, Rule } from 'css-tree';
import { followColor, weightByAxis } from './css-companions.ts';
import type { CssContext } from './css-context.ts';
import { insetRingAsBorder, outlineWithOffsetAsShadow } from './css-effects.ts';
import { fontByPart, sayFamilies } from './css-fonts.ts';
import { AS_MANY_AS_FIT } from './css-hints.ts';
import { STICKY } from './css-layers.ts';
import { writeGradients, type MeasuredImages } from './css-gradients.ts';
import { EASE } from '../shared/easings.ts';
import { drawsBox } from '../shared/paints.ts';
import { colorOfMix, declarationOf, nativeDeclarations, nativeVariable, valueOf, type Pair } from './css-values.ts';

/** Say what the rule's declarations say in Lynx's words. Gives the pictures of it that the page has to write. */
export function rewriteDeclarations(rule: Rule, context: CssContext, paddedInsetRings: ReadonlySet<string>, inSteps = false): MeasuredImages[] {
  const { notes, variables, mixes, paints, rings, fonts, axes, weights } = context;
  const { children } = rule.block;
  shadowOfBox(children);
  growWithText(children);
  joinParts(children, 'text-decoration', ['text-decoration-line', 'text-decoration-style', 'text-decoration-color']);
  joinParts(children, 'background-position', ['background-position-x', 'background-position-y'], '0%');
  const isTable = children.toArray().some((node) => node.type === 'Declaration' && node.property === 'display' && valueOf(node) === 'table');
  fontByPart(children);
  sayFamilies(children, fonts);
  if (fonts.size > 0) {
    weightByAxis(children, weights, axes);
  }
  if (notes.followsColor === true) {
    followColor(children);
  }
  setMixes(children, variables, mixes);
  if (!inSteps && !context.easesApart) {
    easeByPart(children);
  }
  children.forEach((node, item) => {
    if (node.type !== 'Declaration') {
      return;
    }
    const value = valueOf(node);
    const native: Pair[] = node.property.startsWith('--')
      ? [[node.property, nativeVariable(value, variables, mixes)]]
      : nativeDeclarations(node.property, value, variables, mixes, paints);
    if (native.length !== 1 || native[0]![0] !== node.property || native[0]![1] !== value) {
      native.forEach((pair) => {
        const written = declarationOf(pair);
        if (written.type === 'Declaration') {
          written.important = node.important;
        }
        children.insert(children.createItem(written), item);
      });
      children.remove(item);
    }
  });
  outlineWithOffsetAsShadow(children, rings);
  insetRingAsBorder(rule, paddedInsetRings);
  children.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'grid-template-columns' && AS_MANY_AS_FIT.test(valueOf(node))) {
      // The page counts them, once it knows how wide the grid is (`fillColumns`, `lynx/layout/measured.ts`).
      children.replace(item, children.createItem(declarationOf(['grid-template-columns', 'repeat(1, 1fr)'])));
    }
  });
  children.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'position' && /^(?:-webkit-)?sticky$/.test(valueOf(node))) {
      children.replace(item, children.createItem(declarationOf(['position', STICKY])));
    }
  });
  widthForRatio(children);
  if (isTable && !children.toArray().some((node) => node.type === 'Declaration' && node.property === 'width')) {
    // It is as wide as what is in it.
    children.appendData(declarationOf(['width', 'fit-content']));
  }
  marginsBySide(children);
  return writeGradients(children, context, inSteps);
}

/**
 * `field-sizing: content`: a `<textarea>` grows with what is typed in it. Lynx's does so where its height is `auto`. That
 * goes first in the rule, so that a height of the rule's own counts, as in a browser.
 */
function growWithText(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'field-sizing' && valueOf(node) === 'content') {
      declarations.remove(item);
      declarations.prependData(declarationOf(['height', 'auto']));
    }
  });
}

/**
 * `filter: drop-shadow(…)`, which Lynx has none of, is the shadow of the box where the rule itself gives that a background, and
 * of the words where it gives them a size and no background: an emoji, drawn large. Of anything else, such as a picture that
 * is clear in places, it follows the shape.
 */
function shadowOfBox(declarations: List<CssNode>): void {
  const said = new Map(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : [])));
  const shadow = /^drop-shadow\((.*)\)$/s.exec(said.get('filter') ?? '')?.[1];
  const background = said.get('background-color') ?? said.get('background');
  if (shadow !== undefined && background === undefined && (said.has('font-size') || said.has('font')) && !said.has('text-shadow')) {
    replaceFilter(declarations, 'text-shadow', shadow);
    return;
  }
  if (shadow === undefined || background === undefined || !drawsBox('background', background) || said.has('box-shadow') || said.has('clip-path')) {
    return;
  }
  replaceFilter(declarations, 'box-shadow', shadow);
}

function replaceFilter(declarations: List<CssNode>, property: string, value: string): void {
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && node.property === 'filter') {
      declarations.replace(item, declarations.createItem(declarationOf([property, value])));
    }
  });
}

/**
 * Say in one what a rule says by the parts of it, `text-decoration-line: underline`, where Lynx knows only the whole.
 * Tailwind's `underline` is written so. `otherwise` is for a part that the rule leaves out, where the whole needs it.
 *
 * Without that, a rule has to say the first part. One with the color alone is left as it is: it goes with another rule's line.
 */
function joinParts(declarations: List<CssNode>, whole: string, parts: readonly string[], otherwise = ''): void {
  const said = new Map(declarations.toArray().flatMap((node) => (node.type === 'Declaration' && parts.includes(node.property) ? [[node.property, node] as const] : [])));
  if (said.size === 0 || (otherwise === '' && !said.has(parts[0]!))) {
    return;
  }
  const last = [...said.values()].at(-1)!;
  const values = parts.map((part) => (said.has(part) ? valueOf(said.get(part)!) : otherwise));
  const joined = declarationOf([whole, values.filter((value) => value !== '').join(' ')]);
  if (joined.type === 'Declaration') {
    joined.important = last.important;
  }
  declarations.forEach((node, item) => {
    if (node === last) {
      declarations.replace(item, declarations.createItem(joined));
    } else if (node.type === 'Declaration' && parts.includes(node.property)) {
      declarations.remove(item);
    }
  });
}

/**
 * Say the easing of a rule that names what it moves by itself, `transition-property: opacity`, and leaves the easing out
 * (`shared/easings.ts`).
 */
function easeByPart(declarations: List<CssNode>): void {
  const said = new Set(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [node.property] : [])));
  for (const [kind, named] of [['transition', 'transition-property'], ['animation', 'animation-name']] as const) {
    // Without how long it takes, it only changes what another rule has begun, and that one has the easing: `.back { animation-name: out }`.
    if (said.has(named) && said.has(`${kind}-duration`) && !said.has(kind) && !said.has(`${kind}-timing-function`)) {
      declarations.appendData(declarationOf([`${kind}-timing-function`, EASE]));
    }
  }
}

/**
 * Where a rule sets a variable that some `color-mix()` mixes, set the color the mix gives there too. So a theme that
 * changes the variable changes the mix, which Lynx cannot work out itself.
 */
function setMixes(declarations: List<CssNode>, variables: ReadonlyMap<string, string>, mixes: ReadonlyMap<string, string>): void {
  const own = new Map<string, string>();
  declarations.forEach((node) => {
    if (node.type === 'Declaration' && node.property.startsWith('--')) {
      own.set(node.property, valueOf(node).trim());
    }
  });
  if (own.size === 0) {
    return;
  }

  const here = new Map([...variables, ...own]);
  for (const [mix, name] of mixes) {
    const mixed = [...mix.matchAll(/var\((--[\w-]+)/g)].some(([, variable]) => own.has(variable!));
    const color = mixed ? colorOfMix(mix, here) : null;
    if (color !== null) {
      declarations.appendData(declarationOf([name, color]));
    }
  }
}

/**
 * Lynx works a height out of an `aspect-ratio` only where a width is given, and not where the box fills its place, as one
 * in a grid does. So such a rule gives the width that filling it means.
 */
function widthForRatio(declarations: List<CssNode>): void {
  const said = new Map(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, valueOf(node)] as const] : [])));
  const isApart = /absolute|fixed/.test(said.get('position') ?? '');
  if (said.has('aspect-ratio') && !isApart && !['width', 'height', 'min-width', 'min-height', 'flex'].some((name) => said.has(name))) {
    declarations.prependData(declarationOf(['width', '100%']));
  }
}

/** The sides of a box, in the order that `margin` names them. */
const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/**
 * `margin: 0 -20px 56px`, side by side. Lynx's packager saves the space before the minus, which leaves `0-20px`, and
 * Lynx itself then reads something else.
 */
function marginsBySide(declarations: List<CssNode>): void {
  declarations.forEach((node, item) => {
    if (node.type !== 'Declaration' || node.property !== 'margin') {
      return;
    }
    const values = valueOf(node).replace(/(?<=[\da-z%])(?=-\.?\d)/gi, ' ').trim().split(/\s+/);
    if (!values.some((value, index) => index > 0 && value.startsWith('-')) || values.some((value) => value.includes('('))) {
      return;
    }
    const [top, right = top, bottom = top, left = right] = values;
    [top, right, bottom, left].forEach((value, index) => {
      declarations.insert(declarations.createItem(declarationOf([`margin-${SIDES[index]!}`, value!])), item);
    });
    declarations.remove(item);
  });
}
