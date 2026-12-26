/**
 * What a canvas's context draws, as plain data: each call that leaves something on the canvas is one `Paint`.
 *
 * A context only keeps its state and says what is drawn. What puts it on the screen takes these: Android's own canvas
 * (`android-lines.ts`), an `<svg>` on the desktop (`as-svg.ts`), and the pixels made here (`raster.ts`).
 */
import type { Rgba } from '../../src/shared/colors';
import type { Matrix } from './matrix';
import type { Step } from './path';

/** A gradient, as it was when something was painted with it. */
export interface Gradient {
  readonly kind: 'linear' | 'radial' | 'conic';
  /** `x0, y0, x1, y1`, or `x0, y0, r0, x1, y1, r1`, or `angle, x, y` for the one that goes round a point. */
  readonly places: readonly number[];
  readonly stops: readonly (readonly [number, Rgba])[];
}

/** A picture laid over and over, likewise. */
export interface Pattern {
  readonly kind: 'pattern';
  readonly bitmap: Bitmap;
  /** Whether it goes on to the sides, and up and down. */
  readonly across: boolean;
  readonly down: boolean;
  /** What `setTransform()` gave it. */
  readonly matrix: Matrix;
  readonly isSmooth: boolean;
}

export type Style = Rgba | Gradient | Pattern;

/** Pixels, four bytes each: red, green, blue, alpha. */
export interface Pixmap {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** A picture that a canvas can draw: a file, or what was on another canvas. It never changes. */
export interface Bitmap {
  /** The name Android's element knows it by (`PictureStore.java`), and an `<svg>` too. */
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** For the desktop: it as a part of an `<svg>`, from 0, 0 to its width and its height, and the pictures in that. */
  readonly svg: string;
  readonly uses: readonly Bitmap[];
  /** How many things are drawn wherever it is, with those of the pictures in it, each as often as it is there. */
  readonly parts: number;
  /** For the desktop: its pixels, which may be fewer than it has itself. Undefined where nothing here can read them. */
  readonly pixels: Pixmap | undefined;
}

/** How a line is drawn. */
export interface Line {
  readonly width: number;
  readonly cap: 'butt' | 'round' | 'square';
  readonly join: 'miter' | 'round' | 'bevel';
  readonly miter: number;
  readonly dash: readonly number[];
  readonly dashOffset: number;
}

export interface Shadow {
  readonly color: Rgba;
  readonly blur: number;
  readonly x: number;
  readonly y: number;
}

/** What `clip()` leaves to be painted on. Its steps are in the canvas's own pixels. */
export interface Clip {
  readonly steps: readonly Step[];
  readonly rule: FillRule;
}

export type FillRule = 'nonzero' | 'evenodd';

/** How anything but the plainest is put on what is there. */
interface Mixed {
  /** What its coordinates go through. */
  readonly matrix: Matrix;
  readonly style: Style;
  readonly alpha: number;
  /** The `globalCompositeOperation`. */
  readonly mix: string;
  readonly clips: readonly Clip[];
  readonly shadow?: Shadow;
  /** Only its outline, and how that is drawn. */
  readonly line?: Line;
}

/** A path, filled or as a line. */
export interface Shape extends Mixed {
  readonly kind: 'shape';
  readonly steps: readonly Step[];
  readonly rule: FillRule;
}

/** A part of a picture, put in a box: `drawImage`. Its `style` says nothing. */
export interface Picture extends Mixed {
  readonly kind: 'picture';
  readonly bitmap: Bitmap;
  /** The part of it, and the box: `x, y, width, height`. */
  readonly from: readonly [number, number, number, number];
  readonly to: readonly [number, number, number, number];
  readonly isSmooth: boolean;
}

export interface Font {
  /** In pixels. */
  readonly size: number;
  readonly weight: number;
  readonly italic: boolean;
  /** As `font-family` has it. */
  readonly families: string;
}

/** Some words. */
export interface Words extends Mixed {
  readonly kind: 'words';
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly font: Font;
  readonly align: string;
  readonly baseline: string;
  /** The room they are squeezed into. */
  readonly maxWidth?: number;
}

/**
 * A box of one colour, straight, in the canvas's own pixels, with nothing special about it. Most of what is drawn is this,
 * so it is kept small.
 */
export interface Box {
  readonly kind: 'box';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: Rgba;
}

/** `clearRect` over all of the canvas. */
export interface Blank {
  readonly kind: 'blank';
}

/** `putImageData`: pixels as they are, whatever is there. */
export interface Pixels {
  readonly kind: 'pixels';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Four bytes each: red, green, blue, alpha. */
  readonly data: Uint8ClampedArray;
}

export type Paint = Box | Shape | Words | Picture | Blank | Pixels;

/** Whether it is one colour, and no gradient and no pattern. */
export function isColor(style: Style): style is Rgba {
  return !('kind' in style);
}

/** The transparent hole of `clearRect`: this mix takes away what is there. */
export const ERASING = 'destination-out';
