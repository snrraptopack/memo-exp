/**
 * A canvas on the desktop, whose Lynx has none and takes no element of ours: an `<svg>` with all that was painted
 * (`sheet.ts`). Its pixels are made in the page, when an app asks for them.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { pixelRatio } from '../../lynx/platform';
import { beforeFlush } from '../../lynx/tree/flush';
import { placeNow } from '../../lynx/tree/measure';
import { ShownDrawing } from '../svg/shown-drawing';
import { svgOf, type Drawn } from './as-svg';
import type { Apart, Board } from './board';
import type { TextSize } from './context';
import type { Font, Paint } from './paint';
import type { Source } from './pictures';
import { Sheet } from './sheet';
import type { Still } from './still';
import { sizeOfWords } from './words';

export class DesktopBoard implements Board {
  private sheet: Sheet | undefined;
  /** What Lynx shows of it, and the text it was given last. */
  private readonly shown: ShownDrawing;
  private drawing = '';
  /** Whether a drawing waits for a picture in it, and whether more was painted meanwhile. */
  private isWaiting = false;
  private isBehind = false;

  constructor(private readonly element: ElementRef, private width: number, private height: number) {
    this.shown = new ShownDrawing(element);
  }

  startAgain(width: number, height: number): void {
    [this.width, this.height] = [width, height];
    this.sheet = undefined;
  }

  paint(paint: Paint): void {
    this.paints.add(paint);
  }

  show(): void {
    if (this.isWaiting) {
      this.isBehind = true;
      return;
    }
    const { width, height } = this;
    const { drawn, pending } = this.paints.showing();
    if (pending === undefined) {
      this.put(drawn, width, height);
      return;
    }
    // What is shown now stays until then. An app that goes on painting sees each such drawing, though it is behind.
    this.isWaiting = true;
    void pending.then(() => {
      beforeFlush(() => {
        this.isWaiting = false;
        if (isDestroyed()) {
          return;
        }
        this.put(drawn, width, height);
        if (this.isBehind) {
          this.isBehind = false;
          this.show();
        }
      });
    });
  }

  private put(drawn: Drawn, width: number, height: number): void {
    const drawing = svgOf(width, height, drawn);
    if (drawing !== this.drawing) {
      // Lynx reads and draws all of it again, even where it is the same.
      this.drawing = drawing;
      this.shown.show(drawing, this.paints.isOfBoxes);
    }
  }

  read(x: number, y: number, width: number, height: number): Uint8ClampedArray {
    return this.paints.pixels().read(x, y, width, height);
  }

  measure(text: string, font: Font): TextSize {
    return sizeOfWords(text, font);
  }

  address(type: string, quality: number): string {
    return this.paints.address(type, quality);
  }

  file(source: Source, type: string, quality: number): Promise<string> {
    return (source.bitmap as Still).file(type, quality);
  }

  picture(): Source {
    return { bitmap: this.paints.still(), pending: undefined };
  }

  apart(): Apart {
    const sheet = this.paints.copy();
    return {
      paint: (paint) => sheet.add(paint),
      read: (x, y, width, height) => sheet.pixels().read(x, y, width, height),
      address: (type, quality) => sheet.address(type, quality),
    };
  }

  letGo(): void {
    // It goes with the drawings that it is in.
  }

  private get paints(): Sheet {
    this.sheet ??= new Sheet(this.width, this.height, () => this.sharpness);
    return this.sheet;
  }

  /** In how many of the screen's pixels each of its own is shown, along one side. */
  private get sharpness(): number {
    const shown = placeNow(this.element)?.width ?? 0;
    // One that was not laid out may be shown later, most likely in its own size.
    return pixelRatio() * (shown > 0 ? shown / this.width : 1);
  }
}
