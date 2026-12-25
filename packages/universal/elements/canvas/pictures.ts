/**
 * The pictures that a canvas can draw: an `<img>`, an `Image` made in code, another `<canvas>`, or an `ImageBitmap`.
 *
 * Lynx shows an `<img>` itself and gives nobody its pixels. So the host loads the file once more for the canvas
 * (`apis/pictures/`): Android's keeps it for the element that draws, and the desktop's gives the page its pixels and an
 * address that an `<svg>` can show.
 *
 * An `Image` made in code, or an `<img>` that is on no page yet, is loaded only here, so by its `load` event it can be drawn.
 * One on the page may not be here yet when it is drawn first. What is painted on that canvas then waits for it, in order
 * (`Canvas.paint`).
 */
import { markHandle } from '@auwla/runtime/client';
import { callHost } from '../../lynx/host/host-calls';
import { isPhone } from '../../lynx/platform';
import { wholeAddress } from '../../lynx/tree/default-actions';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { base64ToBytes } from '../../lynx/web-platform/bytes';
import { imageText } from './as-svg';
import { drawnSvg } from './offscreen';
import type { Bitmap, Pixmap } from './paint';

/** How many pixels all files kept may have together. Those that were asked for longest ago go first. */
const MOST_PIXELS = 32_000_000;

/** What one counts for on a phone, whatever its size (`letGoOfOld`). */
const PHONE_SIZE = 100_000;

/** The largest side of a picture whose pixels Lynx is asked for (`shownPixels`). */
const LARGEST_SHOWN = 1000;

/** The host's answer: the size of the picture, and on the desktop where it is and its pixels. */
interface HostPicture {
  readonly width: number;
  readonly height: number;
  readonly address?: string;
  readonly pixels?: HostPixels | null;
}

export interface HostPixels {
  readonly width: number;
  readonly height: number;
  readonly base64: string;
}

/** Names of pictures, others with each start of the page: the host may still know those of the one before. */
const run = Date.now().toString(36);
let lastName = 0;

export function newName(): string {
  return `b${run}-${++lastName}`;
}

/** A file as a canvas draws it. */
class FileBitmap implements Bitmap {
  readonly uses = [];
  readonly parts = 1;
  readonly svg: string;
  private read: Pixmap | undefined;

  constructor(readonly id: string, readonly width: number, readonly height: number, readonly address: string, private readonly given: HostPixels | undefined) {
    this.svg = imageText(address, width, height);
  }

  /** Read from the host's text only when something needs them. */
  get pixels(): Pixmap | undefined {
    this.read ??= this.given === undefined ? undefined : pixmapOf(this.given);
    return this.read;
  }
}

/** A picture's file: being loaded, there, or not to be had. */
export class PictureFile {
  bitmap: Bitmap | undefined;
  error: Error | undefined;
  readonly done: Promise<void>;
  private readonly id = newName();

  constructor(readonly address: string) {
    this.done = this.load().then((bitmap) => { this.bitmap = bitmap; }, (error: Error) => { this.error = error; });
  }

  get isReady(): boolean {
    return this.bitmap !== undefined || this.error !== undefined;
  }

  private async load(): Promise<Bitmap> {
    const { width, height, address = '', pixels } = await callHost('pictures', 'load', { id: this.id, address: this.address, withPixels: areDrawn }) as HostPicture;
    // The bridge delivers a null as undefined.
    const given = isPhone() || !areDrawn ? undefined : pixels ?? await shownPixels(address, width, height);
    return new FileBitmap(this.id, width, height, address, given);
  }
}

/** Whether the app has a canvas. Without one a picture is only loaded ahead, and nobody needs its pixels. */
let areDrawn = false;

export function picturesAreDrawn(): void {
  areDrawn = true;
}

/** The picture at `address`, that only the caller has. */
export async function loadApart(address: string): Promise<PictureFile> {
  const file = new PictureFile(address);
  await file.done;
  return file;
}

/** The files by their addresses, those asked for last at the end. */
const files = new Map<string, PictureFile>();

/** The picture at `address`, which is loaded if it is not here. */
export function pictureAt(address: string): PictureFile {
  let file = files.get(address);
  files.delete(address);
  // One that failed is tried again, as a browser does for a new element.
  if (file === undefined || file.error !== undefined) {
    file = new PictureFile(address);
    void file.done.then(letGoOfOld);
  }
  files.set(address, file);
  return file;
}

function letGoOfOld(): void {
  // On the desktop the page has the pixels of each. A phone keeps the file beside the page, and the pixels only while it has room.
  const sizeOf = ({ bitmap }: PictureFile) => (bitmap === undefined ? 0 : isPhone() ? PHONE_SIZE : Math.min(1_000_000, bitmap.width * bitmap.height));
  let pixels = [...files.values()].reduce((sum, file) => sum + sizeOf(file), 0);
  const ids: string[] = [];
  for (const [address, file] of files) {
    if (pixels <= MOST_PIXELS) {
      break;
    }
    if (file.bitmap !== undefined) {
      pixels -= sizeOf(file);
      ids.push(file.bitmap.id);
      files.delete(address);
    }
  }
  if (ids.length > 0 && isPhone()) {
    // What was painted with one just now has to be shown first. The desktop's canvas shows it as long as it has it.
    setTimeout(() => void callHost('pictures', 'drop', { ids }).catch(() => {}), 1000);
  }
}

/**
 * The pixels of a picture that the desktop's host cannot read, a WebP or a GIF: Lynx shows it where nobody sees it, and
 * makes a PNG of that, which the host can.
 */
async function shownPixels(address: string, width: number, height: number): Promise<HostPixels | undefined> {
  const part = Math.min(1, LARGEST_SHOWN / Math.max(width, height));
  const [across, down] = [Math.ceil(width * part), Math.ceil(height * part)];
  const whole = imageText(address, width, height, across, down);
  const png = await drawnSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${across} ${down}">${whole}</svg>`, across, down);
  return png === undefined ? undefined : await pixelsIn(png);
}

/** The pixels in the file at `address`. Of `width` and `height` pixels from its corner, if those are given. */
export async function pixelsIn(address: string, width?: number, height?: number): Promise<HostPixels> {
  return await callHost('pictures', 'pixels', { address, width, height }) as HostPixels;
}

/** The host's text as bytes. */
export function pixmapOf({ width, height, base64 }: HostPixels): Pixmap {
  const bytes = base64ToBytes(base64);
  return { width, height, data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length) };
}

// ---- What an app gives `drawImage` ----------------------------------------------------------------

/** A picture in an app's hands. */
export interface Source {
  /** Undefined while its file is loaded, and for good when that failed. */
  readonly bitmap: Bitmap | undefined;
  /** What to wait for, if it is not there yet. */
  readonly pending: Promise<void> | undefined;
}

/** `createImageBitmap()`'s. */
export class ImageBitmap {
  /** @internal */
  bitmap: Bitmap | undefined;

  constructor(bitmap: Bitmap) {
    markHandle(this);
    this.bitmap = bitmap;
  }

  get width(): number {
    return this.bitmap?.width ?? 0;
  }

  get height(): number {
    return this.bitmap?.height ?? 0;
  }

  close(): void {
    this.bitmap = undefined;
  }
}

/** What `image` draws, or undefined for an `<img>` without a picture, which draws nothing. Throws for what a browser takes none of. */
export function sourceOf(image: unknown, isKept = false): Source | undefined {
  if (image instanceof ImageBitmap) {
    if (image.bitmap === undefined) {
      throw new DOMException('this ImageBitmap was closed.', 'InvalidStateError');
    }
    return { bitmap: image.bitmap, pending: undefined };
  }
  const node = image as NativeNode | null | undefined;
  if (node?.canvas !== undefined) {
    return node.canvas.snapshot(isKept);
  }
  if (node?.localName === 'img') {
    const file = fileOf(node);
    return file === undefined ? undefined : { get bitmap() { return file.bitmap; }, pending: file.isReady ? undefined : file.done };
  }
  if (node?.localName === 'video' || node?.localName === 'svg') {
    throw new TypeError(`auwla: a native canvas draws no <${node.localName}>. It draws an <img>, an Image, a <canvas> or an ImageBitmap.`);
  }
  throw new TypeError('a canvas draws an <img>, an Image, a <canvas> or an ImageBitmap, and this is none of them.');
}

/** The file of an `<img>`, or undefined for one without a `src`. */
export function fileOf(image: NativeNode): PictureFile | undefined {
  const written = image.getAttribute('src');
  return written === null || written === '' ? undefined : pictureAt(wholeAddress(written));
}
