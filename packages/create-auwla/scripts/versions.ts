/**
 * Writes `dist/versions.json`: the version of each `@auwla/*` package beside this one, which a new
 * project depends on. Built after the versions are set for a release, the starter installs the
 * packages it was released with.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const packages = new URL('../../', import.meta.url);
const versions: Record<string, string> = {};
for (const entry of await readdir(packages, { withFileTypes: true })) {
  const path = new URL(`${entry.name}/package.json`, packages);
  if (!entry.isDirectory() || !existsSync(path)) continue;
  const { name, version, private: unpublished } = JSON.parse(await readFile(path, 'utf8')) as { name: string; version: string; private?: boolean };
  if (name.startsWith('@auwla/') && unpublished !== true) versions[name] = version;
}
await writeFile(new URL('../dist/versions.json', import.meta.url), `${JSON.stringify(versions, null, 2)}\n`);
console.log(`create-auwla: ${Object.keys(versions).length} package versions written to dist/versions.json`);
