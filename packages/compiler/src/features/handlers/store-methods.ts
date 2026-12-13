/** A closed class store whose only methods copy arguments into its own fields.
 * Each assignment already passes through the receiver barrier. A method name
 * alone says nothing about its implementation or whether it was replaced. */
import type { Binding, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../../core/graph';
import { importedDefinition } from '../../core/resolve';
import { hasDynamicScope } from '../../optimize/closed-lists';

interface Store {
  readonly fields: Set<string>;
  readonly methods: Set<string>;
  readonly targets: Node[];
}

function shape(declaration: Extract<Node, { type: 'ClassDeclaration' }>): Store | null {
  if (declaration.superClass !== null || declaration.decorators.length > 0) return null;
  const fields = new Set<string>();
  const methods = new Set<string>();
  const written = new Set<string>();
  const targets: Node[] = [];
  for (const member of declaration.body.body) {
    if (!is.PropertyDefinition(member) && !is.MethodDefinition(member)) return null;
    if (member.static || member.computed || member.decorators.length > 0 || !is.Identifier(member.key)) return null;
    const name = member.key.name;
    if (fields.has(name) || methods.has(name)) return null;
    if (is.PropertyDefinition(member)) {
      // A real field gives the receiver an own data property. An erased
      // declaration or an initializer that could leak this gives no proof.
      if (member.declare || !is.Literal(member.value)) return null;
      fields.add(name);
      continue;
    }
    const fn = member.value;
    if (member.kind !== 'method' || !is.FunctionExpression(fn) || fn.generator || fn.async) return null;
    const param = fn.params[0];
    if (fn.params.length !== 1 || !is.Identifier(param) || fn.body?.body.length !== 1) return null;
    const statement = fn.body.body[0]!;
    if (!is.ExpressionStatement(statement)) return null;
    const store = statement.expression;
    if (!is.AssignmentExpression(store) || store.operator !== '='
      || !is.Identifier(store.right) || store.right.name !== param.name) return null;
    const left = store.left;
    if (!is.MemberExpression(left) || !is.ThisExpression(left.object)
      || left.computed || !is.Identifier(left.property)) return null;
    written.add(left.property.name);
    targets.push(left);
    methods.add(name);
  }
  for (const field of written) {
    if (!fields.has(field)) return null;
  }
  return methods.size > 0 ? { fields, methods, targets } : null;
}

/** Reject exposing the receiver, calling a field as a method, modifying the
 * prototype, deleting a field, or using a method as anything but a direct call. */
function safeUses(binding: Binding, store: Store): boolean {
  const module = binding.file;
  if (hasDynamicScope(module)) return false;
  return binding.references.every(reference => {
    if (reference.inTypePosition) return true;
    const member = module.parentOf(reference.node);
    if (reference.isWrite || !is.MemberExpression(member) || member.object !== reference.node
      || member.computed || !is.Identifier(member.property)) return false;
    const parent = module.parentOf(member);
    if (store.methods.has(member.property.name)) {
      return is.CallExpression(parent) && parent.callee === member;
    }
    if (!store.fields.has(member.property.name)) return false;
    return (is.VariableDeclarator(parent) && parent.init === member)
      || is.ReturnStatement(parent) || is.ArrowFunctionExpression(parent)
      || is.JSXExpressionContainer(parent) || is.MemberExpression(parent)
      || is.BinaryExpression(parent) || is.LogicalExpression(parent)
      || (is.CallExpression(parent) && parent.callee !== member);
  });
}

function inspect(graph: SemanticGraph, binding: Binding, variable: Extract<Node, { type: 'VariableDeclarator' }>): Store | null {
  const module = binding.file;
  if (!is.NewExpression(variable.init)) return null;
  const statement = module.parentOf(variable);
  if (!is.VariableDeclaration(statement) || statement.kind !== 'const') return null;
  const owner = module.parentOf(statement);
  if (!is.ExportNamedDeclaration(owner) && !is.Program(owner)) return null;
  const exported = module.exports.some(entry => entry.local === binding);
  if ((is.ExportNamedDeclaration(owner) || exported) && graph.resolved.usedOutside(module, binding)) return null;
  const callee = variable.init.callee;
  if (!is.Identifier(callee) || variable.init.arguments.length !== 0 || graph.resolved.serverOnly(module)) return null;
  const constructor = module.referenceOf(callee)?.binding;
  if (!constructor || constructor.declarations.length !== 1) return null;
  const declaration = module.parentOf(constructor.declarations[0]!);
  if (!is.ClassDeclaration(declaration) || !is.Program(module.parentOf(declaration))) return null;
  if (constructor.references.some(ref => !ref.inTypePosition && ref.node !== callee)) return null;
  const store = shape(declaration);
  if (!store || !safeUses(binding, store)) return null;

  // A second importer can replace a method even when this caller only reads it.
  // A namespace re-export can expose the instance without a local binding.
  // Keep the fallback for forwarding modules, including chains of barrels.
  for (const entry of graph.resolved.modules) {
    if (entry.module.exports.some(exp => exp.resolvedFile === module)) return null;
    for (const imported of entry.module.imports) {
      const local = imported.local;
      if (local && importedDefinition(local) === binding && !safeUses(local, store)) return null;
    }
  }
  return store;
}

const stores = new WeakMap<SemanticGraph, Map<Binding, Store | null>>();

/** The result is program-wide, so incremental builds include it in export facts. */
export function closedStore(graph: SemanticGraph, binding: Binding): Store | null {
  // Incremental builds ask for a fact per binding. Keep the cache limited
  // to actual instance declarations, including unsuccessful proofs.
  const name = binding.declarations[0];
  if (!name || binding.declarations.length !== 1) return null;
  const variable = binding.file.parentOf(name);
  if (!is.VariableDeclarator(variable) || variable.id !== name || !is.NewExpression(variable.init)) return null;
  let known = stores.get(graph);
  if (known === undefined) stores.set(graph, known = new Map());
  if (!known.has(binding)) known.set(binding, inspect(graph, binding, variable));
  return known.get(binding)!;
}

/** A setter of a private receiver can notify its one module binding directly.
 * Its field value can still have aliases. Edits below it use ordinary barriers. */
export function storeTargets(graph: SemanticGraph, bindings: readonly BindingNode[]): Map<Node, BindingNode> {
  const targets = new Map<Node, BindingNode>();
  for (const binding of bindings) {
    const store = closedStore(graph, binding.binding);
    if (store === null) continue;
    for (const target of store.targets) targets.set(target, binding);
  }
  return targets;
}
