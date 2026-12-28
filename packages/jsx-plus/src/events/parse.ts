/**
 * Event attribute parser (`@event.mod1.mod2(args)=value`, G-EVENT).
 *
 * Scans one `@event` attribute inside an opening tag using the host lexer
 * (`yuku`) for modifier argument lists and handler expressions, preserving
 * exact copied-span mappings and normalizing any nested markup recursively.
 */
import { TokenKind as K } from 'yuku';
import type { Explanation, Repair } from '../diagnostics';
import { childExpression, childStatements, closingDelimiter, hasError, isMarkupOpening, unterminatedLiteral } from '../host';
import { blankRange, maskMarkup } from '../masks';
import { MESSAGES } from '../messages';
import { closeAttributeValue, closeChildString } from '../repairs';
import { anchored, endComment, replaceRange, type Piece, type Replacement } from '../source';

export interface ParsedModifierArg {
  readonly start: number;
  readonly end: number;
  readonly pieces: Piece[];
}

export interface ParsedModifier {
  readonly name: string;
  readonly dotOffset: number;
  readonly nameStart: number;
  readonly nameEnd: number;
  /** `null` when written without parentheses (`.prevent`, `.once`, `.log`). */
  readonly args: readonly ParsedModifierArg[] | null;
  readonly argsOpen?: number;
  readonly argsClose?: number;
  readonly end: number;
  /** Checking-only placeholder for a trailing `.` while typing (`@click.|`). */
  readonly incomplete?: boolean;
}

export interface ParsedEventHandler {
  readonly kind: 'braced' | 'parenthesized' | 'identifier';
  readonly equalsOffset: number;
  /** Authored range of the inner expression (excluding outer `{}` or `()`). */
  readonly exprStart: number;
  readonly exprEnd: number;
  readonly pieces: Piece[];
  readonly end: number;
}

export interface ParsedEventAttribute {
  readonly start: number;
  readonly end: number;
  readonly eventName: string;
  readonly eventStart: number;
  readonly eventEnd: number;
  readonly modifiers: readonly ParsedModifier[];
  readonly handler: ParsedEventHandler | null;
  mask(shadow: string, origin: number): string;
}

export interface EventReader {
  readonly source: string;
  readonly checking: boolean;
  /** Authored offset of the `@` character. */
  readonly start: number;
  /** Read nested markup starting at an authored offset. */
  element(start: number): Replacement;
  error(explanation: Explanation, start: number, end?: number, repairs?: readonly Repair[]): never;
}

const ID_START = /[\p{ID_Start}$_]/u;
const ID_CONTINUE = /[\p{ID_Continue}$_\u200c\u200d]/u;

function readIdentifier(source: string, cursor: number): { name: string; end: number } | null {
  if (cursor >= source.length) return null;
  const first = String.fromCodePoint(source.codePointAt(cursor)!);
  if (!ID_START.test(first)) return null;

  let end = cursor + first.length;
  while (end < source.length) {
    const ch = String.fromCodePoint(source.codePointAt(end)!);
    if (!ID_CONTINUE.test(ch)) break;
    end += ch.length;
  }
  return { name: source.slice(cursor, end), end };
}

/** Read an event name: host identifier, optionally hyphen-separated (`my-custom-event`). */
function readEventName(source: string, cursor: number): { name: string; end: number } | null {
  const head = readIdentifier(source, cursor);
  if (head === null) return null;

  let end = head.end;
  while (end < source.length && source[end] === '-') {
    const part = readIdentifier(source, end + 1);
    if (part === null) break;
    end = part.end;
  }
  return { name: source.slice(cursor, end), end };
}

/**
 * Scan balanced `(...)` modifier arguments starting at `openOffset` (`(`).
 * Splits top-level comma-separated expressions using host tokens and normalizes
 * any nested markup inside the arguments.
 */
function readModifierArgs(
  reader: EventReader,
  modifierName: string,
  openOffset: number,
): { args: ParsedModifierArg[]; closeOffset: number } {
  const { source, checking } = reader;
  const nested: Replacement[] = [];
  let shadow = source.slice(openOffset);

  rescan: for (;;) {
    const result = childStatements(shadow, checking);
    const tokens = result.tokens;
    const missingParen = result.diagnostics.find((entry) => entry.severity === 'error'
      && (/Expected '\)'/.test(entry.message) || /in the parenthesized expression/.test(entry.message)));

    const open: number[] = [];
    const commas: number[] = [];

    for (let index = 0; index < tokens.length; index++) {
      const kind = tokens.kind(index);
      if (missingParen !== undefined && tokens.start(index) >= missingParen.start) {
        reader.error(
          MESSAGES.unclosedModifierArgs(modifierName),
          openOffset,
          openOffset + 1,
          closeAttributeValue(source, openOffset, ')'),
        );
      }

      if (isMarkupOpening(tokens, index)) {
        const markup = reader.element(openOffset + tokens.start(index));
        nested.push(markup);
        shadow = maskMarkup(shadow, markup.start - openOffset, markup.end - openOffset);
        continue rescan;
      }

      const close = closingDelimiter(kind);
      if (close !== undefined) {
        open.push(close);
      } else if (open.length === 1 && kind === K.Comma) {
        commas.push(openOffset + tokens.start(index));
      } else if (open.length > 0 && kind === open[open.length - 1]) {
        open.pop();
        if (open.length === 0) {
          const closeOffset = openOffset + tokens.start(index);
          const args = splitArgs(source, openOffset + 1, closeOffset, commas, nested);
          return { args, closeOffset };
        }
      }
    }

    const literal = unterminatedLiteral(result, shadow);
    if (literal !== undefined) {
      const quote = openOffset + literal.start;
      reader.error(MESSAGES.unterminatedAttributeString(), quote, quote + 1, closeChildString(source, quote));
    }

    reader.error(
      MESSAGES.unclosedModifierArgs(modifierName),
      openOffset,
      openOffset + 1,
      closeAttributeValue(source, openOffset, ')'),
    );
  }
}

function splitArgs(
  source: string,
  innerStart: number,
  innerEnd: number,
  commas: readonly number[],
  nested: readonly Replacement[],
): ParsedModifierArg[] {
  const args: ParsedModifierArg[] = [];
  const boundaries = [...commas, innerEnd];
  let cursor = innerStart;

  for (const boundary of boundaries) {
    let from = cursor;
    let to = boundary;
    while (from < to && /\s/.test(source[from]!)) from++;
    while (to > from && /\s/.test(source[to - 1]!)) to--;

    if (from < to) {
      const sliceNested = nested.filter((item) => item.start >= from && item.end <= to);
      args.push({
        start: from,
        end: to,
        pieces: endComment(replaceRange(source, from, to, sliceNested)),
      });
    }
    cursor = boundary + 1;
  }

  return args;
}

/**
 * Scan balanced `{...}` or `(...)` handler value starting at `openOffset`.
 * Returns the inner expression pieces with nested markup normalized.
 */
function readDelimitedHandler(
  reader: EventReader,
  openOffset: number,
  kind: 'braced' | 'parenthesized',
  equalsOffset: number,
): ParsedEventHandler {
  const { source, checking } = reader;
  const nested: Replacement[] = [];
  let shadow = source.slice(openOffset);
  const expectedClose = kind === 'braced' ? '}' : ')';

  rescan: for (;;) {
    // Parse `{...}` inside a dummy JSX attribute so `yuku` lexes nested markup,
    // arrows, regexes, and object literals with authentic JSX container rules.
    const probePrefix = kind === 'braced' ? '<_ a=' : '';
    const probe = kind === 'braced' ? `${probePrefix}${shadow}` : shadow;
    const shift = probePrefix.length;
    const result = childStatements(probe, checking);
    const tokens = result.tokens;

    const open: number[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const tokenKind = tokens.kind(index);
      const tokenStart = tokens.start(index) - shift;
      const tokenEnd = tokens.end(index) - shift;
      if (tokenStart < 0) continue;

      if (isMarkupOpening(tokens, index)) {
        const markup = reader.element(openOffset + tokenStart);
        nested.push(markup);
        shadow = maskMarkup(shadow, markup.start - openOffset, markup.end - openOffset);
        continue rescan;
      }

      const close = closingDelimiter(tokenKind);
      if (close !== undefined) {
        open.push(close);
      } else if (open.length > 0 && tokenKind === open[open.length - 1]) {
        open.pop();
        if (open.length === 0) {
          const closeOffset = openOffset + tokenStart;
          const end = openOffset + tokenEnd;
          let exprStart = openOffset + 1;
          let exprEnd = closeOffset;
          while (exprStart < exprEnd && /\s/.test(source[exprStart]!)) exprStart++;
          while (exprEnd > exprStart && /\s/.test(source[exprEnd - 1]!)) exprEnd--;
          if (exprStart === exprEnd && !checking) {
            reader.error(MESSAGES.missingAttributeValue(), openOffset, end);
          }
          const innerNested = nested.filter((item) => item.start >= exprStart && item.end <= exprEnd);
          return {
            kind,
            equalsOffset,
            exprStart,
            exprEnd,
            pieces: endComment(replaceRange(source, exprStart, exprEnd, innerNested)),
            end,
          };
        }
      }
    }

    const literal = unterminatedLiteral(result, probe);
    if (literal !== undefined && literal.start >= shift) {
      const quote = openOffset + literal.start - shift;
      reader.error(MESSAGES.unterminatedAttributeString(), quote, quote + 1, closeChildString(source, quote));
    }

    if (kind === 'parenthesized') {
      reader.error(
        MESSAGES.unmatchedAttributeParen(),
        openOffset,
        openOffset + 1,
        closeAttributeValue(source, openOffset, expectedClose),
      );
    }
    reader.error(
      MESSAGES.unclosedAttributeBrace(),
      openOffset,
      openOffset + 1,
      closeAttributeValue(source, openOffset, expectedClose),
    );
  }
}

/** Read a single bare identifier handler (`@click=save`), following G-ATTR. */
function readIdentifierHandler(
  reader: EventReader,
  valueStart: number,
  equalsOffset: number,
): ParsedEventHandler {
  const { source } = reader;
  let end = valueStart;
  while (end < source.length && !/[\s>]/.test(source[end]!) && !source.startsWith('/>', end)) {
    end++;
  }

  if (end === valueStart) {
    reader.error(MESSAGES.missingAttributeValue(), valueStart, Math.min(valueStart + 1, source.length));
  }

  const text = source.slice(valueStart, end);
  const parsed = childExpression(text);
  if (parsed.expression?.type !== 'Identifier' || hasError(parsed.diagnostics)) {
    reader.error(MESSAGES.undelimitedValue(text), valueStart, end);
  }

  return {
    kind: 'identifier',
    equalsOffset,
    exprStart: valueStart,
    exprEnd: end,
    pieces: replaceRange(source, valueStart, end, []),
    end,
  };
}

/** Read `@event.mod1.mod2(args)=value` starting at `reader.start` (`@`). */
export function readEventAttribute(reader: EventReader): ParsedEventAttribute {
  const { source, start } = reader;
  const eventStart = start + 1;
  const parsedName = readEventName(source, eventStart);
  if (parsedName === null) {
    reader.error(MESSAGES.missingEventName(), start, Math.min(start + 1, source.length));
  }

  const eventName = parsedName.name;
  const eventEnd = parsedName.end;
  const modifiers: ParsedModifier[] = [];
  let cursor = eventEnd;

  while (cursor < source.length && source[cursor] === '.') {
    const dotOffset = cursor;
    const modNameStart = dotOffset + 1;
    const modIdent = readIdentifier(source, modNameStart);
    if (modIdent === null) {
      if (reader.checking) {
        // Checking-only recovery: keep a zero-width cursor anchor right after
        // `.` so TypeScript 7.1 completes in-scope custom modifiers immediately
        // when typing `@click.|` or `@click.prevent.|={save()}`.
        modifiers.push({
          name: '',
          dotOffset,
          nameStart: modNameStart,
          nameEnd: modNameStart,
          args: null,
          end: modNameStart,
          incomplete: true,
        });
        cursor = modNameStart;
        break;
      }
      reader.error(MESSAGES.missingModifierName(), dotOffset, Math.min(dotOffset + 1, source.length));
    }

    let modEnd = modIdent.end;
    let args: ParsedModifierArg[] | null = null;
    let argsOpen: number | undefined;
    let argsClose: number | undefined;

    if (modEnd < source.length && source[modEnd] === '(') {
      argsOpen = modEnd;
      const scanned = readModifierArgs(reader, modIdent.name, argsOpen);
      args = scanned.args;
      argsClose = scanned.closeOffset;
      modEnd = scanned.closeOffset + 1;
    }

    modifiers.push({
      name: modIdent.name,
      dotOffset,
      nameStart: modNameStart,
      nameEnd: modIdent.end,
      args,
      argsOpen,
      argsClose,
      end: modEnd,
    });
    cursor = modEnd;
  }

  // Peek past optional whitespace to see if `=value` follows.
  let lookahead = cursor;
  while (lookahead < source.length && /\s/.test(source[lookahead]!)) {
    lookahead++;
  }

  let handler: ParsedEventHandler | null = null;
  let end = cursor;

  if (lookahead < source.length && source[lookahead] === '=') {
    const equalsOffset = lookahead;
    if (source[equalsOffset + 1] === '>') {
      // `@click=>` has no value before `>`.
      reader.error(MESSAGES.missingAttributeValue(), equalsOffset + 1, equalsOffset + 2);
    }

    let valueStart = equalsOffset + 1;
    while (valueStart < source.length && /\s/.test(source[valueStart]!)) {
      valueStart++;
    }

    if (valueStart >= source.length || source[valueStart] === '>' || source.startsWith('/>', valueStart)) {
      if (reader.checking) {
        handler = {
          kind: 'identifier',
          equalsOffset,
          exprStart: valueStart,
          exprEnd: valueStart,
          pieces: [anchored(valueStart)],
          end: valueStart,
        };
        end = valueStart;
      } else {
        reader.error(MESSAGES.missingAttributeValue(), valueStart, Math.min(valueStart + 1, source.length));
      }
    } else {
      const opener = source[valueStart]!;
      if (opener === '{') {
        handler = readDelimitedHandler(reader, valueStart, 'braced', equalsOffset);
      } else if (opener === '(') {
        handler = readDelimitedHandler(reader, valueStart, 'parenthesized', equalsOffset);
      } else if (opener === '"' || opener === "'") {
        // Find closing quote for an accurate error range on `@click="count++"`.
        let quoteEnd = valueStart + 1;
        while (quoteEnd < source.length && source[quoteEnd] !== opener) {
          if (source[quoteEnd] === '\\') quoteEnd++;
          quoteEnd++;
        }
        reader.error(
          MESSAGES.eventStringHandler(eventName),
          valueStart,
          Math.min(quoteEnd + 1, source.length),
        );
      } else {
        handler = readIdentifierHandler(reader, valueStart, equalsOffset);
      }

      end = handler.end;
    }
  } else if (modifiers.length === 0 && !reader.checking) {
    reader.error(MESSAGES.eventMissingHandlerOrModifier(eventName), start, end);
  }

  return {
    start,
    end,
    eventName,
    eventStart,
    eventEnd,
    modifiers,
    handler,
    mask: (shadow, origin) => blankRange(shadow, start - origin, end - origin),
  };
}
