/**
 * Making a picked photo smaller, the way a web app does before it sends one:
 *
 *     const picture = await createImageBitmap(file);
 *     const canvas = new OffscreenCanvas(width, height);
 *     canvas.getContext('2d').drawImage(picture, 0, 0, width, height);
 *     const smaller = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
 *
 * The phone does it (`FilesApi.java`), which has the photo already. Of a canvas there is only this much: pictures drawn
 * on one another. Any other method is missing, so an app that asks for it gets an error, as in a browser without it.
 */
import { HostPiece, type Blob as PageBlob } from '../web-platform/blob';
import { defineMissing } from '../web-platform/define';
import { fileOf, type HostFile } from './files';
import { callHost } from './host-calls';

/** One picture on a canvas: which part of it, and where it goes. */
interface Drawing {
  readonly file: number;
  readonly from: readonly number[];
  readonly to: readonly number[];
}

/** How good a JPEG or WebP is when the app does not say, as in Chrome. */
const QUALITY = 0.92;

class ImageBitmap {
  /** `file` is the host's number for it, or null once it is closed. */
  constructor(public file: number | null, public width: number, public height: number) {}

  /** The app needs it no more. The file stays, as others may use it. */
  close(): void {
    this.file = null;
    this.width = 0;
    this.height = 0;
  }
}

/** A picture's size, and which file it is. */
async function createImageBitmap(source: PageBlob): Promise<ImageBitmap> {
  const [piece] = source.pieces ?? [];
  if (!(piece instanceof HostPiece) || source.pieces.length !== 1) {
    throw new DOMException('auwla: createImageBitmap takes a file the person picked, or a photo they took.', 'NotSupportedError');
  }
  const { width, height } = await callHost('files', 'measure', { file: piece.file }) as { width: number; height: number };
  return new ImageBitmap(piece.file, width, height);
}

class DrawingContext {
  readonly drawings: Drawing[] = [];

  constructor(readonly canvas: OffscreenCanvas) {}

  /** `(picture, x, y)`, `(picture, x, y, width, height)`, or the part of it to take before those four. */
  drawImage(picture: ImageBitmap, ...places: number[]): void {
    if (!(picture instanceof ImageBitmap) || picture.file === null) {
      throw new DOMException('auwla: drawImage draws what createImageBitmap gave, until it is closed.', 'InvalidStateError');
    }
    const all = [0, 0, picture.width, picture.height];
    if (places.length === 2) {
      this.drawings.push({ file: picture.file, from: all, to: [places[0]!, places[1]!, picture.width, picture.height] });
    } else if (places.length === 4) {
      this.drawings.push({ file: picture.file, from: all, to: places });
    } else if (places.length === 8) {
      this.drawings.push({ file: picture.file, from: places.slice(0, 4), to: places.slice(4) });
    } else {
      throw new TypeError(`auwla: drawImage takes a picture and 2, 4 or 8 numbers, not ${places.length}.`);
    }
  }
}

class OffscreenCanvas {
  private context: DrawingContext | undefined;

  constructor(public width: number, public height: number) {}

  getContext(kind: string): DrawingContext | null {
    if (kind !== '2d') {
      return null;
    }
    return this.context ??= new DrawingContext(this);
  }

  /** What is on it, as a picture's file. PNG unless the app asks for `image/jpeg` or `image/webp`. */
  async convertToBlob({ type = 'image/png', quality = QUALITY }: { readonly type?: string; readonly quality?: number } = {}): Promise<Blob> {
    const made = await callHost('files', 'draw', {
      width: Math.trunc(this.width),
      height: Math.trunc(this.height),
      drawings: this.context?.drawings ?? [],
      type,
      quality: Math.round(100 * (quality >= 0 && quality <= 1 ? quality : QUALITY)),
    });
    return fileOf(made as HostFile);
  }
}

export function installPictures(): void {
  defineMissing('ImageBitmap', ImageBitmap);
  defineMissing('createImageBitmap', createImageBitmap);
  defineMissing('OffscreenCanvas', OffscreenCanvas);
}
