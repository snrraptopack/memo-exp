/** The compiler (developed as compiler-next until 2026-11-18). See `wiki/compiler/README.md`. */
export { compile, compileModules, compileModulesDetailed, type CompiledModules } from './pipeline';
export type { CompileModulesOptions, CompileOptions } from './options';
export type { InitialDelivery, InitialRender } from './features/delivery';
export { CompileError, formatWarning, type CompileWarning } from './core/diagnostics';
export { SETUP_ERRORS, requireClientEntry } from './project/setup-errors';
export { languageExtensions, type SourceLanguage } from './core/parse/languages';
export type { SourceAssetResolver, SourceAssetText, SourceStylesheetRecipe } from './core/parse/languages';
export type { TextOrigin } from './core/parse/text-edits';
export type { SourceMap } from './core/emit/source-map';
export * from './project';
export * from './server';
