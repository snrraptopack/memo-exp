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
 * Lynx has none. On a phone this is an element of our own, which shows a picture that is drawn with the phone's canvas
 * (`phone-board.ts`). The desktop's Lynx takes no element of ours, so there it is an `<svg>` with all that was painted
 * (`desktop-board.ts`). What an app draws within a handler shows once, with the flush after it.
 *
 * Its `width` and `height` are how many pixels it has, and how large it is where the CSS does not say.
 *
 * The build brings this file to an app that has a `<canvas>` (`BROWSER_PARTS` in `src/build/native-build.ts`).
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { isPhone } from '../../lynx/platform';
import { onPage } from '../../lynx/tree/attached-page';
import { addKind } from '../../lynx/tree/elements';
import { beforeFlush } from '../../lynx/tree/flush';
import { SHOWN_EVENTS } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { Blob } from '../../lynx/web-platform/blob';
import { base64ToBytes } from '../../lynx/web-platform/bytes';
import { defineMissing } from '../../lynx/web-platform/define';
import { pageDocument } from '../../lynx/window/document';
import { PhoneBoard, makeWorkshop } from './phone-board';
import type { Apart, Board, Place } from './board';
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

/** What another kind of context than `2d` does with a canvas: WebGL's (`elements/webgl/`). It puts itself on the screen. */
export interface OtherDrawing {
  /** What `getContext()` gives. */
  readonly context: object;
  /** The canvas was given a size, which empties it. */
  sizeChanged(): void;
  /** What is on it now, as a picture that does not change with it. */
  picture(): Source;
  /** All of it as a file. */
  address(type: string, quality: number): string;
}

/** Makes one, which draws the picture at `place`, or null where there is none on this device. */
type MakeOther = (canvas: Canvas, place: Place, attributes: unknown) => OtherDrawing | null;

const otherKinds = new Map<string, MakeOther>();

/** Have a canvas know the context `kind`, for one whose code comes only to an app that uses it. */
export function addContext(kind: string, make: MakeOther): void {
  otherKinds.set(kind, make);
}

export class Canvas implements Surface {
  private readonly board: Board;
  private pen: CanvasRenderingContext2D | undefined;
  /** What draws on it, if it is not the pen, and what it was asked for as. */
  private other: { readonly kind: string; readonly drawing: OtherDrawing } | undefined;
  private isWaiting = false;
  private held: Held[] = [];
  /** What can be read while something waits (`readable`), and how much of `held` is on that. */
  private early: { readonly board: Apart; count: number } | undefined;
  /** What is on it as a picture, until something else is painted, and whether someone goes on using that. */
  private taken: Source | undefined;
  private isTakenKept = false;

  constructor(readonly node: NativeNode) {
    this.board = isPhone() ? new PhoneBoard(node.element!, this.width, this.height) : new DesktopBoard(node.element!, this.width, this.height);
  }

  get width(): number {
    return pixelsIn(this.node.getAttribute('width'), FIRST_WIDTH);
  }

  get height(): number {
    return pixelsIn(this.node.getAttribute('height'), FIRST_HEIGHT);
  }

  /** A canvas has one context for good. Null for another, and for one there is not, as an app asks for something less then. */
  getContext(kind: '2d', attributes?: unknown): CanvasRenderingContext2D | null;
  getContext(kind: string, attributes?: unknown): object | null;
  getContext(kind: string, attributes?: unknown): object | null {
    if (kind === '2d') {
      return this.other === undefined ? this.pen ??= new CanvasRenderingContext2D(this) : null;
    }
    const make = otherKinds.get(kind);
    if (make === undefined || this.pen !== undefined) {
      return null;
    }
    if (this.other === undefined) {
      const drawing = this.board.place === undefined ? null : make(this, this.board.place, attributes);
      this.other = drawing === null ? undefined : { kind, drawing };
    }
    return this.other?.kind === kind ? this.other.drawing.context : null;
  }

  /** Its `width` or `height` was set, which empties it, even where it is the same as before. */
  sizeChanged(): void {
    if (this.other !== undefined) {
      this.other.drawing.sizeChanged();
      return;
    }
    this.pen?.startAgain();
    this.held = [];
    this.early = undefined;
    this.board.startAgain(this.width, this.height);
    this.changed();
  }

  // ---- What is painted -------------------------------------------------------------------------

  paint(paint: Paint): void {
    if (paint.kind === 'blank') {
      // Whatever was to come is under it.
      this.held = [];
      this.early = undefined;
    }
    if (paint.kind === 'words' && !isPhone()) {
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
      this.early = undefined;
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
      this.paintNow(this.held.shift()!.make());
    }
  }

  private paintNow(paint: Paint | undefined): void {
    const shown = shownOf(paint);
    if (shown !== undefined) {
      this.board.paint(shown);
      this.changed();
    }
  }

  /** What was taken of it is not what is on it any more. */
  private forgetTaken(): void {
    if (this.taken !== undefined && !this.isTakenKept) {
      this.board.letGo(this.taken);
    }
    this.taken = undefined;
  }

  /** It is another picture now. It shows with the next flush, however much is still painted until then. */
  private changed(): void {
    this.forgetTaken();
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
    return this.readable.read(x, y, width, height);
  }

  /**
   * Where to read what is on it now. While words wait for their letters, what was painted after them waits too, so that it
   * will be over them. An app that reads at once finds it all the same, on a copy: only the words are missing there.
   */
  private get readable(): Apart {
    if (this.held.length === 0 || this.board.apart === undefined) {
      return this.board;
    }
    this.early ??= { board: this.board.apart(), count: 0 };
    const { early } = this;
    for (; early.count < this.held.length; early.count++) {
      const { isReady, make } = this.held[early.count]!;
      const shown = isReady ? shownOf(make()) : undefined;
      if (shown !== undefined) {
        early.board.paint(shown);
      }
    }
    return early.board;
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
    if (this.other !== undefined) {
      // Nobody says here when something else is drawn on it, so it is always looked at anew.
      this.forgetTaken();
    }
    if (this.taken === undefined) {
      this.taken = this.other?.drawing.picture() ?? this.board.picture();
      this.isTakenKept = false;
    }
    this.isTakenKept ||= isKept;
    return this.taken;
  }

  toDataURL(type: unknown = 'image/png', quality: unknown = 0.92): string {
    return this.width === 0 || this.height === 0 ? 'data:,' : (this.other?.drawing ?? this.readable).address(String(type), Number(quality));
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
    if (this.width > 0 && this.height > 0 && this.other === undefined && this.board.file !== undefined) {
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

/** What goes to the board for a paint: on the desktop, words are the shapes of their letters. */
function shownOf(paint: Paint | undefined): Paint | undefined {
  return paint?.kind === 'words' && !isPhone() ? shapeOfWords(paint) : paint;
}

/** A size as HTML reads it: `640`, and the first one again for what is no number. */
function pixelsIn(value: string | null, first: number): number {
  const read = Number.parseInt(value ?? '', 10);
  return Number.isNaN(read) || read < 0 ? first : read;
}

/** Have a page know the tag, and the names a browser has for what is drawn with. */
function install(): void {
  addKind('canvas', {
    create: (pageId) => __CreateElement(isPhone() ? 'auwla-canvas' : 'svg', pageId),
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

  if (!('fonts' in pageDocument)) {
    Object.assign(pageDocument, { fonts: documentFonts(isPhone) });
  }

  onPage(() => {
    if (isPhone()) {
      makeWorkshop();
    }
  });
}

// Before any of the app's modules run: the page's entry imports this file before them. The background thread shows none.
if (__MAIN_THREAD__) {
  install();
}
