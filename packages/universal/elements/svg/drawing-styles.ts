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
 * Only the pages of apps with a drawing have this file (`src/build/native-build.ts`). It says so to `redraw.ts` as it loads.
 */
import type { DrawnNote } from '../../src/css/css-notes';
import { colorFrom, colorText, mixed } from '../../src/shared/colors';
import { isForDrawing, isForShapesToo, PASSED_ON } from '../../src/shared/drawings';
import { tagClass } from '../../src/shared/html-tags';
import { HTML_CLASS, SCOPE_CLASS_PREFIX } from '../../src/shared/lynx-names';
import { hasSum, withSumsWorkedOut } from '../../src/shared/sums';
import { placeClassesOf } from '../../lynx/layout/flow';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { attributeFits, countsAt, drawnRules, RulesByClass, selectedAttributes, selectedPlaces, valueAt, withStates, type PlacedNode } from '../../lynx/styles/style-notes';
import type { DrawnNode } from './drawing';
import { drawingSize, matrixOf } from './placing';
import { inheritedColor, styleDrawingsBy } from './redraw';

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

// ---- The drawing ---------------------------------------------------------------------------------

/** A node of a drawing as rules find it, with the classes that an element of the page would have. */
function placeOf(node: NativeNode, parent: PlacedNode | null, own: string): PlacedNode {
  const classes = withStates(`${HTML_CLASS} ${own}`.trim());
  return { allClasses: classes, shownClasses: classes, parentNode: parent, ownVariable: (name) => node.ownVariable(name) };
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
}

/** Undefined for what a shape takes from around it. */
type WorkedOut = ReadonlyMap<string, string | undefined>;

/** The drawing with all that its styles say written as attributes. */
function styledDrawing(svg: NativeNode): DrawnNode {
  const place = placeOf(svg, svg.parentNode, svg.shownClasses);
  const attributes = new Map(svg.attributes);
  attributesOfRoot(svg, place).forEach((value, name) => (value === undefined ? attributes.delete(name) : attributes.set(name, value)));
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
  };
  sayForLynx(attributes, around.color);
  return { localName: svg.localName, nodeName: svg.nodeName, data: '', attributes, childNodes: styledShapes(svg, around) };
}

/** What the styles say of the `<svg>` itself, and of the elements that it stands in, as far as a drawing takes that from them. */
function attributesOfRoot(svg: NativeNode, place: PlacedNode): ReadonlyMap<string, string | undefined> {
  const found = new Map<string, string | undefined>();
  const take = (node: NativeNode, at: PlacedNode) => {
    (node === svg ? withAttributes(saidOf(node, at), svg.attributes) : saidOf(node, at)).forEach((value, name) => {
      if (PASSED_ON.has(name) && found.get(name) === undefined && (node === svg || found.has(name) || !svg.attributes.has(name))) {
        found.set(name, workedOut(value, at));
      }
    });
  };
  take(svg, place);
  for (let around = svg.parentNode; around !== null; around = around.parentNode) {
    take(around, around);
  }
  return found;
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

  const childNodes = shape.childNodes.length === 0 ? NO_SHAPES : styledShapes(shape, { place, isHidden, color, size: around.size, known: new Map() });
  const node: DrawnNode = { localName: shape.localName, nodeName: shape.nodeName, data: '', attributes, childNodes };
  if (isPlaced) {
    placeShape(node, attributes, around.size);
  }
  sayForLynx(attributes, color);
  return node;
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
  const said = attributesOfRoot(svg, place);
  if (said.size > 0) {
    styled = styled.replace(/^\s*<svg\b([^>]*)>/, (_whole, own: string) => {
      const left = own.replace(/\s([\w:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/g, (attribute: string, name: string) => (said.has(name) ? '' : attribute));
      return `<svg${left}${[...said].map(([name, value]) => (value === undefined ? '' : ` ${name}="${value}"`)).join('')}>`;
    });
  }
  let color: string | undefined;
  return styled.replace(/\b(fill|stroke|stop-color|flood-color)=(["'])((?!none\2|url\(|#[\da-f]{3,8}\2)[^"']+)\2/gi, (_whole, name: string, _mark, value: string) => (
    `${name}="${paintFor(value, () => (color ??= inheritedColor(svg)))}"`
  ));
}

/** The `color` that a rule gives an `<svg>` by its tag, `.icon svg { color: teal }`, or its own attribute. */
function ownColor(svg: NativeNode): string | undefined {
  const place = placeOf(svg, svg.parentNode, svg.shownClasses);
  const said = saidOf(svg, place).get('color') ?? svg.attributes.get('color');
  return said === undefined || /^currentcolor$/i.test(said) ? undefined : workedOut(said, place);
}

styleDrawingsBy({ drawing: styledDrawing, text: styledText, color: ownColor });
