/**
 * The safe area in an app's styles: `env(safe-area-inset-top)`, how much of the screen's edge the phone draws over. Lynx
 * on Android gives it no value, so each edge is a variable here, which the page sets (`lynx/layout/safe-area.ts`):
 *
 *     padding-top: env(safe-area-inset-top)   →   padding-top: var(--auwla-safe-area-inset-top, 0px)
 *
 * The most of an edge and a length keeps what is at the top clear of the clock, and off the edge of a screen without
 * one: `max(16px, env(safe-area-inset-top))`. Lynx takes a `max()` with a variable in it for the plain length, which
 * would be 16 px on every phone, with the clock over the page. So the page works that out too, as one more variable:
 *
 *     padding-top: var(--auwla-safe-area-inset-top-least-16, 16px)
 *
 * And the part of a window's upper edge that is beside a Mac's three buttons, for a title bar of the app's own:
 * `env(titlebar-area-x)`. It goes the same way, and counts as not known where there are no such buttons.
 */
import { generate, parse, walk, type CssNode, type Declaration, type List, type ListItem, type Value } from 'css-tree';
import { insetVariable, TITLE_BAR_VARIABLE, type LeastInset } from '../shared/lynx-names.ts';

const INSET = /^env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^()]*)?\)(?:\s*\+\s*([\d.]+(?:px|rem)))?$/;
const LENGTH = /^(?:([\d.]+)(px|rem)|0)$/;
const VARIABLE = /^var\((--[\w-]+)\)$/;

/** `css` with the page's variables for what a Mac's buttons leave of the title bar (`lynx/layout/safe-area.ts`). */
export function titleBarAsVariables(css: string): string {
  return css.replace(/\benv\(\s*titlebar-area-(x|y|width|height)\b/g, `var(${TITLE_BAR_VARIABLE}-$1`);
}

/**
 * Put the page's variables for the edges in a style sheet, and note in `noted` which of the `max()` ones it has. A
 * variable of the app within a `max()` counts as what it is first set to.
 */
export function insetsAsVariables(ast: CssNode, variables: ReadonlyMap<string, string>, noted: LeastInset[]): void {
  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (node.type === 'Declaration') {
        openVariable(node);
        return;
      }
      const inset = item === null || list === null ? null : insetOf(node, variables);
      if (inset === null) {
        return;
      }
      const { edge, least, more } = inset;
      if (least > 0 && !noted.some((one) => one.edge === edge && one.least === least)) {
        noted.push({ edge, least });
      }
      // A fallback of the app's own is dropped, as a browser never uses it for a name it knows.
      const size = `var(${insetVariable(inset)},${least}px)`;
      const value = parse(more === 0 ? size : `calc(${size} + ${more}px)`, { context: 'value' }) as Value;
      list!.replace(item!, list!.createItem(value.children.first!));
    },
  });
}

/** Read the value of the app's own variable, `--top: env(safe-area-inset-top)`, which the parser leaves as text. */
function openVariable(node: Declaration): void {
  if (node.property.startsWith('--') && node.value.type === 'Raw' && node.value.value.includes('safe-area-inset-')) {
    node.value = parse(node.value.value.trim(), { context: 'value' }) as Value;
  }
}

/** An edge, the least it is to be, and what comes to that. */
interface Inset extends LeastInset {
  readonly more: number;
}

/** The size that a function stands for. Null for any other node. */
function insetOf(node: CssNode, variables: ReadonlyMap<string, string>): Inset | null {
  if (node.type !== 'Function') {
    return null;
  }
  if (node.name === 'env') {
    return edgeWithMore(generate(node));
  }
  if (node.name !== 'max') {
    return null;
  }

  const parts = generate(node).slice('max('.length, -1).split(/,(?![^(]*\))/);
  const edges = parts.flatMap((part) => edgeWithMore(part) ?? []);
  const lengths = parts.filter((part) => edgeWithMore(part) === null).map((part) => pixelsOf(variables.get(VARIABLE.exec(part)?.[1] ?? '') ?? part));
  const [inset] = edges;
  if (inset === undefined || edges.length > 1 || lengths.length === 0 || lengths.includes(null)) {
    return null;
  }
  // The most of 20 and an edge with 8 more is 8 more than the most of 12 and the edge.
  return { ...inset, least: Math.max(0, Math.max(...lengths as number[]) - inset.more) };
}

/** `env(safe-area-inset-bottom)`, or that and something more: `calc(env(safe-area-inset-bottom) + 8px)`. */
function edgeWithMore(text: string): Inset | null {
  const [, edge, plus = '0'] = INSET.exec(text.replace(/^calc\((.*)\)$/, '$1')) ?? [];
  const more = pixelsOf(plus);
  return edge === undefined || more === null ? null : { edge: edge as LeastInset['edge'], least: 0, more };
}

/** A plain length in pixels. Null for anything else. */
function pixelsOf(text: string): number | null {
  const [found, size = '0', unit] = LENGTH.exec(text) ?? [];
  return found === undefined ? null : Number(size) * (unit === 'rem' ? 16 : 1);
}
