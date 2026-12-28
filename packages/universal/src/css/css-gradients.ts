/**
 * The gradients of a rule that Lynx draws nothing for (`shared/gradients.ts`): written with what it draws where that can be
 * known here. For the rest the rule takes its pictures from variables of ours, and the notes say how they are to be, for
 * the page to write them once the box is laid out (`lynx/styles/gradients.ts`):
 *
 * - one with stops in pixels, in a box that is as large as the page makes it
 * - one in a variable, `background: var(--stripes)`, or with a variable for the place of a stop
 */
import type { CssNode, List, Rule } from 'css-tree';
import type { CssContext } from './css-context.ts';
import { pushHint } from './css-hints.ts';
import { takeDeclaration } from './css-read.ts';
import { classesOfSubject, isForPage, isForPart } from './css-selectors.ts';
import { declarationOf, valueOf, type Pair } from './css-values.ts';
import { backgroundOf, declarationsOf, drawnLayers, isDrawn, picturesOf, saysJoins, type Layer, type Painted } from '../shared/gradients.ts';
import { clipWithJoins } from '../shared/mask-joins.ts';
import { commaParts, words } from '../shared/value-parts.ts';

/** The pictures of a rule that the page has to write: `name` is the variable for them, and `…-size` and `…-at` those beside it. */
export interface MeasuredImages {
  readonly name: string;
  readonly images: string;
  readonly sizes: string;
  readonly places: string;
  /** Whether they are the mask over the element, and not what it is painted with. */
  readonly isMask?: boolean;
}

/** The variables of an app that a gradient depends on. */
export interface GradientVariables {
  /** Those that hold a whole one which Lynx does not draw. */
  readonly whole: ReadonlySet<string>;
  /** Those that hold a length, a turn or a sum, which may be the place of a stop, and all that the app's own code names. */
  readonly places: ReadonlySet<string>;
}

const IS_PLACE = /^(?:-?[\d.]+(?:px|rem|deg|turn|rad)|(?:calc|min|max|clamp)\(.*\)|to (?:top|right|bottom|left).*)$/s;

/** Those variables, by what the CSS sets them to and what the app's own code does. */
export function gradientVariables(definitions: ReadonlyMap<string, readonly string[]>, code: string): GradientVariables {
  const setTo = (test: (value: string) => boolean) => [...definitions].filter(([, values]) => values.some(test)).map(([name]) => name);
  return {
    whole: new Set([...setTo(isUndrawnGradient), ...[...code.matchAll(/(--[\w-]+)["']?\s*[:,]\s*["'`]?\s*[\w-]*gradient\(/g)].map(([, name]) => name!)]),
    // `setProperty('--at', x + 'px')`: what code sets one to is not known.
    places: new Set([...setTo((value) => IS_PLACE.test(value)), ...[...code.matchAll(/--[a-z][\w-]*/gi)].map(([name]) => name)]),
  };
}

const OF_PICTURES: Readonly<Record<Painted, RegExp>> = {
  background: /^background(?:-image|-color|-size|-position|-repeat)?$/,
  mask: /^mask(?:-image|-size|-position|-repeat)?$/,
};

/** The properties that a picture stands in. */
export const HAS_PICTURE = /^(?:background|mask)(?:-image)?$/;
const VARIABLE = /^var\(\s*(--[\w-]+)/;

/** Whether `value`, that of a variable, is a gradient that Lynx does not draw as it is. */
function isUndrawnGradient(value: string): boolean {
  return commaParts(value).some((layer) => words(layer).some((word) => /^[\w-]*gradient\(/.test(word) && !isDrawn(word)));
}

/** Whether only the page can write a picture of this `background`, or some may be so: by a variable, or by the box's size. */
export function asksPage(value: string, variables: GradientVariables): boolean {
  return commaParts(value).some((layer) => words(layer).some((word) => (
    variables.whole.has(VARIABLE.exec(word)?.[1] ?? '') || (/gradient\(/.test(word) && (!isDrawn(word) || takesPlace(word, variables)))
  )));
}

/** Whether a gradient takes its direction or the place of a stop from a variable that Lynx cannot have there. */
function takesPlace(image: string, { places }: GradientVariables): boolean {
  const inside = image.slice(image.indexOf('(') + 1, -1);
  return commaParts(inside).some((part, index) => words(part).some((word, nth) => (
    (nth > 0 || index === 0) && (places.has(VARIABLE.exec(word)?.[1] ?? '') || /^var\(.*,.*\d(?:px|rem|deg|turn)/.test(word))
  )));
}

/** Say the gradients of a rule as Lynx draws them, those it is painted with and those of its mask. Gives what the page has to write. */
export function writeGradients(declarations: List<CssNode>, context: Pick<CssContext, 'gradients' | 'sums' | 'images' | 'placesMasksApart'>, inSteps: boolean): MeasuredImages[] {
  if (!context.placesMasksApart) {
    placeMask(declarations);
  }
  const images = (['background', 'mask'] as const).flatMap((painted) => writePictures(painted, declarations, context, inSteps) ?? []);
  joinForAndroid(declarations);
  return images;
}

/**
 * A mask smaller than its box starts at the top left of it, where the rule says no other place. Lynx puts it in the middle.
 * A `mask` says its place itself.
 */
function placeMask(declarations: List<CssNode>): void {
  const said = new Set(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [node.property] : [])));
  if (said.has('mask-size') && !said.has('mask-position') && !said.has('mask')) {
    declarations.appendData(declarationOf(['mask-position', '0% 0%']));
  }
}

/** Say a rule's `mask-composite` for Android too (`shared/mask-joins.ts`). */
function joinForAndroid(declarations: List<CssNode>): void {
  const said = new Map(declarations.toArray().flatMap((node) => (node.type === 'Declaration' ? [[node.property, node] as const] : [])));
  const [clip, composite] = [said.get('mask-clip'), said.get('mask-composite')];
  const joined = composite && clipWithJoins(clip && valueOf(clip), valueOf(composite));
  if (joined === undefined) {
    return;
  }
  takeDeclaration(declarations, 'mask-clip');
  const written = declarationOf(['mask-clip', joined]);
  if (written.type === 'Declaration') {
    written.important = composite!.important;
  }
  declarations.appendData(written);
}

function writePictures(painted: Painted, declarations: List<CssNode>, { gradients, sums, images }: Pick<CssContext, 'gradients' | 'sums' | 'images'>, inSteps: boolean): MeasuredImages | undefined {
  const nodes = declarations.toArray().flatMap((node) => (node.type === 'Declaration' && OF_PICTURES[painted].test(node.property) ? [node] : []));
  if (!nodes.some((node) => HAS_PICTURE.test(node.property) && (asksPage(valueOf(node), gradients) || saysJoins(node.property, valueOf(node))))) {
    return undefined;
  }

  // A variable with a whole picture looks like a color.
  const names = new Map<string, string>();
  const background = picturesOf(painted, nodes.map((node): Pair => [node.property, HAS_PICTURE.test(node.property)
    ? commaParts(valueOf(node)).map((layer) => words(layer).map((word) => {
      if (!gradients.whole.has(VARIABLE.exec(word)?.[1] ?? '')) {
        return word;
      }
      const stand = `var(--aw-image-${names.size})`;
      names.set(stand, word);
      return stand;
    }).join(' ')).join(', ')
    : valueOf(node)]));
  if (background === undefined) {
    return undefined;
  }

  const isForThePage = ({ image }: Layer) => names.has(image) || !isDrawn(image) || (image.includes('gradient(') && takesPlace(image, gradients));
  const layers = background.layers.flatMap((layer) => (takesPlace(layer.image, gradients) ? [layer] : drawnLayers(layer)));
  const isLeft = layers.some(isForThePage);
  if (isLeft && inSteps) {
    // No element is known for the steps of an animation.
    return undefined;
  }

  const isImportant = nodes.some((node) => node.important !== false);
  nodes.forEach((node) => takeDeclaration(declarations, node.property));
  const say = ([property, value]: Pair) => {
    const written = declarationOf([property, value]);
    if (written.type === 'Declaration') {
      written.important = isImportant;
    }
    declarations.appendData(written);
  };
  if (!isLeft) {
    declarationsOf(background, layers, painted).forEach(say);
    return undefined;
  }

  const name = `--aw-image-${images.count++}`;
  const { color, says } = background;
  if (color !== undefined) {
    // A variable may bring one with it: `--paper: repeating-linear-gradient(…), white`.
    say(['background-color', names.size > 0 && color === 'transparent' ? `var(${name}-color, transparent)` : color]);
  }
  say([`${painted}-image`, `var(${name}, none)`]);
  // Those that repeat may become a small picture, which is laid side by side.
  const mayBeTiled = background.layers.some(({ image, size }) => size === 'auto' && (names.has(image) || image.startsWith('repeating-')));
  if (mayBeTiled || says.has('size')) {
    say([`${painted}-size`, `var(${name}-size, auto)`]);
  }
  if (mayBeTiled || says.has('position')) {
    say([`${painted}-position`, `var(${name}-at, 0% 0%)`]);
  }
  if (mayBeTiled || says.has('repeat')) {
    // One picture as large as the box is the same however it repeats.
    say([`${painted}-repeat`, background.layers.map(({ size, repeat }) => (size === 'auto' ? 'repeat' : repeat)).join(', ')]);
  }
  background.rest?.forEach(say);

  const bySum = new Map([...sums].map(([sum, given]) => [given, sum]));
  // `generate()` leaves out the space behind a percentage: `at 100%0`.
  const asWritten = (text: string) => (names.get(text) ?? text).replace(/%(?=[\d.])/g, '% ').replace(/var\((--aw-sum-\d+)[^()]*\)/g, (whole, given: string) => bySum.get(given) ?? whole);
  const list = (part: keyof Layer) => background.layers.map((layer) => asWritten(layer[part])).join(', ');
  return { name, images: list('image'), sizes: list('size'), places: list('position'), ...(painted === 'mask' ? { isMask: true } : {}) };
}

/** The size that a rule says for its pictures, where that counts for some picture of the app. */
export function tileOfRule(rule: Rule, { measures }: Pick<CssContext, 'measures'>): string | undefined {
  const said = measures ? rule.block.children.toArray().flatMap((node): Pair[] => (node.type === 'Declaration' && /^background(?:-size)?$/.test(node.property) ? [[node.property, valueOf(node)]] : [])) : [];
  if (said.length === 0) {
    return undefined;
  }
  const size = said.findLast(([property]) => property === 'background-size')?.[1];
  return size ?? backgroundOf(said)?.layers.map((layer) => layer.size).join(', ');
}

/** Tell the page of `pictures`, and of the size that each rule gives such pictures. */
export function noteImages(rule: Rule, media: string, tile: string | undefined, pictures: readonly MeasuredImages[], { notes }: Pick<CssContext, 'notes'>): void {
  if (rule.prelude.type !== 'SelectorList') {
    return;
  }
  if (tile !== undefined) {
    pushHint(rule, media, { tile }, notes);
  }
  for (const images of pictures) {
    rule.prelude.children.forEach((selector) => {
      // Whatever state or place the rule is for: the element has the pictures ready.
      if (isForPage(selector)) {
        notes.images?.push({ classes: [], ...images });
      } else if (!isForPart(selector)) {
        const classes = classesOfSubject(selector);
        if (classes.length > 0) {
          notes.images?.push({ classes, ...images });
        }
      }
    });
  }
}
