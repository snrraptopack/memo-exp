/**
 * Removes only this package's generated distribution and packaged docs directories.
 */
import { rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const packageRoot = resolve(import.meta.dirname, '..');

for (const folder of ['dist', 'docs']) {
  const target = resolve(packageRoot, folder);
  if (dirname(target) !== packageRoot || basename(target) !== folder) {
    throw new Error(`Refusing to clean unexpected path: ${target}`);
  }
  rmSync(target, { recursive: true, force: true });
}
