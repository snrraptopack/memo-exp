/**
 * The files the person picked, on the desktop. The page knows each by its number, and gets its bytes only when the app
 * reads them (`HostPiece` in `lynx/web-platform/blob.ts`). A request that sends one takes them from here
 * (`host-network.js`).
 */
import { open, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The largest file taken: an app that reads one has it in memory. */
const LARGEST = 50 * 1024 * 1024;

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

/** Where the person has each file on the PC, by its number. */
const paths = new Map();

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

function pathOf(file) {
  const path = paths.get(file);
  if (path === undefined) {
    throw new Error('the file is gone.');
  }
  return path;
}
