/**
 * `<svg>`: a drawing, written as on the web.
 *
 *     <svg viewBox="0 0 24 24" class="icon" fill="none" stroke="currentColor">
 *       <path d="M5 12h14" />
 *     </svg>
 *
 * Lynx draws one with a single element, which takes the whole drawing as a text (`content`), and
 * nothing in it is an element of its own. So the shapes inside an `<svg>` are nodes of the native
 * tree only, and the `<svg>` is given their text: once they are all there, and again with the flush
 * after any of them changes (`redraw.ts`). It is pressed as a whole: a shape takes no events.
 *
 * https://lynxjs.org/api/elements/built-in/svg
 */
import { attributeSize } from '../../lynx/styles/attribute-size';
import { SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import { DRAWING_TAG } from '../../src/shared/html-tags';
import { clippedBy, hasMask, maskByOpacity, maskedBy, maskOverMasks, type Area } from './limits';

/** The drawings that nothing gives a size. They are as wide as what they stand in, and as high as their `viewBox` makes that. */
export const withoutSize = new WeakSet<object>();

export const drawing: NativeKind = {
  create(pageId) {
    return __CreateElement(DRAWING_TAG, pageId);
  },
  events: SHOWN_EVENTS,
  attributeStyle: (attribute, node) => (withoutSize.has(node) ? '--auwla-own-width: 100%; ' : attributeSize(attribute)) + shapeStyle(attribute('viewBox')),
};

/** The shape that a `viewBox` gives a drawing of which only the width or only the height is said, as the variable of a first rule too. */
function shapeStyle(viewBox: string | null): string {
  const [, , width = 0, height = 0] = viewBox?.trim().split(/[\s,]+/).map(Number) ?? [];
  return width > 0 && height > 0 ? `--auwla-own-ratio: ${Math.round(width / height * 1e4) / 1e4}; ` : '';
}

/** The part of a `NativeNode` a drawing is written from. */
export interface DrawnNode {
  readonly localName: string;
  readonly nodeName: string;
  readonly data: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly childNodes: readonly DrawnNode[];
}

/**
 * What an `<svg>`'s own attributes mean for the element, and not for the drawing in it: its classes
 * and size, which the page lays out, and what a screen reader says.
 */
const ELEMENTS_OWN = /^(?:class|style|id|role|width|height|xmlns|disabled|aria-.*)$/;

/** What only the page's CSS reads on a shape: a `<style>`'s marks, which select nothing in a drawing. */
const MARKS = /^(?:class|data-.*)$/;

/** The text of the drawing in `svg`. It fills the element's box, by the rules of its `viewBox`. */
export function drawingOf(svg: DrawnNode): string {
  const attributes = [...svg.attributes].filter(([name]) => !ELEMENTS_OWN.test(name) && !MARKS.test(name));
  const masks: Masks = { all: masksIn(svg), over: new Set() };
  let inside = svg.childNodes.map((node) => shapeOf(node, masks)).join('');
  for (const id of masks.over) {
    inside += maskOver(id, masks, svg);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg"${written(attributes)}>${inside}</svg>`;
}

/** The masks of a drawing by their names, and which of them are needed in the form that `maskOver` gives them. */
interface Masks {
  readonly all: ReadonlyMap<string, DrawnNode>;
  readonly over: Set<string>;
}

function masksIn(node: DrawnNode, masks = new Map<string, DrawnNode>()): Map<string, DrawnNode> {
  if (node.localName === 'mask') {
    masks.set(node.attributes.get('id') ?? '', node);
  }
  node.childNodes.forEach((child) => masksIn(child, masks));
  return masks;
}

/** What the name of a mask ends with in that form. */
const OVER = '-over';

/** A mask once more, with its shapes white: as it has to be over something that has one itself, or if it goes by opacity. */
function maskOver(id: string, masks: Masks, svg: DrawnNode): string {
  const mask = masks.all.get(id)!;
  const attributes = [...mask.attributes].filter(([name]) => name !== 'id' && name !== 'mask-type' && !MARKS.test(name));
  const shapes = mask.childNodes.map((child) => shapeOf(child, masks)).join('');
  const [name, area] = [escaped(id + OVER), areaOf(svg)];
  const whitened = goesByOpacity(mask)
    ? maskByOpacity(name, shapes, area, mask.attributes.get('fill') ?? svg.attributes.get('fill'))
    : maskOverMasks(name, shapes, area);
  return elementText('mask', [['id', id + OVER], ...attributes], whitened);
}

/** Where a drawing has anything, with as much again around it, as its shapes may be moved. */
function areaOf({ attributes }: DrawnNode): Area {
  const [x = 0, y = 0, width = 300, height = 150] = attributes.get('viewBox')?.trim().split(/[\s,]+/).map(Number)
    ?? [0, 0, Number.parseFloat(attributes.get('width') ?? '') || 300, Number.parseFloat(attributes.get('height') ?? '') || 150];
  return [x - width, y - height, width * 3, height * 3];
}

/** What is painted itself, and so may be put in a group. */
const PAINTED = new Set(['g', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image', 'text']);

/** Where an element is, which its clip and its mask go by, and its name, by which a `<use>` shows it with them. */
const PLACE = new Set(['id', 'transform', 'transform-origin', 'transform-box']);

/** The text of one shape and all it holds, or of the words in a `<text>`. `isClip` says that it is in a `<clipPath>`. */
function shapeOf(node: DrawnNode, masks: Masks, isClip = false): string {
  if (node.nodeName === '#text') {
    return escaped(node.data);
  }
  if (node.localName === '') {
    // A comment, which the runtime marks a place with.
    return '';
  }

  const attributes = [...node.attributes].filter(([name]) => !MARKS.test(name));
  const inside = node.childNodes.map((child) => shapeOf(child, masks, isClip || node.localName === 'clipPath')).join('');
  const clip = limitOf(node, 'clip-path');
  const mask = NAMED.exec(limitOf(node, 'mask') ?? '')?.[1];
  // A `<clipPath>` holds shapes only, and no groups.
  if (isClip || !PAINTED.has(node.localName) || (clip === undefined && mask === undefined)) {
    return elementText(node.localName, attributes, inside);
  }

  // Lynx applies both in another place than the element's own, and more than once (`limits.ts`).
  const own = attributes.filter(([name]) => name !== 'clip-path' && name !== 'mask');
  let limited = elementText(node.localName, own.filter(([name]) => !PLACE.has(name)), inside);
  if (clip !== undefined) {
    limited = clippedBy(escaped(clip), limited);
  }
  if (mask !== undefined) {
    const shapes = masks.all.get(mask);
    const isOver = shapes !== undefined && (goesByOpacity(shapes) || hasMask(limited));
    if (isOver) {
      masks.over.add(mask);
    }
    limited = maskedBy(escaped(isOver ? mask + OVER : mask), limited, isOver);
  }
  return elementText('g', own.filter(([name]) => PLACE.has(name)), limited);
}

/** The name in `url(#name)`. */
const NAMED = /^url\(\s*["']?#([^"')]+)["']?\s*\)/;

/** Whether a `<mask>` lets through as much as its shapes are opaque, whatever their color. */
function goesByOpacity({ attributes }: DrawnNode): boolean {
  return attributes.get('mask-type') === 'alpha' || /mask-type\s*:\s*alpha/.test(attributes.get('style') ?? '');
}

/** The clip or the mask that an element has. */
function limitOf({ attributes }: DrawnNode, name: string): string | undefined {
  const value = attributes.get(name)?.trim();
  return value === undefined || value === '' || value === 'none' ? undefined : value;
}

function elementText(name: string, attributes: readonly (readonly [string, string])[], inside: string): string {
  const open = `<${name}${written(attributes)}`;
  return inside === '' ? `${open}/>` : `${open}>${inside}</${name}>`;
}

function written(attributes: readonly (readonly [string, string])[]): string {
  return attributes.map(([name, value]) => ` ${name}="${escaped(value)}"`).join('');
}

/** `text` as XML holds it. */
function escaped(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}

