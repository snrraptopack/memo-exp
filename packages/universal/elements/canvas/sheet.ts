/**
 * What is on a canvas, kept as what was painted.
 *
 * A browser's canvas forgets how it came to look as it does: it has only pixels. An `<svg>` needs every paint again each
 * time, so what nobody can see any more has to go, or an app that paints all day would become slower all day:
 *
 * - what is under a box that covers the whole canvas, or was cleared;
 * - a square under another in the same place of a grid (`box-grid.ts`), and now and then any box under another in its place;
 * - and where there is still too much (`MOST_KEPT`), or something that an `<svg>` cannot say, all of it so far becomes one
 *   picture, and the list begins again on top of that.
 */
import { bytesToBase64 } from '../../lynx/web-platform/bytes';
import { fitsSvg, svgOf } from './as-svg';
import { BoxGrid } from './box-grid';
import { combined } from './matrix';
import type { Box, Paint } from './paint';
import { pngOf } from './png';
import { Raster } from './raster';

const MOST_KEPT = 3000;

/** One paint, or many squares that were painted one after another. */
export type Layer = Paint | BoxGrid;

export class Sheet {
  /** The paints in order. Only the last one may still change, if it is a grid. */
  private layers: Layer[] = [];
  /** How much there was when it was last looked through for what is covered. */
  private tidied = 0;
  /** The layers in the drawing that is shown. */
  private shown: readonly Layer[] = [];
  /** The picture of what was there before the list, if there was anything. */
  private before: string | undefined;
  /** The pixels, and how many layers are on them. */
  private raster: Raster | undefined;
  private rastered = 0;

  constructor(readonly width: number, readonly height: number) {}

  /** The paints that make what is there, before any of them became a picture. */
  get all(): readonly Paint[] {
    return this.layers.flatMap((layer): readonly Paint[] => (layer.kind === 'grid' ? layer.boxes : [layer]));
  }

  add(paint: Paint): void {
    if (paint.kind === 'box') {
      const last = this.layers[this.layers.length - 1];
      if (last?.kind === 'grid' && last.put(paint)) {
        return;
      }
      if (this.isUnder(paint)) {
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
    } else if (paint.kind === 'shape' && paint.shadow !== undefined) {
      this.addShadow(paint);
    }
    this.layers.push(paint);
    if (this.layers.length > this.tidied * 2 + MOST_KEPT) {
      // A canvas that is on no page, or paints a great deal in one go.
      this.tidy();
    }
  }

  /** The drawing for the desktop to show. */
  svg(): string {
    if (this.size > this.tidied * 1.5 + 200) {
      this.tidy();
    }
    if (this.size > MOST_KEPT || !this.layers.every((layer) => layer.kind === 'grid' || fitsSvg(layer))) {
      this.before = this.png();
      this.layers = [];
      this.tidied = 0;
      this.rastered = 0;
    }
    const drawing = svgOf(this.width, this.height, this.before, this.layers, this.shown);
    this.shown = [...this.layers];
    return drawing;
  }

  /** The address of a picture with what is on it. */
  png(): string {
    const { data } = this.pixels();
    return `data:image/png;base64,${bytesToBase64(pngOf(data, this.width, this.height))}`;
  }

  /** What is on it as pixels. */
  pixels(): Raster {
    const raster = this.raster ??= new Raster(this.width, this.height);
    const last = this.layers[this.rastered - 1];
    if (last?.kind === 'grid' && !last.isRastered) {
      // It got more squares since, and is still on top.
      this.rastered--;
    }
    for (; this.rastered < this.layers.length; this.rastered++) {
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

  private startAgain(): void {
    this.layers = [];
    this.before = undefined;
    this.raster?.paint({ kind: 'blank' });
    this.rastered = 0;
  }

  private isUnder({ x, y, width, height, color }: Box): boolean {
    return color[3] === 1 && x <= 0 && y <= 0 && x + width >= this.width && y + height >= this.height;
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
    this.tidied = this.size;
  }

  /** A shadow with a sharp edge is the same shape again, beside it. A soft one is left out: nothing here can draw it. */
  private addShadow(paint: Paint & { readonly kind: 'shape' }): void {
    const { shadow, ...shape } = paint;
    if (shadow!.blur === 0) {
      this.layers.push({ ...shape, style: shadow!.color, matrix: combined([1, 0, 0, 1, shadow!.x, shadow!.y], shape.matrix) });
    }
  }
}
