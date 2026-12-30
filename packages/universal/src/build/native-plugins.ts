/**
 * An app's plugins: native code of its own, or of a package (`apis/plugins/app.ts`).
 *
 * While the bundler puts the app's modules together, each `hostPlugin('torch')` is noted with the file it stands in, and its name
 * is marked (`markPlugins`). The names still in the finished code are the plugins the app uses (`usedPlugins`). Each has its
 * native side in folders beside that file, one for each platform, or else at the root of its package, whose code is often
 * in `dist/`:
 *
 *     src/plugins/torch/index.ts          hostPlugin('torch')
 *     src/plugins/torch/android/Torch.java
 *     src/plugins/torch/desktop/Torch.ts
 *
 * The app's own go in by their import. One from a package needs its name in `native.config.ts` (`plugins`), as native code can
 * do all that the app can.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { parse, type Node } from 'yuku';
import { packageFile } from '../package-folders.ts';

/** The module apps import `hostPlugin` from. */
const PLUGIN_MODULE = '@auwla/universal/plugin';

/** What a plugin's name begins with in the bundle (`apis/plugins/app.ts`). */
const FOUND_BY = 'auwla-plugin:';

/** The platforms, each with its folder's name and what the main file in it may end with. */
const PLATFORMS = { android: ['.java', '.kt'], desktop: ['.ts', '.js'], ios: ['.swift'] } as const;
export type PluginPlatform = keyof typeof PLATFORMS;

/** The file the desktop loads them from, beside the app's bundle (`apis/plugins/desktop.js`). */
const DESKTOP_FILE = 'plugins';

/** Java's own words, which no Java package can be called: a plugin's name is part of one. */
const JAVA_WORDS = new Set(('abstract assert boolean break byte case catch char class const continue default do double else enum extends false '
  + 'final finally float for goto if implements import instanceof int interface long native new null package private protected public return '
  + 'short static strictfp super switch synchronized this throw throws transient true try void volatile while').split(' '));

/** A plugin the app uses. */
export interface NativePlugin {
  /** As `hostPlugin` is given it: `card-reader`. */
  readonly name: string;
  /** Its class on each platform, and the name of the file with it: `CardReader`. */
  readonly className: string;
  /** The folder that holds those of the platforms. */
  readonly folder: string;
  /** What to call that in messages: `src/plugins/torch`, or a package's name. */
  readonly from: string;
}

/** Where each plugin's `hostPlugin` stands: the files, by its name. */
export type PluginFiles = Map<string, Set<string>>;

/**
 * `code`, the module at `file`, with the name of each plugin it makes marked. Notes them in `found`. `shownAs` is the file
 * for messages.
 */
export function markPlugins(code: string, file: string, found: PluginFiles, shownAs = file): string {
  if (!code.includes(PLUGIN_MODULE) || file === packageFile('apis/plugins/app.ts')) {
    return code;
  }
  const { program } = parse(code, { lang: 'ts', sourceType: 'module' });
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration' && statement.source.value === PLUGIN_MODULE) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === 'ImportSpecifier' && 'name' in specifier.imported && specifier.imported.name === 'hostPlugin') {
          names.add(specifier.local.name);
        }
      }
    }
  }

  const places: number[] = [];
  visit(program as Node, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || !names.has(node.callee.name)) {
      return;
    }
    const [name] = node.arguments;
    if (name?.type !== 'Literal' || typeof name.value !== 'string') {
      throw new Error(`auwla: ${shownAs}: \`hostPlugin\` needs the plugin's name written out, as in \`hostPlugin('torch')\`: the build looks for its folder by it.`);
    }
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name.value) || JAVA_WORDS.has(name.value)) {
      throw new Error(`auwla: ${shownAs}: a plugin can't be called "${name.value}". A name has small letters and digits, with dashes between words, and is no word of Java's: "card-reader".`);
    }
    const files = found.get(name.value) ?? new Set();
    found.set(name.value, files.add(file));
    places.push(name.start + 1);
  });
  return places.sort((a, b) => b - a).reduce((text, place) => text.slice(0, place) + FOUND_BY + text.slice(place), code);
}

function visit(node: Node, look: (node: Node) => void): void {
  look(node);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (typeof child === 'object' && child !== null && typeof (child as Node).type === 'string') {
        visit(child as Node, look);
      }
    }
  }
}

/** The names of the plugins `code` makes: an app's finished code, or a module that is not marked yet. */
export function pluginNames(code: string): string[] {
  return [...new Set(Array.from(code.matchAll(/["'`]auwla-plugin:([a-z0-9-]+)["'`]|\bhostPlugin\s*\(\s*["'`]([a-z0-9-]+)["'`]/g), ([, marked, written]) => (marked ?? written)!))];
}

/**
 * The plugins that `bundled`, the app's finished code, uses. `files` says where each stands: in the folder `work`, which has the
 * compiled modules at their paths in the app at `root`, or in a package. `allowed` are the packages that may bring any.
 */
export function usedPlugins(bundled: string, files: PluginFiles, { root, work, allowed = [], importers = () => [] }: {
  readonly root: string;
  readonly work: string;
  readonly allowed?: readonly string[];
  /** The app's files that import a package, for messages. */
  readonly importers?: (packageName: string) => readonly string[];
}): NativePlugin[] {
  return pluginNames(bundled).filter((name) => files.has(name)).sort().map((name) => {
    const places = [...new Set([...files.get(name)!].map((file) => placeOf(name, file, root, work)).map((place) => JSON.stringify(place)))]
      .map((place) => JSON.parse(place) as Place);
    if (places.length > 1) {
      throw new Error(`auwla: two plugins are called "${name}": ${places.map(({ from }) => from).join(' and ')}. Give one another name.`);
    }
    const { folder, from, packageName } = places[0]!;
    if (packageName !== undefined && !allowed.includes(packageName)) {
      const used = importers(packageName);
      throw new Error(
        `auwla: the package \`${packageName}\` brings native code (${used.length === 0 ? 'another package uses it' : `used in ${used.join(', ')}`}).\n`
        + `Fix: If your app should have it, add this to native.config.ts: plugins: [${[...allowed, packageName].map((one) => `'${one}'`).join(', ')}]`,
      );
    }
    const className = name.split('-').map((word) => word[0]!.toUpperCase() + word.slice(1)).join('');
    const plugin = { name, className, folder, from };
    for (const platform of Object.keys(PLATFORMS) as PluginPlatform[]) {
      if (hasPlatform(plugin, platform)) {
        mainFile(plugin, platform);
      }
    }
    return plugin;
  });
}

interface Place {
  readonly folder: string;
  readonly from: string;
  readonly packageName?: string;
}

/** Where the native side of the plugin is whose `hostPlugin` stands in `file`. */
function placeOf(name: string, file: string, root: string, work: string): Place {
  const inWork = relative(work, file);
  // A compiled module has its path in the app.
  const written = isInside(inWork) ? join(root, inWork) : file;
  const inApp = relative(root, written).replaceAll('\\', '/');
  const isApps = isInside(inApp) && !inApp.includes('node_modules/');
  const packageFolder = isApps ? undefined : packageOf(written);
  const folder = [dirname(written), packageFolder].find((candidate) => candidate !== undefined && hasAnyPlatform(candidate));
  const packageName = packageFolder === undefined ? undefined : (JSON.parse(readFileSync(join(packageFolder, 'package.json'), 'utf8')) as { name?: string }).name;
  if (folder === undefined) {
    const where = isApps ? `beside ${inApp.replace(/\.aw(\.\w+)$/, '$1')}` : `in the package ${packageName ?? written}`;
    throw new Error(`auwla: the plugin "${name}" has no native code: there is no \`android\` and no \`desktop\` folder ${where}.`);
  }
  return isApps
    ? { folder, from: relative(root, folder).replaceAll('\\', '/') }
    : { folder, from: packageName ?? folder.replaceAll('\\', '/'), ...(packageName === undefined ? {} : { packageName }) };
}

/** Whether a path from one folder to another stays in the first. */
function isInside(path: string): boolean {
  return path !== '' && !path.startsWith('..') && !isAbsolute(path);
}

function hasAnyPlatform(folder: string): boolean {
  return Object.keys(PLATFORMS).some((platform) => isFolder(join(folder, platform)));
}

function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** The nearest folder above `file` with a `package.json` that names a package. */
function packageOf(file: string): string | undefined {
  for (let folder = dirname(file); folder !== dirname(folder); folder = dirname(folder)) {
    const manifest = join(folder, 'package.json');
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string }).name !== undefined) {
      return folder;
    }
  }
  return undefined;
}

/** Whether the plugin does anything on `platform`. */
export function hasPlatform({ folder }: NativePlugin, platform: PluginPlatform): boolean {
  return isFolder(join(folder, platform));
}

/** The file with the plugin's class on `platform`. */
export function mainFile({ name, className, folder, from }: NativePlugin, platform: PluginPlatform): string {
  const names = PLATFORMS[platform].map((extension) => `${className}${extension}`);
  const file = names.map((candidate) => join(folder, platform, candidate)).find((candidate) => existsSync(candidate));
  if (file === undefined) {
    throw new Error(`auwla: the plugin "${name}" (${from}) has no ${platform}/${names[0]}. The build looks for its class \`${className}\` there.`);
  }
  return file;
}

/** Every file of the plugin's `platform` folder, by their paths in it. */
export function platformFiles({ folder }: NativePlugin, platform: PluginPlatform): string[] {
  const from = join(folder, platform);
  return readdirSync(from, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(from, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

/** Another text for each plugin whose native code on `platform` is another. */
export function platformFingerprint(plugin: NativePlugin, platform: PluginPlatform): string {
  const hash = createHash('sha256');
  for (const path of platformFiles(plugin, platform)) {
    hash.update(`${path}\0`).update(readFileSync(join(plugin.folder, platform, path)));
  }
  return hash.digest('hex').slice(0, 16);
}

/** What went in and from where, as the app is built: `Plugins in the app: torch (src/plugins/torch)`. */
export function pluginLine(plugins: readonly NativePlugin[]): string {
  return `Plugins in the app: ${plugins.map(({ name, from }) => `${name} (${from})`).join(', ')}`;
}

/**
 * Put the desktop side of `plugins` in `outDir`, beside the app's bundle, as one file for the window's process, which is
 * Node's (`apis/plugins/desktop.js`).
 */
export async function bundleDesktopPlugins(plugins: readonly NativePlugin[], { work, outDir, writeFile }: {
  readonly work: string;
  readonly outDir: string;
  readonly writeFile: (file: string, text: string) => void;
}): Promise<void> {
  rmSync(join(outDir, `${DESKTOP_FILE}.mjs`), { force: true });
  const those = plugins.filter((plugin) => hasPlatform(plugin, 'desktop'));
  if (those.length === 0) {
    return;
  }
  const entry = join(work, 'desktop-plugins.js');
  writeFile(entry, [
    '// The desktop side of the app\'s plugins, generated by @auwla/universal (`native-plugins.ts`).',
    // As namespaces, so that a class that is missing is told by the window with the file it should be in.
    ...those.map((plugin, index) => `import * as plugin${index} from ${JSON.stringify(mainFile(plugin, 'desktop').replaceAll('\\', '/'))};`),
    '',
    'export const plugins = {',
    ...those.map((plugin, index) => (
      `  ${JSON.stringify(plugin.name)}: { from: ${JSON.stringify(`${plugin.from}/desktop/${mainFile(plugin, 'desktop').replace(/^.*[\\/]/, '')}`)}, Plugin: plugin${index}[${JSON.stringify(plugin.className)}] },`
    )),
    '};',
    '',
  ].join('\n'));

  const { createRsbuild } = await import('@rsbuild/core');
  const rsbuild = await createRsbuild({
    cwd: work,
    loadEnv: false,
    rsbuildConfig: {
      mode: 'production',
      logLevel: 'error',
      resolve: { alias: { '@auwla/universal/desktop': packageFile('apis/plugins/desktop-app.ts') } },
      source: { entry: { [DESKTOP_FILE]: entry } },
      output: {
        target: 'node',
        module: true,
        distPath: { root: outDir, js: '' },
        filename: { js: '[name].mjs' },
        cleanDistPath: false,
        minify: false,
        externals: ['@lynx-js/lynxtron'],
      },
      performance: { chunkSplit: { strategy: 'all-in-one' }, printFileSize: false },
      tools: { rspack: { output: { library: { type: 'module' } } } },
    },
  });
  await (await rsbuild.build()).close?.();
}
