/**
 * Gives an `<svg>` its drawing again, with the next flush: once its shapes are all there, and whenever one of them
 * changes, or the CSS `color` that `currentColor` stands for.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { beforeFlush } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { colorOf, pageColor } from '../../lynx/styles/style-notes';
import { DRAWING_TAG, drawingOf } from './drawing';
import { ShownDrawing } from './shown-drawing';

/** The drawings whose text Lynx gets with the next flush. */
const changed = new Set<NativeNode>();

/** The drawings that were given as text, with that text (`innerHTML`). */
const texts = new WeakMap<NativeNode, string>();

/** What each `<svg>` of Lynx shows. */
const shown = new WeakMap<ElementRef, ShownDrawing>();

function shownIn(element: ElementRef): ShownDrawing {
  let drawing = shown.get(element);
  if (drawing === undefined) {
    drawing = new ShownDrawing(element);
    shown.set(element, drawing);
  }
  return drawing;
}

/** Have `drawing` be this text, and not the shapes in it. */
export function drawText(drawing: NativeNode, text: string): void {
  texts.set(drawing, text);
}

/** The drawing that `node` is, or is part of, has changed. */
export function redraw(node: NativeNode): void {
  const drawing = ancestorsOf(node).find(({ kind }) => kind !== undefined);
  if (drawing?.localName !== DRAWING_TAG || changed.has(drawing)) {
    return;
  }

  changed.add(drawing);
  beforeFlush(() => {
    changed.delete(drawing);
    if (!isDestroyed()) {
      shownIn(drawing.element!).show(withFirstFill(withCurrentColor(texts.get(drawing) ?? drawingOf(drawing), drawing)));
    }
  });
}

/** The text of a drawing, which is black where it names no `fill`. Lynx's desktop paints nothing there. */
function withFirstFill(text: string): string {
  return /^\s*<svg\b[^>]*\sfill\s*=/.test(text) ? text : text.replace(/^(\s*<svg)\b/, '$1 fill="black"');
}

/** The color of what `node` holds is another now, or the page's theme: draw every drawing in it again. */
export function redrawWithin(node: NativeNode): void {
  if (node.localName === DRAWING_TAG) {
    redraw(node);
    return;
  }
  for (const child of node.childNodes) {
    if (child.childNodes.length > 0 || child.localName === DRAWING_TAG) {
      redrawWithin(child);
    }
  }
}

/** The elements whose `style` changed the color of the drawings in them, until the next flush. */
const recolored = new Set<NativeNode>();

/** The `style` of `node` is another. It may set a color, or a variable that one is made of. */
export function recolorWithin(node: NativeNode): void {
  if (!recolored.has(node) && /--|(?:^|;)\s*color\s*:/.test(node.getAttribute('style') ?? '')) {
    recolored.add(node);
    beforeFlush(() => {
      recolored.delete(node);
      redrawWithin(node);
    });
  }
}

/** The text of a drawing with the color that `currentColor` is in it, when one is known. */
function withCurrentColor(text: string, drawing: NativeNode): string {
  if (!/currentcolor/i.test(text)) {
    return text;
  }
  const color = inheritedColor(drawing);
  return color === undefined ? text : text.replace(/currentColor/gi, color);
}

/** The CSS `color` of `node`, or of the nearest element around it that has one. */
function inheritedColor(node: NativeNode): string | undefined {
  for (const current of ancestorsOf(node)) {
    const own = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(current.getAttribute('style') ?? '')?.[1]!.trim();
    if (own !== undefined && own !== '' && !/^inherit$|^currentcolor$/i.test(own) && !own.includes('var(')) {
      return own;
    }
    const color = current.allClasses === '' ? undefined : colorOf(current);
    if (color !== undefined) {
      return color;
    }
  }
  return pageColor();
}
