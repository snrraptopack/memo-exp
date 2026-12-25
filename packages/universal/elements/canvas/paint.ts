/**
 * What a canvas's context draws, as plain data: each call that leaves something on the canvas is one `Paint`.
 *
 * A context only keeps its state and says what is drawn. What puts it on the screen takes these: Android's own canvas
 * (`android-lines.ts`), an `<svg>` on the desktop (`as-svg.ts`), and the pixels made here (`raster.ts`).
 */
import type { Rgba } from './colors';
import type { Matrix } from './matrix';
import type { Step } from './path';

/** A gradient, as it was when something was painted with it. */
export interface Gradient {
  readonly kind: 'linear' | 'radial';
  /** `x0, y0, x1, y1`, or `x0, y0, r0, x1, y1, r1`. */
  readonly places: readonly number[];
  readonly stops: readonly (readonly [number, Rgba])[];
}

export type Style = Rgba | Gradient;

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

export type Paint = Box | Shape | Words | Blank | Pixels;

export function isGradient(style: Style): style is Gradient {
  return 'kind' in style;
}

/** The transparent hole of `clearRect`: this mix takes away what is there. */
export const ERASING = 'destination-out';
