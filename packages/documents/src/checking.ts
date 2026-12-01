import { editorSpans, JsxPlusError, type CheckingSource } from '@auwla/jsx-plus/document-syntax';
import { normalizeDocument } from './index';

export function checkDocument(source: string, filename: string): Promise<CheckingSource> {
  return Promise.resolve().then(() => normalizeDocument(source, filename)).then(
    (document): CheckingSource => ({ text: document.code, extension: '.tsx', mappings: editorSpans(document) }),
    (error: unknown): CheckingSource => {
      if (!(error instanceof JsxPlusError)) {
        throw error;
      }

      const [start, end] = error.range;
      return {
        text: 'export {};\n',
        extension: '.tsx',
        mappings: [],
        diagnostics: [{
          messageText: `${error.reason}${error.code === 'HOST' ? '' : ` [${error.code}]`}`,
          start,
          length: end - start,
          code: Number(error.code.slice(3)) || 1999,
        }],
      };
    },
  );
}
