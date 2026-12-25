/**
 * Files from the person: the ones they pick, and photos they take.
 *
 *     import { pickFiles, takePhoto } from '@auwla/universal/files';
 *
 *     const [picture] = await pickFiles({ accept: 'image/*', maxSize: 1600 });
 *     const photo = await takePhoto();
 *
 * Both give the web's own `File`, which a server function takes as an argument and an `<Image>` shows
 * through `URL.createObjectURL(file)`. A person who changes their mind gives none: an empty list, or
 * `null`.
 *
 * On the web this is `<input type="file">`, which has no place in a native page. So it is a module that
 * works on both: in a browser it uses such an input, and a native host installs a backend that opens
 * the phone's picker and its camera (`apis/files/page.ts`).
 *
 * Call them from a press. A browser opens its picker only for one.
 */

export interface PickOptions {
  /** What to offer, as `<input accept>` takes it: `image/*`, `.pdf,.docx`. Any file when left out. */
  readonly accept?: string;
  /** Whether the person may pick several. */
  readonly multiple?: boolean;
  /**
   * The longest side a picture may have, in pixels. A larger one is made smaller before the app gets
   * it, which saves most of the time a phone's photo takes to send. Other files are left as they are.
   */
  readonly maxSize?: number;
}

export interface PhotoOptions {
  /** The longest side the photo may have, in pixels. Left out, the photo is as the camera made it. */
  readonly maxSize?: number;
}

/** How a host picks files. A native one installs its own with `setFilesBackend`. */
export interface FilesBackend {
  pickFiles(options: PickOptions): Promise<File[]>;
  takePhoto(options: PhotoOptions): Promise<File | null>;
}

// What the browser's side uses, spelled out: this file is also read with the native page's types, which
// have no DOM in them.

interface FileInput extends EventTarget {
  type: string;
  accept: string;
  multiple: boolean;
  readonly files: ArrayLike<File> | null;
  setAttribute(name: string, value: string): void;
  click(): void;
}

interface Picture {
  readonly width: number;
  readonly height: number;
  close(): void;
}

interface Canvas {
  width: number;
  height: number;
  getContext(kind: '2d'): { drawImage(picture: Picture, x: number, y: number, width: number, height: number): void };
  toBlob(give: (made: Blob | null) => void, type: string, quality: number): void;
}

const browser = globalThis as unknown as {
  readonly document?: {
    createElement(tag: 'input'): FileInput;
    createElement(tag: 'canvas'): Canvas;
  };
  createImageBitmap(file: Blob): Promise<Picture>;
};

/** Lynx's bundler sets it for each thread. A browser's knows no such name. */
declare const __MAIN_THREAD__: boolean | undefined;

/** How good a photo stays when it is made smaller, from 0 to 1. */
const QUALITY = 0.85;

/** The installed backend. `null` means the browser's file input. */
let installed: FilesBackend | null = null;

/** Install the host's way to pick files. A native page does so before the app mounts. */
export function setFilesBackend(backend: FilesBackend | null): void {
  installed = backend;
}

/** Let the person pick files. An empty list when they pick none. */
export async function pickFiles(options: PickOptions = {}): Promise<File[]> {
  return await backendNow().pickFiles(options);
}

/**
 * Let the person take a photo, with the phone's camera app. `null` when they take none. A browser on a
 * PC has no camera app, and opens its file picker instead.
 */
export async function takePhoto(options: PhotoOptions = {}): Promise<File | null> {
  return await backendNow().takePhoto(options);
}

function backendNow(): FilesBackend {
  if (installed !== null) {
    return installed;
  }
  // The first is known as an app is bundled, so a native one has none of the browser's side below. With it there, the build
  // took each such app for one that draws pictures itself (`apis/pictures/about.ts`).
  if (typeof __MAIN_THREAD__ !== 'undefined' || browser.document === undefined) {
    // The name in brackets is also how the native build finds that an app uses this
    // (`native-apis.ts`), so it stays as it is.
    throw new Error('auwla: [auwla-files] files can be picked only in a browser or a native app, after a press.');
  }
  return browserFiles;
}

const browserFiles: FilesBackend = {
  async pickFiles({ accept, multiple = false, maxSize }) {
    const files = await askBrowser((input) => {
      input.multiple = multiple;
      input.accept = accept ?? '';
    });
    return maxSize === undefined ? files : await Promise.all(files.map((file) => smaller(file, maxSize)));
  },

  async takePhoto({ maxSize }) {
    const [photo] = await askBrowser((input) => {
      input.accept = 'image/*';
      // The camera at the back, on a phone. A PC takes no notice.
      input.setAttribute('capture', 'environment');
    });
    if (photo === undefined) {
      return null;
    }
    return maxSize === undefined ? photo : await smaller(photo, maxSize);
  },
};

/** Open the browser's picker, and wait for what the person does with it. */
function askBrowser(prepare: (input: FileInput) => void): Promise<File[]> {
  return new Promise((resolve) => {
    const input = browser.document!.createElement('input');
    input.type = 'file';
    prepare(input);
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** `file` with its longer side `maxSize` pixels at most, when it is a picture the browser can read. */
async function smaller(file: File, maxSize: number): Promise<File> {
  // A moving picture would stop, and a drawing has no size of its own.
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return file;
  }
  const picture = await browser.createImageBitmap(file).catch(() => null);
  if (picture === null || Math.max(picture.width, picture.height) <= maxSize) {
    picture?.close();
    return file;
  }

  const scale = maxSize / Math.max(picture.width, picture.height);
  const canvas = browser.document!.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();

  // Only these two may have see-through parts, which a JPEG would turn black.
  const clear = file.type === 'image/png' || file.type === 'image/webp';
  const type = clear ? 'image/png' : 'image/jpeg';
  const made = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, type, QUALITY); });
  const name = `${file.name.replace(/\.[^.]*$/, '')}${clear ? '.png' : '.jpg'}`;
  return made === null ? file : new File([made], name, { type, lastModified: file.lastModified });
}
