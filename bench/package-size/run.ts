/**
 * Measures the built package graphs and the real todo browser bundle.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '../..');
const scanner = new Bun.Transpiler({ loader: 'js' });

function packageGraph(entries: string | readonly string[]): string[] {
  const list = typeof entries === 'string' ? [entries] : entries;
  const pending = list.map((entry) => resolve(root, entry));
  const visited = new Set<string>();

  while (pending.length > 0) {
    const file = pending.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);

    const source = readFileSync(file, 'utf8');
    for (const entry of scanner.scanImports(source)) {
      if (entry.path.startsWith('.')) {
        pending.push(resolve(dirname(file), entry.path));
      }
    }
  }

  return [...visited];
}

function measure(
  label: string,
  entries: string | readonly string[],
): { raw: number; gzip: number; files: readonly string[] } {
  const files = packageGraph(entries);
  const raw = files.reduce(
    (total, file) => total + readFileSync(file).byteLength,
    0,
  );
  const gzip = files.reduce(
    (total, file) => total + gzipSync(readFileSync(file)).byteLength,
    0,
  );
  console.log(
    `${label.padEnd(18)} ${String(raw).padStart(8)} B raw  ${String(gzip).padStart(8)} B gzip${files.length > 1 ? ' sum' : ''}  (${files.length} file${files.length === 1 ? '' : 's'})`,
  );
  return { raw, gzip, files };
}

function browserAssets(directory: string): string[] {
  const absolute = resolve(root, directory);
  return readdirSync(absolute, {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => resolve(entry.parentPath, entry.name));
}

const client = measure('runtime client', 'packages/runtime/dist/index.js');
measure('runtime hydrate', 'packages/runtime/dist/hydrate.js');
measure('runtime hot', 'packages/runtime/dist/hot.js');
measure('runtime server', 'packages/runtime/dist/server.js');
measure('compiler', 'packages/compiler/dist/index.js');
measure('Vite adapter', 'packages/vite/dist/index.js');
const browser = measure(
  'todo browser',
  browserAssets('bench/package-size/dist/todo/assets'),
);

// The current todo graph includes the runtime's newer source-scoped commits,
// preparation, and DOM helpers. Keep a narrow ceiling above the measured
// 29,577 B raw / 10,742 B gzip baseline so later growth remains visible.
const MAX_BROWSER_RAW = 30_000;
const MAX_BROWSER_GZIP = 11_000;
const forbiddenBrowserRuntime = [
  'node:async_hooks',
  'auwla-hmr',
  'auwla: hydrate',
  'application-root marker',
] as const;
const browserSource = browser.files
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
const clientSource = client.files
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
for (const [label, source] of [
  ['todo browser bundle', browserSource],
  ['runtime client graph', clientSource],
] as const) {
  for (const marker of forbiddenBrowserRuntime) {
    if (source.includes(marker)) {
      throw new Error(`${label} leaked runtime marker '${marker}'`);
    }
  }
}

if (browser.raw > MAX_BROWSER_RAW || browser.gzip > MAX_BROWSER_GZIP) {
  throw new Error(
    `todo browser bundle exceeds its budget: ${browser.raw} B raw / ${browser.gzip} B gzip ` +
      `(limits: ${MAX_BROWSER_RAW} B raw / ${MAX_BROWSER_GZIP} B gzip)`,
  );
}
