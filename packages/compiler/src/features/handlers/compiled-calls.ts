/**
 * Self-reporting calls (`wiki3/plan.md`, step 1).
 *
 * Compiled code reports every edit it makes to a value it did not allocate: a store, a
 * `delete` or a known edit goes through a runtime barrier, and a foreign call it makes is
 * observed where it makes it. That includes edits through a function's own parameters
 * (`reportsThroughParameters`). So the call of such a function needs no snapshot of what it
 * receives: its edits have already been reported to the data's roots, and the caller only
 * has to learn whether one of them reached its own reads (`runtime/src/mutation.ts`,
 * `observeCompiled`).
 *
 * Before, the callee reported nothing done through its parameters, and every caller
 * snapshotted everything the call could reach: the whole state, for an ordinary helper
 * such as `visibleTickets(state)`.
 */
import type { Binding, Node } from 'yuku';
import { walk } from 'yuku';
import { is } from 'yuku/utils';
import type { Module } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import type { MutationPlan } from '../../core/plan/model';
import { containsJsx } from '../../core/plan/template';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { frameworkPackage } from '../../core/resolve/exports';
import { callOnlyReads, effectFree, ownFunctionOf } from '../../optimize/effects';
import { hasDynamicScope } from '../../optimize/closed-lists';
import { methodFact, redefinedNames } from '../../optimize/method-facts';
import { holdsForeignValue } from './foreign-values';
import { importedDefinition } from '../../core/resolve';
import { closedStore } from './store-methods';

type Call = Extract<Node, { type: 'CallExpression' }>;

/**
 * Whether a function's code reports the edits it makes through its parameters: true for
 * every function except one only ever given to the browser as an event listener, whose
 * parameter is the event (`onClick={(event) => …}`, or a name only used that way).
 */
export function reportsThroughParameters(module: Module, fn: Node): boolean {
  if (!is.Function(fn)) return false;
  return !onlyAnEventListener(module, fn);
}

/**
 * Where only the browser or the runtime calls a function, with an event or a node: a JSX event
 * attribute's value (`onClick={fn}`), a host element's ref callback (`ref={(node) => …}`) or the
 * listener given to `addEventListener(type, fn)`.
 */
function isListenerValue(module: Module, node: Node): boolean {
  const parent = module.parentOf(node);
  if (parent === null) return false;

  if (is.CallExpression(parent)) {
    const callee = parent.callee;
    return parent.arguments[1] === node && is.MemberExpression(callee) && !callee.computed
      && is.Identifier(callee.property) && callee.property.name === 'addEventListener';
  }

  if (!is.JSXExpressionContainer(parent)) return false;
  const attribute = module.parentOf(parent);
  if (attribute === null || !is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return false;
  if (/^on[A-Z]/.test(attribute.name.name)) return true;

  // A component's `ref` is an ordinary prop, which can be called with anything.
  const element = module.parentOf(module.parentOf(attribute) as Node);
  return attribute.name.name === 'ref' && element !== null && is.JSXElement(element) && intrinsicTag(element) !== null;
}

export function onlyAnEventListener(module: Module, fn: Node): boolean {
  if (isListenerValue(module, fn)) return true;

  // `const handle = (event) => …` or `function handle(event) { … }`, used only as a listener.
  const name = declaredName(module, fn);
  if (name === null) return false;

  const binding = module.bindings.find((candidate) => candidate.declarations[0] === name);
  if (binding === undefined) return false;

  const uses = binding.references.filter((reference) => !reference.inTypePosition);
  return uses.length > 0 && uses.every((reference) => !reference.isWrite && isListenerValue(module, reference.node));
}

/** The name `fn` is declared under: `function name() {}` or `const name = () => …`. */
function declaredName(module: Module, fn: Node): Node | null {
  if (is.FunctionDeclaration(fn)) return fn.id;

  const declarator = module.parentOf(fn);
  if (declarator === null || !is.VariableDeclarator(declarator) || declarator.init !== fn || !is.Identifier(declarator.id)) {
    return null;
  }
  return declarator.id;
}

/**
 * The callee is a program function the compiler compiled for the browser, so it reports
 * its own edits. Excluded, and observed as before:
 *
 * - `async` functions and generators, whose edits continue after the call returns, where
 *   another task's edits would be blamed on it;
 * - components and functions returning JSX, whose calls the compiler rewrites;
 * - functions reading `arguments` (it aliases the parameters without naming them) or
 *   calling `eval`;
 * - server-only modules, which are compiled as plain code and report nothing.
 */
export function compiledCallee(graph: SemanticGraph, module: Module, call: Call): boolean {
  const callee = call.callee;
  if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object) && is.Identifier(callee.property)) {
    const receiver = module.referenceOf(callee.object)?.binding;
    if (!receiver) return false;
    const target = importedDefinition(receiver) ?? receiver;
    const store = closedStore(graph, target);
    if (store !== null && store.methods.has(callee.property.name)) return true;
    return compiledClassMethod(graph, target, callee.property.name);
  }
  const own = ownFunctionOf(module, call);
  if (own === null) return false;

  const fn = own.fn;
  if (!is.Function(fn) || fn.async || fn.generator) return false;
  if (graph.resolved.serverOnly(own.module)) return false;
  if (containsJsx(fn)) return false;

  return !readsArgumentsOrEval(own.module, fn);
}

type ClassDecl = Extract<Node, { type: 'ClassDeclaration' }>;
type MethodDef = Extract<Node, { type: 'MethodDefinition' }>;

/**
 * Whether `binding.methodName(...)` provably invokes a compiled method of a program-owned
 * class instance whose edits all pass through compiled barriers (`receivers.ts` for `this.*`
 * stores/deletes, `aliasBindings` for parameters/locals, and no uninstrumented mutating calls
 * directly on `this` or `this.*`).
 */
function compiledClassMethod(graph: SemanticGraph, binding: Binding, methodName: string): boolean {
  const resolved = resolveClassInstance(graph, binding);
  if (resolved === null) return false;
  return methodReportsEdits(graph, resolved.classModule, resolved.declaration, methodName, new Set());
}

/** Resolve a non-reassigned `const x = new LocalClass(...)` whose methods cannot be overwritten. */
function resolveClassInstance(
  graph: SemanticGraph,
  binding: Binding,
): { readonly classModule: Module; readonly declaration: ClassDecl } | null {
  if (binding.declarations.length !== 1 || holdsForeignValue(binding)) return null;
  const instanceModule = binding.file;
  if (hasDynamicScope(instanceModule)) return null;
  const name = binding.declarations[0]!;
  const declarator = instanceModule.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) return null;
  const declarationStmt = instanceModule.parentOf(declarator);
  if (!is.VariableDeclaration(declarationStmt) || declarationStmt.kind !== 'const') return null;
  const init = unwrap(declarator.init);
  if (!is.NewExpression(init) || !is.Identifier(init.callee)) return null;

  const classLocal = instanceModule.referenceOf(init.callee)?.binding;
  if (classLocal === undefined || classLocal === null) return null;
  const classBinding = importedDefinition(classLocal) ?? classLocal;
  if (classBinding.declarations.length !== 1 || classBinding.references.some((ref) => ref.isWrite)) return null;
  const classModule = classBinding.file;
  if (graph.resolved.serverOnly(classModule) || hasDynamicScope(classModule)) return null;
  const classNode = classModule.parentOf(classBinding.declarations[0]!);
  if (!is.ClassDeclaration(classNode) || classNode.superClass !== null || classNode.decorators.length > 0) return null;

  // Reject exported instances reachable from uncompiled outside code or barrel re-exports.
  const exported = instanceModule.exports.some((entry) => entry.local === binding);
  if (exported && graph.resolved.usedOutside(instanceModule, binding)) return null;
  for (const entry of graph.resolved.modules) {
    if (entry.module.exports.some((exp) => exp.resolvedFile === instanceModule)) return null;
  }

  // Reject exported class (outside code or importers could mutate `Class.prototype`) or any
  // reference to the class other than `new Class(...)` in its own module.
  if (classModule.exports.some((entry) => entry.local === classBinding)) return null;
  for (const ref of classBinding.references) {
    if (ref.inTypePosition) continue;
    const parent = classModule.parentOf(ref.node);
    if (is.NewExpression(parent) && parent.callee === ref.node) continue;
    return null;
  }

  // Reject constructors that return an arbitrary replacement object instead of `this`.
  for (const member of classNode.body.body) {
    if (!is.MethodDefinition(member) || member.kind !== 'constructor') continue;
    let returnsReplacement = false;
    walk(member.value, {
      enter(node, ctx) {
        if (node !== member.value && is.Function(node)) {
          ctx.skip();
          return;
        }
        if (is.ReturnStatement(node) && node.argument !== null) {
          returnsReplacement = true;
          ctx.stop();
        }
      },
    });
    if (returnsReplacement) return null;
  }

  const safeInstanceUses = (refBinding: Binding): boolean => {
    const file = refBinding.file;
    if (hasDynamicScope(file)) return false;
    for (const ref of refBinding.references) {
      if (ref.inTypePosition) continue;
      if (ref.isWrite) return false;
      const parent = file.parentOf(ref.node);
      if (parent !== null && (is.ExportSpecifier(parent) || is.ImportSpecifier(parent))) continue;
      if (!is.MemberExpression(parent) || parent.object !== ref.node || parent.computed || !is.Identifier(parent.property)) {
        return false;
      }
      const outer = file.parentOf(parent);
      if (outer !== null && (
        (is.AssignmentExpression(outer) && outer.left === parent)
        || (is.UpdateExpression(outer) && outer.argument === parent)
        || (is.UnaryExpression(outer) && outer.operator === 'delete' && outer.argument === parent)
        || (is.CallExpression(outer) && outer.callee === parent && findOwnMethod(classNode, parent.property.name) === null)
      )) {
        return false;
      }
    }
    return true;
  };

  // Every use of the instance across all modules must be a non-written member read
  // (`store.page(...)`, `store.pages[k]`, `store.all`), never calling a non-method field
  // as a function or running under dynamic scope.
  if (!safeInstanceUses(binding)) return null;
  for (const entry of graph.resolved.modules) {
    for (const imported of entry.module.imports) {
      const local = imported.local;
      if (local !== null && importedDefinition(local) === binding && !safeInstanceUses(local)) {
        return null;
      }
    }
  }

  return { classModule, declaration: classNode };
}

function findOwnMethod(declaration: ClassDecl, methodName: string): MethodDef | null {
  let found: MethodDef | null = null;
  for (const member of declaration.body.body) {
    if (!is.MethodDefinition(member) && !is.PropertyDefinition(member)) continue;
    if (member.static || member.computed || member.decorators.length > 0 || !is.Identifier(member.key)) continue;
    if (member.key.name !== methodName) continue;
    if (is.PropertyDefinition(member)) return null;
    if (member.kind === 'method') found = member;
    else return null;
  }
  return found;
}

/** Check that a constructor does not shadow `methodName` with an own property assignment. */
function constructorShadowsMethod(declaration: ClassDecl, methodName: string): boolean {
  for (const member of declaration.body.body) {
    if (!is.MethodDefinition(member) || member.kind !== 'constructor') continue;
    let shadowed = false;
    walk(member.value, {
      enter(node, ctx) {
        if (node !== member.value && is.Function(node) && !is.ArrowFunctionExpression(node)) {
          ctx.skip();
          return;
        }
        if (is.AssignmentExpression(node) && is.MemberExpression(node.left) && is.ThisExpression(node.left.object)) {
          if (node.left.computed || (is.Identifier(node.left.property) && node.left.property.name === methodName)) {
            shadowed = true;
            ctx.stop();
          }
        }
      },
    });
    if (shadowed) return true;
  }
  return false;
}

/** Whether `node` contains a `this` expression bound to the enclosing method (skipping non-arrow nested functions). */
function mentionsOwnThis(root: Node): boolean {
  let found = false;
  walk(root, {
    enter(node, ctx) {
      if (is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
        return;
      }
      if (is.ThisExpression(node)) {
        found = true;
        ctx.stop();
      }
    },
  });
  return found;
}

/** Whether `node` is a member chain starting from `this` (`this.pages`, `this.a.b`). */
function isThisChain(node: Node): boolean {
  let current = unwrap(node);
  while (is.MemberExpression(current)) current = unwrap(current.object);
  return is.ThisExpression(current);
}

function findOwnAccessor(declaration: ClassDecl, name: string, kind: 'get' | 'set'): MethodDef | null {
  for (const member of declaration.body.body) {
    if (!is.MethodDefinition(member)) continue;
    if (member.static || member.computed || member.decorators.length > 0 || !is.Identifier(member.key)) continue;
    if (member.key.name === name && member.kind === kind) return member;
  }
  return null;
}

function methodReportsEdits(
  graph: SemanticGraph,
  module: Module,
  declaration: ClassDecl,
  methodName: string,
  visiting: Set<string>,
  kind: 'method' | 'get' = 'method',
): boolean {
  const visitKey = `${kind}:${methodName}`;
  if (visiting.has(visitKey)) return true;
  const method = kind === 'method' ? findOwnMethod(declaration, methodName) : findOwnAccessor(declaration, methodName, 'get');
  if (method === null || (kind === 'method' && constructorShadowsMethod(declaration, methodName))) return false;
  const fn = method.value;
  if (!is.FunctionExpression(fn) || fn.async || fn.generator || containsJsx(fn) || readsArgumentsOrEval(module, fn)) {
    return false;
  }

  visiting.add(visitKey);
  const redefined = redefinedNames(module);
  let ok = true;

  walk(fn.body!, {
    enter(node, ctx) {
      if (is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
        return;
      }
      // If the method reads `this.prop` (with a getter) or writes `this.prop` (with a setter), verify it.
      if (is.MemberExpression(node) && is.ThisExpression(unwrap(node.object)) && !node.computed && is.Identifier(node.property)) {
        const parent = module.parentOf(node);
        const isWrite = parent !== null && (
          (is.AssignmentExpression(parent) && parent.left === node)
          || (is.UpdateExpression(parent) && parent.argument === node)
        );
        if (isWrite && findOwnAccessor(declaration, node.property.name, 'set') !== null) {
          ok = false;
          ctx.stop();
          return;
        }
        const getter = findOwnAccessor(declaration, node.property.name, 'get');
        if (getter !== null && !methodReportsEdits(graph, module, declaration, node.property.name, visiting, 'get')) {
          ok = false;
          ctx.stop();
          return;
        }
      }
      if (!is.CallExpression(node) && !is.NewExpression(node)) return;
      if (!mentionsOwnThis(node)) return;

      if (is.NewExpression(node)) {
        ok = false;
        ctx.stop();
        return;
      }

      const callee = unwrap(node.callee);
      // 1. Direct method call on `this` (`this.page(day)`, `this.keep(pages)`).
      if (is.MemberExpression(callee) && is.ThisExpression(unwrap(callee.object))
        && !callee.computed && is.Identifier(callee.property)) {
        const subName = callee.property.name;
        const argsSafe = node.arguments.every((arg) => !mentionsOwnThis(arg));
        if (argsSafe && methodReportsEdits(graph, module, declaration, subName, visiting)) {
          return;
        }
        ok = false;
        ctx.stop();
        return;
      }

      // 2. Read/copy method call on a `this.*` chain (`this.items.filter(...)`, `this.items.slice()`).
      if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.property)
        && isThisChain(callee.object) && !is.ThisExpression(unwrap(callee.object))) {
        const name = callee.property.name;
        const fact = methodFact(name);
        if (fact !== undefined && (fact.kind === 'read' || fact.kind === 'copy') && !redefined.has(name)) {
          const argsSafe = node.arguments.every((arg) => {
            if (is.Function(arg)) return !mentionsOwnThis(arg) || (reportsItsEdits(module, arg) && effectFree(module, arg, { nameWrites: true, hostCalls: true }));
            return !mentionsOwnThis(arg);
          });
          if (argsSafe) return;
        }
      }

      // 3. Pure host read (`Object.values(this.pages)`, `Object.keys(this.pages)`, `Array.isArray(this.items)`).
      if (callOnlyReads(module, node)) return;

      // 4. Framework call (`storage.set(...)`) or compiled own function (reports edits through its parameters).
      if (is.Identifier(callee)) {
        const binding = module.referenceOf(callee)?.binding;
        if (binding !== undefined && binding !== null && frameworkPackage(binding) !== null) return;
      }
      if (is.MemberExpression(callee) && is.Identifier(unwrap(callee.object))) {
        const binding = module.referenceOf(unwrap(callee.object))?.binding;
        if (binding !== undefined && binding !== null && frameworkPackage(binding) !== null) return;
      }
      const own = ownFunctionOf(module, node);
      if (own !== null && is.Function(own.fn) && !own.fn.async && !own.fn.generator
        && !graph.resolved.serverOnly(own.module) && !containsJsx(own.fn) && !readsArgumentsOrEval(own.module, own.fn)) {
        return;
      }

      ok = false;
      ctx.stop();
    },
  });

  return ok;
}

function readsArgumentsOrEval(module: Module, fn: Node): boolean {
  let found = false;
  walk(fn, {
    enter: (node, ctx) => {
      // A nested non-arrow function has its own `arguments`.
      if (node !== fn && is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
        return;
      }
      const global = (id: Node) => is.Identifier(id) && module.referenceOf(id)?.binding === null;
      const readsArguments = is.Identifier(node) && node.name === 'arguments' && global(node);
      const callsEval = is.CallExpression(node) && is.Identifier(node.callee) && node.callee.name === 'eval' && global(node.callee);
      if (readsArguments || callsEval || is.WithStatement(node)) {
        found = true;
        ctx.stop();
      }
    },
  });
  return found;
}

/**
 * An inline callback that reports every edit it makes while the call runs: synchronous, with
 * reported parameters and no `arguments` or `eval`. A known method given only such callbacks
 * needs no observation of its own (`optimize/methods.ts`). The caller must check that the
 * module is compiled for the browser: server-only code reports nothing.
 */
export function reportsItsEdits(module: Module, fn: Node): boolean {
  if (!is.Function(fn) || fn.async || fn.generator) return false;
  return reportsThroughParameters(module, fn) && !readsArgumentsOrEval(module, fn);
}

/**
 * Mark the plans whose call is self-reporting. A call given a value foreign code made stays a
 * general observation: its state may sit in a closure only a hidden read notifies
 * (`foreign-values.ts`). What foreign code changes in data it can touch, during a self-reporting
 * call or anywhere else, the runtime finds at the next boundary (`runtime`, `checkTouchable`).
 */
export function markCompiledCalls(plans: readonly MutationPlan[], graph: SemanticGraph): readonly MutationPlan[] {
  let changed = false;
  const marked = plans.map((plan) => {
    if (plan.kind !== 'call' || plan.chained === true || plan.method !== undefined || plan.compiled === true) return plan;
    if (!is.CallExpression(plan.operation)) return plan;
    if (plan.targets.some((target) => holdsForeignValue(target.binding.binding))) return plan;

    const module = plan.targets[0]?.binding.binding.file;
    if (module === undefined || !compiledCallee(graph, module, plan.operation)) return plan;

    changed = true;
    return { ...plan, compiled: true };
  });
  return changed ? marked : plans;
}
