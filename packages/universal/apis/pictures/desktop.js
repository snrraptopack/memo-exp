/**
 * Pictures for a `<canvas>` on the desktop (`desktop/host-calls.js`): fetched once, and kept in a file as long as the app
 * runs, as Lynx reads a picture in an `<svg>` again for each new drawing.
 *
 * The page gets the pixels too, for `getImageData()` and `toDataURL()`, which must answer at once. A large photo has too many
 * for that, so there it gets a smaller one, and what is shown is still the file.
 */
import { rmSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeImage } from '@lynx-js/lynxtron';
import { fetchWithCookies } from '../../desktop/host-network.js';
import { pictureIn, upright } from './picture-file.js';

/** The most pixels the page is given of one picture. */
const MOST_PIXELS = 1_000_000;

/** The folder of this run of the app, once it has a picture. */
let folder;

/** The file of each picture, by the page's name for it. */
const files = new Map();
let lastFile = 0;

export const methods = {
  /** Fetch a picture and keep it as `id`: its size, where it is, and its pixels if the page wants them and they can be read here. */
  async load({ id, address, withPixels }, _window, _tell, cookies) {
    const bytes = await bytesAt(address, cookies);
    const about = pictureIn(bytes);
    if (about === null) {
      throw new Error('it is no PNG, JPEG, WebP or GIF.');
    }
    const decoded = withPixels || about.turn !== 1 ? nativeImage.createFromBuffer(bytes) : undefined;
    if (decoded === undefined || decoded.isEmpty()) {
      return { width: about.width, height: about.height, address: await kept(id, bytes, about.type), pixels: null };
    }
    if (about.turn === 1) {
      return { ...decoded.getSize(), address: await kept(id, bytes, about.type), pixels: pixelsOf(decoded) };
    }

    // A camera notes how it was held. A browser shows such a photo the right way up, and Lynx does not.
    const { data, width, height } = upright(decoded.toBitmap(), about.width, about.height, about.turn);
    const turned = nativeImage.createFromBitmap(Buffer.from(data.buffer), { width, height });
    return { width, height, address: await kept(id, turned.toJPEG(92), 'jpeg'), pixels: pixelsOf(turned) };
  },

  /**
   * The pixels of a PNG that Lynx made (`elements/canvas/offscreen.ts`). With a width and a height all those from its
   * corner, however many there are.
   */
  async pixels({ address, width, height }, _window, _tell, cookies) {
    const image = nativeImage.createFromBuffer(await bytesAt(address, cookies));
    return width === undefined || width === null ? pixelsOf(image) : bytesOf(image.crop({ x: 0, y: 0, width, height }));
  },

  /**
   * What a canvas has on it, as the address of a file: from its corner in the PNG at `address`, or `data`, the pixels
   * themselves. A PNG for any type but JPEG, as a browser does for one that it cannot write.
   */
  async encode({ address, data, width, height, type, quality }, _window, _tell, cookies) {
    const image = data === undefined || data === null
      ? nativeImage.createFromBuffer(await bytesAt(address, cookies)).crop({ x: 0, y: 0, width, height })
      : nativeImage.createFromBitmap(asChromium(Buffer.from(data)), { width, height });
    if (type === 'image/jpeg') {
      const good = quality >= 0 && quality <= 1 ? quality : 0.92;
      return `data:image/jpeg;base64,${image.toJPEG(Math.round(good * 100)).toString('base64')}`;
    }
    return `data:image/png;base64,${image.toPNG().toString('base64')}`;
  },

  /** The page has no use for these any more. */
  async drop({ ids }) {
    await Promise.all(ids.map(async (id) => {
      const file = files.get(id);
      files.delete(id);
      if (file !== undefined) {
        await rm(file, { force: true });
      }
    }));
  },
};

async function bytesAt(address, cookies) {
  if (address.startsWith('file:')) {
    // One the person picked (`URL.createObjectURL(file)`).
    return await readFile(new URL(address));
  }
  const cookiesFor = /^https?:/i.test(address) ? 'same-origin' : 'omit';
  const { response } = await fetchWithCookies({ url: address, method: 'GET', headers: [], cookies: cookiesFor }, cookies);
  if (!response.ok) {
    throw new Error(`the server answered ${response.status}.`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Write a picture in this run's folder, and give its address. */
async function kept(id, bytes, type) {
  // A number of its own, taken before anything is waited for, as several are loaded at once.
  lastFile += 1;
  const name = `${lastFile}.${type}`;
  if (folder === undefined) {
    folder = mkdtemp(join(tmpdir(), 'auwla-pictures-'));
    const made = await folder;
    process.once('exit', () => rmSync(made, { recursive: true, force: true }));
  }
  const file = join(await folder, name);
  await writeFile(file, bytes);
  files.set(id, file);
  return pathToFileURL(file).href;
}

/** `{ width, height, base64 }`: red, green, blue and alpha of each pixel, of a smaller picture where there are too many. */
function pixelsOf(image) {
  const { width, height } = image.getSize();
  const part = Math.sqrt(MOST_PIXELS / (width * height));
  const fitting = part >= 1 ? image : image.resize({ width: Math.max(1, Math.floor(width * part)), quality: 'best' });
  return bytesOf(fitting);
}

/** All pixels of a picture, likewise. */
function bytesOf(image) {
  // Chromium's order is blue, green, red, with each part made less by the alpha.
  const data = image.toBitmap();
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3];
    const more = alpha === 0 || alpha === 255 ? 1 : 255 / alpha;
    const blue = data[at];
    data[at] = Math.min(255, Math.round(data[at + 2] * more));
    data[at + 1] = Math.min(255, Math.round(data[at + 1] * more));
    data[at + 2] = Math.min(255, Math.round(blue * more));
  }
  return { ...image.getSize(), base64: data.toString('base64') };
}

/** A canvas's pixels as Chromium has them. The same bytes, changed in place. */
function asChromium(data) {
  for (let at = 0; at < data.length; at += 4) {
    const part = data[at + 3] / 255;
    const red = data[at];
    data[at] = Math.round(data[at + 2] * part);
    data[at + 1] = Math.round(data[at + 1] * part);
    data[at + 2] = Math.round(red * part);
  }
  return data;
}
