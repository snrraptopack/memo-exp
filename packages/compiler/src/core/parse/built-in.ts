/**
 * The compiler's built-in source languages. The project and every adapter use the same languages
 * for collection, import resolution, and compilation (`wiki/compiler/core.md`, "Source languages").
 *
 * Each frontend loads on its first file. JSX+ uses the compiler's analysis entry, which must
 * finish initializing before JSX+ and documents extend its diagnostic class.
 */
import { createRequire } from 'node:module';
import type { SourceLanguage } from './languages';

const load = createRequire(import.meta.url);

function lazyLanguage(extension: string, packageName: string, exportName: string): SourceLanguage {
  let language: SourceLanguage | undefined;

  return {
    extensions: [extension],
    toTsx(text, path, hot) {
      language ??= (load(packageName) as Record<string, SourceLanguage>)[exportName]!;
      return language.toTsx(text, path, hot);
    },
  };
}

export const BUILT_IN_LANGUAGES: readonly SourceLanguage[] = [
  lazyLanguage('.auwla', '@auwla/jsx-plus/language', 'auwlaSource'),
  lazyLanguage('.auwla.md', '@auwla/documents', 'documentsSource'),
];
