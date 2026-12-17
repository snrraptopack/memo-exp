/** Shared native bindings belong to a module or a particular factory invocation. */
import { b, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { isReactive, type BindingNode, type SemanticGraph } from '../../core/graph';
import { variableDeclaration } from '../../core/graph/inputs';
import { importedDefinition, isParameter, namespaceModule, openNamespaces, runnerOf } from '../../core/resolve';
import type { SharedReadPlan } from '../../core/plan/model';
import { storageOwner } from '../../core/plan/storage';
import type { PlainFunctionValues } from '../../core/plan/plain-functions';
import { findAll, type Module } from '../../core/syntax';
import { primitiveConstants } from './primitive-constants';
import { reactivelyRead } from './reactive-reads';

export function planSharedReads(
  graph: SemanticGraph,
  components: ReadonlySet<Node>,
  plain: PlainFunctionValues,
  requestOwned?: ReadonlySet<BindingNode['binding']>,
): ReadonlyMap<BindingNode, SharedReadPlan> {
  const reads = new Map<BindingNode, SharedReadPlan>();
  const namespaceBindings = new Set<BindingNode['binding']>();
  const namespaces = new Set(openNamespaces(graph.resolved));
  const holdsPrimitive = primitiveConstants(graph);

  for (const entry of graph.resolved.modules) {
    for (const binding of entry.module.bindings) {
      const namespace = namespaceModule(binding);
      if (namespace !== null) namespaces.add(namespace);
    }
  }

  for (const namespace of namespaces) {
    for (const name of namespace.exportedNames()) {
      const definition = namespace.resolveExport(name)?.binding;
      if (definition != null) {
        namespaceBindings.add(definition);
      }
    }
  }

  // Read only at modules' top levels, which run once, a binding needs no one to follow it.
  const followed = reactivelyRead(graph, namespaceBindings);

  for (const entry of graph.resolved.modules) {
    // A reader is exported, so its name also avoids every name the module exports, including
    // those `export * from` forwards: a local export would hide the forwarded one.
    const taken = new Set([
      ...entry.module.bindings.map((binding) => binding.name),
      ...entry.module.references.map((reference) => reference.name),
      ...entry.module.exportedNames(),
    ]);
    const dynamicScope = findAll(entry.module.program, 'WithStatement').length > 0
      || findAll(entry.module.program, 'CallExpression').some((call) => is.Identifier(call.callee) && call.callee.name === 'eval');
    const exportedBindings = new Set<BindingNode['binding']>();
    for (const name of entry.module.exportedNames()) {
      const def = entry.module.resolveExport(name)?.binding;
      if (def != null) exportedBindings.add(def);
    }
    for (const binding of graph.bindings.values()) {
      if (binding.binding.file !== entry.module || importedDefinition(binding.binding) !== null) continue;
      const owned = requestOwned?.has(binding.binding) === true;
      // An importer must read the current request's copy even when the browser treats the
      // function as constant, such as when a write reaches its properties through an alias.
      if (!owned && plain.settled(binding)) continue;
      // A primitive nothing replaces cannot change, so nothing needs to follow it.
      if (holdsPrimitive(binding)) continue;
      // A private constant array of primitives read only by index or `.length`, or a private
      // constant function only ever called bare, cannot escape or observably mutate as a binding.
      if (!owned && !dynamicScope && (
        isImmutablePrimitiveArray(binding, entry.module, exportedBindings, namespaceBindings)
        || isCalleeOnlyConstant(binding, entry.module, exportedBindings, namespaceBindings, graph)
      )) continue;
      if (!followed(binding)) continue;
      const owner = storageOwner(binding);
      if (owner !== null && (components.has(owner) || (!is.BlockStatement(owner) && (!is.Function(owner) || !is.BlockStatement(owner.body))))) continue;
      const declarator = variableDeclaration(binding.binding);
      if (declarator?.init !== null && declarator?.init !== undefined && components.has(declarator.init)) continue;
      const parent = entry.module.parentOf(binding.binding.declarations[0]!);
      // A parameter has no declaration of its own, and is state only once a later call
      // changes it: `function make(start) { return { set(v) { start = v; }, get: () => start }; }`.
      const laterParameter = isParameter(binding.binding) && owner !== null
        && binding.writes.some(({ site }) => site.runner !== binding.owner.runner);
      // A function with data on it, edited after it was set up (`run.calls++` in a handler).
      const editedFunction = is.FunctionDeclaration(parent)
        && (owned || binding.writes.some(({ site }) => site.runner !== binding.owner.runner));
      if (declarator === null && !is.Class(parent) && !laterParameter && !editedFunction) continue;
      if (owner !== null && !is.BlockStatement(owner) && !binding.binding.references.some((reference) => runnerOf(entry.module, reference.node) !== owner)) continue;
      // The same for a block in an ordinary function (`if (…) { const t = data[1]; … }`
      // in a handler): read only by the run that declared it, it is plain
      // JavaScript. A component's blocks keep versions; their locals feed markup.
      if (owner !== null && is.BlockStatement(owner)) {
        const runner = runnerOf(entry.module, owner);
        const sameRun = binding.binding.references.every((reference) => runnerOf(entry.module, reference.node) === runner);
        if (runner !== null && !components.has(runner) && sameRun) continue;
      }
      if (declarator !== null) {
        const declaration = entry.module.parentOf(declarator);
        let block = declaration === null ? null : entry.module.parentOf(declaration);
        if (is.ExportNamedDeclaration(block)) block = entry.module.parentOf(block);
        if (owner === null ? !is.Program(block) : block !== (is.BlockStatement(owner) ? owner : owner.body)) continue;
      }
      const base = `_read_${binding.binding.name}`;
      let name = base;
      for (let index = 2; taken.has(name); index++) name = `${base}${index}`;
      taken.add(name);

      let observer: string | undefined;
      if (owner === null && namespaceBindings.has(binding.binding)) {
        const base = `_observe_${binding.binding.name}`;
        observer = base;
        for (let index = 2; taken.has(observer); index++) {
          observer = `${base}${index}`;
        }
        taken.add(observer);
      }

      reads.set(binding, { binding, name, path: entry.path, observer });
    }
  }
  return reads;
}

export function sharedSetup(body: readonly Node[], planned: ReadonlySet<Node>): Statement[] {
  const setup: Statement[] = [];
  for (const node of body) {
    if (!is.ExportNamedDeclaration(node) || !is.VariableDeclaration(node.declaration)
      || !node.declaration.declarations.some((declaration) => planned.has(declaration))) {
      setup.push(node as Statement);
      continue;
    }
    setup.push(node.declaration);
    // Keep native live exports when memo storage is lowered from const to let.
    const names: Extract<Node, { type: 'Identifier' }>[] = [];
    const visit = (pattern: Node): void => {
      if (is.Identifier(pattern)) names.push(pattern);
      else if (is.ObjectPattern(pattern)) {
        for (const property of pattern.properties) visit(is.Property(property) ? property.value : property.argument);
      } else if (is.ArrayPattern(pattern)) {
        for (const element of pattern.elements) if (element !== null) visit(element);
      }
      else if (is.AssignmentPattern(pattern)) visit(pattern.left);
      else if (is.RestElement(pattern)) visit(pattern.argument);
    };
    for (const declaration of node.declaration.declarations) visit(declaration.id);
    setup.push(b.ExportNamedDeclaration({
      declaration: null, source: null, attributes: [], exportKind: 'value',
      specifiers: names.map((name) => b.ExportSpecifier({ local: name, exported: name, exportKind: 'value' })),
    }) as unknown as Statement);
  }
  return setup;
}

/**
 * Unexported `const` array literal of primitive literals whose reference never
 * escapes and is only read by element index (`arr[i]`) or `.length`. No code can
 * observe or perform a mutation on it, so it needs no shared reader or mutation root.
 */
function isImmutablePrimitiveArray(
  node: BindingNode,
  module: Module,
  exportedBindings: ReadonlySet<BindingNode['binding']>,
  namespaceBindings: ReadonlySet<BindingNode['binding']>,
): boolean {
  if ((node.kind !== 'Constant' && node.kind !== 'State') || node.initial === null || node.writes.length > 0) return false;
  if (exportedBindings.has(node.binding) || namespaceBindings.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const { initializer, builders } = node.initial;
  if (initializer === null || !is.ArrayExpression(initializer) || builders.length > 0) return false;
  for (const element of initializer.elements) {
    if (element === null || is.SpreadElement(element)) return false;
    if (is.Literal(element)) {
      if ('regex' in element && element.regex != null) return false;
      continue;
    }
    if (is.UnaryExpression(element) && (element.operator === '-' || element.operator === '+')
      && is.Literal(element.argument) && typeof element.argument.value === 'number') {
      continue;
    }
    return false;
  }
  for (const reference of node.binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    const parent = module.parentOf(reference.node);
    if (!is.MemberExpression(parent) || parent.object !== reference.node) return false;
    if (!parent.computed && !(is.Identifier(parent.property) && parent.property.name === 'length')) return false;
    const gp = module.parentOf(parent);
    if (gp !== null) {
      if (is.AssignmentExpression(gp) && gp.left === parent) return false;
      if (is.UpdateExpression(gp)) return false;
      if (is.UnaryExpression(gp) && gp.operator === 'delete') return false;
      if (is.CallExpression(gp) && gp.callee === parent) return false;
      if (is.NewExpression(gp) && gp.callee === parent) return false;
      if (is.TaggedTemplateExpression(gp) && gp.tag === parent) return false;
      if ((is.ForInStatement(gp) || is.ForOfStatement(gp)) && gp.left === parent) return false;
      if (is.ArrayPattern(gp) || is.ObjectPattern(gp) || is.RestElement(gp) || is.AssignmentPattern(gp)) return false;
    }
  }
  return true;
}

/**
 * Unexported `const` binding initialized by a compiled function/factory without reactive reads
 * or foreign imports, whose every reference is a bare `CallExpression` callee (`fn(...)`). In
 * strict ESM, its value cannot be reassigned and bare calls pass `this === undefined`, so its
 * binding identity never changes (any closure state inside the callee tracks itself independently).
 */
function isCalleeOnlyConstant(
  node: BindingNode,
  module: Module,
  exportedBindings: ReadonlySet<BindingNode['binding']>,
  namespaceBindings: ReadonlySet<BindingNode['binding']>,
  graph: SemanticGraph,
): boolean {
  if ((node.kind !== 'Constant' && node.kind !== 'State' && node.kind !== 'Derived') || node.initial === null || node.writes.length > 0) return false;
  if (exportedBindings.has(node.binding) || namespaceBindings.has(node.binding)) return false;
  if (node.binding.declarations.length !== 1) return false;
  // Conservative: stay general if any module in the program imports uncompiled external packages.
  if (graph.resolved.modules.some((entry) => entry.module.imports.some(
    (imp) => !imp.typeOnly && imp.resolvedFile === null && !imp.specifier.startsWith('@auwla/'),
  ))) return false;
  const declarator = module.parentOf(node.binding.declarations[0]!);
  const declaration = declarator === null ? null : module.parentOf(declarator);
  if (!is.VariableDeclarator(declarator) || !is.Identifier(declarator.id)
    || !is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  if (node.initial.initializer === null || node.initial.builders.length > 0) return false;
  // Initializer may only read non-reactive bindings or unmutated compiled function declarations.
  const staticRead = (target: BindingNode['reads'][number]['target']): boolean => {
    if (!isReactive(target)) return true;
    if (target.binding === null || target.writes.length > 0) return false;
    const decl = target.binding.declarations[0];
    return decl !== undefined && is.FunctionDeclaration(target.binding.file.parentOf(decl));
  };
  if (!node.reads.every((edge) => staticRead(edge.target))) return false;
  let seen = false;
  for (const reference of node.binding.references) {
    if (reference.inTypePosition) continue;
    if (reference.isWrite) return false;
    seen = true;
    let current: Node = reference.node;
    let parent = module.parentOf(current);
    while (is.ParenthesizedExpression(parent)) {
      current = parent;
      parent = module.parentOf(current);
    }
    if (!is.CallExpression(parent) || parent.callee !== current) return false;
  }
  return seen;
}
