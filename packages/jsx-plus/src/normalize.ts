/**
 * Extended `.auwla` source in; standard TSX plus exact copied-span mappings out.
 *
 * This is a syntax adapter, not a JavaScript parser or reactive compiler. Yuku
 * supplies host tokens and statement/expression structure. Temporary,
 * equal-width masks (masks.ts) let it scan past each extended element without
 * changing authored offsets. Only the emitted TSX leaves this package's
 * frontend; the compiler owns everything after it.
 *
 * Readers:
 * - markup/element.ts  opening tags, attribute values and body scanning
 * - markup/children.ts the child grammar: chunks, expressions and direct `if`
 * - attributes/        the extended `=(...)` and bare `=identifier` values
 */
import { parse } from 'yuku';
import { firstError, isMarkupOpening, parseModule } from './host';
import { maskMarkup } from './masks';
import type { MarkupOptions } from '@auwla/compiler/analysis';
import type { NormalizedSource } from './model';
import { assemble, generated, nearestAuthoredOffset, replaceRange } from './source';
import { hostSyntax, JsxPlusError } from './diagnostics';
import { MarkupContext, type Markup } from './markup/context';
import { separateSibling, SIBLING_SPACE } from './markup/children';
import { MESSAGES } from './messages';
import { readElement } from './markup/element';
import { buildEventImportStatement } from './events/lower';
import { findShadowedModifiers } from './events/scope';
import { readStyleBlocks } from './styles/blocks';
import { markStyles } from './styles/scopes/markers';
import { stylesheetRecipe } from '#auwla-stylesheet';

/** Find each top-level element in host code, read it, mask it and look again. */
function readRoots(context: MarkupContext, host: string): Markup[] {
  const roots: Markup[] = [];
  let shadow = host;

  for (;;) {
    const tokens = parse(shadow, { lang: 'tsx', sourceType: 'module', tokens: true }).tokens!;
    let start: number | undefined;
    for (let index = 0; index < tokens.length; index++) {
      if (isMarkupOpening(tokens, index)) {
        start = tokens.start(index);
        break;
      }
    }
    if (start === undefined) {
      return roots;
    }

    const markup = readElement(context, start);
    roots.push(markup);
    shadow = maskMarkup(shadow, markup.start, markup.end);
  }
}

function normalizeFile(
  source: string,
  filename: string,
  validateHost: boolean,
  deferStyles = false,
  markup: MarkupOptions = {},
): NormalizedSource {
  const context = new MarkupContext(source, filename, !validateHost);
  try {
    const result = normalizeIn(context, validateHost, deferStyles, markup);
    if (!validateHost && context.joinedSiblings.length > 0) {
      // The editor leaves host errors to TypeScript, except one a missing `;` explains.
      const problem = firstError(parseModule(result.code).diagnostics);
      if (problem !== undefined) {
        reportJoinedSibling(context, nearestAuthoredOffset(result.mappings, problem.start));
      }
    }
    return result;
  } catch (error) {
    if (error instanceof JsxPlusError && error.code !== 'JPX1005') {
      reportJoinedSibling(context, error.range[0]);
    }
    throw error;
  }
}

/**
 * A tag joined to the value before it, when it has its enclosing element's name
 * (`<p>count<p>"b"</p></p>`; `element.ts`, `noteSameNameSibling`): the file failed at
 * `failedAt`. Report JPX1005 for the first candidate before it whose space gets the file
 * past that point. Valid code never fails, so a real comparison is never reported.
 */
function reportJoinedSibling(context: MarkupContext, failedAt: number): void {
  const { source, filename } = context;
  for (const sibling of context.joinedSiblings) {
    if (sibling.position >= failedAt) {
      continue;
    }
    // The repair inserts one character, as the offset arithmetic below assumes.
    const separated = source.slice(0, sibling.position) + SIBLING_SPACE + source.slice(sibling.position);
    let reached = Number.POSITIVE_INFINITY;
    try {
      // A grammar repair probe has no project resolver. Cross-file CSS linking
      // must not hide the host position the inserted separator fixes.
      normalizeIn(new MarkupContext(separated, filename, context.checking), true, true);
    } catch (error) {
      if (!(error instanceof JsxPlusError)) throw error;
      // Back in this file's offsets: the inserted space precedes the failure.
      reached = error.range[0] - 1;
    }
    if (reached > failedAt) {
      context.error(MESSAGES.siblingSeparator(), sibling.position, sibling.openingEnd, separateSibling(sibling.position));
    }
  }
}

/**
 * `markup`: a renderer's component names (`language.ts`, `AuwlaSourceOptions`). Local styles mark
 * its host components as they mark native elements, and the compiler's checks read its element
 * components as their elements.
 */
function normalizeIn(
  context: MarkupContext,
  validateHost: boolean,
  deferStyles = false,
  markup: MarkupOptions = {},
): NormalizedSource {
  const { source, filename } = context;
  const styles = readStyleBlocks(source, filename, !validateHost);
  let activeContext = context;
  let roots = readRoots(activeContext, styles.host);
  const removedStyles = styles.blocks.map((block) => ({
    start: block.start,
    end: block.end,
    pieces: [generated(styles.host.slice(block.start, block.end))],
  }));

  const buildPieces = (currentRoots: Markup[], imports: ReadonlySet<string>) => {
    const replacements = [...currentRoots, ...removedStyles].sort((left, right) => left.start - right.start);
    const body = replaceRange(source, 0, source.length, replacements);
    const importText = buildEventImportStatement(imports);
    return importText === '' ? body : [...body, generated(importText)];
  };

  let pieces = buildPieces(roots, activeContext.eventImports);
  let output = assemble(pieces);
  let parsed = validateHost || activeContext.usedShadowableModifiers.size > 0
    ? parseModule(output.code)
    : null;

  // DX-53: a binding in lexical scope with the same name as a built-in runtime
  // modifier (`.log`, `.debounce`, ...) wins over `@auwla/events`. Check once
  // against the normalized AST; re-lower only when something is actually shadowed.
  if (parsed !== null && activeContext.usedShadowableModifiers.size > 0) {
    const shadowed = findShadowedModifiers(
      parsed.program,
      output.mappings,
      activeContext.eventScopeSites,
      activeContext.usedShadowableModifiers,
    );
    if (shadowed.size > 0) {
      activeContext = new MarkupContext(source, filename, activeContext.checking, shadowed);
      roots = readRoots(activeContext, styles.host);
      context.joinedSiblings.length = 0;
      context.joinedSiblings.push(...activeContext.joinedSiblings);
      pieces = buildPieces(roots, activeContext.eventImports);
      output = assemble(pieces);
      parsed = validateHost ? parseModule(output.code) : null;
    }
  }

  // Validate ordinary host context after normalization. No custom evaluator or
  // second set of binding rules is introduced by this adapter.
  if (validateHost) {
    const problem = firstError((parsed ?? parseModule(output.code)).diagnostics);
    if (problem !== undefined) {
      activeContext.error(hostSyntax(problem.message, problem.help), nearestAuthoredOffset(output.mappings, problem.start));
    }
  }

  let stylesheet: string | undefined;
  let styleRecipe: NormalizedSource['styleRecipe'];
  if (!validateHost) {
    stylesheet = styles.blocks.map((block) => source.slice(block.bodyStart, block.bodyEnd)).join('\n');
  } else if (styles.blocks.length > 0) {
    // Only a file with styles loads the CSS parser (`styles/load.ts`).
    const report = (explanation: Parameters<typeof context.error>[0], offset: number) => activeContext.error(explanation, offset);
    const marked = markStyles(pieces, styles.blocks, filename, report, markup);
    output = assemble(marked.pieces);
    const recipe = stylesheetRecipe(source, filename, styles.blocks, marked.attributes);
    if (deferStyles && recipe.dependencies.length > 0) {
      styleRecipe = recipe;
    } else {
      stylesheet = recipe.render(() => undefined);
    }
  }
  return {
    ...output,
    roots: roots.map((entry) => entry.view),
    ...(styles.blocks.length === 0 || stylesheet === undefined ? {} : { stylesheet }),
    ...(styleRecipe === undefined ? {} : { styleRecipe }),
  };
}

/** Extended source in; standard TSX plus exact copied-span mappings out. */
export function normalize(source: string, options: { readonly filename?: string } = {}): NormalizedSource {
  return normalizeFile(source, options.filename ?? './App.auwla', true);
}

/** Internal editor entry: native TypeScript owns recovery of ordinary host errors. */
export function normalizeForChecking(source: string, filename: string): NormalizedSource {
  return normalizeFile(source, filename, false);
}

/**
 * Production language entry: sources outside this file are linked by the compiler.
 * `options` are a renderer's built-in component names (`language.ts`, `AuwlaSourceOptions`).
 */
export function normalizeForLanguage(
  source: string,
  filename: string,
  options: MarkupOptions = {},
): NormalizedSource {
  return normalizeFile(source, filename, true, true, {
    ...(options.hostComponents === undefined ? {} : { hostComponents: options.hostComponents }),
    ...(options.elementComponents === undefined ? {} : { elementComponents: options.elementComponents }),
  });
}
