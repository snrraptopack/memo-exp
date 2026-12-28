/**
 * What the rules of an app say of its drawings: `.icon { stroke: teal }`, `.chart rect.high { fill: tomato }`.
 *
 * To Lynx an `<svg>` is one element with a text to draw. It has no shapes that a rule could select, and no `fill` of its own.
 * So these rules are noted for the page, which writes what they say into the text (`elements/svg/drawing-styles.ts`), and
 * Lynx is not given what only a drawing needs.
 *
 * A rule for `.high` alone may be for a shape or for a box. Its `fill` can only be meant for a drawing, but its `opacity` may
 * be for both. That one is noted where the app's own code has such a shape (`classesOfShapes`).
 */
import type { CssNode, Rule, Selector } from 'css-tree';
import { SHAPE_TAGS, isForDrawing, isForShapesToo } from '../shared/drawings.ts';
import { DRAWING_TAG, tagClass } from '../shared/html-tags.ts';
import type { CssContext } from './css-context.ts';
import type { DrawnNote } from './css-notes.ts';
import { classesAround, classesOfSubject, isForPage, isForPart, isTransientSelector } from './css-selectors.ts';
import { valueOf } from './css-values.ts';
import { cssWeight } from './css-weights.ts';

/** The classes that stand for the tags that only a drawing has. */
const SHAPE_CLASSES: ReadonlySet<string> = new Set([...SHAPE_TAGS].map(tagClass));

/** The tags of shapes that Lynx has an element for by the same name, and so stay as they are in what it is given. */
const SHARED_TAGS = /^(?:text|image)$/;

/** The classes that an app's own code gives to shapes, and those it gives to other elements. */
export interface ShapeClasses {
  readonly hasShapes: boolean;
  readonly ofShapes: ReadonlySet<string>;
  readonly ofOthers: ReadonlySet<string>;
}

/** An element with its attributes, in a template: `["circle", ["class", "dot", "r", "4"]`. */
const IN_TEMPLATE = /\["([a-z][\w-]*)",\s*(?:\[([^\]]*)\])?/gi;

export function classesOfShapes(code: string): ShapeClasses {
  const [ofShapes, ofOthers] = [new Set<string>(), new Set<string>()];
  let hasShapes = false;
  for (const [, tag, attributes = ''] of code.matchAll(IN_TEMPLATE)) {
    const isShape = SHAPE_TAGS.has(tag!);
    hasShapes ||= isShape;
    const own = /(?:^|,)\s*"class",\s*"([^"]*)"/.exec(attributes)?.[1] ?? '';
    own.split(/\s+/).forEach((name) => name !== '' && (isShape ? ofShapes : ofOthers).add(name));
  }
  return { hasShapes, ofShapes, ofOthers };
}

/**
 * Note what a rule says of a drawing, and take from the rule what is only for one. Gives whether nothing of it is left.
 */
export function takeDrawn(rule: Rule, media: string, { notes, scale, shapes }: CssContext): boolean {
  if (rule.prelude.type !== 'SelectorList') {
    return false;
  }
  const { children: selectors } = rule.prelude;
  const { children: declarations } = rule.block;
  const said = declarations.toArray().flatMap((node) => (
    node.type === 'Declaration' && (isForDrawing(node.property) || isForShapesToo(node.property))
      ? [{ name: node.property, value: valueOf(node).trim(), isImportant: Boolean(node.important) }]
      : []
  ));

  selectors.forEach((selector, item) => {
    if (selector.type !== 'Selector') {
      return;
    }
    const drawn = withSharedTags(selector);
    const classes = classesOfSubject(drawn);
    const isShape = classes.some((name) => SHAPE_CLASSES.has(name) || name === tagClass('text') || name === tagClass('image'));
    // One that nothing else has may be given to a shape by a condition: `<path class={isOn ? 'on' : ''} />`.
    const mayBeShape = isShape || classes.some((name) => shapes.ofShapes.has(name))
      || (shapes.hasShapes && !classes.includes(tagClass(DRAWING_TAG)) && !classes.some((name) => shapes.ofOthers.has(name) || isTagOfPage(name)));
    if (classes.length > 0 && !isTransientSelector(selector) && !isForPage(selector) && !isForPart(selector)) {
      const under = classesAround(drawn);
      for (const isImportant of [false, true]) {
        const counted = said.filter((one) => one.isImportant === isImportant && (
          mayBeShape || isForDrawing(one.name) || (one.name === 'color' && classes.includes(tagClass(DRAWING_TAG)))
        ));
        if (counted.length > 0) {
          const note: DrawnNote = {
            classes,
            weight: cssWeight(drawn, scale),
            ...(under.length === 0 ? {} : { under }),
            ...(media === '' ? {} : { media }),
            said: Object.fromEntries(counted.map(({ name, value }) => [name, value])),
            ...(isImportant ? { important: true } : {}),
          };
          (notes.drawn ??= []).push(note);
        }
      }
    }
    if (selector.children.some((part) => part.type === 'ClassSelector' && SHAPE_CLASSES.has(part.name))) {
      selectors.remove(item);
    }
  });

  let hasTaken = false;
  declarations.forEach((node, item) => {
    if (node.type === 'Declaration' && isForDrawing(node.property)) {
      declarations.remove(item);
      hasTaken = true;
    }
  });
  return selectors.isEmpty || (hasTaken && declarations.isEmpty);
}

/** Whether a class stands for a tag of the page, which no shape is. */
function isTagOfPage(name: string): boolean {
  return name.startsWith('aw-') && !name.startsWith('aw-s-') && !/^aw-(?:at|id|not|nth|first|last|only)-/.test(name);
}

/** `selector` with a class for the shapes that Lynx has an element for, as the page finds a rule by its classes. */
function withSharedTags(selector: Selector): Selector {
  const children = selector.children.map((part): CssNode => (
    part.type === 'TypeSelector' && SHARED_TAGS.test(part.name) ? { type: 'ClassSelector', name: tagClass(part.name) } : part
  ));
  return { ...selector, children };
}
