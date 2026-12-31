/**
 * Where the `transform` of a style puts a shape, `rotate(-90deg)` about its `transform-origin`, as the one attribute that
 * Lynx's drawings know: a matrix, about the corner of the drawing.
 */
import type { NativeNode } from '../../lynx/tree/native-tree';
import { DRAWING_TAG } from '../../src/shared/html-tags';
import { combined, UNCHANGED, type Matrix } from '../canvas/matrix';
import type { DrawnNode } from './drawing';
import { measuredPath, type Box } from './measured';
import { attributesIn } from './written-tags';

/** The width and the height that a drawing's own coordinates have. */
export function drawingSize({ attributes }: Pick<DrawnNode, 'attributes'>): readonly [width: number, height: number] {
  const [, , width, height] = numbersIn(attributes.get('viewBox') ?? '');
  return [width ?? (Number.parseFloat(attributes.get('width') ?? '') || 300), height ?? (Number.parseFloat(attributes.get('height') ?? '') || 150)];
}

/** The same of a drawing with this text. The `<img>` that shows one from a file has a size of its own, which says nothing of it. */
export function sizeInText(text: string, drawing: NativeNode): readonly [width: number, height: number] {
  return drawingSize(drawing.localName === DRAWING_TAG ? drawing : { attributes: attributesIn(/^\s*<svg\b([^>]*)>/.exec(text)?.[1] ?? '') });
}

/** `transform`, from a style or an attribute, as a matrix about `origin`. `box` is the `transform-box` that its percentages are of. */
export function matrixOf(transform: string, origin: string, box: string | undefined, shape: DrawnNode, size: readonly [number, number]): string {
  const around: Box = (/^(?:fill|content)-box$|^(?:stroke|border)-box$/.test(box ?? '') ? boxOf(shape) : undefined) ?? [0, 0, ...size];
  const [x, y] = pointOf(origin, around);
  let matrix: Matrix = [1, 0, 0, 1, x, y];
  for (const [, name, inside] of transform.matchAll(/([a-zA-Z]+[xXyYzZ]?)\(([^)]*)\)/g)) {
    matrix = combined(matrix, stepOf(name!, inside!.trim().split(/[\s,]+/), around));
  }
  matrix = combined(matrix, [1, 0, 0, 1, -x, -y]);
  return `matrix(${matrix.map((value) => Math.round(value * 1e5) / 1e5).join(' ')})`;
}

/** What one function of a `transform` does. Nothing, for one of the depth, which a drawing has none of. */
function stepOf(name: string, values: readonly string[], [, , width, height]: Box): Matrix {
  const [first = '0', second, third] = values;
  switch (name) {
    case 'translate':
      return [1, 0, 0, 1, lengthOf(first, width), lengthOf(second ?? '0', height)];
    case 'translateX':
      return [1, 0, 0, 1, lengthOf(first, width), 0];
    case 'translateY':
      return [1, 0, 0, 1, 0, lengthOf(first, height)];
    case 'scale':
      return [shareOf(first), 0, 0, shareOf(second ?? first), 0, 0];
    case 'scaleX':
      return [shareOf(first), 0, 0, 1, 0, 0];
    case 'scaleY':
      return [1, 0, 0, shareOf(first), 0, 0];
    case 'rotate':
    case 'rotateZ': {
      const [sine, cosine] = [Math.sin(angleOf(first)), Math.cos(angleOf(first))];
      const turned: Matrix = [cosine, sine, -sine, cosine, 0, 0];
      // As an attribute has it, about a point of its own: `rotate(90 12 12)`.
      const [x, y] = [Number.parseFloat(second ?? '0'), Number.parseFloat(third ?? '0')];
      return second === undefined ? turned : combined(combined([1, 0, 0, 1, x, y], turned), [1, 0, 0, 1, -x, -y]);
    }
    case 'skew':
      return [1, Math.tan(angleOf(second ?? '0')), Math.tan(angleOf(first)), 1, 0, 0];
    case 'skewX':
      return [1, 0, Math.tan(angleOf(first)), 1, 0, 0];
    case 'skewY':
      return [1, Math.tan(angleOf(first)), 0, 1, 0, 0];
    case 'matrix': {
      const numbers = values.map(Number.parseFloat);
      return numbers.length === 6 && numbers.every(Number.isFinite) ? numbers as unknown as Matrix : UNCHANGED;
    }
    default:
      return UNCHANGED;
  }
}

/** `transform-origin: center`, `50% 100%` or `12px 0`. */
function pointOf(origin: string, [x, y, width, height]: Box): readonly [number, number] {
  let [across = '0', down] = origin.trim().split(/\s+/);
  if (/^(?:top|bottom)$/.test(across) || /^(?:left|right)$/.test(down ?? '')) {
    [across, down] = [down ?? 'center', across];
  }
  const at = (said: string, start: number, size: number) => (
    said === 'center' ? start + size / 2 : /^(?:left|top)$/.test(said) ? start : /^(?:right|bottom)$/.test(said) ? start + size : start + lengthOf(said, size)
  );
  return [at(across, x, width), at(down ?? 'center', y, height)];
}

/** A length in the drawing's own coordinates, where a pixel is one. */
function lengthOf(text: string, whole: number): number {
  const value = Number.parseFloat(text) || 0;
  return text.endsWith('%') ? value / 100 * whole : /em$/.test(text) ? value * 16 : value;
}

function shareOf(text: string): number {
  const value = Number.parseFloat(text);
  return Number.isNaN(value) ? 1 : text.endsWith('%') ? value / 100 : value;
}

/** In radians. A bare number is in degrees. */
function angleOf(text: string): number {
  const value = Number.parseFloat(text) || 0;
  return text.endsWith('grad') ? value * Math.PI / 200 : text.endsWith('rad') ? value : text.endsWith('turn') ? value * 2 * Math.PI : value * Math.PI / 180;
}

/** The box around a shape, without its line, or undefined where that takes more than its attributes. */
function boxOf(shape: DrawnNode): Box | undefined {
  const at = (name: string) => Number.parseFloat(shape.attributes.get(name) ?? '') || 0;
  switch (shape.localName) {
    case 'rect':
    case 'image':
    case 'use':
      return [at('x'), at('y'), at('width'), at('height')];
    case 'circle':
      return [at('cx') - at('r'), at('cy') - at('r'), at('r') * 2, at('r') * 2];
    case 'ellipse':
      return [at('cx') - at('rx'), at('cy') - at('ry'), at('rx') * 2, at('ry') * 2];
    case 'line':
      return boxAround([at('x1'), at('y1'), at('x2'), at('y2')]);
    case 'polyline':
    case 'polygon':
      return boxAround(numbersIn(shape.attributes.get('points') ?? ''));
    case 'g': {
      const corners = shape.childNodes.flatMap((child) => {
        const box = child.localName === '' ? undefined : boxOf(child);
        return box === undefined ? [] : [box[0], box[1], box[0] + box[2], box[1] + box[3]];
      });
      return corners.length === 0 ? undefined : boxAround(corners);
    }
    default:
      return measuredPath(shape.localName, shape.attributes)?.box;
  }
}

/** The box around some points: `x, y, x, y, …`. */
function boxAround(points: readonly number[]): Box {
  const across = points.filter((_, index) => index % 2 === 0);
  const down = points.filter((_, index) => index % 2 === 1);
  const [left, top] = [Math.min(...across), Math.min(...down)];
  return [left, top, Math.max(...across) - left, Math.max(...down) - top];
}

function numbersIn(text: string): number[] {
  return (text.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
}
