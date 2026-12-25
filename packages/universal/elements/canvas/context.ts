/**
 * `canvas.getContext('2d')`: what an app draws with, as in a browser.
 *
 *     const pen = canvas.getContext('2d');
 *     pen.fillStyle = '#ef476f';
 *     pen.fillRect(20, 20, 100, 100);
 *
 * It keeps the state that the web says a context has, and gives each thing that is drawn to the canvas (`paint.ts`).
 *
 * https://html.spec.whatwg.org/multipage/canvas.html#2dcontext
 */
import { markHandle } from '@auwla/runtime/client';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { colorFrom, colorText, type Rgba } from './colors';
import { combined, isUnchanged, placed, undoing, UNCHANGED, type Matrix } from './matrix';
import { holds } from './outline';
import { ERASING, type Clip, type FillRule, type Font, type Gradient, type Line, type Paint, type Shadow, type Style } from './paint';
import { Path2D, stepsThrough, type Step } from './path';

/** What a context needs of its canvas. */
export interface Surface {
  readonly node: NativeNode;
  readonly width: number;
  readonly height: number;
  paint(paint: Paint): void;
  /** The pixels in this part of the canvas, four bytes each. */
  read(x: number, y: number, width: number, height: number): Uint8ClampedArray;
  measure(text: string, font: Font): TextSize;
}

/** How large some words are, in pixels. */
export interface TextSize {
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
}

/** `createLinearGradient` and `createRadialGradient`. */
export class CanvasGradient {
  private stops: (readonly [number, Rgba])[] = [];

  constructor(private readonly shape: Gradient['kind'], private readonly places: readonly number[]) {
    markHandle(this);
  }

  addColorStop(offset: number, color: string): void {
    const read = colorFrom(String(color));
    if (!(offset >= 0 && offset <= 1)) {
      throw new DOMException('a colour stands from 0 to 1 in a gradient.', 'IndexSizeError');
    }
    if (read === undefined) {
      throw new DOMException(`"${color}" is no colour.`, 'SyntaxError');
    }
    // Another list, as what is painted already has the one before.
    this.stops = [...this.stops, [offset, read] as const].sort(([one], [other]) => one - other);
  }

  /** @internal The gradient as it is now. */
  get now(): Gradient {
    return { kind: this.shape, places: this.places, stops: this.stops };
  }
}

export class ImageData {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly colorSpace = 'srgb';

  constructor(first: Uint8ClampedArray | number, second: number, third?: number) {
    markHandle(this);
    if (typeof first === 'number') {
      this.width = first;
      this.height = second;
      this.data = new Uint8ClampedArray(first * second * 4);
    } else {
      this.data = first;
      this.width = second;
      this.height = third ?? first.length / 4 / second;
    }
  }
}

/** What `save()` keeps and `restore()` brings back. */
interface State {
  matrix: Matrix;
  clips: readonly Clip[];
  fill: Rgba | CanvasGradient;
  stroke: Rgba | CanvasGradient;
  alpha: number;
  mix: string;
  lineWidth: number;
  cap: Line['cap'];
  join: Line['join'];
  miter: number;
  dash: readonly number[];
  dashOffset: number;
  shadowColor: Rgba;
  shadowBlur: number;
  shadowX: number;
  shadowY: number;
  font: string;
  align: string;
  baseline: string;
}

const BLACK: Rgba = [0, 0, 0, 1];

const FIRST: Readonly<State> = {
  matrix: UNCHANGED,
  clips: [],
  fill: BLACK,
  stroke: BLACK,
  alpha: 1,
  mix: 'source-over',
  lineWidth: 1,
  cap: 'butt',
  join: 'miter',
  miter: 10,
  dash: [],
  dashOffset: 0,
  shadowColor: [0, 0, 0, 0],
  shadowBlur: 0,
  shadowX: 0,
  shadowY: 0,
  font: '10px sans-serif',
  align: 'start',
  baseline: 'alphabetic',
};

const CAPS = ['butt', 'round', 'square'];
const JOINS = ['miter', 'round', 'bevel'];
const ALIGNS = ['start', 'end', 'left', 'right', 'center'];
const BASELINES = ['top', 'hanging', 'middle', 'alphabetic', 'ideographic', 'bottom'];
const MIXES = [
  'source-over', 'source-in', 'source-out', 'source-atop', 'destination-over', 'destination-in', 'destination-out', 'destination-atop',
  'lighter', 'copy', 'xor', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
];

/** What a transform is given as: six numbers, or an object such as `getTransform()` gives. */
type TransformInit = { readonly a?: number; readonly b?: number; readonly c?: number; readonly d?: number; readonly e?: number; readonly f?: number };

/** What was said already of what a native canvas lacks. */
const toldOf = new Set<string>();

export class CanvasRenderingContext2D {
  private state: State = { ...FIRST };
  private saved: State[] = [];
  private path = new Path2D();
  /** For code that sets them. Pictures are not drawn yet, so they change nothing. */
  imageSmoothingEnabled = true;
  imageSmoothingQuality = 'low';

  constructor(private readonly surface: Surface) {
    // What an app draws is not its data. Without this, each call here has Auwla look through all that was painted so far.
    markHandle(this);
  }

  get canvas(): NativeNode {
    return this.surface.node;
  }

  /** @internal Everything as it was first: the canvas was given a size. */
  startAgain(): void {
    this.state = { ...FIRST };
    this.saved = [];
    this.path = new Path2D();
  }

  // ---- Its state -------------------------------------------------------------------------------

  save(): void {
    this.saved.push({ ...this.state });
  }

  restore(): void {
    this.state = this.saved.pop() ?? this.state;
  }

  reset(): void {
    this.startAgain();
    this.surface.paint({ kind: 'blank' });
  }

  get fillStyle(): string | CanvasGradient {
    return shown(this.state.fill);
  }

  set fillStyle(style: string | CanvasGradient) {
    this.state.fill = styleFrom(style) ?? this.state.fill;
  }

  get strokeStyle(): string | CanvasGradient {
    return shown(this.state.stroke);
  }

  set strokeStyle(style: string | CanvasGradient) {
    this.state.stroke = styleFrom(style) ?? this.state.stroke;
  }

  get globalAlpha(): number {
    return this.state.alpha;
  }

  set globalAlpha(alpha: number) {
    if (alpha >= 0 && alpha <= 1) {
      this.state.alpha = alpha;
    }
  }

  get globalCompositeOperation(): string {
    return this.state.mix;
  }

  set globalCompositeOperation(mix: string) {
    if (MIXES.includes(mix)) {
      this.state.mix = mix;
    }
  }

  get lineWidth(): number {
    return this.state.lineWidth;
  }

  set lineWidth(width: number) {
    if (width > 0 && Number.isFinite(width)) {
      this.state.lineWidth = Number(width);
    }
  }

  get lineCap(): string {
    return this.state.cap;
  }

  set lineCap(cap: string) {
    this.state.cap = CAPS.includes(cap) ? cap as Line['cap'] : this.state.cap;
  }

  get lineJoin(): string {
    return this.state.join;
  }

  set lineJoin(join: string) {
    this.state.join = JOINS.includes(join) ? join as Line['join'] : this.state.join;
  }

  get miterLimit(): number {
    return this.state.miter;
  }

  set miterLimit(limit: number) {
    if (limit > 0 && Number.isFinite(limit)) {
      this.state.miter = limit;
    }
  }

  setLineDash(dash: readonly number[]): void {
    if (dash.every((part) => part >= 0 && Number.isFinite(part))) {
      // An odd number of parts is gone through twice.
      this.state.dash = dash.length % 2 === 0 ? [...dash] : [...dash, ...dash];
    }
  }

  getLineDash(): number[] {
    return [...this.state.dash];
  }

  get lineDashOffset(): number {
    return this.state.dashOffset;
  }

  set lineDashOffset(offset: number) {
    if (Number.isFinite(offset)) {
      this.state.dashOffset = offset;
    }
  }

  get shadowColor(): string {
    return colorText(this.state.shadowColor);
  }

  set shadowColor(color: string) {
    this.state.shadowColor = colorFrom(String(color)) ?? this.state.shadowColor;
  }

  get shadowBlur(): number {
    return this.state.shadowBlur;
  }

  set shadowBlur(blur: number) {
    if (blur >= 0 && Number.isFinite(blur)) {
      this.state.shadowBlur = blur;
    }
  }

  get shadowOffsetX(): number {
    return this.state.shadowX;
  }

  set shadowOffsetX(offset: number) {
    if (Number.isFinite(offset)) {
      this.state.shadowX = offset;
    }
  }

  get shadowOffsetY(): number {
    return this.state.shadowY;
  }

  set shadowOffsetY(offset: number) {
    if (Number.isFinite(offset)) {
      this.state.shadowY = offset;
    }
  }

  get font(): string {
    return this.state.font;
  }

  set font(font: string) {
    if (fontFrom(String(font)) !== undefined) {
      this.state.font = String(font);
    }
  }

  get textAlign(): string {
    return this.state.align;
  }

  set textAlign(align: string) {
    this.state.align = ALIGNS.includes(align) ? align : this.state.align;
  }

  get textBaseline(): string {
    return this.state.baseline;
  }

  set textBaseline(baseline: string) {
    this.state.baseline = BASELINES.includes(baseline) ? baseline : this.state.baseline;
  }

  // ---- Where it draws --------------------------------------------------------------------------

  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }

  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }

  rotate(angle: number): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const change: Matrix = [a, b, c, d, e, f];
    if (change.every(Number.isFinite)) {
      this.state.matrix = combined(this.state.matrix, change);
    }
  }

  setTransform(a: number | TransformInit = {}, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    const matrix: Matrix = typeof a === 'number' ? [a, b, c, d, e, f] : [a.a ?? 1, a.b ?? 0, a.c ?? 0, a.d ?? 1, a.e ?? 0, a.f ?? 0];
    if (matrix.every(Number.isFinite)) {
      this.state.matrix = isUnchanged(matrix) ? UNCHANGED : matrix;
    }
  }

  resetTransform(): void {
    this.state.matrix = UNCHANGED;
  }

  /** The part of the web's `DOMMatrix` that says what the transform is. */
  getTransform(): Required<TransformInit> & { readonly is2D: true; readonly isIdentity: boolean } {
    const [a, b, c, d, e, f] = this.state.matrix;
    return { a, b, c, d, e, f, is2D: true, isIdentity: isUnchanged(this.state.matrix) };
  }

  // ---- Boxes -----------------------------------------------------------------------------------

  /** The one an app calls thousands of times for one picture, so it makes no more than it has to: Lynx only interprets this. */
  fillRect(x: number, y: number, width: number, height: number): void {
    const { state } = this;
    const { matrix, fill } = state;
    if (!Number.isFinite(x + y + width + height)) {
      return;
    }
    const isBox = matrix[1] === 0 && matrix[2] === 0 && !(fill instanceof CanvasGradient)
      && state.mix === 'source-over' && state.clips.length === 0 && (state.shadowColor[3] === 0 || this.shadow === undefined);
    if (!isBox) {
      this.paintSteps(boxSteps(x, y, width, height), fill, 'nonzero');
      return;
    }

    const color: Rgba = state.alpha === 1 ? fill : [fill[0], fill[1], fill[2], fill[3] * state.alpha];
    if (matrix === UNCHANGED && width > 0 && height > 0) {
      this.surface.paint({ kind: 'box', x, y, width, height, color });
      return;
    }
    const left = x * matrix[0] + matrix[4];
    const top = y * matrix[3] + matrix[5];
    const w = width * matrix[0];
    const h = height * matrix[3];
    if (w !== 0 && h !== 0) {
      this.surface.paint({ kind: 'box', x: Math.min(left, left + w), y: Math.min(top, top + h), width: Math.abs(w), height: Math.abs(h), color });
    }
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    if ([x, y, width, height].every(Number.isFinite)) {
      this.paintSteps(boxSteps(x, y, width, height), this.state.stroke, 'nonzero', this.line);
    }
  }

  clearRect(x: number, y: number, width: number, height: number): void {
    const { matrix, clips } = this.state;
    if (![x, y, width, height].every(Number.isFinite) || undoing(matrix) === undefined) {
      return;
    }
    const [, b, c] = matrix;
    const [x0, y0] = placed(matrix, x, y);
    const [x1, y1] = placed(matrix, x + width, y + height);
    const isAll = b === 0 && c === 0 && clips.length === 0
      && Math.min(x0, x1) <= 0 && Math.min(y0, y1) <= 0 && Math.max(x0, x1) >= this.surface.width && Math.max(y0, y1) >= this.surface.height;
    this.surface.paint(isAll
      ? { kind: 'blank' }
      : { kind: 'shape', steps: boxSteps(x, y, width, height), rule: 'nonzero', matrix, style: BLACK, alpha: 1, mix: ERASING, clips });
  }

  // ---- Paths -----------------------------------------------------------------------------------

  beginPath(): void {
    this.path = new Path2D();
  }

  moveTo(x: number, y: number): void {
    this.current.moveTo(x, y);
  }

  lineTo(x: number, y: number): void {
    this.current.lineTo(x, y);
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    this.current.quadraticCurveTo(x1, y1, x, y);
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.current.bezierCurveTo(x1, y1, x2, y2, x, y);
  }

  arc(x: number, y: number, radius: number, from: number, to: number, counterclockwise = false): void {
    this.current.arc(x, y, radius, from, to, counterclockwise);
  }

  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, from: number, to: number, counterclockwise = false): void {
    this.current.ellipse(x, y, radiusX, radiusY, rotation, from, to, counterclockwise);
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.current.arcTo(x1, y1, x2, y2, radius);
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.current.rect(x, y, width, height);
  }

  roundRect(x: number, y: number, width: number, height: number, radii?: number | readonly number[]): void {
    this.current.roundRect(x, y, width, height, radii);
  }

  closePath(): void {
    this.current.closePath();
  }

  fill(path?: Path2D | FillRule, rule?: FillRule): void {
    this.paintSteps(this.stepsOf(path), this.state.fill, ruleOf(path, rule));
  }

  stroke(path?: Path2D): void {
    this.paintSteps(this.stepsOf(path), this.state.stroke, 'nonzero', this.line);
  }

  clip(path?: Path2D | FillRule, rule?: FillRule): void {
    const steps = path instanceof Path2D ? stepsThrough(this.state.matrix, path.steps) : [...this.path.steps];
    this.state.clips = [...this.state.clips, { steps, rule: ruleOf(path, rule) }];
  }

  /** Whether a point of the canvas, in its own pixels, is in the path. */
  isPointInPath(first: Path2D | number, second: number, third?: number | FillRule, fourth?: FillRule): boolean {
    if (first instanceof Path2D) {
      return holds(stepsThrough(this.state.matrix, first.steps), fourth ?? 'nonzero', second, third as number);
    }
    return holds(this.path.steps, (third as FillRule | undefined) ?? 'nonzero', first, second);
  }

  /** The context's own path, taking points through the transform as it is now. */
  private get current(): Path2D {
    this.path.through = this.state.matrix;
    return this.path;
  }

  /**
   * The steps to paint, before the transform. The context's own path has gone through it already, as each point did when it
   * came, so it is taken back: a line's width and a gradient go through the transform of the moment they are painted in.
   */
  private stepsOf(path: Path2D | FillRule | undefined): readonly Step[] {
    if (path instanceof Path2D) {
      return path.steps;
    }
    const back = this.state.matrix === UNCHANGED ? UNCHANGED : undoing(this.state.matrix);
    return back === undefined ? [] : [...stepsThrough(back, this.path.steps)];
  }

  private paintSteps(steps: readonly Step[], style: Rgba | CanvasGradient, rule: FillRule, line?: Line): void {
    if (steps.length > 0 && undoing(this.state.matrix) !== undefined) {
      this.surface.paint({ kind: 'shape', steps, rule, ...this.mixed(style), ...(line === undefined ? {} : { line }) });
    }
  }

  /** How what is painted now goes on what is there. */
  private mixed(style: Rgba | CanvasGradient) {
    const { matrix, alpha, mix, clips } = this.state;
    const { shadow } = this;
    const own: Style = style instanceof CanvasGradient ? style.now : style;
    return { matrix, style: own, alpha, mix, clips, ...(shadow === undefined ? {} : { shadow }) };
  }

  private get line(): Line {
    const { lineWidth, cap, join, miter, dash, dashOffset } = this.state;
    return { width: lineWidth, cap, join, miter, dash: dash.some((part) => part > 0) ? dash : [], dashOffset };
  }

  private get shadow(): Shadow | undefined {
    const { shadowColor, shadowBlur, shadowX, shadowY } = this.state;
    const isSeen = shadowColor[3] > 0 && (shadowBlur > 0 || shadowX !== 0 || shadowY !== 0);
    return isSeen ? { color: shadowColor, blur: shadowBlur, x: shadowX, y: shadowY } : undefined;
  }

  // ---- Words -----------------------------------------------------------------------------------

  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    this.paintWords(text, x, y, this.state.fill, maxWidth);
  }

  strokeText(text: string, x: number, y: number, maxWidth?: number): void {
    this.paintWords(text, x, y, this.state.stroke, maxWidth, this.line);
  }

  private paintWords(text: string, x: number, y: number, style: Rgba | CanvasGradient, maxWidth?: number, line?: Line): void {
    if (Number.isFinite(x) && Number.isFinite(y) && undoing(this.state.matrix) !== undefined) {
      const { font, align, baseline } = this.state;
      this.surface.paint({
        kind: 'words',
        // The web draws any white space as a space.
        text: String(text).replace(/\s/g, ' '),
        x,
        y,
        font: fontFrom(font)!,
        align,
        baseline,
        ...(maxWidth === undefined ? {} : { maxWidth }),
        ...this.mixed(style),
        ...(line === undefined ? {} : { line }),
      });
    }
  }

  measureText(text: string) {
    const { width, ascent, descent } = this.surface.measure(String(text), fontFrom(this.state.font)!);
    return {
      width,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: width,
      actualBoundingBoxAscent: ascent,
      actualBoundingBoxDescent: descent,
      fontBoundingBoxAscent: ascent,
      fontBoundingBoxDescent: descent,
    };
  }

  // ---- Pixels ----------------------------------------------------------------------------------

  createImageData(first: number | ImageData, height?: number): ImageData {
    return typeof first === 'number' ? new ImageData(Math.abs(first), Math.abs(height!)) : new ImageData(first.width, first.height);
  }

  getImageData(x: number, y: number, width: number, height: number): ImageData {
    const [w, h] = [Math.trunc(Math.abs(width)), Math.trunc(Math.abs(height))];
    if (w === 0 || h === 0) {
      throw new DOMException('there are no pixels in a part without a width and a height.', 'IndexSizeError');
    }
    const [left, top] = [Math.trunc(x) - (width < 0 ? w : 0), Math.trunc(y) - (height < 0 ? h : 0)];
    return new ImageData(this.surface.read(left, top, w, h), w, h);
  }

  putImageData(image: ImageData, x: number, y: number): void {
    // A copy, as the app may go on with its own.
    this.surface.paint({ kind: 'pixels', x: Math.trunc(x), y: Math.trunc(y), width: image.width, height: image.height, data: image.data.slice() });
  }

  // ---- Gradients, and what is not here ---------------------------------------------------------

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new CanvasGradient('linear', [x0, y0, x1, y1]);
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient {
    return new CanvasGradient('radial', [x0, y0, r0, x1, y1, r1]);
  }

  drawImage(): void {
    lacks('drawImage()');
  }

  createPattern(): null {
    lacks('createPattern()');
    return null;
  }
}

/** Say once that a native canvas cannot do this. The app goes on without it. */
export function lacks(what: string): void {
  if (!toldOf.has(what)) {
    toldOf.add(what);
    console.error(`auwla: the <canvas> of a native app has no ${what} yet, so nothing is drawn for it.`);
  }
}

function boxSteps(x: number, y: number, width: number, height: number): Step[] {
  return [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];
}

function ruleOf(first: Path2D | FillRule | undefined, second: FillRule | undefined): FillRule {
  return (first instanceof Path2D ? second : first) === 'evenodd' ? 'evenodd' : 'nonzero';
}

function styleFrom(style: unknown): Rgba | CanvasGradient | undefined {
  return style instanceof CanvasGradient ? style : colorFrom(String(style));
}

function shown(style: Rgba | CanvasGradient): string | CanvasGradient {
  return style instanceof CanvasGradient ? style : colorText(style);
}

const WEIGHTS: Readonly<Record<string, number>> = { normal: 400, bold: 700, bolder: 700, lighter: 300 };
const PIXELS_IN: Readonly<Record<string, number>> = { px: 1, pt: 4 / 3, em: 10, rem: 16 };
const fonts = new Map<string, Font | undefined>();

/** `italic 700 24px/1.2 Georgia, serif`, or undefined for what is no font. */
export function fontFrom(text: string): Font | undefined {
  if (!fonts.has(text)) {
    const [, before, size, unit, families] = /^(.*?)(?:^|\s)(\d*\.?\d+)(px|pt|r?em)(?:\s*\/\s*\S+)?\s+(.+)$/i.exec(text.trim()) ?? [];
    const words = (before ?? '').toLowerCase().split(/\s+/);
    const weight = words.map((word) => WEIGHTS[word] ?? (/^\d{3}$/.test(word) ? Number(word) : 400)).find((one) => one !== 400) ?? 400;
    fonts.set(text, size === undefined ? undefined : {
      size: Number(size) * PIXELS_IN[unit!.toLowerCase()]!,
      weight,
      italic: words.some((word) => word === 'italic' || word === 'oblique'),
      families: families!,
    });
  }
  return fonts.get(text);
}
