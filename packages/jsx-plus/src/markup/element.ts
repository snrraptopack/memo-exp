/**
 * Element reading: the opening tag with its attribute values, then the body
 * up to the matching closing tag. Nested markup is read recursively and
 * masked, then the remaining text is rescanned (see masks.ts).
 */
import { TokenKind as K } from 'yuku';
import { parenthesizedAttribute } from '../attributes/parenthesized';
import { identifierAttribute } from '../attributes/identifier';
import { interpolatedAttribute } from '../attributes/interpolated';
import type { AttributeValue } from '../attributes/value';
import {
  lowerStandaloneBind,
  planTagBind,
  type BindPlan,
  type ExistingAttributeInfo,
  type TagBindContext,
} from '../bind/lower';
import { readBindAttribute, type ParsedBindAttribute } from '../bind/parse';
import { lowerTagEvents, type ExistingRefAttribute } from '../events/lower';
import { readEventAttribute, type ParsedEventAttribute } from '../events/parse';
import {
  childExpression, childStatements, closingDelimiter, firstError, hasError, isMarkupOpening, JOINED_STATEMENTS, losesTemplate,
  unterminatedLiteral, type HostTokens,
} from '../host';
import { blankRange, maskMarkup } from '../masks';
import { JsxPlusError, type Repair } from '../diagnostics';
import type { ElementView, FragmentView, Range } from '../model';
import { blank, closeAttributeValue, closeChildString, closeOpeningTag } from '../repairs';
import { assemble, copied, endComment, replaceRange, type Piece, type Replacement } from '../source';
import { readChildren, separateSibling } from './children';
import { MESSAGES } from '../messages';
import { interpolatedText } from './text';
import type { ChildReplacement, Children, JoinedSibling, Markup, MarkupContext } from './context';

/** Read the element or fragment whose `<` is at authored offset `start`. */
export function readElement(context: MarkupContext, start: number): Markup {
  const tag = readOpeningTag(context, start);
  const opener = replaceRange(context.source, start, tag.end, tag.attributes);
  if (tag.selfClosing) {
    return {
      start, end: tag.end, pieces: opener,
      view: { kind: 'element', range: [start, tag.end], name: tag.name, children: [] },
    };
  }

  context.open.push(tag.name);
  let body: Body;
  try {
    body = readBody(context, tag.end, tag.name, start);
  } finally {
    context.open.pop();
  }
  const pieces = [...opener, ...body.children.pieces, copied(context.source, body.closeStart, body.end)];
  const range = [start, body.end] as const;
  const view: ElementView | FragmentView = tag.name === ''
    ? { kind: 'fragment', range, children: body.children.views }
    : { kind: 'element', range, name: tag.name, children: body.children.views };
  return { start, end: body.end, pieces, view };
}

interface OpeningTag {
  /** Empty for a fragment. */
  readonly name: string;
  readonly attributes: readonly Replacement[];
  /** Authored offset just after the tag's `>`. */
  readonly end: number;
  readonly selfClosing: boolean;
}

/** Element names can be dotted (`a.b`) or namespaced (`svg:rect`). */
function elementName(context: MarkupContext, tokens: HostTokens, start: number): string {
  let nameEnd = tokens.end(1);
  for (let index = 2; index + 1 < tokens.length && (tokens.kind(index) === K.Dot || tokens.kind(index) === K.Colon); index += 2) {
    nameEnd = tokens.end(index + 1);
  }
  return context.source.slice(start + tokens.start(1), start + nameEnd);
}

export function readOpeningTag(context: MarkupContext, start: number): OpeningTag {
  const attributes: AttributeValue[] = [];
  const eventAttributes: ParsedEventAttribute[] = [];
  let bindAttribute: ParsedBindAttribute | null = null;
  let shadow = context.source.slice(start);

  // Each pass scans the opening tag until it either reaches the closing `>`
  // or finds one extended construct needing a rewrite (`@event`, a bare
  // identifier, a `(...)` value, a quoted value with `{...}` inside, or markup
  // nested in `{...}`). That construct is read, masked in the shadow, and the
  // tag is scanned again, so the host lexer never sees extended syntax.
  for (;;) {
    const tokens = childStatements(shadow, context.checking).tokens;
    if (tokens.kind(0) !== K.LessThan) context.error(MESSAGES.notAnElement(), start);

    if (tokens.kind(1) === K.GreaterThan) {
      return { name: '', attributes, end: start + tokens.end(1), selfClosing: false };
    }
    const name = elementName(context, tokens, start);

    // Authored offsets of the `{` still open in this scan, and the outermost
    // `{...}` value containers it closed.
    const braces: number[] = [];
    const containers: Range[] = [];
    let value: AttributeValue | null = null;
    for (let index = 2; index < tokens.length && value === null; index++) {
      const kind = tokens.kind(index);
      if (braces.length === 0 && context.source[start + tokens.start(index)] === '@') {
        const parsedEvent = readEventAttribute({
          source: context.source,
          checking: context.checking,
          start: start + tokens.start(index),
          element: (position) => readElement(context, position),
          error: (explanation, from, to, repairs) => context.error(explanation, from, to, repairs),
        });
        eventAttributes.push(parsedEvent);
        shadow = parsedEvent.mask(shadow, start);
        value = { start: parsedEvent.start, end: parsedEvent.end, pieces: [], mask: parsedEvent.mask };
        // Handled separately by `lowerTagEvents` once the whole tag finishes.
        break;
      }
      if (braces.length === 0 && isBindAttributeToken(context.source, start, tokens, index)) {
        const parsedBind = readBindAttribute({
          source: context.source,
          checking: context.checking,
          start: start + tokens.start(index),
          element: (position) => readElement(context, position),
          error: (explanation, from, to, repairs) => context.error(explanation, from, to, repairs),
        });
        if (bindAttribute !== null) {
          context.error(MESSAGES.duplicateBind(), parsedBind.start, parsedBind.end);
        }
        bindAttribute = parsedBind;
        shadow = parsedBind.mask(shadow, start);
        value = { start: parsedBind.start, end: parsedBind.end, pieces: [], mask: parsedBind.mask };
        // Handled together with `@event` once the whole tag finishes.
        break;
      }
      if (braces.length === 0 && kind === K.Arrow) {
        // `class=>`: the lexer reads `=>` as one token, so the tag would run on
        // to a later `>`. The value is missing (JPX1009, an empty value).
        const greater = start + tokens.start(index) + 1;
        context.error(MESSAGES.missingAttributeValue(), greater, greater + 1);
      }
      if (braces.length === 0 && kind === K.Assign) {
        const equals = start + tokens.start(index);
        value = identifierAttribute(context.source, equals, (explanation, from, to) => context.error(explanation, from, to))
          ?? interpolatedAttribute(context, equals, (position) => readElement(context, position));
      } else if (braces.length === 0 && kind === K.LeftParen && tokens.kind(index - 1) === K.Assign) {
        value = parenthesizedAttribute({
          source: context.source,
          checking: context.checking,
          start: start + tokens.start(index),
          element: (position) => readElement(context, position),
          error: (explanation, from, to, repairs) => context.error(explanation, from, to, repairs),
        });
      } else if (braces.length > 0 && isMarkupOpening(tokens, index)) {
        const markup = readElement(context, start + tokens.start(index));
        value = { ...markup, mask: (tag, origin) => maskMarkup(tag, markup.start - origin, markup.end - origin) };
      } else if (kind === K.LeftBrace) {
        braces.push(start + tokens.start(index));
      } else if (kind === K.RightBrace) {
        const open = braces.pop();
        if (open !== undefined && braces.length === 0) {
          containers.push([open, start + tokens.start(index)]);
        }
      } else if (kind === K.GreaterThan && braces.length === 0) {
        const end = start + tokens.end(index);
        const selfClosing = tokens.kind(index - 1) === K.Slash;
        if (eventAttributes.length === 0 && bindAttribute === null) {
          return { name, attributes, end, selfClosing };
        }
        const extracted = extractExistingTagAttributes(
          context.source,
          start,
          end,
          tokens,
          index,
          attributes,
        );
        const bindPlan: BindPlan | null = bindAttribute === null
          ? null
          : planTagBind({
            tagName: name,
            bind: bindAttribute,
            tagContext: extracted.bindContext,
            checking: context.checking,
            error: (explanation, from, to, repairs) => context.error(explanation, from, to, repairs),
          });

        const lowered: Replacement[] = [];
        let remaining: Replacement[] = [...attributes];
        let bindHandled = false;

        if (eventAttributes.length > 0) {
          const eventResult = lowerTagEvents({
            source: context.source,
            checking: context.checking,
            tagName: name,
            events: eventAttributes,
            existingRef: extracted.existingRef,
            existingEventProps: extracted.existingEventProps,
            existingEventHandlers: extracted.bindContext.existingEventHandlers,
            bindPlan,
            shadowedScopes: context.shadowedEventScopes,
            imports: context.eventImports,
            usedShadowable: context.usedShadowableModifiers,
            scopeSites: context.eventScopeSites,
            error: (explanation, from, to, repairs) => context.error(explanation, from, to, repairs),
          });
          if (eventResult.absorbedEventProp !== null) {
            const absorbed = eventResult.absorbedEventProp;
            remaining = remaining.filter(
              (attr) => !(attr.start >= absorbed.attrStart && attr.end <= absorbed.attrEnd),
            );
          }
          const { existingRef } = extracted;
          if (eventResult.refMerged && existingRef !== null) {
            remaining = remaining.filter(
              (attr) => !(attr.start >= existingRef.valueStart && attr.end <= existingRef.valueEnd),
            );
          }
          lowered.push(...eventResult.replacements);
          bindHandled = eventResult.bindHandled;
        }

        if (bindPlan !== null && !bindHandled) {
          const bindReplacements = lowerStandaloneBind(bindPlan, extracted.bindContext.existingEventHandlers);
          // Drop any AttributeValue absorbed into a merged `onInput`/`onChange` replacement.
          const mergedHandler = extracted.bindContext.existingEventHandlers.get(bindPlan.eventPropName);
          if (mergedHandler !== undefined && !bindPlan.attr.incomplete) {
            remaining = remaining.filter(
              (attr) => !(attr.start >= mergedHandler.valueStart && attr.end <= mergedHandler.valueEnd),
            );
          }
          lowered.push(...bindReplacements);
        }

        const merged = [...remaining, ...lowered].sort((left, right) => left.start - right.start);
        return { name, attributes: merged, end, selfClosing };
      } else if (kind === K.LessThan && braces.length === 0 && tokens.kind(index + 1) === K.Slash) {
        // `<Badg</section>` while typing: a closing tag is never part of an opening tag, so do
        // not take its `>` as this tag's end (D-RECOVERY). The tag stops before it.
        const next = start + tokens.start(index);
        context.error(MESSAGES.incompleteOpeningTag(name), start, next,
          closeOpeningTag(context.source, start, next));
      } else if (braces.length === 0 && (kind === K.RightParen || kind === K.RightBrace || kind === K.Semicolon)) {
        // A function/return delimiter cannot be part of a tag name or attribute.
        // Keep it as host code when completing an unfinished `<div` before it.
        const next = start + tokens.start(index);
        context.error(MESSAGES.incompleteOpeningTag(name), start, next,
          closeOpeningTag(context.source, start, next, context.open));
      }
    }

    if (value === null) {
      // The tag never ended. An attribute `{` that never closed, or that a later
      // unrelated `}` closed, swallowed the rest of the file: report that `{`.
      // Such a container holds no single expression.
      const unclosed = braces[0] ?? containers.find(([open, close]) =>
        hasError(childExpression(shadow.slice(open - start + 1, close - start), context.checking).diagnostics))?.[0];
      if (unclosed !== undefined) {
        context.error(MESSAGES.unclosedAttributeBrace(), unclosed, unclosed + 1,
          closeAttributeValue(context.source, unclosed, '}'));
      }
      context.error(MESSAGES.incompleteOpeningTag(name), start, context.source.length,
        closeOpeningTag(context.source, start, context.source.length, context.open));
    }
    const isEvent = eventAttributes.length > 0 && eventAttributes[eventAttributes.length - 1]!.start === value.start;
    const isBind = bindAttribute !== null && bindAttribute.start === value.start;
    if (!isEvent && !isBind) {
      attributes.push(value);
      shadow = value.mask(shadow, start);
    }
  }
}

/** Check whether token `index` is a standalone `bind` attribute name (not `data-bind` or `bind:prop`). */
function isBindAttributeToken(source: string, tagStart: number, tokens: HostTokens, index: number): boolean {
  const tokenStart = tagStart + tokens.start(index);
  const tokenEnd = tagStart + tokens.end(index);
  if (tokenEnd - tokenStart !== 4 || source.slice(tokenStart, tokenEnd) !== 'bind') {
    return false;
  }
  if (tokenStart <= tagStart || !/\s/.test(source[tokenStart - 1]!)) {
    return false;
  }
  const after = source[tokenEnd];
  return after === undefined || after === '=' || /\s/.test(after) || after === '/' || after === '>';
}

/** Read a plain quoted string literal starting at `quoteStart` (with no `{...}` interpolation). */
function readStaticStringAttribute(source: string, quoteStart: number): { readonly end: number; readonly value: string } | null {
  const quote = source[quoteStart];
  if (quote !== '"' && quote !== "'") return null;
  let cursor = quoteStart + 1;
  let value = '';
  while (cursor < source.length) {
    const ch = source[cursor]!;
    if (ch === quote) {
      return { end: cursor + 1, value };
    }
    if (ch === '\\' && cursor + 1 < source.length) {
      value += source[cursor + 1]!;
      cursor += 2;
      continue;
    }
    value += ch;
    cursor++;
  }
  return null;
}

/**
 * Inspect existing attributes on an opening tag carrying `@event` and/or `bind`:
 * - `ref` so runtime `@event` refs merge cleanly into `ref={[existingRef, on(...)]}`
 * - `onEvent` props so mixing `onClick` + `@click` or `onInput` + `bind` never duplicates JSX props
 * - `type`, `multiple`, `value`, `checked` for `bind` element auto-selection and conflict checks
 */
function extractExistingTagAttributes(
  source: string,
  tagStart: number,
  tagEnd: number,
  tokens: HostTokens,
  closeIndex: number,
  attributes: readonly AttributeValue[],
): {
  readonly existingRef: ExistingRefAttribute | null;
  readonly existingEventProps: ReadonlySet<string>;
  readonly bindContext: TagBindContext;
} {
  const existingEventProps = new Set<string>();
  const existingEventHandlers = new Map<string, ExistingAttributeInfo>();
  const topBraceRanges = new Map<number, number>();
  let depth = 0;
  let openBraceStart = -1;

  for (let index = 2; index < closeIndex; index++) {
    const kind = tokens.kind(index);
    if (kind === K.LeftBrace) {
      if (depth === 0) openBraceStart = tagStart + tokens.start(index);
      depth++;
    } else if (kind === K.RightBrace) {
      depth--;
      if (depth === 0 && openBraceStart >= 0) {
        topBraceRanges.set(openBraceStart, tagStart + tokens.end(index));
        openBraceStart = -1;
      }
    }
  }

  let refEquals = -1;
  let staticType: string | null = null;
  let hasMultiple = false;
  let existingValue: ExistingAttributeInfo | null = null;
  let existingChecked: { readonly attrStart: number; readonly attrEnd: number } | null = null;

  function readAttributeValue(attrStart: number, equalsPos: number): ExistingAttributeInfo | null {
    const valueStart = skipWhitespace(source, equalsPos + 1);
    const matched = attributes.find((attr) => attr.start === valueStart);
    if (matched !== undefined) {
      // `identifierAttribute`, `parenthesizedAttribute`, and `interpolatedAttribute` wrap with `{...}`.
      const innerPieces = matched.pieces.length >= 2
        && matched.pieces[0]!.text === '{'
        && matched.pieces[matched.pieces.length - 1]!.text === '}'
        ? matched.pieces.slice(1, -1)
        : matched.pieces;
      return {
        attrStart,
        attrEnd: matched.end,
        valueStart: matched.start,
        valueEnd: matched.end,
        exprPieces: innerPieces,
        isStaticString: false,
      };
    }

    const braceEnd = topBraceRanges.get(valueStart);
    if (braceEnd !== undefined && braceEnd <= tagEnd) {
      const nested = attributes.filter((attr) => attr.start > valueStart && attr.end < braceEnd);
      const innerPieces = endComment(replaceRange(source, valueStart + 1, braceEnd - 1, nested));
      return {
        attrStart,
        attrEnd: braceEnd,
        valueStart,
        valueEnd: braceEnd,
        exprPieces: innerPieces,
        isStaticString: false,
      };
    }

    const literal = readStaticStringAttribute(source, valueStart);
    if (literal !== null) {
      return {
        attrStart,
        attrEnd: literal.end,
        valueStart,
        valueEnd: literal.end,
        exprPieces: [copied(source, valueStart, literal.end)],
        isStaticString: true,
        staticString: literal.value,
      };
    }

    return null;
  }

  depth = 0;
  for (let index = 2; index < closeIndex; index++) {
    const kind = tokens.kind(index);
    if (kind === K.LeftBrace) {
      depth++;
      continue;
    }
    if (kind === K.RightBrace) {
      depth--;
      continue;
    }
    if (depth > 0) continue;

    const tokenStart = tagStart + tokens.start(index);
    const tokenEnd = tagStart + tokens.end(index);
    const text = source.slice(tokenStart, tokenEnd);
    const precededBySpace = tokenStart > tagStart && /\s/.test(source[tokenStart - 1]!);
    if (!precededBySpace) continue;

    const nextPos = skipWhitespace(source, tokenEnd);
    const hasEquals = source[nextPos] === '=';

    if (text === 'ref' && hasEquals) {
      refEquals = nextPos;
    } else if (/^on[A-Z]/.test(text) && hasEquals) {
      existingEventProps.add(text);
      const info = readAttributeValue(tokenStart, nextPos);
      if (info !== null) {
        existingEventHandlers.set(text, info);
      }
    } else if (text === 'type' && hasEquals) {
      const info = readAttributeValue(tokenStart, nextPos);
      staticType = info === null ? null : literalText(info);
    } else if (text === 'multiple') {
      if (!hasEquals) {
        hasMultiple = true;
      } else {
        const info = readAttributeValue(tokenStart, nextPos);
        if (info === null) {
          hasMultiple = true;
        } else if (info.isStaticString) {
          hasMultiple = true;
        } else {
          const textVal = source.slice(info.valueStart + 1, info.valueEnd - 1).trim();
          hasMultiple = textVal !== 'false';
        }
      }
    } else if (text === 'value' && hasEquals) {
      existingValue = readAttributeValue(tokenStart, nextPos);
    } else if (text === 'checked') {
      const info = hasEquals ? readAttributeValue(tokenStart, nextPos) : null;
      existingChecked = { attrStart: tokenStart, attrEnd: info?.attrEnd ?? tokenEnd };
    }
  }

  const bindContext: TagBindContext = {
    staticType,
    hasMultiple,
    existingValue,
    existingChecked,
    existingEventHandlers,
  };

  if (refEquals < 0) {
    return { existingRef: null, existingEventProps, bindContext };
  }

  const valueStart = skipWhitespace(source, refEquals + 1);
  const matched = attributes.find((attr) => attr.start === valueStart);
  if (matched !== undefined) {
    const innerPieces: Piece[] = matched.pieces.slice(1, -1);
    return {
      existingRef: { valueStart: matched.start, valueEnd: matched.end, exprPieces: innerPieces },
      existingEventProps,
      bindContext,
    };
  }

  const refBraceEnd = topBraceRanges.get(valueStart);
  if (refBraceEnd !== undefined && refBraceEnd <= tagEnd) {
    const nested = attributes.filter((attr) => attr.start > valueStart && attr.end < refBraceEnd);
    const innerPieces = endComment(replaceRange(source, valueStart + 1, refBraceEnd - 1, nested));
    return {
      existingRef: { valueStart, valueEnd: refBraceEnd, exprPieces: innerPieces },
      existingEventProps,
      bindContext,
    };
  }

  return { existingRef: null, existingEventProps, bindContext };
}

/** The text of `type="checkbox"` and `type={'checkbox'}` alike; `null` when only running it tells. */
function literalText(info: ExistingAttributeInfo): string | null {
  if (info.isStaticString) return info.staticString ?? null;
  const { expression } = childExpression(assemble(info.exprPieces).code);
  return expression?.type === 'Literal' && typeof expression.value === 'string' ? expression.value : null;
}

function skipWhitespace(source: string, cursor: number): number {
  while (cursor < source.length && /\s/.test(source[cursor]!)) {
    cursor++;
  }
  return cursor;
}

/** An open delimiter on the body scanner's stack. */
interface Delimiter {
  /** Token kind that closes it. */
  readonly close: number;
  /** A `{` that opens a direct `if`/`else` or `for` child block. */
  readonly childBlock: boolean;
  /** The `(` of a child-level `if (...)` or `for (...)`; a `{` after its `)` is a child block. */
  readonly header: boolean;
  /** Authored offset of the delimiter. */
  readonly start: number;
}

interface Body {
  readonly children: Children;
  /** Authored offset of the closing tag's `<`. */
  readonly closeStart: number;
  /** Authored offset just after the closing tag's `>`. */
  readonly end: number;
}

/**
 * Scan from `start` (just after the opening tag) to the closing tag named
 * `name`. Each pass walks host tokens and stops at the first of:
 *
 * - nested markup: read it, mask it, rescan;
 * - a closed `if`/`else`/`for` child block: read its children, cache them in
 *   `context.blocks`, blank the block, rescan;
 * - the closing tag at child level: read this body's children and return.
 *
 * `opener` is the opening tag's offset, for "unclosed element" errors.
 */
function readBody(context: MarkupContext, start: number, name: string, opener: number): Body {
  const { source } = context;
  const nested: ChildReplacement[] = [];
  let shadow = source.slice(start);

  function maskQuotedText(position: number): boolean {
    // Inspect the shadow: an authored quote remains under a completed `_` mask.
    const spelling = shadow[position - start];
    if (spelling !== '"' && spelling !== "'") {
      return false;
    }
    const text = interpolatedText(context, position, (offset) => readElement(context, offset));
    if (text === null) {
      return false;
    }
    nested.push(text);
    shadow = maskMarkup(shadow, text.start - start, text.end - start);
    return true;
  }

  /**
   * End the child before the token at `index` with a `;` in the shadow, so the host reads the token as the start of the next.
   * False where there is no room for one: the two touch, and the first is no text that can be masked.
   */
  function endChildBefore(tokens: HostTokens, index: number): boolean {
    const from = tokens.start(index);
    const before = tokens.end(index - 1);
    const at = /\s/.test(shadow[before]!) ? before : from - 1;
    if (at >= before && /\s/.test(shadow[at]!)) {
      shadow = shadow.slice(0, at) + ';' + shadow.slice(at + 1);
      return true;
    }
    const first = before === from ? textBefore(tokens, index) : undefined;
    if (first === undefined) {
      return false;
    }
    const [textStart, textEnd] = [start + first, start + before];
    const text: ChildReplacement = {
      start: textStart, end: textEnd, pieces: replaceRange(source, textStart, textEnd, nested),
      view: { kind: 'expression', range: [textStart, textEnd], source: source.slice(textStart, textEnd) },
    };
    // Markup inside the text's own `${…}` is part of its pieces now.
    const outside = nested.filter((entry) => entry.end <= textStart || entry.start >= textEnd);
    nested.splice(0, nested.length, ...outside, text);
    shadow = maskMarkup(shadow, first, before);
    shadow = shadow.slice(0, before - 1) + ';' + shadow.slice(before);
    return true;
  }

  rescan: for (;;) {
    const result = childStatements(shadow, context.checking);
    const tokens = result.tokens;
    const literal = unterminatedLiteral(result, shadow);
    // Where the host wanted a `;` between two children, it no longer reads the `}` of a later `${…}` as part of its template: the
    // rest of that text is then code to it. With the `;` in the shadow it reads on well.
    const joined = firstError(result.diagnostics);
    const joinedAt = joined?.message.startsWith(JOINED_STATEMENTS) === true && losesTemplate(tokens) ? joined.start : -1;
    const stack: Delimiter[] = [];
    let expectChildBlock = false;
    // Authored offsets of child-level `<` read as comparisons in this pass. A
    // sibling tag written without a `;` after a text or expression child
    // (G-BOUNDARY rule 5) leaves one of these; see `reportJoinedSibling`.
    const comparisons: number[] = [];

    for (let index = 0; index < tokens.length; index++) {
      const kind = tokens.kind(index);
      const position = start + tokens.start(index);
      const childLevel = stack.length === 0 || stack[stack.length - 1]!.childBlock;
      if (childLevel && maskQuotedText(position)) {
        continue rescan;
      }
      // G-BOUNDARY rule 7: a text in backticks after another child is no tag's template.
      if (childLevel && index > 0 && (tokens.start(index) === joinedAt || (!expectChildBlock && opensTextAfterValue(tokens, index, nested, start)))
        && endChildBefore(tokens, index)) {
        continue rescan;
      }
      if (literal !== undefined && tokens.start(index) >= literal.boundary) {
        // The host lexer can omit an unfinished string token entirely. Recover
        // its authored opener before falling back to the generic string error.
        if (childLevel && maskQuotedText(start + literal.start)) {
          continue rescan;
        }
        context.error(MESSAGES.unterminatedChildString(), start + literal.start, start + literal.start + 1,
          closeChildString(source, start + literal.start));
      }
      const previousMarkup = !childLevel || index === 0 ? undefined
        : nested.find((entry) => entry.view.kind !== 'expression'
          && entry.start === start + tokens.start(index - 1));

      // G-BOUNDARY rule 4: after complete markup, another opening tag or a
      // direct `if`/`for` starts a sibling. `<A/><B/>` or `<A/> if (...)` masks
      // to `_   _` or `_    if` on one line, which the host parser cannot
      // split. Put a `;` in the mask's last column and rescan.
      const afterMarkup = previousMarkup === undefined ? undefined
        : kind === K.LessThan && !source.startsWith('</', position) ? 'tag'
          : kind === K.If || kind === K.For ? 'statement' : undefined;
      if (afterMarkup !== undefined) {
        const separator = previousMarkup!.end - start - 1;
        shadow = shadow.slice(0, separator) + ';' + shadow.slice(separator + 1);
        if (afterMarkup === 'statement') continue rescan;
      }

      // G-BOUNDARY rule 5: `"Label" <input />`, `count <b>"x"</b>`. The host
      // read that `<` as a comparison; it starts a sibling tag instead, and the
      // child grammar later splits the text from the tag's mask.
      const afterValue = childLevel && opensTagAfterValue(source, tokens, index, start);
      if (isMarkupOpening(tokens, index) || afterMarkup === 'tag' || afterValue) {
        const markup = readElement(context, position);
        nested.push(markup);
        shadow = maskMarkup(shadow, markup.start - start, markup.end - start);
        continue rescan;
      }
      if (kind === K.LessThan && childLevel && !source.startsWith('</', position)) {
        comparisons.push(position);
      }

      // In host mode a closing tag's slash can be rescanned as one whole regex
      // token if another slash occurs later. The body's delimiter wins at this
      // depth (G-BOUNDARY); strings/comments/regex content have no separate `<`.
      if (kind === K.LessThan && source.startsWith('</', position) && childLevel) {
        if (stack.length > 0) context.error(MESSAGES.unclosedBlock(), stack[stack.length - 1]!.start);
        const closing = closingTag(source, position);
        if (closing.end === null) {
          // `</fo` while typing: no `>` follows the name. Never search past it,
          // which would take a later tag's `>` and name.
          context.error(MESSAGES.incompleteClosingTag(name), position, closing.nameEnd,
            mismatchRepairs(context, closing.name, [opener, start], [position, closing.nameEnd]));
        }
        const closeEnd = closing.end - 1;
        if (closing.name !== name) {
          reportJoinedSibling(context, comparisons, closing.name, closeEnd + 1);
          context.error(MESSAGES.mismatchedClosingTag(closing.name, name), position, closeEnd + 1,
            mismatchRepairs(context, closing.name, [opener, start], [position, closeEnd + 1]));
        }
        noteSameNameSibling(context, comparisons, name, closeEnd + 1);
        const children = readChildren(context, nested, shadow.slice(0, position - start), start, [position, closeEnd + 1]);
        return { children, closeStart: position, end: closeEnd + 1 };
      }

      const close = closingDelimiter(kind);
      if (close !== undefined) {
        const previous = index > 0 ? tokens.kind(index - 1) : undefined;
        const header = kind === K.LeftParen && childLevel && (previous === K.If || previous === K.For);
        stack.push({ close, childBlock: kind === K.LeftBrace && expectChildBlock, header, start: position });
        expectChildBlock = false;
      } else if (stack.length > 0 && kind === stack[stack.length - 1]!.close) {
        const delimiter = stack.pop()!;
        expectChildBlock = delimiter.header;
        if (delimiter.childBlock && !context.blocks.has(delimiter.start)) {
          // A conditional body uses the child grammar, not a JS statement
          // list. Read it now, then blank it for the outer host `if` parse.
          // The cached children keep its actual values.
          const from = delimiter.start - start + 1;
          const to = position - start;
          const children = readChildren(context, nested, shadow.slice(from, to), start + from, [position, position + 1], true);
          context.blocks.set(delimiter.start, children);
          shadow = blankRange(shadow, from, to);
          continue rescan;
        }
      } else if (kind === K.Else && childLevel) {
        expectChildBlock = true;
      } else {
        expectChildBlock = false;
      }
    }

    // Reached the end of input without the closing tag: report the most specific
    // cause, an open token before an unclosed block or element (D-RECOVERY).
    if (literal !== undefined) {
      const childLevel = stack.length === 0 || stack[stack.length - 1]!.childBlock;
      if (childLevel && maskQuotedText(start + literal.start)) {
        continue rescan;
      }
      context.error(MESSAGES.unterminatedChildString(), start + literal.start, start + literal.start + 1,
        closeChildString(source, start + literal.start));
    }
    // While a header `(` is open, the closing tag is not at child level, so the
    // scan runs to the end of input.
    const header = stack.find((delimiter) => delimiter.header);
    if (header !== undefined) {
      context.error(MESSAGES.unclosedHeader(), header.start, header.start + 1,
        headerRepairs(tokens, start, header.start));
    }
    const unclosedBlock = stack.find((delimiter) => delimiter.childBlock);
    if (unclosedBlock !== undefined) {
      context.error(MESSAGES.unclosedBlock(), unclosedBlock.start);
    }
    // A nested opener can be set aside so its children belong to the parent.
    // Dropping the outermost opener would instead turn its children into host
    // statements and claim that a wholly unfinished template was checked.
    const closers = [...context.open].reverse().map((tag) => `</${tag}>`).join('');
    const repairs: Repair[] = [{ kind: 'insert', at: source.length, text: closers }];
    // A completed function can surround an unfinished template. Try closing
    // before its unmatched host delimiter as well as at the end of the file.
    // Recovery re-reads each proposal; neither changes production parsing.
    const boundary = unmatchedHostCloser(tokens, start);
    if (boundary !== undefined) {
      repairs.unshift({ kind: 'insert', at: boundary, text: closers });
    }
    if (context.open.length > 1) {
      repairs.push(blank([opener, start]));
    }
    context.error(MESSAGES.unclosedElement(name), opener, start, repairs);
  }
}

/** First host closer outside balanced expressions in the unfinished body. */
function unmatchedHostCloser(tokens: HostTokens, base: number): number | undefined {
  const stack: number[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const kind = tokens.kind(index);
    const close = closingDelimiter(kind);
    if (close !== undefined) {
      stack.push(close);
    } else if (stack.length > 0 && kind === stack[stack.length - 1]) {
      stack.pop();
    } else if (stack.length === 0 && (kind === K.RightParen || kind === K.RightBrace)) {
      return base + tokens.start(index);
    }
  }
  return undefined;
}

/**
 * For an unclosed child `if (`/`for (` header, best first: insert the missing
 * `)` before the first `{` after the header, which keeps the loop checked; or set
 * aside the whole statement, keyword through that block's `}`, so the body never
 * reads a binding the broken header no longer declares.
 */
function headerRepairs(tokens: HostTokens, base: number, headerStart: number): Repair[] {
  let index = 0;
  while (index < tokens.length && base + tokens.start(index) !== headerStart) {
    index++;
  }
  if (index === 0 || index >= tokens.length) {
    return [];
  }
  const keyword = base + tokens.start(index - 1);

  const repairs: Repair[] = [];
  let depth = 0;
  for (let cursor = index + 1; cursor < tokens.length; cursor++) {
    const kind = tokens.kind(cursor);
    if (kind === K.LeftBrace && depth++ === 0 && cursor > index + 1) {
      repairs.push({ kind: 'insert', at: base + tokens.end(cursor - 1), text: ')' });
    }
    if (kind === K.RightBrace && depth > 0 && --depth === 0) {
      repairs.push(blank([keyword, base + tokens.end(cursor)]));
      break;
    }
  }
  return repairs;
}

/**
 * The closing tag whose `</` is at `position`: its name (dotted or namespaced,
 * possibly empty for `</>`), and the offset just after its `>`, or null when
 * something other than whitespace follows the name first.
 */
function closingTag(source: string, position: number): { name: string; nameEnd: number; end: number | null } {
  const { name, end: nameEnd } = tagName(source, position + 2);
  let cursor = nameEnd;
  while (cursor < source.length && /\s/.test(source[cursor]!)) {
    cursor++;
  }
  return { name, nameEnd, end: source[cursor] === '>' ? cursor + 1 : null };
}

/** The element name at `cursor`, after any whitespace, and the offset just after it. */
function tagName(source: string, cursor: number): { name: string; end: number } {
  while (cursor < source.length && /\s/.test(source[cursor]!)) {
    cursor++;
  }
  const nameStart = cursor;
  while (cursor < source.length) {
    // Names use Unicode identifier characters, including combining marks and
    // astral letters. Indexing a single UTF-16 unit would split astral names.
    const character = String.fromCodePoint(source.codePointAt(cursor)!);
    if (!/[\p{ID_Continue}$:.\-\u200c\u200d]/u.test(character)) {
      break;
    }
    cursor += character.length;
  }
  return { name: source.slice(nameStart, cursor), end: cursor };
}

/**
 * G-BOUNDARY rule 5: whether the child-level `<` token at `index` (in a scan
 * of the body starting at authored offset `base`) starts a tag although the
 * host read it as a comparison after a value. A name must follow the `<`
 * directly, and the `<` must follow a space or line break, or quoted text:
 *
 * - `"Label" <input />`, `count <b>"x"</b>`, `"Price:"<b>price</b>` start tags;
 * - `value < limit` keeps a comparison (a space after `<`);
 * - `format<string>(x)` keeps a generic call (no space before `<`).
 */
function opensTagAfterValue(source: string, tokens: HostTokens, index: number, base: number): boolean {
  if (index === 0 || tokens.kind(index) !== K.LessThan) {
    return false;
  }
  const position = base + tokens.start(index);
  const next = source.codePointAt(position + 1);
  if (next === undefined || !/[\p{ID_Start}$_]/u.test(String.fromCodePoint(next))) {
    return false;
  }
  // The authored character, not the previous token: interpolated text is
  // already masked to `_` and blanks, so no token ends at its closing quote.
  return /[\s"'`]/.test(source[position - 1]!);
}

/** The tokens that a value can end with, beside the template tail of a text in backticks. */
const VALUE_ENDS: ReadonlySet<number> = new Set([
  K.Identifier, K.StringLiteral, K.NumericLiteral, K.NoSubstitutionTemplate, K.TemplateTail, K.RightParen, K.RightBracket,
  K.True, K.False, K.NullLiteral, K.This,
]);

/**
 * G-BOUNDARY rule 7: whether the token at `index` is a text in backticks that JavaScript would hand to the value before it, as in
 * `` html`…` ``. Only one that touches a name or a call is meant so. After a space or a line break, or touching a text or an
 * element, it is a child of its own: `` <b>"New"</b> `${count} messages` ``.
 */
function opensTextAfterValue(tokens: HostTokens, index: number, nested: readonly ChildReplacement[], base: number): boolean {
  const kind = tokens.kind(index);
  if ((kind !== K.TemplateHead && kind !== K.NoSubstitutionTemplate) || !VALUE_ENDS.has(tokens.kind(index - 1))) {
    return false;
  }
  return tokens.end(index - 1) < tokens.start(index) || textBefore(tokens, index) !== undefined
    || nested.some((entry) => entry.start === base + tokens.start(index - 1));
}

/** Where the text in quotes or backticks begins that ends right before the token at `index`, or undefined when that is no text. */
function textBefore(tokens: HostTokens, index: number): number | undefined {
  let at = index - 1;
  const kind = tokens.kind(at);
  if (kind === K.TemplateTail) {
    for (let depth = 1; depth > 0 && at > 0;) {
      const before = tokens.kind(--at);
      depth += before === K.TemplateTail ? 1 : before === K.TemplateHead ? -1 : 0;
    }
  } else if (kind !== K.StringLiteral && kind !== K.NoSubstitutionTemplate) {
    return undefined;
  }
  return tokens.start(at);
}

/**
 * A tag written directly after a value, `<p>count<b>"x"</b></p>`: the host reads
 * `count < b > ...` as a comparison (rule 5 needs a space before the tag), and the
 * scan later meets `</b>` as if it closed the enclosing element. Before
 * reporting that, find a `<` read as a comparison whose name is the closer's
 * and confirm it really is one whole element ending at that closer (`end`).
 * Then report JPX1005 over its opening tag, with a space as the repair. The
 * comparison is never rewritten into a tag; this only chooses the message.
 */
function reportJoinedSibling(context: MarkupContext, comparisons: readonly number[], closingName: string, end: number): void {
  const [sibling] = joinedSiblings(context, comparisons, closingName, end);
  if (sibling !== undefined) {
    context.error(MESSAGES.siblingSeparator(), sibling.position, sibling.openingEnd, separateSibling(sibling.position));
  }
}

/**
 * The same mistake when the joined tag has this element's own name:
 * `<p>count<p>"b"</p></p>`. The inner `</p>` matches, so this element closes there and the
 * last `</p>` fails later, somewhere else. `<b>x<b>y</b>` can be a real comparison with the same
 * shape, so nothing is reported here: the candidate is only remembered, and
 * `normalize.ts` reports it if the file then fails and a space before it gets further.
 */
function noteSameNameSibling(context: MarkupContext, comparisons: readonly number[], name: string, end: number): void {
  context.joinedSiblings.push(...joinedSiblings(context, comparisons, name, end));
}

/**
 * The `<` read as comparisons, latest first, that are also one whole element named
 * `closingName` ending exactly at `end`. Reading one is speculative, so the conditional
 * blocks it cached are dropped again.
 */
function joinedSiblings(context: MarkupContext, comparisons: readonly number[], closingName: string, end: number): JoinedSibling[] {
  const found: JoinedSibling[] = [];
  for (let index = comparisons.length - 1; index >= 0; index--) {
    const position = comparisons[index]!;
    if (tagName(context.source, position + 1).name !== closingName) {
      continue;
    }
    const cached = new Set(context.blocks.keys());
    try {
      const opening = readOpeningTag(context, position);
      if (readElement(context, position).end === end) {
        found.push({ position, openingEnd: opening.end });
      }
    } catch (error) {
      if (!(error instanceof JsxPlusError)) throw error;
    } finally {
      for (const key of [...context.blocks.keys()]) {
        if (!cached.has(key)) context.blocks.delete(key);
      }
    }
  }
  return found;
}

/**
 * Where a mismatched closing tag's damage likely is. When an enclosing element
 * has its name, this element was left unclosed: set aside its opening tag, so
 * its children belong to the parent. Otherwise the closing tag is stray.
 */
function mismatchRepairs(context: MarkupContext, closingName: string, opening: Range, closing: Range): Repair[] {
  const enclosing = context.open.slice(0, -1);
  const order = enclosing.includes(closingName) ? [opening, closing] : [closing, opening];
  return order.map(blank);
}
