import { documentsSource } from '@auwla/documents';
import { auwlaSource } from '@auwla/jsx-plus/language';
import type { SourceLanguage } from './languages';

// JSX+ calls back into markup analysis. Access the languages after the bundle has initialized.
export const BUILT_IN_LANGUAGES: readonly SourceLanguage[] = [
  { extensions: ['.auwla'], toTsx: (text, path) => auwlaSource.toTsx(text, path) },
  { extensions: ['.auwla.md'], toTsx: (text, path, hot) => documentsSource.toTsx(text, path, hot) },
];
