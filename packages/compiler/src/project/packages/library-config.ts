/**
 * A native package's `.lib.config.ts` (`wiki/compiler/linking.md`, "Publishing and installing one").
 *
 * The config is read, never run. A linked package's config is in the workspace, but an installed
 * one may ship it too, and running a dependency's code during a build is not something a compiler
 * does. Reading it also needs no TypeScript loader, so every tool (Vite, Bun, the command line)
 * reads it the same way. The cost: the default export is a literal object, as every config so far
 * is, optionally through `satisfies`/`as`, or a `const` holding one.
 */
import { join, relative, resolve, sep } from 'node:path';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { parse } from 'yuku';
import { CompileError, type Explanation } from '../../core/diagnostics';

export interface LibraryConfig {
  /** The file exporting the public API: the package's `.` import. */
  readonly entry: string;
  /** Directories whose every source file is a public subpath (`kit/tabs`). */
  readonly subpaths?: readonly string[];
  /** Publish the source of the public API, for the app's compiler to build in its own graph. */
  readonly source?: boolean;
  /** Anything else the config holds (`outDir`, `declarations`, `package`), for packaging. */
  readonly [option: string]: unknown;
}

/** One public import of a package: `.` or `./tabs`, and the file behind it. */
export interface PublicEntry {
  readonly path: string;
  /** The file's real path. */
  readonly file: string;
}

/**
 * Stops packaging, or the build of an app that links the package, with a message in the shape of
 * every compiler error (`core/diagnostics.ts`). `path` is the file it is about: the config, or the
 * module whose import is wrong, with `offset` into its `source` when the spot is known.
 */
export function libraryError(explanation: Explanation, path: string, source?: string, offset?: number, length = 1): never {
  if (source !== undefined && offset !== undefined) throw CompileError.at(explanation, path, source, offset, length);
  throw new CompileError(explanation, path);
}

/** A `.lib.config.ts` setting that is missing or wrong (AW-K001). */
export function configMistake(what: string, why: string, fix: string, example?: Explanation['example']): Explanation {
  return { what, why, fix, ...(example === undefined ? {} : { example }), code: 'AW-K001' };
}

const READ_NOT_RUN = 'The config is read when a package is built or linked, never run, so it has to be written out as data.';

/** The config `text` (the file `file`) holds, as data. */
export function readLibraryConfig(text: string, file: string): LibraryConfig {
  const { program } = parse(text, { lang: 'ts', sourceType: 'module' });
  const body = program.body as unknown as Node[];
  const exported = body.find((statement) => statement.type === 'ExportDefaultDeclaration');
  if (exported === undefined) {
    libraryError(configMistake(
      'The package config has no default export',
      'The settings are its default export, which says where the package starts.',
      'Export the settings as an object.',
      { before: 'export const config = { … };', after: "export default { entry: './src/index.ts', source: true };" },
    ), file);
  }

  const value = literalValue(constantOf(unwrapped(exported.declaration as Node), body), file, text);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    libraryError(configMistake(
      'The package config\'s default export isn\'t an object',
      'Each setting is a field of one object.',
      'Export an object of settings.',
      { before: "export default './src/index.ts';", after: "export default { entry: './src/index.ts', source: true };" },
    ), file);
  }
  const config = value as Record<string, unknown>;
  if (typeof config.entry !== 'string' || config.entry === '') {
    libraryError(configMistake(
      'The package config has no `entry`',
      '`entry` is the file whose exports are the package\'s main import, so packaging starts there.',
      'Add `entry`, the path of that file relative to the package.',
      { before: 'export default { source: true };', after: "export default { entry: './src/index.ts', source: true };" },
    ), file);
  }
  if (config.subpaths !== undefined && (!Array.isArray(config.subpaths) || !config.subpaths.every((path) => typeof path === 'string' && path !== ''))) {
    libraryError(configMistake(
      'The package config\'s `subpaths` isn\'t a list of folder paths',
      'Each source file in a `subpaths` folder becomes an import of its own, such as `kit/tabs`, so each entry names a folder.',
      'Write `subpaths` as an array of folder paths relative to the package.',
      { before: "subpaths: './src/public'", after: "subpaths: ['./src/public']" },
    ), file);
  }
  if (config.source !== undefined && typeof config.source !== 'boolean') {
    libraryError(configMistake(
      'The package config\'s `source` isn\'t `true` or `false`',
      '`source: true` publishes the package\'s source, for each app\'s compiler to build, and nothing else is meant by it.',
      'Write `source: true`.',
      { before: "source: 'yes'", after: 'source: true' },
    ), file);
  }
  return config as LibraryConfig;
}

/**
 * The public imports a package's config declares: its entry as `.`, and each source file under a
 * `subpaths` directory by its path there, without the extension and with `index` as the folder.
 * For a package an app links (`linked`, its name), an error names it: the app's build is where it
 * shows, far from the package. `configFile` is the config the errors point at.
 */
export function publicEntries(directory: string, config: LibraryConfig, configFile: string, linked?: string): PublicEntry[] {
  const entries = new Map<string, PublicEntry>();
  const fail = (explanation: Explanation): never => libraryError(
    linked === undefined ? explanation : { ...explanation, what: `In the linked package '${linked}', ${uncapitalized(explanation.what)}` },
    configFile,
  );

  function add(path: string, file: string): void {
    const real = realpathSync.native(file);
    const previous = entries.get(path.toLowerCase());
    if (previous !== undefined && previous.file !== real) {
      fail(configMistake(
        `The public import '${path}' would be both '${previous.file}' and '${real}'`,
        'Each import of the package names one file, and two files give the same name (names differing only in case count as the same).',
        'Rename one of the files, or move it out of the `subpaths` folder.',
      ));
    }
    entries.set(path.toLowerCase(), { path, file: real });
  }

  const entry = resolve(directory, config.entry);
  if (!isSourceFile(entry)) {
    fail(configMistake(
      `The \`entry\` '${config.entry}' isn't a source file of the package`,
      '`entry` is the file whose exports are the package\'s main import, so it has to be a `.ts`, `.tsx`, `.js` or `.jsx` file that exists.',
      'Point `entry` at the file that exports the package\'s API, relative to the package.',
      { before: `entry: '${config.entry}'`, after: "entry: './src/index.ts'" },
    ));
  }
  add('.', entry);

  for (const folder of config.subpaths ?? []) {
    const base = resolve(directory, folder);
    if (statSync(base, { throwIfNoEntry: false })?.isDirectory() !== true) {
      fail(configMistake(
        `The \`subpaths\` folder '${folder}' doesn't exist`,
        'Each source file in a `subpaths` folder becomes an import of its own, so the folder has to be there.',
        'Create the folder, or correct its path; it is relative to the package.',
      ));
    }
    for (const file of sourceFilesUnder(base)) {
      const name = relative(base, file).split(sep).join('/').replace(SOURCE_EXTENSION, '').replace(/(?:^|\/)index$/, '');
      add(name === '' ? '.' : `./${name}`, file);
    }
  }

  return [...entries.values()];
}

// ---------------------------------------------------------------------------

type Node = { readonly type: string; readonly [field: string]: unknown };

const SOURCE_EXTENSION = /\.(?:ts|tsx|js|jsx|tsrx)$/;

function isSourceFile(file: string): boolean {
  return SOURCE_EXTENSION.test(file) && !file.endsWith('.d.ts') && statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

/** Every source file under a folder, sorted, leaving out `node_modules` and `.git`. */
function sourceFilesUnder(folder: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const file = join(folder, entry.name);
    if (entry.isDirectory()) {
      found.push(...sourceFilesUnder(file));
    } else if (isSourceFile(file)) {
      found.push(file);
    }
  }
  return found;
}

/** The expression without `satisfies`, `as` and parentheses, which change no value. */
function unwrapped(node: Node): Node {
  if (node.type === 'TSSatisfiesExpression' || node.type === 'TSAsExpression' || node.type === 'ParenthesizedExpression') {
    return unwrapped(node.expression as Node);
  }
  return node;
}

/** `export default config`, with `const config = { … }` at the top level: that object. */
function constantOf(node: Node, body: readonly Node[]): Node {
  if (node.type !== 'Identifier') return node;
  for (const statement of body) {
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') continue;
    for (const declarator of statement.declarations as Node[]) {
      const id = declarator.id as Node;
      if (id.type === 'Identifier' && id.name === node.name && declarator.init != null) {
        return unwrapped(declarator.init as Node);
      }
    }
  }
  return node;
}

/** The value a literal expression writes, or an error at the first part that isn't written out. */
function literalValue(node: Node, file: string, text: string): unknown {
  switch (node.type) {
    case 'Literal':
      return node.value;
    case 'TemplateLiteral':
      if ((node.expressions as Node[]).length === 0) {
        return ((node.quasis as Node[])[0]!.value as { cooked: string }).cooked;
      }
      break;
    case 'UnaryExpression':
      if (node.operator === '-' && (node.argument as Node).type === 'Literal' && typeof (node.argument as Node).value === 'number') {
        return -((node.argument as Node).value as number);
      }
      break;
    case 'ArrayExpression':
      return (node.elements as (Node | null)[]).map((element) => {
        if (element === null || element.type === 'SpreadElement') return notLiteral(element ?? node, file, text);
        return literalValue(unwrapped(element), file, text);
      });
    case 'ObjectExpression': {
      const object: Record<string, unknown> = {};
      for (const property of node.properties as Node[]) {
        if (property.type !== 'Property' || property.computed === true || property.kind !== 'init' || property.method === true) {
          return notLiteral(property, file, text);
        }
        const key = property.key as Node;
        const name = key.type === 'Identifier' ? key.name : key.value;
        object[String(name)] = literalValue(unwrapped(property.value as Node), file, text);
      }
      return object;
    }
  }
  return notLiteral(node, file, text);
}

function notLiteral(node: Node, file: string, text: string): never {
  const start = node.start as number;
  libraryError(configMistake(
    'This part of the package config is worked out when it runs',
    READ_NOT_RUN,
    'Write the setting as a string, number, boolean, array or object, with no calls, variables or spreads.',
    { before: "entry: resolve('./src/index.ts')", after: "entry: './src/index.ts'" },
  ), file, text, start, (node.end as number) - start);
}

/** `The entry …` as `the entry …`, to follow a phrase; a code or name at the start stays as it is. */
function uncapitalized(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
}
