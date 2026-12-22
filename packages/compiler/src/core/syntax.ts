/**
 * What the compiler adds to `yuku` (`wiki/compiler/toolchain.md`). `yuku` parses, analyzes,
 * walks, builds and prints; the compiler imports all of that from it directly. Here are only the
 * shapes the compiler reads that `yuku` leaves to its users.
 */
import {
  CHILD_KEYS, parse,
  type Expression, type Identifier, type Import, type Node, type NodeOfType, type NodeType, type ParseOptions, type Reference, type SourceFile,
} from 'yuku';
import { is } from 'yuku/utils';

/** One analyzed file: its program, comments, scopes, bindings, references, imports and exports. */
export type Module = SourceFile;

/** AST node metadata keys that describe source span rather than child nodes. */
export const SPAN_KEYS: ReadonlySet<string> = new Set(['start', 'end', 'loc', 'range']);

/** AST node metadata keys skipped when walking child fields (`type` plus `SPAN_KEYS`). */
export const POSITION_KEYS: ReadonlySet<string> = new Set(['type', ...SPAN_KEYS]);

/** Analyzes one file on its own, outside a project. */
export function analyze(source: string, options: Omit<ParseOptions, 'analyze'> = {}): Module {
  return parse(source, { ...options, analyze: true });
}

/**
 * Every node of the given types under `root`, `root` included, in source order: the nodes `walk`
 * visits, through the same child fields (`CHILD_KEYS`). Not through `walk` itself, which builds
 * its dispatch table again on each call; the compiler calls this thousands of times per build,
 * mostly on small trees, and that table was about a tenth of a build's time (2026-12-04).
 * A stack, not recursion, so no tree is too deep for it.
 */
export function findAll<K extends NodeType>(root: Node, types: K | readonly K[]): NodeOfType<K>[] {
  const found: NodeOfType<K>[] = [];
  const single = typeof types === 'string' ? types : null;
  const wanted = single === null ? new Set<string>(types as readonly K[]) : null;
  const pending: Node[] = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (single === null ? wanted!.has(node.type) : node.type === single) found.push(node as NodeOfType<K>);
    const keys = CHILD_KEYS[node.type];
    if (keys === undefined) continue;
    // Pushed last to first, so the first child comes off the stack first.
    for (let key = keys.length - 1; key >= 0; key--) {
      const value = (node as unknown as Record<string, unknown>)[keys[key]!];
      if (value === null || typeof value !== 'object') continue;
      if (!Array.isArray(value)) {
        pending.push(value as Node);
        continue;
      }
      for (let index = value.length - 1; index >= 0; index--) {
        const item: unknown = value[index];
        if (item !== null && typeof item === 'object') pending.push(item as Node);
      }
    }
  }
  return found;
}

/**
 * The path of a file the compiler analyzed. Every module comes from a project, which keys its
 * files by path, so a file without one is a compiler bug.
 */
export function pathOf(file: SourceFile): string {
  if (file.path === null) throw new Error('auwla: a module was analyzed without its path');
  return file.path;
}

/** Whether `node` is the identifier `name`. */
export function isNamed(node: Node | null | undefined, name: string): node is Identifier {
  return node?.type === 'Identifier' && node.name === name;
}

/** First enclosing function around `node`, or `null` at module top level. */
export function enclosingFunction(
  module: Module,
  node: Node,
): NodeOfType<'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression'> | null {
  for (let parent = module.parentOf(node); parent !== null; parent = module.parentOf(parent)) {
    if (is.Function(parent)) {
      return parent as NodeOfType<'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression'>;
    }
  }
  return null;
}

/** First parent of `node` outside transparent wrappers (parens and erased TS assertions). */
export function outerParent(module: Module, node: Node): Node | null {
  let parent = module.parentOf(node);
  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSNonNullExpression(parent)
    || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent))) {
    parent = module.parentOf(parent);
  }
  return parent;
}

/** Parentheses and erased type annotations do not change the returned value. */
export function unwrap(expression: Expression): Expression;
export function unwrap(expression: Node): Node;
export function unwrap(expression: Node): Node {
  let current = expression;
  while (is.ParenthesizedExpression(current) || is.TSAsExpression(current)
    || is.TSSatisfiesExpression(current) || is.TSNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

/** The key in `items.title` or `items['title']`, when the syntax names it directly. */
export function memberKey(member: NodeOfType<'MemberExpression'>): string | null {
  if (!member.computed) {
    return member.property.type === 'Identifier' ? member.property.name : null;
  }
  const property = member.property;
  return property.type === 'Literal' && (typeof property.value === 'string' || typeof property.value === 'number')
    ? String(property.value)
    : null;
}

/** Whether an import binds a whole module: `import * as ns from 'm'`, or `import ns = require('m')`. */
export function isNamespaceImport(entry: Import): boolean {
  return entry.kind === 'namespace' || entry.kind === 'importEquals';
}

const byPosition = new WeakMap<Module, readonly Reference[]>();

/**
 * The module's references inside `root`, in source order. A question asked once per statement
 * reads only the statement's own references this way: scanning all of the module's for each made
 * classification grow with the square of the module (1,600 components took 12.8 s, 2026-12-12).
 */
export function referencesWithin(module: Module, root: Node): readonly Reference[] {
  let references = byPosition.get(module);
  if (references === undefined) {
    references = [...module.references].sort((a, b) => a.node.start - b.node.start);
    byPosition.set(module, references);
  }
  // The first reference starting at or after the root's start.
  let low = 0;
  let high = references.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (references[middle]!.node.start < root.start) low = middle + 1;
    else high = middle;
  }
  const within: Reference[] = [];
  for (let index = low; index < references.length; index++) {
    const reference = references[index]!;
    if (reference.node.start >= root.end) break;
    if (reference.node.end <= root.end) within.push(reference);
  }
  return within;
}

const unresolved = new WeakMap<Module, readonly Reference[]>();

/** The module's names with no binding, such as globals, in source order. */
export function unresolvedReferences(module: Module): readonly Reference[] {
  let references = unresolved.get(module);
  if (references === undefined) {
    references = module.references.filter((reference) => reference.binding === null);
    unresolved.set(module, references);
  }
  return references;
}
