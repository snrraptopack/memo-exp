/**
 * What code asks of an `<img>`: whether it has loaded, how large its picture is, and to wait for it.
 *
 *     const photo = new Image();
 *     photo.onload = () => pen.drawImage(photo, 0, 0);
 *     photo.src = '/photo.jpg';
 *
 * Lynx loads a picture as it shows it, and tells `load` then. One that code made is on no page, and Lynx never loads it. So
 * the host does (`apis/pictures/`), and the event is sent here. Should it come to the page later, Lynx loads it once more,
 * which is no news (`isEcho`).
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { wholeAddress } from '../../lynx/tree/default-actions';
import type { NativeNode } from '../../lynx/tree/native-tree';

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A picture's file, which the host loads (`PictureFile`, `elements/canvas/pictures.ts`). */
export interface LoadedFile {
  readonly bitmap: Size | undefined;
  readonly error: Error | undefined;
  /** Done when it is there, or not to be had. */
  readonly done: Promise<void>;
}

let fileAt: ((address: string) => LoadedFile) | undefined;

/** Have pictures loaded by `load` where Lynx does not (`apis/pictures/page.ts`). */
export function loadPicturesBy(load: typeof fileAt): void {
  fileAt = load;
}

/** Whether the app asks about pictures in code. */
export function asksAboutPictures(): boolean {
  return fileAt !== undefined;
}

/** The size of the picture, as Lynx has it in the `detail` of its `load`. */
export function sizeIn(detail: unknown): Size | undefined {
  const { width, height } = (detail ?? {}) as Partial<Size>;
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? { width, height } : undefined;
}

type Outcome = 'load' | 'error';

export class Loading {
  /** The size of the picture in pixels, once it is known. */
  natural: Size | undefined;
  /** The file, of a picture that code made. */
  private file: LoadedFile | undefined;
  /** How it went, once the handlers were told. */
  private outcome: Outcome | undefined;
  private readonly handlers: Partial<Record<Outcome, (() => void) | null>> = {};
  /** Code made it, with `new Image()` or `document.createElement('img')`. */
  private isMadeInCode = false;

  constructor(private readonly node: NativeNode) {}

  madeInCode(): void {
    this.isMadeInCode = true;
  }

  /** Its `src` is another. */
  begin(): void {
    this.natural = undefined;
    this.outcome = undefined;
    this.file = undefined;
    if (this.address === '' || !this.isMadeInCode || fileAt === undefined || this.node.isConnected) {
      return;
    }
    const file = fileAt(this.address);
    this.file = file;
    void file.done.then(() => {
      // Its `src` may be another by now, or Lynx was quicker.
      if (this.file === file && this.outcome === undefined) {
        const outcome = file.error === undefined ? 'load' : 'error';
        this.note(outcome, file.bitmap);
        this.node.runFromPage(() => this.node.fire(outcome, false));
      }
    });
  }

  /** Lynx tells of `event`. Whether that is no news, as the handlers were told already. */
  isEcho({ type, detail }: ElementEvent): boolean {
    const wasTold = this.outcome !== undefined && this.file !== undefined;
    this.note(type === 'error' ? 'error' : 'load', sizeIn(detail));
    return wasTold;
  }

  private note(outcome: Outcome, size: Size | undefined): void {
    this.outcome = outcome;
    this.natural ??= size;
  }

  get complete(): boolean {
    return this.address === '' || this.outcome !== undefined || this.natural !== undefined;
  }

  /** Done once it can be drawn. */
  async decode(): Promise<void> {
    const file = this.file ?? (this.address === '' ? undefined : fileAt?.(this.address));
    await file?.done;
    if (file === undefined || file.error !== undefined) {
      throw new DOMException(`the picture cannot be read: ${file?.error?.message ?? 'it has no address.'}`, 'EncodingError');
    }
    this.natural ??= file.bitmap;
  }

  handler(event: Outcome): (() => void) | null {
    return this.handlers[event] ?? null;
  }

  /** `img.onload = …`, which takes the place of the one before. */
  setHandler(event: Outcome, handler: unknown): void {
    const before = this.handlers[event];
    if (before) {
      this.node.removeEventListener(event, before);
    }
    this.handlers[event] = typeof handler === 'function' ? handler as () => void : null;
    if (typeof handler === 'function') {
      this.node.addEventListener(event, handler as () => void);
    }
  }

  private get address(): string {
    const written = this.node.getAttribute('src') ?? '';
    return written === '' ? '' : wholeAddress(written);
  }
}
