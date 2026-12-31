/**
 * What is on a canvas, kept as what was painted.
 *
 * A browser's canvas forgets how it came to look as it does: it has only pixels. An `<svg>` needs every paint again each
 * time, so what nobody can see any more has to go, or an app that paints all day would become slower all day:
 *
 * - what is under a box that covers the whole canvas, or was cleared;
 * - a square under another in the same place of a grid (`box-grid.ts`), and now and then any box under another in its place;
 * - and where there is still too much, or something that an `<svg>` cannot say, all of it so far becomes one picture
 *   (`still.ts`), and the list begins again on top of that.
 */
import { pixelRatio } from '../../lynx/platform';
import { bytesToBase64 } from '../../lynx/web-platform/bytes';
import { canMix, drawnOf, type Drawn } from './as-svg';
import { BoxGrid } from './box-grid';
import { fittingOf, isSeenThrough, partChangedBy } from './fitting';
import { jpegOf } from './jpeg';
import { ERASING, type Box, type Paint } from './paint';
import { pngOf } from './png';
import { Raster } from './raster';
import { pendingFor, Still } from './still';
import { UNCHANGED } from './matrix';

/** How many paints there may be before they become a picture. */
const MOST_KEPT = 3000;

/**
 * And how many that stay from one drawing to the next, as strokes do that are painted one after another: Lynx draws all of
 * them again for each new one, 2,000 in 90 ms. An app that paints everything anew has none that stay, and none of this.
 */
const MOST_STANDING = 400;

/** How often something may be painted after something was erased: each time puts all there was in one more layer. */
const MOST_ERASED = 12;

/** How many pictures may be in each other before they become pixels. */
const DEEPEST = 30;

/** One paint, or many squares that were painted one after another. */
export type Layer = Paint | BoxGrid;

/** A drawing for the desktop, and what to wait for before it can be shown. */
export interface Showing {
  readonly drawn: Drawn;
  readonly pending: Promise<void> | undefined;
}

export class Sheet {
  /** The paints in order. Only the last one may still change, if it is a grid. */
  private layers: Layer[] = [];
  /** How much there was when it was last looked through for what is covered. */
  private tidied = 0;
  /** The layers in the drawing that is shown. */
  private shown: readonly Layer[] = [];
  /** The pixels, and how many layers are on them. */
  private raster: Raster | undefined;
  private rastered = 0;
  /** The picture that took the place of what was there last (`replaceBy`). */
  private replacement: { readonly paint: Paint; readonly still: Still } | undefined;
  /** The last picture that was asked for, and how many of the layers are on it. */
  private last: { readonly still: Still; readonly count: number } | undefined;

  /** `sharpnessOf` tells in how many of the screen's pixels each of the canvas's is shown, along one side. */
  constructor(readonly width: number, readonly height: number, private readonly sharpnessOf: () => number = pixelRatio) {}

  /** The paints that make what is there. */
  get all(): readonly Paint[] {
    return paintsOf(this.layers);
  }

  /** Whether there are boxes only, whose sides are straight, so that nothing is lost where edges are drawn coarsely. */
  get isOfBoxes(): boolean {
    return this.layers.every(({ kind }) => kind === 'grid' || kind === 'box');
  }

  add(paint: Paint): void {
    if (paint.kind === 'box') {
      const last = this.layers[this.layers.length - 1];
      if (last?.kind === 'grid' && last.put(paint)) {
        return;
      }
      if (paint.color[3] === 1 && this.isUnder(paint)) {
        this.startAgain();
      } else if (last?.kind === 'box') {
        const grid = BoxGrid.with(last, paint);
        if (grid !== undefined) {
          this.layers[this.layers.length - 1] = grid;
          return;
        }
      }
    } else if (paint.kind === 'blank') {
      this.startAgain();
      return;
    } else if (paint.kind === 'pixels' && this.isUnder(paint)) {
      this.startAgain();
    }
    this.layers.push(paint);
    if (this.layers.length > this.tidied * 2 + MOST_KEPT) {
      // A canvas that is on no page, or paints a great deal in one go.
      this.tidy();
    }
  }

  /** What the desktop is to show. */
  showing(): Showing {
    this.makeFit();
    const layers = this.fitting();
    const drawn = drawnOf('', this.width, this.height, layers, this.shown);
    this.shown = layers;
    return { drawn, pending: pendingFor(drawn, layers, this.sharpnessOf) };
  }

  /** What is on it now, for this canvas or another to draw. What is painted later does not change it. */
  still(): Still {
    this.makeFit();
    const [only] = this.layers;
    if (this.replacement !== undefined && this.layers.length === 1 && only === this.replacement.paint) {
      return this.replacement.still;
    }
    const still = this.stillOfPaints();
    if (still.depth > DEEPEST) {
      // A canvas that is drawn on itself again and again, to move what is on it, has all those before in it.
      this.replaceBy(this.stillOfPixels());
      return this.still();
    }
    // A grid may still get other squares, and is then no more what this one has of it.
    this.last = this.layers.at(-1)?.kind === 'grid' ? undefined : { still, count: this.layers.length };
    return still;
  }

  /** Another one with the same on it, for what is only to be read. */
  copy(): Sheet {
    const sheet = new Sheet(this.width, this.height, this.sharpnessOf);
    sheet.replaceBy(this.stillOfPixels());
    return sheet;
  }

  private stillOfPaints(): Still {
    const { width, height, last } = this;
    const layers = this.fitting();
    const making = last === undefined ? { paints: this.all } : { paints: paintsOf(this.layers.slice(last.count)), base: last.still };
    return Still.ofPaints(width, height, layers, making, (id) => drawnOf(id, width, height, layers));
  }

  /** The address of a picture with what is on it: a PNG too for a type that is not known, as in a browser. */
  address(type: string, quality: number): string {
    const { data } = this.pixels();
    if (type.toLowerCase() === 'image/jpeg') {
      return `data:image/jpeg;base64,${bytesToBase64(jpegOf(data, this.width, this.height, quality))}`;
    }
    return `data:image/png;base64,${bytesToBase64(pngOf(data, this.width, this.height))}`;
  }

  /** What is on it as pixels, or what was after its first `count` layers. */
  pixels(count = this.layers.length): Raster {
    const raster = this.raster ??= new Raster(this.width, this.height);
    const last = this.layers[this.rastered - 1];
    if (last?.kind === 'grid' && !last.isRastered) {
      // It got more squares since, and is still on top.
      this.rastered--;
    }
    for (; this.rastered < count; this.rastered++) {
      const layer = this.layers[this.rastered]!;
      if (layer.kind === 'grid') {
        layer.boxes.forEach((box) => raster.paint(box));
        layer.isRastered = true;
      } else {
        raster.paint(layer);
      }
    }
    return raster;
  }

  /** How many paints there are. */
  private get size(): number {
    return this.layers.reduce((sum, layer) => sum + (layer.kind === 'grid' ? layer.count : 1), 0);
  }

  /** The layers as an `<svg>` can say them. */
  private fitting(): readonly Layer[] {
    return this.layers.flatMap((layer): readonly Layer[] => (layer.kind === 'grid' ? [layer] : fittingOf(layer, this.width, this.height)));
  }

  /** Have it be something that an `<svg>` can say, and not too much of it. */
  private makeFit(): void {
    if (this.size > this.tidied * 1.5 + 200) {
      this.tidy();
    }
    if (!this.mixInPlace()) {
      this.replaceBy(this.stillOfPixels());
    } else if (this.size > MOST_KEPT || this.timesErased > MOST_ERASED || this.areManyStanding) {
      const still = this.stillOfPaints();
      this.replaceBy(still);
      // Until it is a picture, it is drawn as before.
      void still.settle(this.sharpnessOf());
    }
  }

  /** Whether many of the layers were in the last drawing already. */
  private get areManyStanding(): boolean {
    const last = this.shown[MOST_STANDING];
    return last !== undefined && last === this.fitting()[MOST_STANDING];
  }

  /**
   * Have each paint whose mix an `<svg>` cannot say be the pixels that it makes, where it changes any: a highlighter is one
   * for each move of the hand, and all of the canvas would take a hundred times as long. Whether they all could be.
   */
  private mixInPlace(): boolean {
    for (let index = 0; index < this.layers.length; index++) {
      const layer = this.layers[index]!;
      if (layer.kind === 'grid' || canMix(layer)) {
        continue;
      }
      const part = partChangedBy(layer, this.width, this.height);
      // With something painted over it, the pixels are no more those that it made.
      if (part === undefined || this.rastered > index + 1) {
        return false;
      }
      const [x, y, width, height] = part;
      this.layers[index] = { kind: 'pixels', x, y, width, height, data: this.pixels(index + 1).read(x, y, width, height) };
    }
    return true;
  }

  private stillOfPixels(): Still {
    return Still.ofPixels(this.width, this.height, this.pixels().data.slice());
  }

  /** Have one picture with all there is in place of what made it. */
  private replaceBy(still: Still): void {
    const { width, height } = this;
    const whole = [0, 0, width, height] as const;
    const isRastered = this.raster !== undefined && this.rastered === this.layers.length;
    const paint: Paint = {
      kind: 'picture', bitmap: still, from: whole, to: whole, isSmooth: true, matrix: UNCHANGED, style: [0, 0, 0, 1], alpha: 1, mix: 'source-over', clips: [],
    };
    this.layers = [paint];
    this.replacement = { paint, still };
    this.last = { still, count: 1 };
    this.tidied = 0;
    if (isRastered) {
      this.rastered = 1;
    } else {
      this.raster = undefined;
      this.rastered = 0;
    }
  }

  /** How often something was painted after something was erased. */
  private get timesErased(): number {
    let times = 0;
    let isErased = false;
    for (const layer of this.layers) {
      const isErasing = (layer.kind === 'pixels' && isSeenThrough(layer)) || ((layer.kind === 'shape' || layer.kind === 'picture') && layer.mix === ERASING);
      times += isErased && !isErasing ? 1 : 0;
      // Pixels are put in a hole of their own, and are painted after it.
      isErased = isErasing;
    }
    return times;
  }

  private startAgain(): void {
    this.layers = [];
    this.last = undefined;
    this.raster?.paint({ kind: 'blank' });
    this.rastered = 0;
  }

  /** Whether nothing of the canvas is beside this. */
  private isUnder({ x, y, width, height }: Pick<Box, 'x' | 'y' | 'width' | 'height'>): boolean {
    return x <= 0 && y <= 0 && x + width >= this.width && y + height >= this.height;
  }

  /** Leave out each box that a later one in the same place covers. */
  private tidy(): void {
    const places = new Set<string>();
    const isCovered = (box: Box) => {
      const place = `${box.x} ${box.y} ${box.width} ${box.height}`;
      if (places.has(place)) {
        return true;
      }
      if (box.color[3] === 1) {
        places.add(place);
      }
      return false;
    };
    const isKept = this.layers.map(() => true);
    for (let index = this.layers.length - 1; index >= 0; index--) {
      const layer = this.layers[index]!;
      if (layer.kind === 'grid') {
        layer.leaveOut(isCovered);
        isKept[index] = layer.count > 0;
      } else if (layer.kind === 'box') {
        isKept[index] = !isCovered(layer);
      }
    }
    this.rastered = isKept.slice(0, this.rastered).filter(Boolean).length;
    this.layers = this.layers.filter((_, index) => isKept[index]);
    this.last = undefined;
    this.tidied = this.size;
  }
}

function paintsOf(layers: readonly Layer[]): readonly Paint[] {
  return layers.flatMap((layer): readonly Paint[] => (layer.kind === 'grid' ? layer.boxes : [layer]));
}
