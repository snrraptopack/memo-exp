import { auwlaSource } from '@auwla/jsx-plus/language';
import type { SourceLanguage } from './languages';

// JSX+ calls back into markup analysis. Access its language after both modules have loaded.
export const BUILT_IN_LANGUAGES: readonly SourceLanguage[] = [{
  extensions: ['.auwla'],
  toTsx: (text, path) => auwlaSource.toTsx(text, path),
}];
