/**
 * Source languages: authoring syntaxes that become TSX before the compiler reads them
 * (`wiki/compiler/core.md`, "Source languages").
 *
 * A language owns file extensions (`.auwla`) and turns a module's text into TSX, saying where
 * each offset of that TSX was in the authored text. Everything after that is the compiler's, as
 * for any `.tsx` module: imports, routes, planning, emission, projects, the Bun and Vite plugins.
 * The module keeps its authored path (`./App.auwla`), so outputs, imports and source maps name the
 * file the author wrote. Source maps follow the origin back to the authored text, and an error
 * found after parsing is moved back to it too (`authoredError`).
 *
 * A language is plain code: it reads no files and needs no particular runtime. `.auwla`
 * and `.auwla.md` are built in (`built-in.ts`). The `languages` option adds other languages.
 */
import type { SourceLang } from 'yuku';
import { CompileError, locate } from '../diagnostics';
import { BUILT_IN_LANGUAGES } from '#auwla-source-languages';
import { UNEDITED, type TextOrigin } from './text-edits';

/** A source-only dependency: reading it must not add it to the JavaScript graph. */
export interface SourceAssetText {
  /** A compiler/project module path, like `./styles/Theme.view`. */
  readonly path: string;
  readonly text: string;
}

export type SourceAssetResolver = (specifier: string, importer: string) => SourceAssetText | undefined;

/** Pure stylesheet linking, after the project has read/resolved source dependencies. */
export interface SourceStylesheetRecipe {
  readonly dependencies: readonly string[];
  render(resolve: SourceAssetResolver): string;
}

/** Static prose sites a development build can update without remounting the document. */
export interface SourceHotText {
  readonly key: string;
  readonly signature: string;
  readonly paragraphs: readonly string[];
}

export interface SourceLanguage {
  /** The extensions the language owns, with their dot: `['.auwla']`. */
  readonly extensions: readonly string[];
  /**
   * The module as TSX, and where each offset of that TSX was in `text`. An authored error is
   * thrown as a `CompileError` located in `text`.
   */
  toTsx(text: string, path: string, hot?: boolean): {
    readonly code: string;
    readonly origin: TextOrigin;
    /** Static CSS or a pure source-linking recipe. The compiler owns reading and delivery. */
    readonly stylesheet?: string | SourceStylesheetRecipe;
    readonly hotText?: SourceHotText;
  };
}

export interface SourceStylesheet {
  readonly path: string;
  readonly code: string | SourceStylesheetRecipe;
}

/**
 * The languages a compile reads: the given ones, then each built-in whose extensions none of
 * them owns. A language given for a built-in extension replaces that built-in.
 */
function readLanguages(given: readonly SourceLanguage[] | undefined): readonly SourceLanguage[] {
  if (given === undefined || given.length === 0) return BUILT_IN_LANGUAGES;
  let known = withBuiltIn.get(given);
  if (known === undefined) {
    const owned = new Set(given.flatMap((language) => language.extensions));
    known = [...given, ...BUILT_IN_LANGUAGES.filter((language) => !language.extensions.some((extension) => owned.has(extension)))];
    withBuiltIn.set(given, known);
  }
  return known;
}

/** Each given list with the built-in languages added, made once per list. */
const withBuiltIn = new WeakMap<readonly SourceLanguage[], readonly SourceLanguage[]>();

/** The language owning `path`, if one does: a given one, or a built-in one. */
export function languageOf(path: string, languages: readonly SourceLanguage[] | undefined): SourceLanguage | undefined {
  return readLanguages(languages).find((language) => language.extensions.some((extension) => path.endsWith(extension)));
}

/** Every extension the languages own, the given ones first, then the built-in ones. */
export function languageExtensions(languages: readonly SourceLanguage[] | undefined): readonly string[] {
  return readLanguages(languages).flatMap((language) => language.extensions);
}

/** The language yuku reads a file in, by its extension, as TypeScript names them. */
function langFromPath(path: string): SourceLang {
  if (/\.d\.[cm]?ts$/.test(path)) return 'dts';
  if (path.endsWith('.tsx')) return 'tsx';
  if (/\.[cm]?ts$/.test(path)) return 'ts';
  if (path.endsWith('.jsx')) return 'jsx';
  return 'js';
}

/** The text the parser reads for a module, the language it reads it as, and where that text came from. */
export function moduleText(
  path: string,
  authored: string,
  languages: readonly SourceLanguage[] | undefined,
  hot?: boolean,
): { readonly text: string; readonly lang: SourceLang; readonly origin: TextOrigin; readonly stylesheet?: SourceStylesheet; readonly hotText?: SourceHotText } {
  const language = languageOf(path, languages);
  if (language === undefined) return { text: authored, lang: langFromPath(path), origin: UNEDITED };
  const written = hot === true ? language.toTsx(authored, path, true) : language.toTsx(authored, path);
  const { code, origin, stylesheet, hotText } = written;
  if (stylesheet === undefined) {
    return { text: code, lang: 'tsx', origin, ...(hotText === undefined ? {} : { hotText }) };
  }

  // A companion in the same directory keeps authored CSS URLs relative to their module.
  // Append the import: this preserves shebangs, directives and every existing code offset.
  const asset = `${path}.css`;
  const basename = asset.slice(asset.lastIndexOf('/') + 1);
  const text = `${code}\nimport ${JSON.stringify(`./${basename}`)};\n`;
  return { text, lang: 'tsx', origin, stylesheet: { path: asset, code: stylesheet }, ...(hotText === undefined ? {} : { hotText }) };
}

/** What `authoredError` needs of a module: the text the analyzer read, and the way back. */
export interface AnalyzedText {
  readonly path: string;
  /** The text errors are located in. */
  readonly analyzed: string;
  readonly authored: string;
  readonly origin: TextOrigin;
}

/**
 * An error found after parsing, moved from the analyzed text to the authored text, for a module a
 * language wrote. Stages locate their errors in the text they read, which for such a module is
 * TSX the author never saw. Anything else is returned as it is.
 */
export function authoredError(
  error: unknown,
  modules: readonly AnalyzedText[],
  languages: readonly SourceLanguage[] | undefined,
): unknown {
  if (!(error instanceof CompileError) || error.line === undefined || error.column === undefined) return error;
  if (languageOf(error.path, languages) === undefined) return error;
  const module = modules.find((entry) => entry.path === error.path);
  if (module === undefined) return error;

  const offset = offsetAt(module.analyzed, error.line, error.column);
  if (offset === undefined) return error;
  const { line, column } = locate(module.authored, module.origin.original(offset));
  return new CompileError(error.reason, error.path, line, column);
}

/** The UTF-16 offset of a one-based line and column, as `locate` counts them. */
function offsetAt(text: string, line: number, column: number): number | undefined {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const newline = text.indexOf('\n', offset);
    if (newline < 0) return undefined;
    offset = newline + 1;
  }
  return offset + column - 1;
}
