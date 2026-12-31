/**
 * Gives an `<svg>` its drawing again, with the next flush: once its shapes are all there, and whenever one of them
 * changes, or what the styles say of it, such as the CSS `color` that `currentColor` stands for.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { ancestorsOf } from '../../lynx/tree/ancestors';
import { beforeFlush } from '../../lynx/tree/flush';
import type { NativeNode } from '../../lynx/tree/native-tree';
import type { AnimateOptions, Frames, PlayedAnimation } from '../../lynx/tree/animate';
import { colorOf, hintsAt, pageColor } from '../../lynx/styles/style-notes';
import { DRAWING_TAG } from '../../src/shared/html-tags';
import { drawingOf, withoutSize, type DrawnNode } from './drawing';
import { ShownDrawing } from './shown-drawing';

/** What the styles of a page make of its drawings. */
interface DrawingStyles {
  /** A drawing with what they say of each part of it as attributes. */
  drawing(svg: NativeNode): DrawnNode;
  /** The same drawing as it is at the next moment, while something in it moves. */
  next(svg: NativeNode): DrawnNode | undefined;
  isMoving(svg: NativeNode): boolean;
  /** The same for one that is given as a text. */
  text(text: string, svg: NativeNode): string;
  /** The same for one that is a file, with the styles that this has itself. */
  file(text: string): string;
  /** The whole text, with what Lynx's drawing library leaves out or sees otherwise. */
  finished(text: string): string;
  /** The `color` that they give an `<svg>` itself. */
  color(svg: NativeNode): string | undefined;
}

/** Lynx calls back at its next frame, as a browser does. */
declare function requestAnimationFrame(callback: (time: number) => void): number;

let styles: DrawingStyles | undefined;

/** The page has drawings: `drawing-styles.ts` says so as it loads. */
export function styleDrawingsBy(given: DrawingStyles): void {
  styles = given;
}

/** `shape.animate(…)`, which `shape-motion.ts` has. */
type AnimateShape = (shape: NativeNode, frames: Frames, options?: number | AnimateOptions) => PlayedAnimation;

export let animateShape: AnimateShape | undefined;

export function animateShapesBy(given: AnimateShape): void {
  animateShape = given;
}

/**
 * Writes the text of `drawing` so that a desktop's Lynx shows something in it that it does not know, words or pictures. What
 * it has to wait for goes to `after`, which has the drawing drawn again then.
 */
export type Rewrite = (text: string, drawing: NativeNode, after: (pending: Promise<unknown>) => void) => string;

/** By a name, which the build finds in an app's code (`usedAs`). */
const rewrites = new Map<string, Rewrite>();

export function rewriteDrawingsBy(name: string, rewrite: Rewrite): void {
  rewrites.set(name, rewrite);
}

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
  // A new one is drawn as it is dressed.
  if (drawing?.localName !== DRAWING_TAG || drawing.bare !== 0 || changed.has(drawing)) {
    return;
  }

  changed.add(drawing);
  beforeFlush(() => {
    changed.delete(drawing);
    drawNew(drawing);
  });
}

/** Draw a drawing whose place is known, and all that is in it: a new one, as it is dressed (`NativeNode.endDressing`). */
export function drawNew(drawing: NativeNode): void {
  if (!isDestroyed()) {
    sizeDrawing(drawing);
    show(drawing, textOf(drawing));
  }
}

function show(drawing: NativeNode, text: string): void {
  shownIn(drawing.element!).show(finished(withCurrentColor(text, drawing), drawing, () => redraw(drawing)));
  if (styles?.isMoving(drawing) === true) {
    showNext(drawing);
  }
}

/** The text of a drawing as Lynx draws it like a browser. `again` runs once something is here that it waited for. */
function finished(text: string, drawing: NativeNode, again: () => void): string {
  let whole = withFirstFill(text);
  whole = styles?.finished(whole) ?? whole;
  for (const rewrite of rewrites.values()) {
    whole = rewrite(whole, drawing, (pending) => void pending.then(again));
  }
  return whole;
}

/**
 * The text of the file that `image` shows, an `<img src="chart.svg">`, for Lynx to draw. `again` runs when it is to be asked for
 * once more, as something in it was not here yet.
 */
export function drawingOfFile(text: string, image: NativeNode, again: () => void): string {
  return finished(styles?.file(text) ?? text, image, again);
}

/** The text of a drawing that stands in another one as a picture, with its styles. */
export function styledFile(text: string): string {
  return styles?.file(text) ?? text;
}

/** The drawings that are drawn again with the next frame, as something in them moves. */
const awaited = new Set<NativeNode>();

/** What stopped moving as it left the page: such drawings, and all that they stand in. */
const resting = new WeakSet<NativeNode>();

/** `node` has come in somewhere. If something in it moved as it left the page, that goes on. */
export function moveAgain(node: NativeNode): void {
  if (resting.delete(node)) {
    redrawWithin(node);
  }
}

function showNext(drawing: NativeNode): void {
  if (awaited.has(drawing)) {
    return;
  }
  awaited.add(drawing);
  requestAnimationFrame(() => {
    awaited.delete(drawing);
    if (isDestroyed() || changed.has(drawing)) {
      return;
    }
    if (!drawing.isConnected) {
      ancestorsOf(drawing).forEach((around) => resting.add(around));
      return;
    }
    beforeFlush(() => {
      const next = changed.has(drawing) || isDestroyed() ? undefined : styles?.next(drawing);
      if (next !== undefined) {
        show(drawing, drawingOf(next));
      }
    });
  });
}

/** See whether anything says how wide or how high a drawing is, now that it is in its place. */
function sizeDrawing(drawing: NativeNode): void {
  let hasSize = drawing.hasAttribute('width') || drawing.hasAttribute('height');
  if (!hasSize) {
    const { wide, tall } = hintsAt(drawing);
    hasSize = wide === true || tall === true || /(?:^|;)\s*(?:width|height)\s*:/.test(drawing.getAttribute('style') ?? '');
  }
  if (withoutSize.has(drawing) === hasSize) {
    withoutSize[hasSize ? 'delete' : 'add'](drawing);
    drawing.showStyle();
  }
}

function textOf(drawing: NativeNode): string {
  const text = texts.get(drawing);
  if (text !== undefined) {
    return styles?.text(text, drawing) ?? text;
  }
  return drawingOf(styles?.drawing(drawing) ?? drawing);
}

/** The text of a drawing, which is black where it names no `fill`. Lynx's desktop paints nothing there. */
function withFirstFill(text: string): string {
  return /^\s*<svg\b[^>]*\sfill\s*=/.test(text) ? text : text.replace(/^(\s*<svg)\b/, '$1 fill="black"');
}

/** The color of what `node` holds is another now, or the page's theme: draw every drawing in it again. */
export function redrawWithin(node: NativeNode): void {
  if (node.bare !== 0) {
    // Nothing in it is drawn yet.
    return;
  }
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

/** The elements whose `style` changed the look of the drawings in them, until the next flush. */
const recolored = new Set<NativeNode>();

/** The `style` of `node` is another than it was `before`. It may set a color, or a variable that one is made of, or may have done so. */
export function recolorWithin(node: NativeNode, before: string): void {
  if (!recolored.has(node) && COLORS_DRAWINGS.test(`${before};${node.getAttribute('style') ?? ''}`)) {
    recolored.add(node);
    beforeFlush(() => {
      recolored.delete(node);
      redrawWithin(node);
    });
  }
}

const COLORS_DRAWINGS = /--|(?:^|;)\s*(?:color|fill|stroke)\b/;

/** The text of a drawing with the color that `currentColor` is in it, when one is known. */
function withCurrentColor(text: string, drawing: NativeNode): string {
  if (!/currentcolor/i.test(text)) {
    return text;
  }
  const color = inheritedColor(drawing);
  return color === undefined ? text : text.replace(/currentColor/gi, color);
}

/** The CSS `color` of `node`, or of the nearest element around it that has one. */
export function inheritedColor(node: NativeNode): string | undefined {
  const ownStyle = node.attributes.get('style');
  if (ownStyle !== undefined && /color/i.test(ownStyle)) {
    const own = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(ownStyle)?.[1]!.trim();
    if (own !== undefined && own !== '' && !/^inherit$|^currentcolor$/i.test(own) && !own.includes('var(')) {
      return own;
    }
  }
  const color = (node.localName === DRAWING_TAG ? styles?.color(node) : undefined) ?? (node.allClasses === '' ? undefined : colorOf(node));
  if (color !== undefined) {
    return color;
  }
  return node.parentNode !== null ? inheritedColor(node.parentNode) : pageColor();
}
