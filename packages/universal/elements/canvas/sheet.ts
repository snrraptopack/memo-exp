/**
 * What is on a canvas, kept as what was painted.
 *
 * A browser's canvas forgets how it came to look as it does: it has only pixels. An `<svg>` needs every paint again each
 * time, so what nobody can see any more has to go, or an app that paints all day would become slower all day:
 *
 * - what is under a box that covers the whole canvas, or was cleared;
 * - a box under another in the same place, as in a drawing of squares;
 * - and where there is still too much (`MOST_KEPT`), or something that an `<svg>` cannot say, all of it so far becomes one
 *   picture, and the list begins again on top of that.
 */
import { bytesToBase64 } from '../../lynx/web-platform/bytes';
import { fitsSvg, svgOf } from './as-svg';
import { combined } from './matrix';
import type { Box, Paint } from './paint';
import { pngOf } from './png';
import { Raster } from './raster';

const MOST_KEPT = 3000;

export class Sheet {
  /** The paints in order, with a null for each that another one covers. */
  private paints: (Paint | null)[] = [];
  private covered = 0;
  /** Where the last box in each place is in the list. */
  private boxes = new Map<string, number>();
  /** The picture of what was there before the list, if there was anything. */
  private before: string | undefined;
  /** The pixels, and how much of the list is on them. */
  private raster: Raster | undefined;
  private rastered = 0;

  constructor(readonly width: number, readonly height: number) {}

  /** The paints that make what is there, before any of them became a picture. */
  get all(): readonly Paint[] {
    return this.paints.filter((paint) => paint !== null);
  }

  add(paint: Paint): void {
    if (paint.kind === 'blank' || (paint.kind === 'box' && this.isUnder(paint))) {
      this.paints = [];
      this.covered = 0;
      this.boxes.clear();
      this.before = undefined;
      this.raster?.paint({ kind: 'blank' });
      this.rastered = 0;
      if (paint.kind === 'blank') {
        return;
      }
    }

    if (paint.kind === 'box') {
      this.leaveOutUnder(paint);
    } else if (paint.kind === 'shape' && paint.shadow !== undefined) {
      this.addShadow(paint);
    }
    this.paints.push(paint);
  }

  /** The drawing for the desktop to show. */
  svg(): string {
    if (this.paints.length - this.covered > MOST_KEPT || !this.paints.every((paint) => paint === null || fitsSvg(paint))) {
      this.before = this.png();
      this.paints = [];
      this.covered = 0;
      this.boxes.clear();
      this.rastered = 0;
    }
    return svgOf(this.width, this.height, this.before, this.paints);
  }

  /** The address of a picture with what is on it. */
  png(): string {
    const { data } = this.pixels();
    return `data:image/png;base64,${bytesToBase64(pngOf(data, this.width, this.height))}`;
  }

  /** What is on it as pixels. */
  pixels(): Raster {
    this.raster ??= new Raster(this.width, this.height);
    for (; this.rastered < this.paints.length; this.rastered++) {
      const paint = this.paints[this.rastered];
      if (paint != null) {
        this.raster.paint(paint);
      }
    }
    return this.raster;
  }

  private isUnder({ x, y, width, height, color }: Box): boolean {
    return color[3] === 1 && x <= 0 && y <= 0 && x + width >= this.width && y + height >= this.height;
  }

  private leaveOutUnder(box: Box): void {
    const place = `${box.x} ${box.y} ${box.width} ${box.height}`;
    const under = this.boxes.get(place);
    if (under !== undefined && box.color[3] === 1) {
      this.paints[under] = null;
      this.covered++;
    }
    if (this.covered > 200 && this.covered > this.paints.length / 2) {
      this.closeUp();
    }
    this.boxes.set(place, this.paints.length);
  }

  /** Take the empty places out of the list. */
  private closeUp(): void {
    this.rastered = this.paints.slice(0, this.rastered).filter((paint) => paint !== null).length;
    this.paints = this.paints.filter((paint) => paint !== null);
    this.covered = 0;
    this.boxes = new Map();
    this.paints.forEach((paint, index) => {
      if (paint?.kind === 'box') {
        this.boxes.set(`${paint.x} ${paint.y} ${paint.width} ${paint.height}`, index);
      }
    });
  }

  /** A shadow with a sharp edge is the same shape again, beside it. A soft one is left out: nothing here can draw it. */
  private addShadow(paint: Paint & { readonly kind: 'shape' }): void {
    const { shadow, ...shape } = paint;
    if (shadow!.blur === 0) {
      this.paints.push({ ...shape, style: shadow!.color, matrix: combined([1, 0, 0, 1, shadow!.x, shadow!.y], shape.matrix) });
    }
  }
}
