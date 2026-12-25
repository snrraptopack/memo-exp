/**
 * The modules of a project: every source file its entries reach through imports
 * (`wiki/compiler/project.md`).
 *
 * The compiler reads a whole program at once, so before it runs, the project follows imports from
 * its entries and reads each module it reaches. Packages and files that are not source (styles,
 * images) are left to whatever bundles the output.
 */
import { parse } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import { CompileError } from '../core/diagnostics';
import { languageExtensions, languageOf, moduleText, type SourceLanguage, type SourceStylesheet } from '../core/parse/languages';
import { importCandidates, isStylesheet } from '../core/resolve/imports';
import type { ProjectHost } from './host';

/** One module the project reached, with where each of its imports points. */
export interface CollectedModule {
  readonly path: string;
  readonly text: string;
  /** Specifier → project path, or `false` for a module the project does not compile. */
  readonly imports: ReadonlyMap<string, string | false>;
  /** Stylesheet imports the host resolved to a file. They are not compiled as modules. */
  readonly stylesheets?: ReadonlyMap<string, string>;
  /** Reuse language metadata obtained while reading imports, without another normalization. */
  readonly stylesheet?: SourceStylesheet;
}

/**
 * Files the compiler reads. Declaration files describe types only. With `languages`, also the
 * files a source language owns (`core/parse/languages.ts`).
 */
export function isSourcePath(path: string, languages?: readonly SourceLanguage[]): boolean {
  if (languageOf(path, languages) !== undefined) return true;
  return /\.[cm]?[jt]sx?$/.test(path) && !/\.d\.[cm]?ts$/.test(path);
}

/**
 * Whether `path` falls inside any file or folder declared in `plain` (the same matching rule as
 * `serverOnly`: exact file path or folder prefix, ignoring leading `./` and trailing `/`).
 */
export function isPlainPath(path: string, plain?: readonly string[]): boolean {
  if (plain === undefined || plain.length === 0) return false;
  const bare = (value: string) => value.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const target = bare(path);
  return plain.some((entry) => {
    const name = bare(entry);
    return name !== '' && (target === name || target.startsWith(`${name}/`));
  });
}

/**
 * Collects the modules reachable from `entries`. `known` holds modules collected before whose
 * text has not changed, so a rebuild after an edit reads and parses only what changed.
 */
export async function collectModules(
  entries: readonly string[],
  host: ProjectHost,
  known: ReadonlyMap<string, CollectedModule>,
  languages?: readonly SourceLanguage[],
  plain?: readonly string[],
): Promise<Map<string, CollectedModule>> {
  host = readingOnce(host);
  const reached = new Map<string, CollectedModule>();
  const pending = [...entries];

  while (pending.length > 0) {
    const path = pending.pop()!;
    if (reached.has(path)) continue;

    const module = known.get(path) ?? await readModule(path, host, languages, plain);
    if (module === undefined) continue;
    reached.set(path, module);

    for (const target of module.imports.values()) {
      if (target !== false && !reached.has(target)) pending.push(target);
    }
  }

  return reached;
}

/**
 * The host, reading each path at most once in one collection: probing for `./Page` reads
 * `./Page.tsx`, which is then read again as a module.
 */
function readingOnce(host: ProjectHost): ProjectHost {
  const texts = new Map<string, Promise<string | undefined>>();
  return {
    readFile(path) {
      let text = texts.get(path);
      if (text === undefined) {
        text = Promise.resolve(host.readFile(path));
        texts.set(path, text);
      }
      return text;
    },
    ...(host.resolve === undefined ? {} : { resolve: host.resolve.bind(host) }),
  };
}

/** Reads one module and settles its imports, or undefined when the host has no such file. */
async function readModule(
  path: string,
  host: ProjectHost,
  languages: readonly SourceLanguage[] | undefined,
  plain: readonly string[] | undefined,
): Promise<CollectedModule | undefined> {
  const text = await host.readFile(path);
  if (text === undefined) return undefined;

  const imports = new Map<string, string | false>();
  const stylesheets = new Map<string, string>();
  const read = readImports(path, text, languages);
  for (const specifier of read.specifiers) {
    if (imports.has(specifier)) {
      continue;
    }
    if (isStylesheet(specifier) && !isSourcePath(specifier, languages)) {
      const resolved = await host.resolve?.(specifier, path);
      if (typeof resolved === 'string' && isSourcePath(resolved, languages) && !isPlainPath(resolved, plain)) {
        imports.set(specifier, resolved);
        continue;
      }

      imports.set(specifier, false);
      const stylesheet = resolved === undefined ? importCandidates(specifier, path)?.[0] : resolved;
      // A real file can be named from another module. Virtual assets stay with their importer.
      if (typeof stylesheet === 'string' && isStylesheet(stylesheet) && await host.readFile(stylesheet) !== undefined) {
        stylesheets.set(specifier, stylesheet);
      }
    } else {
      const target = await resolveSpecifier(specifier, path, host, languages);
      imports.set(specifier, target !== false && isPlainPath(target, plain) ? false : target);
    }
  }

  return {
    path, text, imports,
    ...(stylesheets.size === 0 ? {} : { stylesheets }),
    ...(read.stylesheet === undefined ? {} : { stylesheet: read.stylesheet }),
  };
}

/** Where `specifier` in `importer` points: the host's answer first, then the compiler's rule. */
export async function resolveSpecifier(
  specifier: string,
  importer: string,
  host: ProjectHost,
  languages: readonly SourceLanguage[] | undefined,
): Promise<string | false> {
  const custom = await host.resolve?.(specifier, importer);
  if (custom !== undefined) {
    return custom !== false && isSourcePath(custom, languages) ? custom : false;
  }

  const candidates = importCandidates(specifier, importer, languageExtensions(languages));
  if (candidates === null) return false;

  // Only source candidates: `./styles.css` and the like are the bundler's.
  for (const candidate of candidates) {
    if (isSourcePath(candidate, languages) && await host.readFile(candidate) !== undefined) return candidate;
  }

  // Not a source module. A relative import of nothing is reported by the bundler that loads the output.
  return false;
}

/**
 * The specifiers a module imports values from: static imports and re-exports, `import()` of a
 * literal and `import x = require('m')`. Type-only imports are erased, so they bring no module.
 * A module that does not parse still reports what it can; compiling it reports the error. So
 * does a module whose source language rejects it, which reports nothing.
 */
export function importSpecifiers(path: string, text: string, languages?: readonly SourceLanguage[]): string[] {
  return readImports(path, text, languages).specifiers;
}

function readImports(path: string, text: string, languages?: readonly SourceLanguage[]): {
  readonly specifiers: string[];
  readonly stylesheet?: SourceStylesheet;
} {
  let read;
  try {
    read = moduleText(path, text, languages);
  } catch (error) {
    if (error instanceof CompileError) return { specifiers: [] };
    throw error;
  }
  const { program } = parse(read.text, { lang: read.lang, sourceType: 'module' });
  const specifiers: string[] = [];

  for (const node of findAll(program, ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'])) {
    if (is.ImportDeclaration(node)) {
      if (node.importKind !== 'type') specifiers.push(node.source.value);
    } else if (node.source != null && node.exportKind !== 'type') {
      specifiers.push(node.source.value);
    }
  }

  for (const node of findAll(program, ['ImportExpression'])) {
    if (is.ImportExpression(node) && is.Literal(node.source) && typeof node.source.value === 'string') {
      specifiers.push(node.source.value);
    }
  }

  for (const node of findAll(program, ['TSImportEqualsDeclaration'])) {
    if (is.TSImportEqualsDeclaration(node) && node.importKind !== 'type' && is.TSExternalModuleReference(node.moduleReference)) {
      specifiers.push(node.moduleReference.expression.value);
    }
  }

  return { specifiers, ...(read.stylesheet === undefined ? {} : { stylesheet: read.stylesheet }) };
}
