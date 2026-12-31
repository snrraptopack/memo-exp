/**
 * What all of an app's style files say together: a color set in one is mixed in another, and a grid gets its columns from
 * a third. It is found out first, and each file is then rewritten by it.
 */
import { generate, parse, walk, type Atrule, type Rule } from 'css-tree';
import { gridByPart, namedGrids, type NamedGrid } from './css-areas.ts';
import { takesColorHere, variablesWithin } from './css-companions.ts';
import { classesOfShapes, type ShapeClasses } from './css-drawings.ts';
import { cssNotes, type CssNotes } from './css-notes.ts';
import { asksPage, gradientVariables, HAS_PICTURE, type GradientVariables } from './css-gradients.ts';
import { hasScrollers, needsSides } from './css-sides.ts';
import { animationsIn, isAnimation, stepsOf } from './css-steps.ts';
import { askedBySums, sumsOfSteps, variablesWithSums } from './css-sums.ts';
import { HAS_TABLE } from './css-tables.ts';
import { HAS_COVER } from './css-transitions.ts';
import { COLOR_MIX, paintsOf, sameMix, valueOf, type Paint } from './css-values.ts';
import { marksIn, notedScale, scaleOf, type CssScale } from './css-weights.ts';
import { isForDrawing, isForShapesToo } from '../shared/drawings.ts';
import { mayBeFull } from '../shared/round-corners.ts';
import { sizeIn } from '../shared/scrolled-styles.ts';
import { SUMS } from '../shared/sums.ts';

/** A sum or a move in an element's own `style`, up to where the text ends. */
const IN_STYLES = new RegExp(`(?:(?<![\\w.-])(?:${SUMS})\\(|\\b(?:rotate|scale|skew[XY]?|translate|transform)\\b)[^"'\`;]*`, 'g');

/** Whether an app's code animates by `element.animate()`, and names a variable that its frames may have. */
export function animatesByVariable(code: string): boolean {
  return /\.animate\b/.test(code) && /\bvar\(/.test(code);
}

/** What all of an app's CSS says together, which each file is rewritten by. */
export interface CssContext {
  readonly notes: CssNotes;
  /** What each variable is first set to, for the colors Lynx cannot mix. */
  readonly variables: ReadonlyMap<string, string>;
  /** Each `color-mix()` of variables, and the variable that has the color it gives (`setMixes`, `css-declarations.ts`). */
  readonly mixes: ReadonlyMap<string, string>;
  /** Whether each variable holds a color or an image, where that is sure. */
  readonly paints: ReadonlyMap<string, Paint>;
  /** How much a class and the like weigh, for the tags and the `:where()`s that styles select by. */
  readonly scale: CssScale;
  /** How many conditions that are classes there may be on a rule, and the most there were in one before (`keepOrder`, `css-media.ts`). */
  readonly marks: { readonly most: number; before: number };
  /** Whether a style draws an outline at a distance, which is a shadow here (`outlineWithOffsetAsShadow`). */
  readonly rings: boolean;
  /** The font families that the app brings with it (`google-fonts.ts`). */
  readonly fonts: ReadonlySet<string>;
  /** What those need besides their weight: `, "opsz" 14` (`axesOf`, there too). */
  readonly axes: string;
  /** The variables that some `font-weight` takes its number from. */
  readonly weights: ReadonlySet<string>;
  /** Each sum that the page has to work out, and the variable it gives it in (`css-sums.ts`). */
  readonly sums: Map<string, string>;
  /** Those in the steps of each animation, by its name. */
  readonly stepSums: ReadonlyMap<string, readonly string[]>;
  /** The variables that hold a sum themselves: `--delay: calc(var(--i) * 80ms)`. */
  readonly summed: ReadonlySet<string>;
  /** The variables that a gradient takes from, which Lynx may not draw then (`css-gradients.ts`). */
  readonly gradients: GradientVariables;
  /** Whether some gradient has to be written for the size of its picture. */
  readonly measures: boolean;
  /** How many pictures the page has to write so far, for a name for each. */
  readonly images: { count: number };
  /** The classes that the app's code gives to shapes in a drawing (`css-drawings.ts`). */
  readonly shapes: ShapeClasses;
  /** The animations that change what only a drawing has: a `stroke-dashoffset`. */
  readonly drawnAnimations: ReadonlySet<string>;
  /** The variables that some `color`, `text-transform`, drawing or sum of the page's takes its value from. */
  readonly asked: ReadonlySet<string>;
  /** The grids that name their places, for an element whose grid is in another file (`css-areas.ts`). */
  readonly grids: readonly NamedGrid[];
  /**
   * Whether a style says where one element of a grid stands, `justify-self: end`, or where all do in a rule that does not
   * say it is for a grid, `.mine { justify-items: end }`.
   */
  readonly placesOwn: boolean;
  /** Whether a rule may give an easing to the transition of another one: `.slow { transition-timing-function: ease-in }`. */
  readonly easesApart: boolean;
  /** Whether a rule may give a place to the mask of another one: `.middle { mask-position: center }`. */
  readonly placesMasksApart: boolean;
  /** Whether a style has something stay as the page scrolls: `position: sticky` or `fixed`. */
  readonly stays: boolean;
  /** Whether something is taken out of the line: `position: absolute`. */
  readonly takesOut: boolean;
  /**
   * Whether a box may scroll across, or come to rest at something in it (`scroll-snap-type`). A size in it of so many percent
   * is a part of what is seen of it (`lynx/layout/rooms.ts`), and Lynx would take it as one of all there is.
   */
  readonly hasRooms: boolean;
  /** Whether one page may come over another, which it has to hide: `<Transition look="push">` (`css-transitions.ts`). */
  readonly pagesCover: boolean;
  /** Whether some do come to rest so. */
  readonly snaps: boolean;
  /** Whether some box may ask for rounder corners than it has room for, `border-radius: 999px` (`shared/round-corners.ts`). */
  readonly hasFullCorners: boolean;
  /** Whether there may be things with a different `z-index`, or with one below 0. What the app's code says of one is not known. */
  readonly piles: boolean;
  /** Whether there may be one below 0. */
  readonly below: boolean;
  /** Whether the app has a `<table>` (`css-tables.ts`). */
  readonly hasTables: boolean;
}

/**
 * What `files` have to know of each other. `fonts` are the families the app brings with it, and `axes` what those need.
 * `code` is the app's own, for what its elements say in their `style`. `scale` is that of the styles as the app has them,
 * where some were written more often since (`withoutLayers`).
 */
export function cssContext(files: readonly string[], fonts: readonly string[] = [], axes = '', code = '', scale = scaleOf(files)): CssContext {
  const definitions = new Map<string, string[]>();
  const mixes = new Map<string, string>();
  const grids: NamedGrid[] = [];
  const weights: string[] = [];
  const asked: string[] = [];
  const notes = Object.assign(cssNotes(), notedScale(scale));
  const shapes = classesOfShapes(code);
  const rules: Rule[] = [];
  const animations: Atrule[] = [];
  const said: (readonly [property: string, value: string])[] = [];
  const bySums = [...code.matchAll(IN_STYLES)].map(([text]) => text).filter((text) => text.includes('var('));
  let placesOwn = files.some((css) => /\b(?:align|justify|place)-self\b/.test(css));
  const snaps = files.some((css) => css.includes('scroll-snap-'));
  const hasRooms = snaps || files.some((css) => /\boverflow(?:-x\s*:\s*(?:auto|scroll)|\s*:\s*(?:auto|scroll)\s+(?:hidden|clip))\b/.test(css));
  if (hasRooms) {
    notes.rooms = true;
  }
  for (const css of files) {
    for (const [mix] of css.matchAll(COLOR_MIX)) {
      const written = sameMix(mix);
      if (written.includes('var(') && !mixes.has(written)) {
        mixes.set(written, `--aw-mix-${mixes.size}`);
      }
    }
    const ast = parse(css, { parseCustomProperty: false });
    if (/\bgrid-template/.test(css)) {
      gridByPart(ast);
      grids.push(...namedGrids(ast));
    }
    walk(ast, (node) => {
      if (node.type === 'Declaration' && node.property.startsWith('--')) {
        const values = definitions.get(node.property);
        if (values === undefined) {
          definitions.set(node.property, [valueOf(node).trim()]);
        } else {
          values.push(valueOf(node).trim());
        }
      }
      if (node.type === 'Declaration') {
        said.push([node.property, valueOf(node)]);
        if (isForDrawing(node.property) || (shapes.hasShapes && isForShapesToo(node.property))) {
          asked.push(valueOf(node));
        }
        if (node.property === 'font-weight') {
          weights.push(valueOf(node));
        } else if (/^(?:color|text-transform|border-radius)$/.test(node.property) || (hasRooms && (node.property.startsWith('scroll-') || sizeIn(node.property, '') !== undefined))) {
          asked.push(valueOf(node));
        } else if (notes.followsColor === undefined && takesColorHere(node.property, valueOf(node).trim())) {
          notes.followsColor = true;
        }
      }
      if (!placesOwn && node.type === 'Block') {
        const said = node.children.toArray().flatMap((one) => (one.type === 'Declaration' ? [one.property] : []));
        placesOwn = said.some((name) => /^(?:justify|place)-items$/.test(name)) && !said.includes('display');
      }
      if (node.type === 'Rule') {
        rules.push(node);
      } else if (node.type === 'Atrule' && isAnimation(node)) {
        animations.push(node);
      }
    });
  }
  if (needsSides(files, rules)) {
    notes.sides = true;
    if (hasScrollers(files)) {
      // The page writes these paddings itself (`lynx/layout/scroller-pads.ts`).
      asked.push(...said.filter(([property]) => property.startsWith('padding')).map(([, value]) => value));
    }
  }
  const summed = variablesWithSums(definitions, code);
  // One in an element's own `style`, for a time or a number: `animation-delay: var(--delay)`.
  bySums.push(...[...code.matchAll(/\bvar\(\s*(--[\w-]+)/g)].filter(([, name]) => summed.has(name!)).map(([text]) => text));
  if (shapes.hasShapes) {
    // One in an attribute, `<path fill="var(--accent)" />`, or in a shape's own `style`.
    asked.push(...[...code.matchAll(/\bvar\(\s*--[\w-]+/g)].map(([text]) => text));
  }
  if (animatesByVariable(code)) {
    // The frames may stand anywhere in it.
    bySums.push(...[...code.matchAll(/\bvar\(\s*--[\w-]+/g)].map(([text]) => text));
  }
  bySums.push(...said.flatMap(([property, value]) => askedBySums(property, value, summed)));
  const gradients = gradientVariables(definitions, code);
  // What the page writes a gradient with.
  const written = said.filter(([property, value]) => HAS_PICTURE.test(property) && asksPage(value, gradients));
  const measures = written.some(([property]) => property.startsWith('background'));
  if (written.length > 0) {
    bySums.push(...written.map(([, value]) => value), ...said.filter(([property]) => /^(?:background|mask)-(?:size|position)$/.test(property)).map(([, value]) => value));
  }
  const names = new Set(animations.map(({ prelude }) => generate(prelude!)));
  const used = new Set(said.filter(([property]) => /^animation(?:-name)?$/.test(property)).flatMap(([, value]) => animationsIn(value, names)));
  const sums = new Map<string, string>();
  const stepSums = sumsOfSteps(animations, used, summed, sums);
  notes.moving = [...variablesWithin(bySums, definitions)];
  const isInCode = /\bz-index\b|\bzIndex\b/.test(code);
  const levels = new Set(said.filter(([property, value]) => property === 'z-index' && !/^(?:auto|0)$/.test(value)).map(([, value]) => value));
  const below = isInCode || [...levels].some((value) => !/^\d+$/.test(value));
  return {
    notes,
    variables: new Map([...definitions].map(([name, [first]]) => [name, first!])),
    mixes,
    paints: paintsOf(definitions),
    scale,
    marks: { most: marksIn(files), before: 0 },
    rings: files.some((css) => css.includes('outline-offset')),
    fonts: new Set(fonts),
    axes,
    weights: variablesWithin(weights, definitions),
    sums,
    stepSums,
    summed,
    gradients,
    measures,
    images: { count: 0 },
    shapes,
    drawnAnimations: new Set(animations.filter((one) => stepsOf(one).some(({ block }) => (
      block.children.some((node) => node.type === 'Declaration' && isForDrawing(node.property))
    ))).map(({ prelude }) => generate(prelude!))),
    asked: variablesWithin([...asked, ...bySums], definitions),
    grids,
    placesOwn,
    easesApart: files.some((css) => /\b(?:transition|animation)-timing-function\b/.test(css.replace(/@[\w-]*keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ''))),
    placesMasksApart: rules.some(({ block }) => {
      const names = new Set(block.children.toArray().flatMap((node) => (node.type === 'Declaration' ? [node.property] : [])));
      return names.has('mask-position') && !names.has('mask-size');
    }),
    pagesCover: files.some((css) => HAS_COVER.test(css)),
    stays: files.some((css) => /\bposition\s*:\s*(?:fixed|(?:-webkit-)?sticky)\b/.test(css)),
    takesOut: /\babsolute\b/.test(code) || files.some((css) => /\bposition\s*:\s*absolute\b/.test(css)),
    hasRooms,
    hasFullCorners: /\bborder-radius\b|\bborderRadius\b/.test(code) || said.some(([property, value]) => property === 'border-radius' && mayBeFull(value)),
    snaps,
    piles: below || levels.size > 1,
    below,
    hasTables: HAS_TABLE.test(code),
  };
}
