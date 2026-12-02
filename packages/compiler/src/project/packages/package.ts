/**
 * Packaging a native package (`wiki/compiler/linking.md`, "Publishing and installing one"): the
 * source of its public API, for each app's own compiler to build in that app's graph.
 *
 * A native package ships source, so packaging needs no bundler: it copies the files the public
 * entries reach, exactly as written, and generates the `package.json` to publish. What they import
 * is checked here, so an author learns of a problem when packaging, not from a user's build, and the
 * package is compiled once, so one that cannot compile is never published.
 *
 * `packageLibrary` is the whole command; the command line (`cli.ts package`) and the old Vite
 * plugin's `auwla package` both call it.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { compileModules } from '../../pipeline';
import { importSpecifiers } from '../collect';
import { emitDeclarations } from './declarations';
import type { Explanation } from '../../core/diagnostics';
import { configMistake, libraryError, publicEntries, readLibraryConfig, type LibraryConfig, type PublicEntry } from './library-config';

export interface PackageOptions {
  /** The package's folder. Default: the working directory. */
  readonly root?: string;
  /** Its config, relative to `root`. Default `.lib.config.ts`. */
  readonly config?: string;
  /** Where progress goes. Default: the console. */
  readonly log?: (line: string) => void;
}

/** One public import as published: its path and the file names it gets in the package. */
export interface PackagedEntry extends PublicEntry {
  /** The declaration file's name without `.d.ts`: `index`, or `entries/tabs`. */
  readonly output: string;
}

type Manifest = Record<string, unknown>;

/** Packages the native package at `root` into its `outDir`, and returns that folder. */
export async function packageLibrary(options: PackageOptions = {}): Promise<string> {
  const root = realpathSync.native(resolve(options.root ?? process.cwd()));
  const configFile = resolve(root, options.config ?? '.lib.config.ts');
  if (!existsSync(configFile)) {
    libraryError(configMistake(
      'The package has no config',
      '`auwla package` reads the package\'s settings, such as where it starts, from its config.',
      'Create `.lib.config.ts` in the package, next to its `package.json`.',
      { before: '(no .lib.config.ts)', after: "export default { entry: './src/index.ts', source: true };" },
    ), configFile);
  }
  const config = readLibraryConfig(readFileSync(configFile, 'utf8'), configFile);
  refuseCompiledOptions(config, configFile);

  const outDir = outputDirectory(root, config, configFile);
  const entries = packagedEntries(root, outDir, config, configFile);
  const manifest = publishingManifest(root, config, configFile);
  const source = collectSource(root, outDir, entries, manifest);

  // The compiled code imports these from inside the package, so a strict install needs them.
  for (const framework of frameworkPackages(source)) {
    if (!listedDependencies(manifest).has(framework)) {
      manifest.peerDependencies = { ...(manifest.peerDependencies as object | undefined), [framework]: '*' };
    }
  }

  // Everything is written to a staging folder first, and moved into place only once complete.
  const staging = join(root, '.auwla');
  mkdirSync(staging, { recursive: true });
  const stage = mkdtempSync(join(staging, 'package-'));
  const output = join(stage, 'output');
  mkdirSync(output);

  const styles = copySource(root, source.files, output);
  describeExports(manifest, config, entries, root);
  // Removing an import of a stylesheet because nothing reads it would lose its styles.
  if (manifest.sideEffects === false && styles.length > 0) manifest.sideEffects = styles;

  if (config.declarations !== false) emitDeclarations(root, output, stage, config, entries);
  writeFileSync(join(output, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  copyPublishingFiles(root, output);

  replaceDirectory(outDir, output, stage);
  rmSync(stage, { recursive: true, force: true });
  const log = options.log ?? console.log;
  log(`auwla: packaged ${String(manifest.name)} (${entries.length} public ${entries.length === 1 ? 'entry' : 'entries'}) → ${packagePath(root, outDir)}`);
  return outDir;
}

// ---------------------------------------------------------------------------
// The config

/** Options that describe compiled output, which a package of source does not have. */
const COMPILED_OPTIONS = ['minify', 'sourcemap', 'runtimeOwnedState', 'boundaries', 'compiler'] as const;

function refuseCompiledOptions(config: LibraryConfig, configFile: string): void {
  if (config.source !== true) {
    libraryError(configMistake(
      'The package config doesn\'t have `source: true`',
      '`auwla package` publishes the package\'s source, which each app\'s compiler builds with the app, and `source: true` says the package is written for that.',
      'Add `source: true` to the config.',
      { before: "export default { entry: './src/index.ts' };", after: "export default { entry: './src/index.ts', source: true };" },
    ), configFile);
  }
  for (const option of COMPILED_OPTIONS) {
    if (config[option] !== undefined) {
      libraryError(configMistake(
        `The package config sets \`${option}\`, which only applies to compiled output`,
        'The package is published as source, and each app compiles it with its own settings, so there is no compiled output for it to change.',
        `Remove \`${option}\`.`,
      ), configFile);
    }
  }
  if (config.aliases !== undefined) {
    libraryError(configMistake(
      'The package config sets `aliases`',
      'Aliases are resolved by this project\'s build, but the published source is built in each app, where they mean nothing.',
      'Remove `aliases`, and import the package\'s own files by relative path.',
      { before: "import { Tabs } from '@kit/tabs';", after: "import { Tabs } from './tabs';" },
    ), configFile);
  }
  if (config.declarations !== undefined && typeof config.declarations !== 'boolean') {
    const declarations = config.declarations as { tsconfig?: unknown } | null;
    if (declarations === null || typeof declarations !== 'object' || typeof declarations.tsconfig !== 'string') {
      libraryError(configMistake(
        'The package config\'s `declarations` isn\'t `true`, `false` or `{ tsconfig: \'…\' }`',
        '`declarations` says whether to write type declarations and, optionally, which tsconfig to write them with.',
        'Write `declarations: false` to skip them, or name the tsconfig.',
        { before: "declarations: './tsconfig.build.json'", after: "declarations: { tsconfig: './tsconfig.build.json' }" },
      ), configFile);
    }
  }
}

/** The dedicated folder the package is written to: inside the package, and holding nothing authored. */
function outputDirectory(root: string, config: LibraryConfig, configFile: string): string {
  const why = '`auwla package` replaces the whole `outDir` each time, so it is a folder of its own inside the package, holding nothing you wrote.';
  const fail = (what: string, fix: string): never => {
    libraryError(configMistake(what, why, fix, { before: `outDir: ${JSON.stringify(config.outDir ?? '.')}`, after: "outDir: 'dist'" }), configFile);
  };
  if (config.outDir !== undefined && (typeof config.outDir !== 'string' || config.outDir === '')) {
    fail('The package config\'s `outDir` isn\'t a folder path', 'Set `outDir` to a folder path relative to the package, or remove it to use `dist`.');
  }
  const outDir = resolve(root, (config.outDir as string | undefined) ?? 'dist');
  const path = relative(root, outDir).split(sep).join('/');
  if (outDir === root || !inside(root, outDir) || /^(?:node_modules|\.git|\.auwla)(?:\/|$)/.test(path)) {
    fail(`The package config's \`outDir\` '${path || '.'}' isn't a folder of its own inside the package`, 'Use a new folder inside the package, such as `dist`.');
  }
  if (inside(outDir, configFile) || inside(outDir, join(root, 'package.json'))) {
    fail('The package config\'s `outDir` holds the config or `package.json`', 'Use a folder that holds neither, such as `dist`.');
  }
  // Moving a symlinked output into place could replace its unrelated real target.
  if (existsSync(outDir) && realpathSync.native(outDir) !== outDir) {
    fail(`The package config's \`outDir\` '${path}' is a symbolic link`, 'Remove the link, or use another folder; replacing it could replace the folder it points to.');
  }
  return outDir;
}

/** The public entries, each a file of the package outside `outDir`, with its declaration's name. */
function packagedEntries(root: string, outDir: string, config: LibraryConfig, configFile: string): PackagedEntry[] {
  return publicEntries(root, config, configFile).map((entry) => {
    if (!inside(root, entry.file) || inside(outDir, entry.file)) {
      libraryError(configMistake(
        `The public import '${entry.path}' is the file '${entry.file}', which is outside the package's source`,
        'A package publishes its own source, so each import names a file inside the package and outside `outDir`, which is replaced each time.',
        'Point the `entry` or `subpaths` folder at the package\'s own source.',
      ), configFile);
    }
    if (/[\\\u0000-\u001f\u007f:#?*]/.test(entry.path) || entry.path.split('/').includes('..')) {
      libraryError(configMistake(
        `The public import '${entry.path}' has a character an import path can't use`,
        'Each file in a `subpaths` folder is imported by its path, and `\\`, `:`, `#`, `?`, `*` and `..` mean something else in an import.',
        'Rename the file with letters, digits, `-`, `_` and `.`.',
      ), configFile);
    }
    return { ...entry, output: entry.path === '.' ? 'index' : `entries/${entry.path.slice(2)}` };
  });
}

// ---------------------------------------------------------------------------
// The manifest

/** Fields of the author's `package.json` that describe the package to publish. */
const METADATA_FIELDS = [
  'name', 'version', 'private', 'description', 'license', 'author', 'contributors', 'repository', 'homepage', 'bugs',
  'keywords', 'funding', 'engines', 'dependencies', 'peerDependencies', 'peerDependenciesMeta', 'optionalDependencies',
  'publishConfig', 'sideEffects',
];

/** The author's metadata, with `config.package` over it, and workspace ranges made publishable. */
function publishingManifest(root: string, config: LibraryConfig, configFile: string): Manifest {
  const file = join(root, 'package.json');
  const authored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Manifest : {};
  const overrides = (config.package ?? {}) as Manifest;
  const metadataWhy = 'The config\'s `package` adds to the `package.json` that is published, whose `exports`, `files` and the like `auwla package` writes itself from the entries.';
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
    libraryError(configMistake(
      'The package config\'s `package` isn\'t an object',
      metadataWhy,
      'Write `package` as an object of `package.json` fields, such as `description` or `license`.',
      { before: "package: 'kit'", after: "package: { description: 'Tabs and panels' }" },
    ), configFile);
  }
  const generated = Object.keys(overrides).filter((field) => !METADATA_FIELDS.includes(field));
  if (generated.length > 0) {
    libraryError(configMistake(
      `The package config's \`package\` sets ${generated.map((field) => `\`${field}\``).join(', ')}, which \`auwla package\` writes itself`,
      metadataWhy,
      `Remove ${generated.length === 1 ? 'it' : 'them'}. \`package\` takes fields that describe the package: ${METADATA_FIELDS.slice(0, 6).map((field) => `\`${field}\``).join(', ')} and the like.`,
    ), configFile);
  }
  const metadata = { ...authored, ...overrides };
  if (typeof metadata.name !== 'string' || !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/.test(metadata.name)
    || typeof metadata.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(metadata.version)) {
    const missing = typeof metadata.name !== 'string' || !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/.test(metadata.name) ? 'name' : 'version';
    libraryError(configMistake(
      `The package has no valid ${missing}`,
      'A published package is installed by its name and version: a lowercase name, scoped or not, and a version such as `1.0.0`.',
      'Set `name` and `version` in the package\'s `package.json`, or in the config\'s `package`.',
      { before: `{ "name": ${JSON.stringify(metadata.name ?? null)}, "version": ${JSON.stringify(metadata.version ?? null)} }`, after: '{ "name": "@acme/kit", "version": "1.0.0" }' },
    ), existsSync(file) ? file : configFile);
  }

  const manifest: Manifest = { type: 'module' };
  for (const field of METADATA_FIELDS) {
    if (metadata[field] !== undefined) manifest[field] = structuredClone(metadata[field]);
  }
  manifest.type = 'module';
  publishableRanges(root, manifest);
  return manifest;
}

/** `workspace:*` and its kin mean nothing to a user's install; they become the version they point at. */
function publishableRanges(root: string, manifest: Manifest): void {
  for (const group of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    const values = manifest[group] as Record<string, unknown> | undefined;
    if (values === undefined || typeof values !== 'object') continue;
    for (const [name, range] of Object.entries(values)) {
      if (typeof range !== 'string' || !range.startsWith('workspace:')) continue;
      const suffix = range.slice('workspace:'.length);
      if (/^[~^]?\d/.test(suffix)) {
        values[name] = suffix;
        continue;
      }
      if (!['*', '^', '~'].includes(suffix)) {
        libraryError(dependencyMistake(
          `The dependency '${name}' has the range '${range}', which can't be published`,
          'A workspace range is replaced by the version of the package in the workspace, and only `workspace:*`, `workspace:^`, `workspace:~` or a version after `workspace:` say how.',
          'Use one of those, or an ordinary version range.',
          { before: `"${name}": "${range}"`, after: `"${name}": "workspace:^"` },
        ), join(root, 'package.json'));
      }
      values[name] = (suffix === '*' ? '' : suffix) + workspaceVersion(root, name);
    }
  }
}

/** The version of the workspace package `name`, as installed beside this one. */
function workspaceVersion(root: string, name: string): string {
  const why = 'A `workspace:` range is published as the version of that package in the workspace, which is read from its installed `package.json`.';
  let directory = root;
  while (true) {
    const manifest = join(directory, 'node_modules', name, 'package.json');
    if (existsSync(manifest)) {
      const version = (JSON.parse(readFileSync(manifest, 'utf8')) as Manifest).version;
      if (typeof version !== 'string') {
        libraryError(dependencyMistake(`The workspace dependency '${name}' has no version`, why, `Give '${name}' a \`version\` in its own \`package.json\`.`), manifest);
      }
      return version;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      libraryError(dependencyMistake(
        `The workspace dependency '${name}' isn't installed`,
        why,
        'Install the workspace\'s dependencies (`bun install`), or replace the `workspace:` range with a version.',
      ), join(root, 'package.json'));
    }
    directory = parent;
  }
}

/** What the package imports or depends on can't be published (AW-K002). */
function dependencyMistake(what: string, why: string, fix: string, example?: Explanation['example']): Explanation {
  return { what, why, fix, ...(example === undefined ? {} : { example }), code: 'AW-K002' };
}

/** `exports`, `main` and the marker apps look for, pointing at the published source. */
function describeExports(manifest: Manifest, config: LibraryConfig, entries: readonly PackagedEntry[], root: string): void {
  const published = (entry: PublicEntry) => `./${packagePath(root, entry.file)}`;
  const main = entries.find((entry) => entry.path === '.');
  if (main !== undefined) {
    manifest.main = published(main);
    manifest.module = manifest.main;
  }
  if (config.declarations !== false && main !== undefined) manifest.types = './index.d.ts';
  manifest.exports = Object.fromEntries(entries.map((entry) => [entry.path, {
    ...(config.declarations === false ? {} : { types: `./${entry.output}.d.ts` }),
    default: published(entry),
  }]));
  manifest['auwla'] = { source: true };
}

function listedDependencies(manifest: Manifest): Set<string> {
  const groups = [manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies];
  return new Set(groups.flatMap((group) => Object.keys((group ?? {}) as object)));
}

// ---------------------------------------------------------------------------
// The source

interface PackageSource {
  /** Every file to publish, by real path. */
  readonly files: ReadonlySet<string>;
  /** The source of each module, by its path in the package (`./src/index.ts`). */
  readonly modules: Readonly<Record<string, string>>;
  /** What each relative import means: `importer\0specifier` to a module path. */
  readonly resolutions: ReadonlyMap<string, string>;
}

const SOURCE = /\.(?:ts|tsx|js|jsx|tsrx)$/;
const EXTENSIONS = ['.ts', '.tsx', '.tsrx', '.js', '.jsx'];
const OUTPUT_SOURCES: Readonly<Record<string, readonly string[]>> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'] };

/** Everything the public entries reach, checking each import as it goes. */
function collectSource(root: string, outDir: string, entries: readonly PublicEntry[], manifest: Manifest): PackageSource {
  const files = new Set<string>();
  const modules: Record<string, string> = {};
  const resolutions = new Map<string, string>();
  const listed = listedDependencies(manifest);
  const moduleId = (file: string) => `./${packagePath(root, file)}`;
  const pending = entries.map((entry) => entry.file);

  while (pending.length > 0) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    // A stylesheet or an asset is published as it is, with nothing further to follow.
    if (!SOURCE.test(file) || file.endsWith('.d.ts')) continue;

    const id = moduleId(file);
    const text = readFileSync(file, 'utf8');
    modules[id] = text;

    for (const specifier of importSpecifiers(id, text)) {
      // At the specifier as written, so the message quotes the import. Typed on the name, so a call
      // ends the path for TypeScript as a `throw` would.
      const fail: (explanation: Explanation) => never = (explanation) => {
        const offset = writtenSpecifier(text, specifier);
        return offset === -1
          ? libraryError(explanation, file)
          : libraryError(explanation, file, text, offset, specifier.length + 2);
      };
      if (specifier.startsWith('.')) {
        const target = localFile(file, specifier);
        if (target === null) {
          fail(dependencyMistake(
            `This module imports '${specifier}', which doesn't exist`,
            'Packaging publishes every file the public imports reach, so each one has to be there.',
            'Correct the path, or create the file.',
          ));
        }
        if (!inside(root, target) || inside(outDir, target) || packagePath(root, target).split('/').includes('node_modules')) {
          fail(dependencyMistake(
            `This module imports '${specifier}', which is outside the package's own source`,
            'Only the package\'s own files are published, so a file outside it, in `node_modules` or in `outDir` wouldn\'t be there when the package is installed.',
            'Move the file into the package. For another package\'s code, import it by its package name and list it in `dependencies`.',
          ));
        }
        resolutions.set(`${id}\0${specifier}`, moduleId(target));
        pending.push(target);
      } else if (specifier.startsWith('#') || specifier.startsWith('/')) {
        fail(dependencyMistake(
          `This module imports '${specifier}', which only this project understands`,
          'The published source is built in each app that installs it, where this project\'s import maps and paths mean nothing.',
          'Import the package\'s own files by relative path.',
          { before: `import … from '${specifier}';`, after: "import … from './relative/path';" },
        ));
      } else if (!isBuiltin(specifier)) {
        const name = packageNameOf(specifier);
        if (name !== manifest.name && !name.startsWith('@auwla/') && !listed.has(name)) {
          fail(dependencyMistake(
            `This module imports '${specifier}', but '${name}' isn't in the package's dependencies`,
            'An app that installs the package installs only what its `package.json` lists, so an unlisted package may be missing there.',
            `Add '${name}' to \`dependencies\`, or to \`peerDependencies\` if the app provides it.`,
            { before: '"dependencies": {}', after: `"dependencies": { "${name}": "^1.0.0" }` },
          ));
        }
      }
    }
  }
  return { files, modules, resolutions };
}

/** The file a relative specifier names, by the rule the app's compiler follows, as a real path. */
function localFile(importer: string, specifier: string): string | null {
  const base = resolve(dirname(importer), specifier.replace(/[?#].*$/, ''));
  const candidates = ['', ...EXTENSIONS, ...EXTENSIONS.map((extension) => `/index${extension}`)].map((suffix) => base + suffix);
  const dot = base.lastIndexOf('.');
  for (const source of OUTPUT_SOURCES[base.slice(dot)] ?? []) candidates.push(base.slice(0, dot) + source);
  const found = candidates.find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile() === true);
  return found === undefined ? null : realpathSync.native(found);
}

const FRAMEWORK_IMPORT = /["'](@auwla\/(?:runtime|data|router))(?:\/[^"']*)?["']/g;

/**
 * Compiles the package once, as an app would, so one that cannot compile is never published. The
 * output also says which framework packages it needs: `$fetch` and the like need no import.
 */
function frameworkPackages(source: PackageSource): Set<string> {
  const output = compileModules({ ...source.modules }, {
    resolveImport: (specifier, importer) => source.resolutions.get(`${importer}\0${specifier}`),
  });
  const packages = new Set(['@auwla/runtime']);
  for (const code of [...Object.values(output), ...Object.values(source.modules)]) {
    for (const match of code.matchAll(FRAMEWORK_IMPORT)) packages.add(match[1]!);
  }
  return packages;
}

/** Copies the files to `output` at their paths in the package; the stylesheets and assets among them. */
function copySource(root: string, files: ReadonlySet<string>, output: string): string[] {
  const styles: string[] = [];
  for (const file of files) {
    const path = packagePath(root, file);
    mkdirSync(dirname(join(output, path)), { recursive: true });
    copyFileSync(file, join(output, path));
    if (!SOURCE.test(file)) styles.push(`./${path}`);
  }
  return styles;
}

function copyPublishingFiles(root: string, output: string): void {
  for (const name of ['README.md', 'LICENSE', 'LICENSE.md', 'LICENCE']) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    if (!inside(root, realpathSync.native(file))) {
      libraryError(dependencyMistake(
        `The package's ${name} is a link to a file outside the package`,
        `${name} is published with the package, and copying it through a link could publish a file you didn't mean to share.`,
        `Replace the link with a copy of ${name} inside the package.`,
      ), file);
    }
    copyFileSync(file, join(output, name));
  }
}

/** Moves the finished package into place. The previous one is kept until the new one is there. */
function replaceDirectory(outDir: string, output: string, stage: string): void {
  mkdirSync(dirname(outDir), { recursive: true });
  const previous = join(stage, 'previous');
  if (existsSync(outDir)) renameSync(outDir, previous);
  renameSync(output, outDir);
}

// ---------------------------------------------------------------------------

/** Where `specifier` is written in quotes in `text`, at its opening quote, or -1. */
function writtenSpecifier(text: string, specifier: string): number {
  const offsets = ["'", '"', '`'].map((quote) => text.indexOf(`${quote}${specifier}${quote}`)).filter((offset) => offset !== -1);
  return offsets.length === 0 ? -1 : Math.min(...offsets);
}

function packageNameOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

/** The path as written in a package: forward slashes, relative to its root. */
function packagePath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}

export function inside(root: string, file: string): boolean {
  const path = relative(root, file);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}
