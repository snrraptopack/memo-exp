/**
 * Pictures in an app's code: `new Image()`, whose `load` tells that it can be drawn on a canvas, and `createImageBitmap()`.
 *
 *     const photo = new Image();
 *     photo.src = URL.createObjectURL(file);
 *     await photo.decode();
 *     pen.drawImage(photo, 0, 0, 200, 200);
 *
 * What draws them is in `elements/canvas/pictures.ts`.
 */
import type { ImageData } from '../../elements/canvas/context';
import { ImageBitmap, loadApart, pictureAt, sourceOf } from '../../elements/canvas/pictures';
import { loadPicturesBy } from '../../elements/image/loading';
import { nativePage } from '../../lynx/tree/attached-page';
import { NativeNode } from '../../lynx/tree/native-tree';
import { Blob as PageBlob } from '../../lynx/web-platform/blob';
import { installBlobGlobals } from '../../lynx/web-platform/blob-globals';
import { defineMissing } from '../../lynx/web-platform/define';

/** What `createImageBitmap()` does with a picture beside taking it. */
interface BitmapOptions {
  readonly resizeWidth?: number;
  readonly resizeHeight?: number;
  readonly resizeQuality?: string;
  readonly imageOrientation?: string;
}

export function installPictures(): void {
  installBlobGlobals();
  loadPicturesBy(pictureAt);
  defineMissing('Image', Image);
  defineMissing('ImageBitmap', ImageBitmap);
  defineMissing('createImageBitmap', createImageBitmap);
}

/** `new Image(width, height)`: an `<img>` that is on no page. */
function Image(width?: number, height?: number): NativeNode {
  const node = NativeNode.element('img', nativePage().pageId);
  node.picture!.loading.madeInCode();
  if (width !== undefined) {
    node.setAttribute('width', String(width));
  }
  if (height !== undefined) {
    node.setAttribute('height', String(height));
  }
  return node;
}

/** `(image, options)`, or with a part of it: `(image, x, y, width, height, options)`. */
async function createImageBitmap(image: unknown, ...rest: readonly unknown[]): Promise<ImageBitmap> {
  const numbers = rest.filter((one) => typeof one === 'number');
  const options = (rest.find((one) => typeof one === 'object' && one !== null) ?? {}) as BitmapOptions;
  const whole = await bitmapOf(image);
  const [x, y, across, down] = numbers.length === 4 ? numbers as [number, number, number, number] : [0, 0, whole.width, whole.height];
  if (across === 0 || down === 0) {
    throw new RangeError('a part without a width and a height is no picture.');
  }
  const { resizeWidth, resizeHeight, resizeQuality, imageOrientation } = options;
  if (numbers.length < 4 && resizeWidth === undefined && resizeHeight === undefined && imageOrientation !== 'flipY') {
    return whole;
  }

  // The part of it, painted in its new size. One side goes with the other.
  const [partWidth, partHeight] = [Math.abs(across), Math.abs(down)];
  const width = Math.round(resizeWidth ?? partWidth * ((resizeHeight ?? partHeight) / partHeight));
  const height = Math.round(resizeHeight ?? partHeight * (width / partWidth));
  return paintedBitmap(width, height, (pen) => {
    pen.imageSmoothingEnabled = resizeQuality !== 'pixelated';
    if (imageOrientation === 'flipY') {
      pen.setTransform(1, 0, 0, -1, 0, height);
    }
    pen.scale(width / partWidth, height / partHeight);
    pen.drawImage(whole, -Math.min(x, x + across), -Math.min(y, y + down));
  });
}

async function bitmapOf(image: unknown): Promise<ImageBitmap> {
  if (image instanceof PageBlob) {
    // One that is only this bitmap's. A blob has a new address each time.
    const { bitmap, error } = await loadApart((URL as unknown as { createObjectURL(blob: PageBlob): string }).createObjectURL(image));
    if (bitmap === undefined) {
      throw new DOMException(`the file is no picture that can be read: ${error?.message ?? ''}`, 'InvalidStateError');
    }
    return new ImageBitmap(bitmap);
  }
  const { data, width, height } = image as ImageData;
  if (data instanceof Uint8ClampedArray) {
    return paintedBitmap(width, height, (pen) => pen.putImageData(image as ImageData, 0, 0));
  }

  const source = sourceOf(image, true);
  await source?.pending;
  if (source?.bitmap === undefined) {
    throw new DOMException('the <img> has no picture.', 'InvalidStateError');
  }
  return new ImageBitmap(source.bitmap);
}

type Pen = NonNullable<ReturnType<NonNullable<NativeNode['canvas']>['getContext']>>;

/** What `paint` leaves on a canvas of this size. */
async function paintedBitmap(width: number, height: number, paint: (pen: Pen) => void): Promise<ImageBitmap> {
  const { canvas } = NativeNode.element('canvas', nativePage().pageId);
  if (canvas === undefined) {
    throw new Error('auwla: createImageBitmap() can make another picture of one only in an app that has a <canvas>.');
  }
  canvas.node.setAttribute('width', String(width));
  canvas.node.setAttribute('height', String(height));
  paint(canvas.getContext('2d')!);
  const source = canvas.snapshot(true);
  await source.pending;
  return new ImageBitmap(source.bitmap!);
}
