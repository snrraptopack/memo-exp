/**
 * `.auwla` as a compiler source language (`compiler/src/core/parse/languages.ts`).
 *
 * This is all JSX+ gives a build. The compiler reads each `.auwla` module as the TSX `normalize`
 * returns, and does everything else itself, as for a `.tsx` module: imports between files,
 * routes, planning, emission, source maps, projects, and the Bun and Vite plugins. Pass it to any
 * of them. The compiler already reads `.auwla` with no option (`compiler/src/core/parse/built-in.ts`),
 * so passing it only matters to replace or extend it:
 *
 * ```ts
 * import { auwlaSource } from '@auwla/jsx-plus';
 * compileModules(files, { languages: [auwlaSource] });
 * auwla({ client: './src/main.ts', languages: [auwlaSource] }); // Bun, or Vite's plugin
 * ```
 *
 * It reads no files and uses no runtime's APIs, so it runs wherever the compiler runs.
 */
import type { SourceLanguage, TextOrigin } from '@auwla/compiler';
import { warningAt, type CompileWarning } from '@auwla/compiler/analysis';
import type { ChildView, ElementView, FragmentView, VerbatimMapping } from './model';
import { normalizeForLanguage } from './normalize';

type Tsx = ReturnType<SourceLanguage['toTsx']>;

/** Options of a `.auwla` language (`createAuwlaSource`). */
export interface AuwlaSourceOptions {
  /**
   * Component names a renderer turns into its own elements, such as the universal `View` and
   * `Text` (`packages/universal`). A local `<style>` reaches these tags as it reaches a `<div>`:
   * each gets its scope attribute, which the renderer carries to the element it makes. A tag
   * whose name is imported, declared or a parameter is the author's component, and gets none.
   */
  readonly hostComponents?: readonly string[];
  /**
   * Component names the renderer lowercases into the element of that name, such as the universal
   * `Menu` and `MenuItem`, which a `<head>` holds as its window menu's `<menu>` and `<menuitem>`.
   * The compiler's checks read them as those elements while a local `<style>` is placed
   * (`MarkupOptions.elementComponents`); the renderer's language lowercases them itself.
   */
  readonly elementComponents?: readonly string[];
}

/**
 * A `.auwla` language with `options`. `auwlaSource` is the one with none, which ordinary
 * projects use; a renderer with built-in components makes its own.
 */
export function createAuwlaSource(options: AuwlaSourceOptions = {}): SourceLanguage {
  /**
   * The last result for each path, with the text it came from. A project build asks twice per
   * change: once for the module's imports (`project/collect.ts`) and once to compile it. Only the
   * latest text per path is kept, so an edited file replaces its entry.
   */
  const latest = new Map<string, { readonly text: string; readonly result: Tsx } | { readonly text: string; readonly error: unknown }>();

  return {
    extensions: ['.auwla'],
    toTsx(text, path) {
      const known = latest.get(path);
      if (known?.text === text) {
        if ('error' in known) throw known.error;
        return known.result;
      }
      try {
        const result = toTsx(text, path, options);
        latest.set(path, { text, result });
        return result;
      } catch (error) {
        // The same syntax error, reported again without reading the file again.
        latest.set(path, { text, error });
        throw error;
      }
    },
  };
}

export const auwlaSource: SourceLanguage = createAuwlaSource();

function toTsx(text: string, path: string, options: AuwlaSourceOptions): Tsx {
  // A syntax error throws a `JsxPlusError`, which is a located `CompileError`.
  const normalized = normalizeForLanguage(text, path, options);
  const warnings = objectLiteralChildWarnings(normalized.roots, text, path);
  return {
    code: normalized.code,
    origin: copiedSpanOrigin(normalized.mappings),
    ...(normalized.styleRecipe !== undefined ? { stylesheet: normalized.styleRecipe }
      : normalized.stylesheet === undefined ? {} : { stylesheet: normalized.stylesheet }),
    ...(warnings.length === 0 ? {} : { warnings }),
  };
}

/** Matches a shorthand object literal like `{count}` written by React/JSX habit inside markup. */
const SHORTHAND_OBJECT_CHILD = /^\{\s*([A-Za-z_$][\w$]*)\s*\}$/;

/**
 * Warn when a lowercase HTML/SVG element directly contains `{name}` in `.auwla` markup: unlike JSX,
 * `{name}` is an ordinary JavaScript object literal `{ name: name }` and renders `[object Object]`.
 * Uppercase components are skipped because a component may intentionally accept an object child.
 */
function objectLiteralChildWarnings(
  roots: readonly (ElementView | FragmentView)[],
  source: string,
  path: string,
): CompileWarning[] {
  const warnings: CompileWarning[] = [];

  const visitChildren = (children: readonly ChildView[], intrinsicTag: string | null): void => {
    for (const child of children) {
      if (child.kind === 'element') {
        const nextTag = /^[a-z]/.test(child.name) ? child.name : null;
        visitChildren(child.children, nextTag);
      } else if (child.kind === 'fragment') {
        visitChildren(child.children, intrinsicTag);
      } else if (child.kind === 'if') {
        visitChildren(child.consequent.children, intrinsicTag);
        if (child.alternate !== null) {
          if (child.alternate.kind === 'if') visitChildren([child.alternate], intrinsicTag);
          else visitChildren(child.alternate.children, intrinsicTag);
        }
      } else if (child.kind === 'for') {
        visitChildren(child.body.children, intrinsicTag);
      } else if (child.kind === 'expression' && intrinsicTag !== null) {
        const match = SHORTHAND_OBJECT_CHILD.exec(child.source.trim());
        if (match === null) continue;
        const name = match[1]!;
        warnings.push(warningAt({
          what: `\`{${name}}\` inside \`<${intrinsicTag}>\` is an object literal, not a variable`,
          why: `In \`.auwla\` markup, expressions don't use braces, so \`{${name}}\` creates \`{ ${name}: ${name} }\` and renders \`[object Object]\`.`,
          fix: `Remove the braces and write \`<${intrinsicTag}>${name}</${intrinsicTag}>\`.`,
          example: { before: `<${intrinsicTag}>{${name}}</${intrinsicTag}>`, after: `<${intrinsicTag}>${name}</${intrinsicTag}>` },
          code: 'JPX2001',
        }, path, source, child.range[0]));
      }
    }
  };

  visitChildren(roots, null);
  return warnings;
}

/**
 * Where each offset of normalized TSX was in the `.auwla` text. Copied text maps exactly.
 * Generated syntax (`{`, `}` around a child expression) maps to the end of the copied text
 * before it, as `nearestAuthoredOffset` does, which places errors and map segments next to what
 * the author wrote. Found by binary search: a source map asks once per segment.
 */
export function copiedSpanOrigin(mappings: readonly VerbatimMapping[]): TextOrigin {
  const spans = [...mappings].sort((left, right) => left.generated[0] - right.generated[0]);
  return {
    original(offset) {
      // The last span starting at or before `offset`.
      let low = 0;
      let high = spans.length - 1;
      let found = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (spans[middle]!.generated[0] <= offset) {
          found = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (found < 0) return 0;
      const span = spans[found]!;
      return offset < span.generated[1] ? span.authored[0] + offset - span.generated[0] : span.authored[1];
    },
  };
}
