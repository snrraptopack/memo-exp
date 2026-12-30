/** What `fillStyle` and `strokeStyle` take beside a colour: a gradient, or a picture laid over and over. */
import { markHandle } from '@auwla/runtime/client';
import { colorFrom, colorText, type Rgba } from '../../src/shared/colors';
import { UNCHANGED, type Matrix } from './matrix';
import type { Gradient, Style } from './paint';
import type { Source } from './pictures';

/** What a transform is given as: six numbers, or an object such as `getTransform()` gives. */
export type TransformInit = { readonly a?: number; readonly b?: number; readonly c?: number; readonly d?: number; readonly e?: number; readonly f?: number };

export function matrixFrom({ a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 }: TransformInit): Matrix {
  return [a, b, c, d, e, f];
}

/** `createLinearGradient`, `createRadialGradient` and `createConicGradient`. */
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

  /** @internal What to wait for before anything is painted with it. */
  readonly pending = undefined;

  /** @internal The gradient as it is now. */
  now(_isSmooth: boolean): () => Gradient {
    const { shape: kind, places, stops } = this;
    return () => ({ kind, places, stops });
  }
}

const REPEATS = ['repeat', 'repeat-x', 'repeat-y', 'no-repeat'];

/** `createPattern`. */
export class CanvasPattern {
  private matrix: Matrix = UNCHANGED;
  private readonly repeat: string;

  constructor(private readonly source: Source, repeat: string | null) {
    this.repeat = repeat === null || repeat === '' ? 'repeat' : repeat;
    if (!REPEATS.includes(this.repeat)) {
      throw new DOMException(`a pattern goes on as one of ${REPEATS.join(', ')}, and not "${repeat}".`, 'SyntaxError');
    }
    markHandle(this);
  }

  setTransform(transform: TransformInit = {}): void {
    const matrix = matrixFrom(transform);
    if (matrix.every(Number.isFinite)) {
      this.matrix = matrix;
    }
  }

  /** @internal Its picture may still be loaded. */
  get pending(): Promise<void> | undefined {
    return this.source.bitmap === undefined ? this.source.pending : undefined;
  }

  /** @internal The pattern as it is now, once its picture is there. Undefined where there is none, which paints nothing. */
  now(isSmooth: boolean): () => Style | undefined {
    const { source, repeat, matrix } = this;
    return () => (source.bitmap === undefined ? undefined : {
      kind: 'pattern',
      bitmap: source.bitmap,
      across: repeat === 'repeat' || repeat === 'repeat-x',
      down: repeat === 'repeat' || repeat === 'repeat-y',
      matrix,
      isSmooth,
    });
  }
}

/** What a context has as its `fillStyle`. */
export type Ink = Rgba | CanvasGradient | CanvasPattern;

export function isInkOfItsOwn(ink: Ink): ink is CanvasGradient | CanvasPattern {
  return ink instanceof CanvasGradient || ink instanceof CanvasPattern;
}

/** What an app sets `fillStyle` to, or undefined for what is none. */
export function inkFrom(style: unknown): Ink | undefined {
  return style instanceof CanvasGradient || style instanceof CanvasPattern ? style : colorFrom(String(style));
}

/** As a context gives it back. */
export function inkShown(ink: Ink): string | CanvasGradient | CanvasPattern {
  return isInkOfItsOwn(ink) ? ink : colorText(ink);
}
