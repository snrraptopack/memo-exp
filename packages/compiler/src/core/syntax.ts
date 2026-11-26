/**
 * What the compiler adds to `yuku` (`wiki/compiler/toolchain.md`). `yuku` parses, analyzes,
 * walks, builds and prints; the compiler imports all of that from it directly. Here are only the
 * shapes the compiler reads that `yuku` leaves to its users.
 */
import {
  parse, walk,
  type Identifier, type Import, type Node, type NodeOfType, type NodeType, type ParseOptions, type Reference, type SourceFile, type Visitors, type WalkHandler,
} from 'yuku';

/** One analyzed file: its program, comments, scopes, bindings, references, imports and exports. */
export type Module = SourceFile;

/** Analyzes one file on its own, outside a project. */
export function analyze(source: string, options: Omit<ParseOptions, 'analyze'> = {}): Module {
  return parse(source, { ...options, analyze: true });
}

/**
 * Every node of the given types under `root`, `root` included, in source order. One walk whose
 * visitors are keyed by type, so `yuku` dispatches each node without a test per node here.
 */
export function findAll<K extends NodeType>(root: Node, types: K | readonly K[]): NodeOfType<K>[] {
  const found: NodeOfType<K>[] = [];
  const collect: WalkHandler = (node) => { found.push(node as NodeOfType<K>); };
  const visitors: Record<string, WalkHandler> = {};
  for (const type of typeof types === 'string' ? [types] : types) visitors[type] = collect;
  walk(root, visitors as Visitors);
  return found;
}

/**
 * The path of a file the compiler analyzed. Every module comes from a project, which keys its
 * files by path, so a file without one is a compiler bug.
 */
export function pathOf(file: SourceFile): string {
  if (file.path === null) throw new Error('memo-dom: a module was analyzed without its path');
  return file.path;
}

/** Whether `node` is the identifier `name`. */
export function isNamed(node: Node | null | undefined, name: string): node is Identifier {
  return node?.type === 'Identifier' && node.name === name;
}

/** Whether an import binds a whole module: `import * as ns from 'm'`, or `import ns = require('m')`. */
export function isNamespaceImport(entry: Import): boolean {
  return entry.kind === 'namespace' || entry.kind === 'importEquals';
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
