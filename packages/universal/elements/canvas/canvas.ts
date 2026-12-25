/**
 * `<canvas>`: a surface that the app draws on itself, as in a browser.
 *
 *     let board: HTMLCanvasElement | undefined;
 *     $effect(() => {
 *       const pen = board?.getContext('2d');
 *       pen?.fillRect(0, 0, 100, 100);
 *     });
 *     <canvas ref=board width={640} height={640} class="board" />
 *
 * Lynx has none. On Android this is an element of our own, which draws into a picture with Android's canvas, and is told
 * only what is new (`android/CanvasUI.java`). The desktop's Lynx takes no element of ours, so there it is an `<svg>` with
 * all that was painted (`sheet.ts`). What an app draws within a handler shows once, with the flush after it.
 *
 * Its `width` and `height` are how many pixels it has, and how large it is where the CSS does not say.
 *
 * The build brings this file to an app that has a `<canvas>` (`BROWSER_PARTS` in `src/build/native-build.ts`).
 */
import { isAndroid } from '../../lynx/platform';
import { addKind } from '../../lynx/tree/elements';
import { beforeFlush } from '../../lynx/tree/flush';
import { SHOWN_EVENTS } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Blob } from '../../lynx/web-platform/blob';
import { base64ToBytes } from '../../lynx/web-platform/bytes';
import { defineMissing } from '../../lynx/web-platform/define';
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { lineOf, sizeLine } from './android-lines';
import { CanvasGradient, CanvasRenderingContext2D, ImageData, lacks, type Surface, type TextSize } from './context';
import type { Font, Paint } from './paint';
import { Path2D } from './path';
import { Sheet } from './sheet';

const FIRST_WIDTH = 300;
const FIRST_HEIGHT = 150;

export class Canvas implements Surface {
  private pen: CanvasRenderingContext2D | undefined;
  /**
   * What is on it. On Android this goes once our element there has it all, which then forgets how the picture was made, as a
   * browser does. A canvas that is not on the page has no such element yet, or never: one that only makes a picture.
   */
  private sheet: Sheet | undefined;
  /** Whether Android's element was given anything, and what it is still to be told since. */
  private isTold = false;
  private lines: string[] = [];
  /** How often it was told something. An attribute with the same text again would say nothing new. */
  private told = 0;
  private isWaiting = false;
  /** What the desktop shows of it. */
  private drawing = '';

  constructor(readonly node: NativeNode) {}

  get width(): number {
    return pixelsIn(this.node.getAttribute('width'), FIRST_WIDTH);
  }

  get height(): number {
    return pixelsIn(this.node.getAttribute('height'), FIRST_HEIGHT);
  }

  getContext(kind: string): CanvasRenderingContext2D | null {
    if (kind !== '2d') {
      // As a browser without it. An app that can do with less asks for that next.
      return null;
    }
    this.pen ??= new CanvasRenderingContext2D(this);
    return this.pen;
  }

  /** Its `width` or `height` was set, which empties it, even where it is the same as before. */
  sizeChanged(): void {
    this.pen?.startAgain();
    if (this.sheet !== undefined) {
      this.sheet = new Sheet(this.width, this.height);
    }
    if (this.isTold) {
      this.lines = [sizeLine(this.width, this.height)];
    }
    if (this.isTold || this.sheet !== undefined) {
      this.showSoon();
    }
  }

  paint(paint: Paint): void {
    if (paint.kind === 'words' && !isAndroid()) {
      lacks('words on the desktop');
      return;
    }
    if (this.isTold) {
      this.lines.push(lineOf(paint));
    }
    if (!this.isTold || this.sheet !== undefined) {
      this.ownSheet.add(paint);
    }
    this.showSoon();
  }

  read(x: number, y: number, width: number, height: number): Uint8ClampedArray {
    const answer = this.ask('auwlaPixels', { x, y, width, height });
    return answer === undefined ? this.kept.pixels().read(x, y, width, height) : new Uint8ClampedArray(base64ToBytes(String(answer.pixels)));
  }

  measure(text: string, { size, weight, italic, families }: Font): TextSize {
    const answer = this.ask('auwlaMeasure', { text, size, weight, italic, families });
    if (answer !== undefined) {
      return answer as unknown as TextSize;
    }
    // Nothing here knows the letters, so about what they take on the whole.
    return { width: text.length * size * 0.5, ascent: size * 0.9, descent: size * 0.2 };
  }

  toDataURL(type = 'image/png', quality = 0.92): string {
    const answer = this.ask('auwlaPicture', { type: String(type), quality: Number(quality) });
    return answer === undefined ? this.kept.png() : String(answer.address);
  }

  toBlob(give: (blob: Blob | null) => void, type?: string, quality?: number): void {
    const [head, data] = this.toDataURL(type, quality).split(',') as [string, string];
    const blob = new Blob([base64ToBytes(data)], { type: head.slice('data:'.length, head.indexOf(';')) });
    // As in a browser, once the code that asks for it has run.
    setTimeout(() => give(blob), 0);
  }

  private get ownSheet(): Sheet {
    this.sheet ??= new Sheet(this.width, this.height);
    return this.sheet;
  }

  /** What can be read where Android's element does not answer. */
  private get kept(): Sheet {
    if (this.sheet === undefined && this.isTold) {
      console.warn('auwla: this <canvas> is not on the page any more, so there is nothing to read from it.');
      return new Sheet(this.width, this.height);
    }
    return this.ownSheet;
  }

  /** Have what is new show with the next flush, however much is still painted until then. */
  private showSoon(): void {
    if (!this.isWaiting) {
      this.isWaiting = true;
      beforeFlush(() => {
        this.isWaiting = false;
        if (this.node.element !== undefined && !isDestroyed()) {
          this.show();
        }
      });
    }
  }

  private show(): void {
    if (!isAndroid()) {
      const drawing = this.ownSheet.svg();
      if (drawing !== this.drawing) {
        // Lynx reads and draws all of it again, even where it is the same.
        this.drawing = drawing;
        __SetAttribute(this.node.element!, 'content', drawing);
      }
      return;
    }
    if (this.sheet !== undefined && !(this.isTold && this.isThere())) {
      // It gets all there is so far, as an element that is not on the page yet will only have what it was told last.
      this.isTold = true;
      this.lines = [sizeLine(this.width, this.height), ...this.sheet.all.map(lineOf)];
    }
    const lines = this.takeLines();
    if (lines !== '') {
      __SetAttribute(this.node.element!, 'draw', `${++this.told}\n${lines}`);
    }
  }

  private takeLines(): string {
    const lines = this.lines.join('\n');
    this.lines = [];
    return lines;
  }

  /** Whether Android's element is there and has all that was shown. From then on it alone knows what is on the canvas. */
  private isThere(): boolean {
    return this.ask('auwlaPixels', { x: 0, y: 0, width: 0, height: 0 }) !== undefined;
  }

  /**
   * Ask Android's element for something, which answers before this returns. It draws first what it was not yet told, as an
   * app may paint and read in one go. Undefined where there is no such element, or it is not on the page yet.
   */
  private ask(method: string, value: Record<string, unknown>): Record<string, unknown> | undefined {
    const { element } = this.node;
    if (!this.isTold || element === undefined || isDestroyed()) {
      return undefined;
    }
    let answer: Record<string, unknown> | undefined;
    const waiting = this.lines;
    __InvokeUIMethod(element, method, { ...value, draw: this.takeLines() }, ({ code, data }) => {
      if (code === 0) {
        answer = data as Record<string, unknown>;
      }
    });
    if (answer === undefined) {
      this.lines = waiting;
    } else {
      this.sheet = undefined;
    }
    return answer;
  }
}

/** A size as HTML reads it: `640`, and the first one again for what is no number. */
function pixelsIn(value: string | null, first: number): number {
  const read = Number.parseInt(value ?? '', 10);
  return Number.isNaN(read) || read < 0 ? first : read;
}

/** Have a page know the tag, and the names a browser has for what is drawn with. */
function install(): void {
  addKind('canvas', {
    create: (pageId) => __CreateElement(isAndroid() ? 'auwla-canvas' : 'svg', pageId),
    made(node) {
      node.canvas = new Canvas(node);
    },
    events: SHOWN_EVENTS,
    attributeChanged(node, name) {
      if (name === 'width' || name === 'height') {
        node.canvas!.sizeChanged();
      }
    },
    /** Its own size, as the variables that its rule in `html.css` reads, which any style of the app's wins over. */
    attributeStyle(attribute) {
      const [width, height] = [pixelsIn(attribute('width'), FIRST_WIDTH), pixelsIn(attribute('height'), FIRST_HEIGHT)];
      return `--auwla-canvas-width: ${width}px; --auwla-canvas-ratio: ${width} / ${height}; `;
    },
  });

  defineMissing('Path2D', Path2D);
  defineMissing('ImageData', ImageData);
  defineMissing('CanvasGradient', CanvasGradient);
  defineMissing('CanvasRenderingContext2D', CanvasRenderingContext2D);
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread shows none.
if (__MAIN_THREAD__) {
  install();
}
