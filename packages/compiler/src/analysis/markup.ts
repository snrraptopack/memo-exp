/** Lexical markup ownership using the production frontend's component identities. */
import { parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import { parseModule } from '../core/parse';
import { resolve } from '../core/resolve';
import { programComponents } from '../core/graph/classify';
import { intrinsicTag } from '../core/plan/jsx';
import type { AnalysisRange } from './model';

export interface MarkupFunction {
  readonly range: AnalysisRange;
  readonly component: boolean;
}

export interface NativeMarkup {
  readonly range: AnalysisRange;
  /** The element's tag, `div`, or a host component's name, `View` (`MarkupOptions`). */
  readonly tag: string;
  /** Insert attributes here, before the opening tag's closing `>` or `/>`. */
  readonly attributesAt: number;
  /** Function indices, innermost first. A callback is not necessarily a component. */
  readonly functions: readonly number[];
}

export interface MarkupOwnership {
  readonly functions: readonly MarkupFunction[];
  readonly elements: readonly NativeMarkup[];
}

export interface MarkupOptions {
  /**
   * Component names a renderer turns into its own elements, such as the universal `View` and
   * `Text` (`packages/universal`). A bare tag with one of these names and no binding in scope is
   * reported with the elements. A tag whose name is imported, declared or a parameter is the
   * author's own component, and a member tag (`<UI.View>`) never matches.
   */
  readonly hostComponents?: readonly string[];
  /**
   * Component names every build of the renderer lowercases into the element of that name before
   * compiling, such as the universal `Menu` and `MenuItem`, which a `<head>` holds as its window
   * menu's `<menu>` and `<menuitem>` (`packages/universal`). A bare tag with one of these names and
   * no binding in scope is read as that element, so the compiler's checks (such as `<head>`'s)
   * see what the build compiles. As with `hostComponents`, the author's own component of the same
   * name is left alone.
   */
  readonly elementComponents?: readonly string[];
}

/**
 * `source` with each bare, unbound tag of one of `names` lowercased: `<Menu>` becomes `<menu>`
 * (`MarkupOptions.elementComponents`). Every name keeps its width.
 */
function lowercaseElementComponents(source: string, names: ReadonlySet<string>): string {
  if (names.size === 0) {
    return source;
  }

  const module = parse(source, { lang: 'tsx', sourceType: 'module', analyze: true });
  const ranges: { readonly start: number; readonly end: number }[] = [];

  for (const element of findAll(module.program as Node, 'JSXElement')) {
    const name = element.openingElement.name;
    if (!is.JSXIdentifier(name) || !names.has(name.name)) continue;
    // Imported, declared or a parameter: the author's own component.
    if (module.referenceOf(name)?.binding != null) continue;

    ranges.push(name);
    const closing = element.closingElement?.name;
    if (closing !== undefined) ranges.push(closing);
  }

  if (ranges.length === 0) {
    return source;
  }

  let lowered = source;
  for (const { start, end } of ranges) {
    lowered = lowered.slice(0, start) + lowered.slice(start, end).toLowerCase() + lowered.slice(end);
  }
  return lowered;
}

/**
 * Inspect already-normalized TSX. Detached input coordinates survive TypeScript
 * and slot lowering. No source language is called recursively, no graph of
 * reactive computations is built, and nothing is emitted.
 */
export function inspectMarkup(source: string, options: MarkupOptions = {}): MarkupOwnership {
  const hostComponents = new Set(options.hostComponents);
  // Input is TSX, regardless of the caller's authoring extension. Errors and
  // ranges name this input; the authoring frontend maps them back to its file.
  // Lowercasing keeps every offset, so the ranges reported still fit `source`.
  const lowered = lowercaseElementComponents(source, new Set(options.elementComponents));
  const parsed = parseModule('./Markup.tsx', lowered);
  const resolved = resolve([parsed], {});
  const components = programComponents(resolved);
  const entry = resolved.modules[0]!;
  const module = entry.module;
  const original = (offset: number) => entry.origin.original(offset);
  const range = (node: Node): AnalysisRange => [original(node.start), original(node.end)];

  const nodes = findAll(module.program, ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
  const indices = new Map<Node, number>(nodes.map((node, index) => [node, index]));
  const functions: MarkupFunction[] = nodes.map((node) => ({
    range: range(node),
    component: components.has(node),
  }));
  const elements: NativeMarkup[] = [];

  /** A bare host component tag with nothing in scope by its name (`MarkupOptions`). */
  const hostComponentTag = (element: Extract<Node, { type: 'JSXElement' }>): string | null => {
    const name = element.openingElement.name;
    if (!is.JSXIdentifier(name) || !hostComponents.has(name.name)) {
      return null;
    }

    return module.referenceOf(name)?.binding == null ? name.name : null;
  };

  for (const element of findAll(module.program, 'JSXElement')) {
    const tag = intrinsicTag(element) ?? hostComponentTag(element);
    if (tag === null) {
      continue;
    }

    const owners: number[] = [];
    for (const ancestor of module.ancestors(element)) {
      if (is.Function(ancestor)) {
        owners.push(indices.get(ancestor)!);
      }
    }

    const opening = element.openingElement;
    elements.push({
      range: range(element),
      tag,
      attributesAt: original(opening.end - (opening.selfClosing ? 2 : 1)),
      functions: owners,
    });
  }

  return { functions, elements };
}
