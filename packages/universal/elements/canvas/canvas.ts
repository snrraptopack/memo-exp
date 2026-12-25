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
 * Lynx has none. On Android this is an element of our own, which shows a picture that is drawn with Android's canvas
 * (`android-board.ts`). The desktop's Lynx takes no element of ours, so there it is an `<svg>` with all that was painted
 * (`desktop-board.ts`). What an app draws within a handler shows once, with the flush after it.
 *
 * Its `width` and `height` are how many pixels it has, and how large it is where the CSS does not say.
 *
 * The build brings this file to an app that has a `<canvas>` (`BROWSER_PARTS` in `src/build/native-build.ts`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { isAndroid } from '../../lynx/platform';
import { onPage } from '../../lynx/tree/attached-page';
import { addKind } from '../../lynx/tree/elements';
import { beforeFlush } from '../../lynx/tree/flush';
import { SHOWN_EVENTS } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Blob } from '../../lynx/web-platform/blob';
import { base64ToBytes } from '../../lynx/web-platform/bytes';
import { defineMissing } from '../../lynx/web-platform/define';
import { AndroidBoard, makeWorkshop } from './android-board';
import type { Board } from './board';
import { CanvasRenderingContext2D, ImageData, type Surface, type TextSize } from './context';
import { DesktopBoard } from './desktop-board';
import type { Font, Paint } from './paint';
import { Path2D } from './path';
import { picturesAreDrawn, type Source } from './pictures';
import { CanvasGradient, CanvasPattern } from './styles';
import { documentFonts, fontPending, shapeOfWords } from './words';

const FIRST_WIDTH = 300;
const FIRST_HEIGHT = 150;

/** What is painted after something that is not there yet: in order, each once all before it is there. */
interface Held {
  isReady: boolean;
  /** Done when it is ready, or never to be had. Undefined for what only waits for those before it. */
  readonly done?: Promise<void>;
  readonly make: () => Paint | undefined;
}

export class Canvas implements Surface {
  private readonly board: Board;
  private pen: CanvasRenderingContext2D | undefined;
  private isWaiting = false;
  private held: Held[] = [];
  /** What is on it as a picture, until something else is painted, and whether someone goes on using that. */
  private taken: Source | undefined;
  private isTakenKept = false;

  constructor(readonly node: NativeNode) {
    this.board = isAndroid() ? new AndroidBoard(node.element!, this.width, this.height) : new DesktopBoard(node.element!, this.width, this.height);
  }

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
    this.held = [];
    this.board.startAgain(this.width, this.height);
    this.changed();
  }

  // ---- What is painted -------------------------------------------------------------------------

  paint(paint: Paint): void {
    if (paint.kind === 'blank') {
      // Whatever was to come is under it.
      this.held = [];
    }
    if (paint.kind === 'words' && !isAndroid()) {
      // Its Lynx has no words in a drawing, so they are drawn as the outlines of their letters, once those are read.
      const pending = fontPending(paint.font, paint.text);
      if (pending !== undefined) {
        this.paintAfter(pending, () => paint);
        return;
      }
    }
    this.paintNext(paint);
  }

  paintAfter(pending: Promise<void>, make: () => Paint | undefined): void {
    const held: Held = { isReady: false, done: pending, make };
    this.held.push(held);
    void pending.then(() => {
      held.isReady = true;
      this.release();
    });
  }

  /** Paint this, or have it wait for what is painted before it. */
  private paintNext(paint: Paint): void {
    if (this.held.length > 0) {
      this.held.push({ isReady: true, make: () => paint });
    } else {
      this.paintNow(paint);
    }
  }

  /** Paint what waited, as far as it is there now. */
  private release(): void {
    while (this.held[0]?.isReady === true) {
      const paint = this.held.shift()!.make();
      if (paint !== undefined) {
        this.paintNow(paint);
      }
    }
  }

  private paintNow(paint: Paint): void {
    const shown = paint.kind === 'words' && !isAndroid() ? shapeOfWords(paint) : paint;
    if (shown !== undefined) {
      this.board.paint(shown);
      this.changed();
    }
  }

  /** It is another picture now. It shows with the next flush, however much is still painted until then. */
  private changed(): void {
    if (this.taken !== undefined) {
      if (!this.isTakenKept) {
        this.board.letGo(this.taken);
      }
      this.taken = undefined;
    }
    if (!this.isWaiting) {
      this.isWaiting = true;
      beforeFlush(() => {
        this.isWaiting = false;
        if (!isDestroyed()) {
          this.board.show();
        }
      });
    }
  }

  // ---- What is read ----------------------------------------------------------------------------

  read(x: number, y: number, width: number, height: number): Uint8ClampedArray {
    return this.board.read(x, y, width, height);
  }

  measure(text: string, font: Font): TextSize {
    return this.board.measure(text, font);
  }

  /** What is on it now, for a canvas to draw. `isKept` for a pattern or an `ImageBitmap`, which go on using it. */
  snapshot(isKept: boolean): Source {
    if (this.width === 0 || this.height === 0) {
      throw new DOMException('there is nothing to draw of a canvas without a width and a height.', 'InvalidStateError');
    }
    if (this.held.length > 0) {
      let source: Source | undefined;
      const pending = Promise.all(this.held.map(({ done }) => done)).then(async () => {
        source = this.snapshot(isKept);
        await source.pending;
      });
      return { get bitmap() { return source?.bitmap; }, pending };
    }
    if (this.taken === undefined) {
      this.taken = this.board.picture();
      this.isTakenKept = false;
    }
    this.isTakenKept ||= isKept;
    return this.taken;
  }

  toDataURL(type: unknown = 'image/png', quality: unknown = 0.92): string {
    return this.width === 0 || this.height === 0 ? 'data:,' : this.board.address(String(type), Number(quality));
  }

  toBlob(give: (blob: Blob | null) => void, type?: string, quality?: number): void {
    void this.fileOf(type ?? 'image/png', quality ?? 0.92).then((address) => {
      const [head, data] = address.split(',') as [string, string];
      give(data === '' ? null : new Blob([base64ToBytes(data)], { type: head.slice('data:'.length, head.indexOf(';')) }));
    }, (error: Error) => {
      console.error(`auwla: a <canvas> could not be made a file: ${error.message}`);
      give(null);
    });
  }

  /** The address of a file with what is on it now, also of what still waits for a picture or a font. */
  private async fileOf(type: string, quality: number): Promise<string> {
    if (this.width > 0 && this.height > 0 && this.board.file !== undefined) {
      const source = this.snapshot(false);
      await source.pending;
      return await this.board.file(source, type, quality);
    }
    if (this.held.length > 0) {
      await Promise.all(this.held.map(({ done }) => done));
    }
    return this.toDataURL(type, quality);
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
  defineMissing('CanvasPattern', CanvasPattern);
  defineMissing('CanvasRenderingContext2D', CanvasRenderingContext2D);

  picturesAreDrawn();

  const pageDocument = (globalThis as unknown as { readonly __auwlaDocument?: object }).__auwlaDocument;
  if (pageDocument !== undefined && !('fonts' in pageDocument)) {
    Object.assign(pageDocument, { fonts: documentFonts(isAndroid) });
  }

  onPage(() => {
    if (isAndroid()) {
      makeWorkshop();
    }
  });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread shows none.
if (__MAIN_THREAD__) {
  install();
}
