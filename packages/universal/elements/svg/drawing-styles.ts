/**
 * The styles of a drawing: `.icon { stroke: teal }`, `rect.high { fill: tomato }`, and `style={{ fill: color }}`.
 *
 * Lynx draws an `<svg>` from a text, and no rule reaches what is in it. So the build notes the rules
 * (`src/css/css-drawings.ts`), and this works out what they say of each shape, as a browser does: by the weight of the
 * rules, over the shape's attributes, and under its own `style`. What comes of it is written into the text as attributes,
 * which Lynx hands on from a group to what is in it. What the drawing takes from the elements around it is put on the
 * `<svg>`. The nodes stay as they are: `styledDrawing` gives a copy for `drawing.ts` to write.
 *
 * It also says each value in words that Lynx's drawing library knows. That takes a color as `#0af` or `rgba(0, 170, 255, 0.5)`,
 * and paints any other grey, `hsl(…)` too. It passes over a `30%`, and over dashes in `px` or without a pair, and knows no `inherit`,
 * no `display` and no `visibility`.
 *
 * What moves a shape, a `transition` or an `animation`, is in a file of its own (`shape-motion.ts`).
 *
 * Only the pages of apps with a drawing have this file (`src/build/native-build.ts`). It says so to `redraw.ts` as it loads.
 */
import type { DrawnNote } from '../../src/css/css-notes';
import { colorFrom, colorText, mixed } from '../../src/shared/colors';
import { isForDrawing, isForShapesToo, isForWords, isTiming, PASSED_ON } from '../../src/shared/drawings';
import { tagClass } from '../../src/shared/html-tags';
import { HTML_CLASS, SCOPE_CLASS_PREFIX } from '../../src/shared/lynx-names';
import { hasSum, withSumsWorkedOut } from '../../src/shared/sums';
import { placeClassesOf } from '../../lynx/layout/flow';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { attributeFits, countsAt, drawnRules, RulesByClass, selectedAttributes, selectedPlaces, valueAt, withStates, wordsOfPage, type PlacedNode } from '../../lynx/styles/style-notes';
import type { DrawnNode } from './drawing';
import { withOwnStyles } from './file-styles';
import { withHandedOn } from './handed-on';
import { measuredPath } from './measured';
import { withOutlines } from './outlines';
import { drawingSize, matrixOf } from './placing';
import { inheritedColor, styleDrawingsBy } from './redraw';
import { attributesIn } from './written-tags';

const SCOPE_ATTRIBUTE = 'data-aw-s-';

/** What the styles say, by the name of each property. */
type Said = Map<string, string>;

// ---- What the rules say --------------------------------------------------------------------------

let notes: readonly DrawnNote[] = [];
let rules = new RulesByClass<DrawnNote>(notes);
/** The rules for each set of classes, those that weigh more behind the others. */
let known = new Map<string, readonly DrawnNote[]>();

function rulesFor(classes: string): readonly DrawnNote[] {
  if (notes !== drawnRules()) {
    notes = drawnRules();
    rules = new RulesByClass(notes);
    known = new Map();
  }
  if (rules.isEmpty || classes === '') {
    return [];
  }
  let found = known.get(classes);
  if (found === undefined) {
    found = rules.for(new Set(classes.split(/\s+/))).sort((one, other) => one.weight - other.weight);
    known.set(classes, found);
  }
  return found;
}

/** What the rules and its own `style` say of a node that stands at `place`: the one that counts, for each property. */
function saidOf(node: NativeNode, place: PlacedNode): Said {
  const said: Said = new Map();
  const counting = rulesFor(place.shownClasses).filter((rule) => countsAt(rule, place));
  const take = (isImportant: boolean) => counting.forEach((rule) => {
    if ((rule.important === true) === isImportant) {
      Object.entries(rule.said).forEach(([name, value]) => said.set(name, value));
    }
  });
  take(false);
  for (const [, name, value] of (node.getAttribute('style') ?? '').matchAll(/(?:^|;)\s*([a-z][\w-]*)\s*:\s*([^;]+)/gi)) {
    if (isForDrawing(name!) || isForShapesToo(name!)) {
      said.set(name!, value!.replace(/!\s*important\s*$/i, '').trim());
    }
  }
  take(true);
  return said;
}

/** What leaves a property to what is around the element. */
const PASSES_ON = /^(?:inherit|unset|revert(?:-layer)?)$/i;

/** Whether an attribute says something that no drawing library knows: a variable, or to take what is around it. */
function needsWork(value: string): boolean {
  return value.includes('var(') || PASSES_ON.test(value);
}

/** A value with its variables and its sums worked out. Undefined where the element takes what is around it. */
function workedOut(value: string, place: PlacedNode): string | undefined {
  const known = value.includes('var(') ? valueAt(value, place)?.trim() : value;
  return known === undefined || known === '' || PASSES_ON.test(known) ? undefined : hasSum(known) ? withSumsWorkedOut(known) : known;
}

// ---- What moves ----------------------------------------------------------------------------------

/** What a shape has at one moment, as it is about to be written. */
export interface AtRest {
  /** What it has once nothing moves. */
  readonly values: ReadonlyMap<string, string>;
  /** What its styles say of it, with its `transition` and its `animation`. */
  readonly said: WorkedOut;
  /** The same of the elements around it that have a `transition`, the nearest first. */
  readonly near: readonly WorkedOut[];
  /** Whether it is the `<svg>` itself, which Lynx moves, but for what it gives the shapes in it. */
  readonly isRoot: boolean;
  /** What it takes from around it where it says nothing. */
  readonly inherited: (name: string) => string | undefined;
  readonly color: () => string | undefined;
  readonly workOut: (value: string) => string | undefined;
}

/** Puts what moves into the values of a shape as they are now, and gives whether it goes on. */
export type Mover = (values: Map<string, string>) => boolean;

export type Follow = (shape: NativeNode, rest: AtRest) => Mover | undefined;

/** Undefined in an app that moves no shape. */
let follow: Follow | undefined;

export function moveShapesBy(given: Follow): void {
  follow = given;
}

/** A drawing of which something moves, and how to write that anew. */
interface Moving {
  readonly drawing: DrawnNode;
  readonly shapes: (() => boolean)[];
}

const moving = new WeakMap<NativeNode, Moving>();

/** What moves in the drawing that is being written. */
let movers: (() => boolean)[] = [];

/**
 * Write what a shape has into `attributes`, by `finish` in Lynx's words. Of one that moves this is done again for each
 * frame, from what it has at rest.
 */
function write(shape: NativeNode, attributes: Map<string, string>, rest: Omit<AtRest, 'values'>, finish: (hasMoved: boolean) => void): void {
  const mover = follow?.(shape, { ...rest, values: attributes });
  if (mover === undefined) {
    finish(false);
    return;
  }
  const values = new Map(attributes);
  const again = () => {
    attributes.clear();
    values.forEach((value, name) => attributes.set(name, value));
    const goesOn = mover(attributes);
    finish(attributes.get('transform') !== values.get('transform'));
    return goesOn;
  };
  if (again()) {
    movers.push(again);
  }
}

/** The drawing at the next moment, where something in it moves. */
function nextOf(svg: NativeNode): DrawnNode | undefined {
  const known = moving.get(svg);
  if (known === undefined) {
    return undefined;
  }
  // What has come to its end is written once more, as it is then.
  const left = known.shapes.filter((again) => again());
  known.shapes.splice(0, known.shapes.length, ...left);
  if (left.length === 0) {
    moving.delete(svg);
  }
  return known.drawing;
}

// ---- The drawing ---------------------------------------------------------------------------------

/** A node of a drawing as rules find it, with the classes that an element of the page would have. */
function placeOf(node: NativeNode, parent: PlacedNode | null, own: string): PlacedNode {
  const classes = withStates(`${HTML_CLASS} ${own}`.trim());
  return { allClasses: classes, shownClasses: classes, parentNode: parent, ownVariables: () => node.ownVariables() };
}

function classesOfShape(shape: NativeNode, index: number, beside: readonly NativeNode[]): string {
  let classes = tagClass(shape.localName);
  const add = (more: string) => {
    classes = more === '' ? classes : `${classes} ${more}`;
  };
  for (const [name, value] of shape.attributes) {
    if (name === 'class') {
      add(/\s/.test(value) ? value.trim().replace(/\s+/g, ' ') : value);
    } else if (name.startsWith(SCOPE_ATTRIBUTE)) {
      add(SCOPE_CLASS_PREFIX + name.slice(SCOPE_ATTRIBUTE.length));
    }
  }
  for (const asked of selectedAttributes()) {
    if (shape.attributes.has(asked.name) && attributeFits(asked, shape.getAttribute(asked.name))) {
      add(asked.className);
    }
  }
  if (selectedPlaces().length > 0) {
    add(placeClassesOf(index, beside).trim());
  }
  return classes;
}

/** What a shape takes from those around it, beside what Lynx hands on by itself. */
interface Around {
  readonly place: PlacedNode;
  /** The CSS `color`, which `currentColor` stands for, once it is asked for. */
  readonly color: () => string | undefined;
  readonly isHidden: boolean;
  readonly size: readonly [width: number, height: number];
  /**
   * What the rules say of the shapes right in it, by their classes, with the variables and the sums worked out. The bars of a
   * chart are hundreds, of two or three kinds, and those of a kind stand in the same place.
   */
  readonly known: Map<string, WorkedOut>;
  /** What is said of one of those that a drawing hands on, by the nearest around it. */
  readonly given: (name: string) => string | undefined;
  /** What those around it say that have a `transition`, the nearest first. */
  readonly near: readonly WorkedOut[];
}

/** Undefined for what a shape takes from around it. */
type WorkedOut = ReadonlyMap<string, string | undefined>;

/** The drawing with all that its styles say written as attributes. */
function styledDrawing(svg: NativeNode): DrawnNode {
  const place = placeOf(svg, svg.parentNode, svg.shownClasses);
  const attributes = new Map(svg.attributes);
  const { found, near } = attributesOfRoot(svg, place, hasWords(svg));
  found.forEach((value, name) => (value === undefined ? attributes.delete(name) : attributes.set(name, value)));
  let color: string | undefined;
  let isAsked = false;
  const around: Around = {
    place,
    color: () => {
      color = isAsked ? color : inheritedColor(svg);
      isAsked = true;
      return color;
    },
    isHidden: false,
    size: drawingSize(svg),
    known: new Map(),
    given: (name) => (PASSED_ON.has(name) ? attributes.get(name) : undefined),
    near,
  };
  movers = [];
  const timing = follow === undefined ? NOTHING_SAID : timingOf(saidOf(svg, place), place);
  const rest = { said: timing, near, isRoot: true, inherited: () => undefined, color: around.color, workOut: (value: string) => workedOut(value, place) };
  write(svg, attributes, rest, () => sayForLynx(attributes, around.color));
  const drawing: DrawnNode = { localName: svg.localName, nodeName: svg.nodeName, data: '', attributes, childNodes: styledShapes(svg, around) };
  if (movers.length > 0) {
    moving.set(svg, { drawing, shapes: movers });
  } else {
    moving.delete(svg);
  }
  return drawing;
}

const NOTHING_SAID: WorkedOut = new Map();

/** The size of a browser's letters where nothing says one. */
const FIRST_SIZE = 16;

/** What some styles say of how an element moves. */
function timingOf(said: Said, place: PlacedNode): WorkedOut {
  let timing: Map<string, string | undefined> | undefined;
  said.forEach((value, name) => {
    if (isTiming(name)) {
      (timing ??= new Map()).set(name, workedOut(value, place));
    }
  });
  return timing ?? NOTHING_SAID;
}

/** Whether a drawing has words in it, which take their font from what is around it. */
function hasWords(node: NativeNode): boolean {
  return node.childNodes.some((child) => child.localName === 'text' || (child.childNodes.length > 0 && hasWords(child)));
}

/** What the styles say of the `<svg>` itself, and of the elements that it stands in, as far as a drawing takes that from them. */
function attributesOfRoot(svg: NativeNode, place: PlacedNode, isWithWords: boolean): { readonly found: ReadonlyMap<string, string | undefined>; readonly near: readonly WorkedOut[] } {
  const found = new Map<string, string | undefined>();
  const near: WorkedOut[] = [];
  const hasRules = !rules.isEmpty || notes !== drawnRules();
  const take = (node: NativeNode, at: PlacedNode) => {
    if (node !== svg && !hasRules && follow === undefined && !node.attributes.has('style')) {
      return;
    }
    const said = saidOf(node, at);
    const timing = follow === undefined ? NOTHING_SAID : timingOf(said, at);
    if (timing.size > 0) {
      near.push(timing);
    }
    if (node === svg) {
      withAttributes(said, svg.attributes);
    }
    if (said.size === 0) {
      return;
    }
    said.forEach((value, name) => {
      if (isWithWords && name === 'font-size') {
        grow(value, at, node === svg);
      } else if ((PASSED_ON.has(name) || (isWithWords && isForWords(name))) && found.get(name) === undefined && (node === svg || found.has(name) || !svg.attributes.has(name))) {
        found.set(name, workedOut(value, at));
      }
    });
  };
  // How many times as large as the letters around them the words are, until some size says how large those are.
  let times = 1;
  let size: number | undefined;
  const grow = (value: string, at: PlacedNode, isOwn: boolean) => {
    const known = size === undefined && (isOwn || !svg.attributes.has('font-size')) ? workedOut(value, at) : undefined;
    const [, number, unit] = /^([\d.]+)(px|rem|em|%)$/.exec(known ?? '') ?? [];
    if (unit === 'px' || unit === 'rem') {
      size = Number(number) * (unit === 'px' ? 1 : FIRST_SIZE);
    } else if (unit !== undefined) {
      times *= Number(number) / (unit === '%' ? 100 : 1);
    }
  };
  take(svg, place);
  for (let around = svg.parentNode; around !== null; around = around.parentNode) {
    take(around, around);
  }
  if (isWithWords) {
    Object.entries(wordsOfPage()).forEach(([name, value]) => {
      if (name === 'font-size') {
        grow(value, place, false);
      } else if (found.get(name) === undefined && !svg.attributes.has(name)) {
        found.set(name, workedOut(value, place));
      }
    });
    if (size !== undefined || times !== 1) {
      found.set('font-size', `${Math.round((size ?? FIRST_SIZE) * times * 100) / 100}px`);
    }
  }
  return { found, near };
}

/** What the styles say, with the attributes that have to be worked out too. Each is as a rule that weighs less than any other. */
function withAttributes(said: Said, attributes: ReadonlyMap<string, string>): Said {
  attributes.forEach((value, name) => {
    if (!said.has(name) && needsWork(value)) {
      said.set(name, value);
    }
  });
  return said;
}

function styledShapes(parent: NativeNode, around: Around): DrawnNode[] {
  const shapes = parent.childNodes.filter(({ localName }) => localName !== '');
  let index = 0;
  return parent.childNodes.flatMap((node) => {
    const styled = node.localName === '' ? node : styledShape(node, index++, shapes, around);
    return styled === undefined ? [] : [styled];
  });
}

/** What a drawing takes from another part of it, `url(#round)`, and never as a style says it by itself: `circle(50%)`. */
const BY_NAME = /^(?:clip-path|mask|filter)$/;

/** What is painted itself, and so is not there when it is hidden. */
const LEAVES = /^(?:use|path|rect|circle|ellipse|line|polyline|polygon|image|text|tspan)$/;

/** One shape with what its styles say. Undefined where they hide it. */
function styledShape(shape: NativeNode, index: number, beside: readonly NativeNode[], around: Around): DrawnNode | undefined {
  const place = placeOf(shape, around.place, classesOfShape(shape, index, beside));
  const said = saidWorkedOut(shape, place, around.known);
  const attributes = new Map(shape.attributes);
  attributes.delete('style');
  let isPlaced = false;
  const take = (name: string, value: string | undefined) => {
    if (isTiming(name)) {
      return;
    }
    isPlaced ||= name.startsWith('transform');
    if (value === undefined) {
      attributes.delete(name);
    } else if (!BY_NAME.test(name) || /^(?:none$|url\()/.test(value)) {
      attributes.set(name, value);
    }
  };
  shape.attributes.forEach((value, name) => {
    if (needsWork(value) && name !== 'style' && !said.has(name)) {
      take(name, workedOut(value, place));
    }
  });
  said.forEach((value, name) => take(name, value));

  if (attributes.get('display') === 'none') {
    return undefined;
  }
  const visibility = attributes.get('visibility');
  const isHidden = visibility === undefined ? around.isHidden : visibility !== 'visible';
  if (isHidden && LEAVES.test(shape.localName)) {
    return undefined;
  }
  const own = attributes.get('color');
  const color = own === undefined || /^currentcolor$/i.test(own) ? around.color : () => own;
  attributes.delete('display');
  attributes.delete('visibility');
  attributes.delete('color');

  const isMoving = follow !== undefined && [...said.keys()].some(isTiming);
  const near = isMoving ? [said, ...around.near] : around.near;
  const inherited = (name: string) => (PASSED_ON.has(name) ? around.given(name) : undefined);
  const given = (name: string) => attributes.get(name) ?? around.given(name);
  const childNodes = shape.childNodes.length === 0
    ? NO_SHAPES
    : styledShapes(shape, { place, isHidden, color, size: around.size, known: new Map(), given, near });
  const node: DrawnNode = { localName: shape.localName, nodeName: shape.nodeName, data: '', attributes, childNodes };
  write(shape, attributes, { said, near, isRoot: false, inherited, color, workOut: (value) => workedOut(value, place) }, (hasMoved) => {
    if (isPlaced || hasMoved) {
      placeShape(node, attributes, around.size);
    }
    if (attributes.has('pathLength')) {
      measureDashes(node, attributes, around.given);
    }
    sayForLynx(attributes, color);
  });
  return node;
}

/** `pathLength="1"` counts the dashes of a shape in parts of its outline. Lynx counts in the drawing's own size alone. */
function measureDashes(shape: DrawnNode, attributes: Map<string, string>, given: Around['given']): void {
  const said = Number.parseFloat(attributes.get('pathLength')!);
  const length = measuredPath(shape.localName, attributes)?.length;
  attributes.delete('pathLength');
  for (const name of said > 0 && length !== undefined ? ['stroke-dasharray', 'stroke-dashoffset'] : []) {
    const value = attributes.get(name) ?? given(name);
    if (value !== undefined && value !== 'none') {
      attributes.set(name, value.replace(/px/g, '').replace(/[-+]?(?:\d*\.)?\d+/g, (size) => String(Math.round(Number(size) / said * length! * 1e4) / 1e4)));
    }
  }
}

const NO_SHAPES: readonly DrawnNode[] = [];

/** What the styles say of a shape, from `known` if one beside it with the same classes was there before. Its own `style` is its alone. */
function saidWorkedOut(shape: NativeNode, place: PlacedNode, known: Map<string, WorkedOut>): WorkedOut {
  const isAlone = shape.attributes.has('style');
  let said = isAlone ? undefined : known.get(place.shownClasses);
  if (said === undefined) {
    said = new Map([...saidOf(shape, place)].map(([name, value]) => [name, workedOut(value, place)]));
    if (!isAlone) {
      known.set(place.shownClasses, said);
    }
  }
  return said;
}

/** Say where a shape is by one attribute, where its styles say it: Lynx has another way to count from an origin. */
function placeShape(shape: DrawnNode, attributes: Map<string, string>, size: readonly [number, number]): void {
  const [transform, origin, box] = ['transform', 'transform-origin', 'transform-box'].map((name) => attributes.get(name));
  ['transform', 'transform-origin', 'transform-box'].forEach((name) => attributes.delete(name));
  if (transform !== undefined && transform !== 'none') {
    attributes.set('transform', matrixOf(transform, origin ?? '0 0', box, shape, size));
  }
}

// ---- Values in Lynx's words ----------------------------------------------------------------------

const PAINTS: ReadonlySet<string> = new Set(['fill', 'stroke', 'stop-color', 'flood-color']);

/** Say each value as Lynx's drawing library reads it. */
function sayForLynx(attributes: Map<string, string>, color: Around['color']): void {
  attributes.forEach((value, name) => {
    if (PAINTS.has(name)) {
      attributes.set(name, paintFor(value, color));
    } else if (name.endsWith('opacity')) {
      if (value.endsWith('%')) {
        attributes.set(name, String(Number.parseFloat(value) / 100));
      }
    } else if (name === 'stroke-dashoffset') {
      attributes.set(name, value.replace(/px$/, ''));
    } else if (name === 'd' && value.startsWith('path(')) {
      attributes.set(name, value.replace(/^path\(\s*["']|["']\s*\)$/g, ''));
    } else if (name === 'stroke-dasharray' && value !== 'none') {
      const dashes = value.replace(/px\b/g, '').trim().split(/[\s,]+/);
      // A dash and the room behind it come in pairs. As many as are left over are gone through twice, as in a browser.
      attributes.set(name, (dashes.length % 2 === 0 ? dashes : [...dashes, ...dashes]).join(' '));
    }
  });
}

/** A color in the words that it knows. One that is none is left as it is: `none`, or `url(#sky)`. */
function paintFor(paint: string, colorHere: () => string | undefined): string {
  const color = /currentcolor/i.test(paint) ? paint.replace(/currentcolor/gi, colorHere() ?? 'black') : paint;
  if (/^(?:#[\da-f]{3,8}|none|url\(.*)$/i.test(color)) {
    return color;
  }
  let said = knownPaints.get(color);
  if (said === undefined) {
    const known = colorFrom(mixedColor(color));
    said = known === undefined ? color : colorText(known);
    // One that moves through the colors has another one each time.
    if (knownPaints.size >= 200) {
      knownPaints.clear();
    }
    knownPaints.set(color, said);
  }
  return said;
}

/** A paint without a `color-mix()`, for one that reads colors (`shape-motion.ts`). */
export function plainPaint(paint: string): string {
  return mixedColor(paint);
}

/** The colors that were worked out, by the words for each. */
const knownPaints = new Map<string, string>();

/** `color-mix(in srgb, #0af 20%, transparent)` as the color it gives. */
function mixedColor(text: string): string {
  const inside = /^color-mix\(\s*in\s+[^,]+,(.*)\)$/s.exec(text.trim())?.[1];
  if (inside === undefined) {
    return text;
  }
  const parts = [...inside.matchAll(/\s*((?:[^,()]|\([^()]*\))+)/g)].map(([, part]) => {
    const share = /(?:^|[\s)])([\d.]+)%\s*$|^\s*([\d.]+)%\s/.exec(part!);
    return { share: share === null ? undefined : Number(share[1] ?? share[2]) / 100, color: colorFrom(part!.replace(/^\s*[\d.]+%\s|(?<=[\s)])[\d.]+%\s*$/, '').trim()) };
  });
  const [one, other] = parts;
  if (one?.color === undefined || other?.color === undefined) {
    return text;
  }
  const first = one.share ?? 1 - (other.share ?? 0.5);
  const total = first + (other.share ?? 1 - first);
  const [red, green, blue, alpha] = mixed(one.color, other.color, total === 0 ? 0 : 1 - first / total);
  return colorText([Math.round(red), Math.round(green), Math.round(blue), alpha * Math.min(total, 1)]);
}

// ---- A drawing that is a text --------------------------------------------------------------------

/** The text of a drawing that was given as one (`innerHTML`), with what the styles say of the whole of it. */
function styledText(text: string, svg: NativeNode): string {
  const place = placeOf(svg, svg.parentNode, svg.shownClasses);
  let styled = text;
  const { found: said } = attributesOfRoot(svg, place, text.includes('<text'));
  if (said.size > 0) {
    styled = styled.replace(/^\s*<svg\b([^>]*)>/, (_whole, own: string) => {
      const left = own.replace(/\s([\w:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/g, (attribute: string, name: string) => (said.has(name) ? '' : attribute));
      return `<svg${left}${[...said].map(([name, value]) => (value === undefined ? '' : ` ${name}="${value.replaceAll('"', '&quot;')}"`)).join('')}>`;
    });
  }
  let color: string | undefined;
  return styled.replace(/\b(fill|stroke|stop-color|flood-color)=(["'])((?!none\2|url\(|#[\da-f]{3,8}\2)[^"']+)\2/gi, (_whole, name: string, _mark, value: string) => (
    `${name}="${paintFor(value, () => (color ??= inheritedColor(svg)))}"`
  ));
}

/** The drawings that are files, by their texts: a list may show one icon in each of its rows. */
const knownFiles = new Map<string, string>();

/** The text of a drawing that is a picture, `<img src="logo.svg">`, with what its own styles say of each shape in Lynx's words. */
function fileText(text: string): string {
  let styled = knownFiles.get(text);
  if (styled === undefined) {
    const root = /^\s*<svg\b([^>]*)>/.exec(text)?.[1] ?? '';
    const size = drawingSize({ attributes: attributesIn(root) });
    styled = withOwnStyles(text, (name, attributes, color, isPlaced) => {
      if (isPlaced) {
        placeShape({ localName: name, nodeName: name, data: '', attributes, childNodes: NO_SHAPES }, attributes, size);
      }
      sayForLynx(attributes, () => color);
    });
    if (knownFiles.size >= 100) {
      knownFiles.clear();
    }
    knownFiles.set(text, styled);
  }
  return styled;
}

/** The `color` that a rule gives an `<svg>` by its tag, `.icon svg { color: teal }`, or its own attribute. */
function ownColor(svg: NativeNode): string | undefined {
  const place = placeOf(svg, svg.parentNode, svg.shownClasses);
  const said = saidOf(svg, place).get('color') ?? svg.attributes.get('color');
  return said === undefined || /^currentcolor$/i.test(said) ? undefined : workedOut(said, place);
}

/** Pure SVG post-processing (`withHandedOn` + `withOutlines`), cached for repeated icons. */
const finishedSvgCache = new Map<string, string>();
function finishedSvg(text: string): string {
  const cached = finishedSvgCache.get(text);
  if (cached !== undefined) {
    return cached;
  }
  const result = withOutlines(withHandedOn(text));
  if (finishedSvgCache.size >= 256) {
    finishedSvgCache.clear();
  }
  finishedSvgCache.set(text, result);
  return result;
}

styleDrawingsBy({ drawing: styledDrawing, next: nextOf, isMoving: (svg) => moving.has(svg), text: styledText, file: fileText, finished: finishedSvg, color: ownColor });
