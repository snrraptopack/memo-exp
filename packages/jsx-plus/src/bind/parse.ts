/**
 * Parser for `bind` attributes in `.auwla` markup (`wiki2/spec/bind.md`, Spec revision 14).
 *
 * Accepts:
 * - `bind=draft`             (bare identifier)
 * - `bind={todo.done}`       (braced writable target)
 * - `bind=(todo.done)`       (parenthesized writable target)
 *
 * Validates that the target is a writable assignment target (`Identifier` or
 * non-optional `MemberExpression`) and preserves exact authored spans.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { Explanation, Repair } from '../diagnostics';
import { childExpression, childStatements, closingDelimiter, hasError, isMarkupOpening, unterminatedLiteral } from '../host';
import { blankRange, maskMarkup } from '../masks';
import { MESSAGES } from '../messages';
import { closeAttributeValue, closeChildString } from '../repairs';
import { anchored, assemble, copied, endComment, replaceRange, type Piece, type Replacement } from '../source';

export interface ParsedBindAttribute {
  /** Authored offset of `b` in `bind`. */
  readonly start: number;
  /** Authored offset immediately after the attribute value. */
  readonly end: number;
  /** Authored start of the target expression (inside `{}`/`()` or bare ident). */
  readonly targetStart: number;
  /** Authored end of the target expression. */
  readonly targetEnd: number;
  /** Normalized pieces for the target expression (preserving authored spans). */
  readonly targetPieces: readonly Piece[];
  /** True only in checking mode when the author is mid-typing (`bind=` or `bind={}`). */
  readonly incomplete: boolean;
  /** Mask this attribute out of the opening tag shadow before host rescanning. */
  mask(tag: string, tagStart: number): string;
}

export interface ReadBindOptions {
  readonly source: string;
  readonly checking: boolean;
  /** Authored offset of `b` in `bind`. */
  readonly start: number;
  element(position: number): Replacement;
  error(explanation: Explanation, start: number, end?: number, repairs?: readonly Repair[]): never;
}

function skipWhitespace(source: string, cursor: number): number {
  while (cursor < source.length && /\s/.test(source[cursor]!)) {
    cursor++;
  }
  return cursor;
}

function isIdentStart(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{ID_Start}$_]/u.test(ch);
}

function isIdentContinue(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{ID_Continue}$\u200C\u200D]/u.test(ch);
}

/** Check whether an AST node is an assignable left-hand side (`x`, `a.b`, `a[i]`), rejecting optional chains. */
function isWritableTarget(node: Node): boolean {
  let current: Node = node;
  while (is.ParenthesizedExpression(current)) {
    current = (current as { expression: Node }).expression;
  }
  if (is.Identifier(current)) {
    // Reject literal keywords that parse as identifiers in loose positions.
    const name = (current as { name: string }).name;
    return name !== 'undefined';
  }
  if (is.MemberExpression(current)) {
    // Optional chaining (`a?.b`) is never a valid assignment target.
    const member = current as { optional?: boolean; object: Node };
    if (member.optional === true) return false;
    return !containsOptionalChain(member.object);
  }
  return false;
}

function containsOptionalChain(node: Node): boolean {
  let current: Node = node;
  while (is.ParenthesizedExpression(current)) {
    current = (current as { expression: Node }).expression;
  }
  if (current.type === 'ChainExpression') return true;
  if (is.MemberExpression(current)) {
    const member = current as { optional?: boolean; object: Node };
    if (member.optional === true) return true;
    return containsOptionalChain(member.object);
  }
  return false;
}

/** Read a delimited `{...}` or `(...)` expression for `bind`, supporting nested markup inside computed keys. */
function readDelimitedTarget(
  options: ReadBindOptions,
  openPos: number,
  openChar: '{' | '(',
): { readonly closePos: number; readonly pieces: Piece[]; readonly empty: boolean } {
  const { source, checking } = options;
  const closeChar = openChar === '{' ? '}' : ')';
  const nested: Replacement[] = [];
  let shadow = source.slice(openPos);

  rescan: for (;;) {
    const result = childStatements(shadow, checking);
    const tokens = result.tokens;
    const open: number[] = [];

    for (let index = 0; index < tokens.length; index++) {
      const kind = tokens.kind(index);
      if (open.length > 0 && isMarkupOpening(tokens, index)) {
        const markup = options.element(openPos + tokens.start(index));
        nested.push(markup);
        shadow = maskMarkup(shadow, markup.start - openPos, markup.end - openPos);
        continue rescan;
      }

      const close = closingDelimiter(kind);
      if (close !== undefined) {
        open.push(close);
      } else if (open.length > 0 && kind === open[open.length - 1]) {
        open.pop();
        if (open.length === 0) {
          const closePos = openPos + tokens.start(index);
          const innerStart = openPos + 1;
          const innerRaw = source.slice(innerStart, closePos);
          if (innerRaw.trim() === '') {
            if (!checking) {
              options.error(MESSAGES.bindMissingTarget(), openPos, closePos + 1);
            }
            return { closePos, pieces: [anchored(innerStart)], empty: true };
          }
          const pieces = endComment(replaceRange(source, innerStart, closePos, nested));
          return { closePos, pieces, empty: false };
        }
      }
    }

    const literal = unterminatedLiteral(result, shadow);
    if (literal !== undefined) {
      const quote = openPos + literal.start;
      options.error(MESSAGES.unterminatedAttributeString(), quote, quote + 1, closeChildString(source, quote));
    }

    const closeRepairs = closeAttributeValue(source, openPos, closeChar);
    options.error(
      openChar === '{' ? MESSAGES.unclosedAttributeBrace() : MESSAGES.unmatchedAttributeParen(),
      openPos,
      openPos + 1,
      closeRepairs,
    );
  }
}

/** Validate that a non-empty `bind` target parses as a single assignable expression. */
function validateTarget(
  pieces: readonly Piece[],
  options: ReadBindOptions,
  spanStart: number,
  spanEnd: number,
): void {
  const code = assemble(pieces).code;
  const parsed = childExpression(code, options.checking);
  if (hasError(parsed.diagnostics) || parsed.expression == null) {
    if (!options.checking) {
      options.error(MESSAGES.bindInvalidTarget(), spanStart, spanEnd);
    }
    return;
  }
  if (!isWritableTarget(parsed.expression)) {
    options.error(MESSAGES.bindInvalidTarget(), spanStart, spanEnd);
  }
}

/**
 * Parse a `bind` attribute starting at `options.start` (`b` of `bind`).
 */
export function readBindAttribute(options: ReadBindOptions): ParsedBindAttribute {
  const { source, checking, start } = options;
  const nameEnd = start + 4; // 'bind'.length
  const afterName = skipWhitespace(source, nameEnd);

  if (source[afterName] !== '=') {
    if (checking) {
      return {
        start,
        end: nameEnd,
        targetStart: nameEnd,
        targetEnd: nameEnd,
        targetPieces: [anchored(nameEnd)],
        incomplete: true,
        mask: (tag, tagStart) => blankRange(tag, start - tagStart, nameEnd - tagStart),
      };
    }
    options.error(MESSAGES.bindMissingTarget(), start, nameEnd);
  }

  const valueStart = skipWhitespace(source, afterName + 1);
  const opener = source[valueStart];

  // String literal (`bind="name"`) is rejected with an actionable diagnostic.
  if (opener === '"' || opener === "'") {
    let cursor = valueStart + 1;
    while (cursor < source.length && source[cursor] !== opener) {
      if (source[cursor] === '\\') cursor++;
      cursor++;
    }
    const end = cursor < source.length ? cursor + 1 : cursor;
    options.error(MESSAGES.bindStringTarget(), valueStart, end);
  }

  // Braced `{target}` or parenthesized `(target)`.
  if (opener === '{' || opener === '(') {
    const { closePos, pieces, empty } = readDelimitedTarget(options, valueStart, opener);
    const end = closePos + 1;
    if (!empty) {
      validateTarget(pieces, options, valueStart + 1, closePos);
    }
    return {
      start,
      end,
      targetStart: valueStart + 1,
      targetEnd: closePos,
      targetPieces: pieces,
      incomplete: empty,
      mask: (tag, tagStart) => maskMarkup(tag, start - tagStart, end - tagStart),
    };
  }

  // Bare identifier (`bind=draft`).
  if (isIdentStart(opener)) {
    let cursor = valueStart + 1;
    while (isIdentContinue(source[cursor])) {
      cursor++;
    }
    // Reject undelimited member/call expressions like `bind=todo.done` (use `bind={todo.done}` or `bind=(todo.done)`).
    const afterIdent = source[cursor];
    if (afterIdent !== undefined && !/[\s/>]/.test(afterIdent)) {
      let exprEnd = cursor;
      while (exprEnd < source.length && !/[\s/>]/.test(source[exprEnd]!)) {
        exprEnd++;
      }
      options.error(MESSAGES.undelimitedValue(source.slice(valueStart, exprEnd)), valueStart, exprEnd);
    }
    const pieces = [copied(source, valueStart, cursor)];
    validateTarget(pieces, options, valueStart, cursor);
    return {
      start,
      end: cursor,
      targetStart: valueStart,
      targetEnd: cursor,
      targetPieces: pieces,
      incomplete: false,
      mask: (tag, tagStart) => blankRange(tag, start - tagStart, cursor - tagStart),
    };
  }

  // Empty value after `=` (e.g. `<input bind= />`).
  if (checking) {
    const anchorPos = afterName + 1;
    return {
      start,
      end: anchorPos,
      targetStart: anchorPos,
      targetEnd: anchorPos,
      targetPieces: [anchored(anchorPos)],
      incomplete: true,
      mask: (tag, tagStart) => blankRange(tag, start - tagStart, anchorPos - tagStart),
    };
  }

  options.error(MESSAGES.bindMissingTarget(), start, afterName + 1);
}
