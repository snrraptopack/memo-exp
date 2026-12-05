/**
 * Asking the disk about a path that may not exist.
 *
 * Module probing asks about paths that are often absent: `./logo.svg` is also tried as
 * `./logo.svg/index.ts`. `statSync`'s `throwIfNoEntry: false` quiets only "no such file"
 * (ENOENT). A path that runs through a file is "not a directory" (ENOTDIR) on Linux and macOS,
 * and it threw, failing the build of any app importing an asset by its file name.
 */
import { statSync, type Stats } from 'node:fs';

/** The path's stats, or `undefined` when nothing is there. Other errors (permissions) throw. */
export function statIfPresent(path: string): Stats | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw error;
  }
}

/** Whether a file is at the path. */
export function isFile(path: string): boolean {
  return statIfPresent(path)?.isFile() === true;
}

/** Whether a folder is at the path. */
export function isDirectory(path: string): boolean {
  return statIfPresent(path)?.isDirectory() === true;
}
