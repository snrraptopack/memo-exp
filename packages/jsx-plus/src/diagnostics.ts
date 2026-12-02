// The analysis entry, which the editor's checking already loads; the same class as the root entry's.
import { CompileError, syntaxMistake, type Explanation } from '@auwla/compiler/analysis';
import type { Range } from './model';

export type { Explanation } from '@auwla/compiler/analysis';

/**
 * A message before its code is chosen: what is wrong, why, and how to fix it (`Explanation`). The
 * CSS helpers write these, and the stage that reports them gives the code (`CSS2001`, `CSS3002`).
 */
export type Problem = Omit<Explanation, 'code'>;

/**
 * A mistake in the TypeScript around the markup, in the parser's words. The compiler's syntax code
 * (`AW-T001`), since it is the same mistake there.
 */
export function hostSyntax(message: string, help?: string | null): Explanation {
  return syntaxMistake('.auwla', message, help);
}

/**
 * A reporter's guess at how to let the rest of the file read, for editor
 * recovery only (`checking/recovery/markup.ts`): set an authored range aside
 * (`blank`), or insert a missing closer such as `)` (`insert`), which keeps the
 * line being typed checkable.
 */
export type Repair =
  | { readonly kind: 'blank'; readonly range: Range }
  | { readonly kind: 'insert'; readonly at: number; readonly text: string };

/**
 * An error at an authored source range, laid out as every compiler error is: what, the place with
 * the line quoted and the range marked, why, how to fix it, and the code (`CompileError`). Editors,
 * which show the place themselves, use `reason` and `code`.
 *
 * `repairs`: the reporter's guesses, best first, such as an unclosed element's
 * opening tag or a missing `)`. Builds ignore them.
 */
export class JsxPlusError extends CompileError {
  declare readonly line: number;
  declare readonly column: number;

  constructor(explanation: Explanation, readonly filename: string,
    readonly range: Range, source: string, readonly repairs: readonly Repair[] = []) {
    // A compiler error, so the compiler reports it as the author's wherever it compiles `.auwla`
    // (`language.ts`), at the same path, line and column.
    super(explanation, filename, ...positionOf(source, range[0]), source, Math.max(1, range[1] - range[0]));
    this.name = 'JsxPlusError';
  }
}

/** One-based line and UTF-16 column of an offset, counting `\r\n`, `\r` and `\n` as line ends. */
function positionOf(source: string, offset: number): [line: number, column: number] {
  const lines = source.slice(0, offset).split(/\r\n|\r|\n/);
  return [lines.length, lines[lines.length - 1]!.length + 1];
}
