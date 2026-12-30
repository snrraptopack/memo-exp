/**
 * What was on a canvas at one moment, as a picture that does not change with it: to be drawn on another canvas, or on the
 * same one in place of all that made it. Only for the desktop; Android keeps its own (`android-board.ts`).
 *
 * At first it is still the drawing it came from, so it takes no time to make and is as sharp as what it was made of. It
 * becomes a picture (`settle`) when it is drawn often enough, or made of so much, that Lynx would be slow to draw it
 * again and again:
 *
 * - Lynx draws it once itself, in as many pixels as the screen has, so it looks the same as before;
 * - or it is made of pixels already, for what an `<svg>` cannot say, and the host makes a file of those.
 *
 * Both take a moment, while the canvas goes on showing what it showed.
 */
import { callHost } from '../../lynx/host/host-calls';
import { pixelRatio } from '../../lynx/platform';
import { goesBeyond, imageText, svgOf, usedBy, timesOf, withinText, type Drawn } from './as-svg';
import { drawnSvg, isWhole, roomFor } from './offscreen';
import type { Bitmap, Paint, Pixmap } from './paint';
import { newName, pixelsIn, pixmapOf, type HostPixels } from './pictures';
import { Raster } from './raster';
import type { Layer } from './sheet';

/** One that is made of more things than this becomes a picture when there is much to draw. */
export const MOST_PARTS = 1000;

/** How many things a drawing may have, with those in its pictures, each as often as it is there. */
const MOST_DRAWN = 20_000;

/** How many pixels a picture may have that is sharper than the canvas itself. */
const MOST_PIXELS = 8_000_000;

/** How much there is to draw: things of its own, and how often each of its pictures is there. */
interface Weight {
  readonly own: number;
  readonly pictures: ReadonlyMap<Bitmap, number>;
}

const NOTHING: Weight = { own: 0, pictures: new Map() };

/**
 * What to paint for the pixels, and on what: on the picture that the same canvas gave before, or on nothing. A canvas that
 * is drawn on itself for each frame would otherwise paint all it ever had for each of them.
 */
export interface Making {
  readonly paints: readonly Paint[];
  readonly base?: Still;
}

/** A file that Lynx drew, with each of the canvas's pixels in `scale` by `scale`, and how much of the canvas's size it has. */
interface Shot {
  readonly address: string;
  readonly across: number;
  readonly down: number;
  readonly scale: number;
}

export class Still implements Bitmap {
  readonly id: string;
  svg: string;
  uses: readonly Bitmap[];
  parts: number;
  /** How many pictures are in each other here. None are once it is a file. */
  depth: number;
  /** How its pixels are made, until something asks for them. */
  private making: Making | undefined;
  private read: Pixmap | undefined;
  private given: HostPixels | undefined;
  private settling: Promise<void> | undefined;
  /** Whether it is made of pixels, and there is nothing to show of it before the host has made a file of them. */
  private isUnseen: boolean;

  private constructor(readonly width: number, readonly height: number, id: string, { svg, uses }: Drawn, private weight: Weight, private readonly isOfBoxes: boolean) {
    this.id = id;
    this.svg = svg;
    this.uses = uses;
    this.isUnseen = false;
    this.depth = 1 + uses.reduce((most, one) => Math.max(most, one instanceof Still ? one.depth : 0), 0);
    this.parts = 1;
    this.count();
  }

  /** From what was painted: as `draw` writes it for the name that it is given, and as `making` says for its pixels. */
  static ofPaints(width: number, height: number, layers: readonly Layer[], making: Making, draw: (id: string) => Drawn): Still {
    const id = newName();
    const isOfBoxes = (making.base?.isOfBoxes ?? true) && making.paints.every(({ kind }) => kind === 'box');
    const { svg, uses } = draw(id);
    // An `<svg>` shows all that is in it, and a picture ends at its edges.
    const cut = goesBeyond(layers, width, height) ? withinText(`${id}-all`, width, height, svg) : svg;
    const still = new Still(width, height, id, { svg: cut, uses }, weightOf(layers), isOfBoxes);
    still.making = making;
    return still;
  }

  static ofPixels(width: number, height: number, data: Uint8ClampedArray): Still {
    const still = new Still(width, height, newName(), { svg: '', uses: [] }, NOTHING, false);
    still.read = { width, height, data };
    still.isUnseen = true;
    return still;
  }

  get pixels(): Pixmap | undefined {
    // Each one that this goes on from, the first of them first, as what was painted since may have that in it.
    const missing: Still[] = [];
    for (let still: Still | undefined = this; still?.making !== undefined && still.read === undefined; still = still.making.base) {
      missing.unshift(still);
    }
    missing.forEach((still) => still.makePixels());
    if (this.read === undefined && this.given !== undefined) {
      this.read = pixmapOf(this.given);
      this.given = undefined;
    }
    return this.read;
  }

  private makePixels(): void {
    const { paints, base } = this.making!;
    const raster = new Raster(this.width, this.height);
    if (base !== undefined) {
      raster.paint({ kind: 'pixels', x: 0, y: 0, ...base.pixels! });
    }
    paints.forEach((paint) => raster.paint(paint));
    this.read = { width: this.width, height: this.height, data: raster.data };
    this.making = undefined;
  }

  /** Whether it is all straight boxes, whose edges stay hard however much larger it is drawn. */
  get isSharp(): boolean {
    return this.settling === undefined && this.isOfBoxes;
  }

  /** Reckon anew how much there is to draw, as some of its pictures may have become files. */
  count(): void {
    this.parts = 1 + sumOf(this.weight);
  }

  /** Whether this has to become a picture before it can be shown. */
  isToSettle(isMuch: boolean): boolean {
    return this.isUnseen || (isMuch && this.parts > MOST_PARTS);
  }

  /** Become a picture. `sharpness` is how many pixels of the screen each of its own is shown in, along one side. */
  settle(sharpness = pixelRatio()): Promise<void> {
    this.settling ??= this.becomePicture(sharpness).catch((error: Error) => {
      console.error(`auwla: a part of a <canvas> could not be made a picture: ${error.message}`);
      this.isUnseen = false;
    });
    return this.settling;
  }

  private async becomePicture(sharpness: number): Promise<void> {
    await settled(this.uses, true, sharpness);
    if (!this.isUnseen) {
      const before: Drawn = { svg: this.svg, uses: this.uses };
      const shot = await this.shotFor(sharpness, before);
      if (shot !== undefined) {
        const { address, across, down, scale } = shot;
        this.become(imageText(address, Math.round(across * scale), Math.round(down * scale), across, down));
        // Nobody has to wait for these: until they are there, the pixels are made here.
        void this.readPixels(shot, before);
        return;
      }
    }
    this.become(imageText(await this.file('image/png', 1), this.width, this.height));
  }

  private become(image: string): void {
    this.svg = image;
    this.uses = [];
    this.depth = 0;
    this.weight = NOTHING;
    this.count();
    this.isUnseen = false;
  }

  /**
   * Drawn by Lynx to be shown that sharp: pixel for pixel as the screen has it, so that it looks as it did before. Where
   * that comes to no whole pixels it is a little sharper. It is never less sharp than the canvas itself.
   */
  private async shotFor(sharpness: number, drawn: Drawn): Promise<Shot | undefined> {
    const exact = Math.max(1, sharpness);
    const most = Math.max(1, Math.sqrt(MOST_PIXELS / (this.width * this.height)));
    for (const scale of [exact, Math.ceil(exact), Math.floor(most)]) {
      const shot = scale <= most ? await this.shot(scale, drawn) : undefined;
      if (shot !== undefined) {
        return shot;
      }
    }
    return undefined;
  }

  /** Drawn by Lynx, each of its pixels in `scale` by `scale`. Undefined where that fills no whole pixels. */
  private async shot(scale: number, drawn: Drawn): Promise<Shot | undefined> {
    // What it needs to fill whole pixels is beside it, and empty.
    const [across, down] = [roomFor(this.width, (size) => isWhole(size * scale)), roomFor(this.height, (size) => isWhole(size * scale))];
    if (across === undefined || down === undefined) {
      return undefined;
    }
    const size = scale / pixelRatio();
    const address = await drawnSvg(svgOf(this.width, this.height, drawn, across, down), across * size, down * size);
    return address === undefined ? undefined : { address, across, down, scale };
  }

  /** Have one pixel for each of the canvas's, for an app that reads them, from what Lynx makes of what was `drawn`. */
  private async readPixels(shown: Shot, drawn: Drawn): Promise<void> {
    if (this.read !== undefined) {
      return;
    }
    const exact = shown.scale === 1 ? shown : await this.shot(1, drawn).catch(() => undefined);
    const pixels = exact === undefined ? undefined : await pixelsIn(exact.address, this.width, this.height).catch(() => undefined);
    // An app may have read them meanwhile.
    if (this.read === undefined && pixels?.width === this.width && pixels.height === this.height) {
      this.given = pixels;
      this.making = undefined;
    }
  }

  /** The address of a file of it, in one of the types that the host can write: `toBlob()`. */
  async file(type: string, quality: number): Promise<string> {
    const { width, height } = this;
    if (!this.isUnseen && this.read === undefined) {
      await settled(this.uses, true, pixelRatio());
      const shot = await this.shot(1, this);
      if (shot !== undefined) {
        return await callHost('pictures', 'encode', { address: shot.address, width, height, type, quality }) as string;
      }
    }
    const { data } = this.pixels!;
    const buffer = data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
    return await callHost('pictures', 'encode', { data: buffer, width, height, type, quality }) as string;
  }
}

/**
 * What to wait for before `drawn`, made of `layers`, can be shown. Undefined if it can be now, which is nearly always.
 * `sharpnessOf` tells in how many of the screen's pixels each of the canvas's is shown, along one side.
 */
export function pendingFor({ uses }: Drawn, layers: readonly Layer[], sharpnessOf: () => number): Promise<void> | undefined {
  const isMuch = sumOf(weightOf(layers)) > MOST_DRAWN;
  return isMuch || stillsIn(uses).some((still) => still.isToSettle(false)) ? settled(uses, isMuch, sharpnessOf()) : undefined;
}

/** Have these and what is in them be ready to be drawn. */
async function settled(uses: readonly Bitmap[], isMuch: boolean, sharpness: number): Promise<void> {
  // The innermost first: what is made of one that became a picture has little to draw itself.
  for (const still of stillsIn(uses)) {
    still.count();
    if (still.isToSettle(isMuch)) {
      await still.settle(sharpness);
    }
  }
}

/** All of them, and those that they are made of, each once, after those. */
function stillsIn(uses: readonly Bitmap[]): Still[] {
  const all = new Set<Still>();
  const seen = new Set<Bitmap>();
  const add = (bitmap: Bitmap) => {
    if (!seen.has(bitmap)) {
      seen.add(bitmap);
      bitmap.uses.forEach(add);
      if (bitmap instanceof Still) {
        all.add(bitmap);
      }
    }
  };
  uses.forEach(add);
  return [...all];
}

function weightOf(layers: readonly Layer[]): Weight {
  let own = 0;
  const pictures = new Map<Bitmap, number>();
  for (const layer of layers) {
    const used = layer.kind === 'grid' ? [] : usedBy(layer);
    if (layer.kind === 'grid' || used.length === 0) {
      own++;
    }
    for (const bitmap of used) {
      pictures.set(bitmap, (pictures.get(bitmap) ?? 0) + timesOf(layer as Paint));
    }
  }
  return { own, pictures };
}

function sumOf({ own, pictures }: Weight): number {
  let sum = own;
  for (const [bitmap, times] of pictures) {
    sum += times * bitmap.parts;
  }
  return sum;
}
