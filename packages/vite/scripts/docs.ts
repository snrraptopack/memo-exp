/**
 * Copies the framework documentation (`docs/`) into `docs/` inside
 * `@auwla/vite` so every app installing `@auwla/vite` has version-matched offline docs at
 * `node_modules/@auwla/vite/docs/llms.txt`.
 */
import { existsSync } from 'node:fs';
import { cp, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '../..');
const destination = resolve(packageRoot, 'docs');

if (dirname(destination) !== packageRoot || basename(destination) !== 'docs') {
  throw new Error(`Refusing to write docs to unexpected path: ${destination}`);
}

const source = resolve(repoRoot, 'docs');

if (!existsSync(join(source, 'llms.txt'))) {
  throw new Error(`@auwla/vite: could not find llms.txt in ${source}`);
}

await rm(destination, { recursive: true, force: true });
await cp(source, destination, { recursive: true });

const entries = await readdir(destination, { withFileTypes: true, recursive: true });
const fileCount = entries.filter((entry) => entry.isFile()).length;
console.log(`@auwla/vite: copied ${fileCount} docs files from ${basename(source)}/ to docs/`);
