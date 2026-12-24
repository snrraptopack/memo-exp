/**
 * Folders by the spelling the disk has for them.
 */
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The absolute path of a file or folder, spelled as it is on the disk. Windows takes `c:\Notes` and `C:\notes` for one
 * folder, and a terminal may open in either: VS Code's opens in `c:\`. The bundler takes them for two, and follows a
 * linked package to the disk's own spelling. A page and an app that reached this package in both ways each had a
 * `storage` of its own, and the app's was never given the saved values.
 *
 * A path with nothing at it is left as it was written, for whoever reads it to report.
 */
export function asOnDisk(path: string): string {
  const absolute = resolve(path);
  return existsSync(absolute) ? realpathSync.native(absolute) : absolute;
}
