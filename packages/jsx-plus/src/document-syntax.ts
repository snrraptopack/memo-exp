/** Shared tag and expression readers for authoring syntaxes with their own body grammar. */
import { MarkupContext } from './markup/context';
import { closingTag, readElement, readOpeningTag } from './markup/element';
import { readSubstitution } from './markup/text';
import { copied, replaceRange } from './source';

export { assemble, copied, generated, type Piece } from './source';
export { copiedSpanOrigin } from './language';
export { editorSpans } from './checking/spans';
export type { CheckingSource } from './checking/protocol';
export { JsxPlusError } from './diagnostics';

export function documentSyntax(source: string, filename: string) {
  const context = new MarkupContext(source, filename);

  return {
    openingTag(start: number) {
      const { name, attributes, end, selfClosing } = readOpeningTag(context, start);
      return { name, end, selfClosing, pieces: replaceRange(source, start, end, attributes) };
    },

    closingTag(start: number) {
      return closingTag(source, start);
    },

    substitution(start: number) {
      const { close, pieces } = readSubstitution(context, start, '', (offset) => readElement(context, offset), true);
      const end = close + 1;
      return { end, pieces: pieces.length === 0 ? [] : [copied(source, start, start + 1), ...pieces, copied(source, close, end)] };
    },

    error(code: string, message: string, start: number, end?: number): never {
      return context.error(code, message, start, end);
    },
  };
}
