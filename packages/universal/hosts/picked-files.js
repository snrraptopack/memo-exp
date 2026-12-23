/**
 * The files the person picked, on the desktop. The page knows each by its number, and gets its bytes only when the app
 * reads them (`HostPiece` in `lynx/web-platform/blob.ts`). A request that sends one takes them from here
 * (`host-network.js`), and the page's canvas is drawn here too (`lynx/apis/pictures.ts`).
 */
import { mkdtemp, open, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeImage } from '@lynx-js/lynxtron';

/** The largest file taken: an app that reads one has it in memory. */
const LARGEST = 50 * 1024 * 1024;

/** The longest side of a picture the page may ask for, in pixels. */
const LONGEST_SIDE = 8192;

/** The media types of the files people pick most, by their extension. */
export const MEDIA_TYPES = {
  '.csv': 'text/csv',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.zip': 'application/zip',
};

/** Where each file is, by its number: on the PC, where the person has it, or in the app's temporary folder. */
const paths = new Map();

/** The folder of the pictures the page made, once it has made one. */
let madeFolder;
let made = 0;

/** Take the file at `path`, and say what it is (`HostFile` in `lynx/apis/files.ts`). */
export async function takeFile(path, type = MEDIA_TYPES[extname(path).toLowerCase()] ?? '') {
  const { size } = await stat(path);
  if (size > LARGEST) {
    throw new Error(`${basename(path)} is larger than ${LARGEST / 1024 / 1024} MB.`);
  }
  const file = paths.size + 1;
  paths.set(file, path);
  return { file, name: basename(path), type, size, address: pathToFileURL(path).href };
}

/** Bytes `from` up to `to` of a file, as a `Buffer`. */
export async function readPicked({ file, from, to }) {
  const opened = await open(pathOf(file));
  try {
    const bytes = Buffer.alloc(to - from);
    const { bytesRead } = await opened.read(bytes, 0, bytes.length, from);
    if (bytesRead < bytes.length) {
      throw new Error('the picked file has changed.');
    }
    return bytes;
  } finally {
    await opened.close();
  }
}

/** `createImageBitmap`: how large a picture is. */
export function measurePicture({ file }) {
  return pictureIn(file).getSize();
}

/**
 * `convertToBlob`: a picture made smaller, or a part of one. The desktop has no canvas of its own, so there is one picture,
 * and it fills the canvas.
 */
export async function drawPicture({ width, height, drawings, type, quality }) {
  const [drawing] = drawings;
  const fills = drawings.length === 1 && [0, 0, width, height].every((place, index) => Math.abs(drawing.to[index] - place) < 1);
  if (!fills || width < 1 || height < 1 || width > LONGEST_SIDE || height > LONGEST_SIDE) {
    throw new Error('the desktop app draws only one picture, over the whole canvas.');
  }

  const [x, y, partWidth, partHeight] = drawing.from.map(Math.round);
  const picture = pictureIn(drawing.file).crop({ x, y, width: partWidth, height: partHeight }).resize({ width, height, quality: 'best' });
  // It writes no WebP. As in a browser, a type it does not have gives a PNG.
  const jpeg = type === 'image/jpeg';
  madeFolder ??= await mkdtemp(join(tmpdir(), 'auwla-'));
  const path = join(madeFolder, `${++made}.${jpeg ? 'jpg' : 'png'}`);
  await writeFile(path, jpeg ? picture.toJPEG(quality) : picture.toPNG());
  return takeFile(path);
}

function pictureIn(file) {
  const picture = nativeImage.createFromPath(pathOf(file));
  if (picture.isEmpty()) {
    throw new Error('it is no picture this PC can read.');
  }
  return picture;
}

function pathOf(file) {
  const path = paths.get(file);
  if (path === undefined) {
    throw new Error('the file is gone.');
  }
  return path;
}
