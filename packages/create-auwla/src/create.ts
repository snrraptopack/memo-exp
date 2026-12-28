/**
 * Writes a new project from the templates. A project is layers of plain files laid over each
 * other (`wiki/decisions.md`, 2026-11-26): `shared/`, then `browser/` or `fullstack/`, then for a
 * full-stack project its runtime's folder in `runtime/`. A universal project, which also runs in a
 * desktop window and on a phone, adds its own layers from `universal/` over those (`layersOf`).
 * A later layer's file replaces an earlier one at the same path, except `package.json`, whose
 * fields are merged.
 */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';

/**
 * - `browser`: a browser-only app.
 * - `fullstack`: an app with a server.
 * - `universal`: a browser-only app that also runs in a desktop window and on a phone.
 * - `universal-fullstack`: the same with a server, which the desktop and phone apps reach too.
 */
export type Template = 'browser' | 'fullstack' | 'universal' | 'universal-fullstack';
export type Runtime = 'bun' | 'node' | 'cloudflare' | 'vercel-bun' | 'vercel-node';
export type PackageManager = 'npm' | 'bun' | 'pnpm' | 'yarn';

export interface ProjectOptions {
  /** The folder to create. It must not exist, or be empty. */
  readonly directory: string;
  readonly template: Template;
  /** Where a full-stack project's server runs. Ignored for a browser-only project. */
  readonly runtime: Runtime;
  /** The package manager whose commands the README and AGENTS.md show. */
  readonly packageManager: PackageManager;
  /** The version of each `@auwla/*` package to depend on, by name. */
  readonly versions: Readonly<Record<string, string>>;
}

/** The name every template is written with, replaced by the project's own. */
const TEMPLATE_NAME = 'auwla-app';

/** Files npm leaves out of a published package, stored under another name. */
const RENAMED: Readonly<Record<string, string>> = { _gitignore: '.gitignore' };

/** Text files that name the project, where the template's name is replaced. */
const NAMED = new Set(['AGENTS.md', 'README.md', 'index.html', 'cloudflare.config.ts', 'native.config.ts', 'src/App.auwla']);

/** The runtimes a universal full-stack app's server can run on: the desktop app starts it on the PC. */
export const UNIVERSAL_RUNTIMES: readonly Runtime[] = ['bun', 'node'];

/** Whether the template has a server. */
export function hasServer(template: Template): boolean {
  return template === 'fullstack' || template === 'universal-fullstack';
}

/**
 * The template folders a project is made of, first to last. A universal project is the browser
 * or full-stack one, with `universal/`'s files over it: `universal: true` in its Vite config, its
 * `native.config.ts`, and its `desktop`, `phone` and `android` scripts. The browser-only one's app
 * is the browser starter's, as it is. The full-stack one has its own, which shows something while
 * the notes load: a desktop or phone app has no server render.
 */
export function layersOf(template: Template, runtime: Runtime): string[] {
  switch (template) {
    case 'browser':
      return ['shared', 'browser'];
    case 'fullstack':
      return ['shared', 'fullstack', `runtime/${runtime}`];
    case 'universal':
      return ['shared', 'browser', 'universal/browser'];
    case 'universal-fullstack':
      if (!UNIVERSAL_RUNTIMES.includes(runtime)) {
        throw new Error(`auwla: a universal full-stack app's server runs on ${UNIVERSAL_RUNTIMES.join(' or ')}, not ${runtime}.`);
      }
      return ['shared', 'fullstack', `runtime/${runtime}`, 'universal/fullstack', `universal/runtime/${runtime}`];
  }
}

/** A valid npm package name from a folder name: `My App!` becomes `my-app`. */
export function packageName(directory: string): string {
  const name = basename(resolve(directory)).toLowerCase().replace(/[^a-z0-9._~-]+/g, '-')
    .replace(/^[._-]+|-+$/g, '');
  return name === '' ? TEMPLATE_NAME : name;
}

/** Writes the project and returns the paths it wrote, relative to its folder. */
export async function createProject(templates: string, options: ProjectOptions): Promise<string[]> {
  const target = resolve(options.directory);
  if (existsSync(target) && (await readdir(target)).length > 0) {
    throw new Error(`auwla: ${target} already exists and is not empty. Choose another folder.`);
  }

  const name = packageName(target);
  const files = new Map<string, string>();
  const manifests: object[] = [];
  for (const layer of layersOf(options.template, options.runtime)) {
    const root = join(templates, layer);
    for (const source of await listFiles(root)) {
      const path = relative(root, source).replaceAll('\\', '/');
      if (path === 'package.json') manifests.push(JSON.parse(await readFile(source, 'utf8')));
      else files.set(RENAMED[path] ?? path, source);
    }
  }

  for (const [path, source] of files) {
    const destination = join(target, path);
    await mkdir(dirname(destination), { recursive: true });
    if (NAMED.has(path)) await writeFile(destination, named(await readFile(source, 'utf8'), name, options.packageManager, path));
    else await copyFile(source, destination);
  }
  const manifest = packageManifest(manifests, name, options.versions);
  await writeFile(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return [...files.keys(), 'package.json'].sort();
}

/**
 * The layers' `package.json` files merged in order: a later field replaces an earlier one, and
 * objects (`scripts`, the dependency lists) are merged key by key. Each `@auwla/*` dependency,
 * written `*` in the templates, gets the version this starter was released with.
 */
export function packageManifest(
  layers: readonly object[],
  name: string,
  versions: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const manifest: Record<string, unknown> = {};
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      const earlier = manifest[key];
      manifest[key] = isRecord(value) && isRecord(earlier) ? { ...earlier, ...value } : value;
    }
  }
  manifest.name = name;
  for (const field of ['dependencies', 'devDependencies']) {
    const list = manifest[field];
    if (!isRecord(list)) continue;
    const pinned: Record<string, unknown> = {};
    for (const dependency of Object.keys(list).sort()) {
      if (!dependency.startsWith('@auwla/')) {
        pinned[dependency] = list[dependency];
        continue;
      }
      const version = versions[dependency];
      if (version === undefined) throw new Error(`auwla: no version for ${dependency}`);
      pinned[dependency] = `^${version}`;
    }
    manifest[field] = pinned;
  }
  return manifest;
}

/** The template's text with the project's name and package manager in place of the template's. */
function named(text: string, name: string, packageManager: PackageManager, path: string): string {
  const renamed = text.replaceAll(TEMPLATE_NAME, name);
  return path === 'README.md' || path === 'AGENTS.md'
    ? renamed.replaceAll('npm run ', `${packageManager} run `)
    : renamed;
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
