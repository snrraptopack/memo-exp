/**
 * Module bindings a server render owns (`wiki/compiler/server.md`, "Request isolation";
 * `wiki/decisions.md`, 2026-11-14).
 *
 * A server renders every user's page with the same module instances. A module binding that code
 * a render can reach writes would carry one user's writes into the next user's page, so in a server
 * build each render gets its own copy (`request-dom.ts`). This file decides which bindings those
 * are. A binding qualifies when it is declared at a module's top level, outside server-only code,
 * and some function in the program writes it:
 *
 * - by assignment, update, a member write or `delete` (`visits++`, `user.name = 'x'`);
 * - by a method listed as an edit (`items.push(x)`, `optimize/method-facts.ts`), or a `Map`/`Set`
 *   edit (`cache.set(k, v)`);
 * - by passing it to a function declared in the program (`addTo(cart)`), which may edit it;
 * - by calling a method the program declares that uses `this`, or any method of what a program
 *   function made (`holdsProgramMethods`), or a built-in method whose callback may get the
 *   receiver (`callbackGetsReceiver`);
 * - through an import, a namespace (`session.cart.push(x)`), or a local alias
 *   (`const list = cart.items; list.push(x)`), whose initializer and later assignments are followed.
 *
 * Package imports stay with the package. A function read only to call it stays shared, but an
 * edit that reaches the function itself through an alias can make it request-owned.
 *
 * Bindings nothing writes stay shared, as the decision says: a client from `createClient()` that
 * a page only calls (`db.query(…)`) is not recreated for every request. A write only at a
 * module's top level runs once, when the module loads, so every request would start from the
 * same value anyway. Writes made by server-only code do not count: that code keeps plain
 * JavaScript semantics, one copy per process.
 */
import type { Export, Node } from 'yuku';
import { is } from 'yuku/utils';
import type { SemanticGraph } from '../../core/graph';
import type { InputQueries } from '../../core/graph/inputs';
import { importedDefinition, namespaceModule, type Binding, type Reference, type WriteSite } from '../../core/resolve';
import { anonymousDefault, importedAnonymousDefault } from '../../core/resolve/exports';
import { functionIn } from '../../core/resolve/functions';
import { findAll, memberKey, type Module } from '../../core/syntax';
import { methodFact, redefinedNames } from '../../optimize/method-facts';
import { mayFlowIntoValue, type CodeQueries } from './classify';

/** `Map` and `Set` edits, which `method-facts.ts` does not list (its `get`/`has` are reads). */
const COLLECTION_EDITS = new Set(['set', 'add', 'delete', 'clear']);
const CALLBACK_THIS_ARG = new Set([
  'every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach', 'map', 'some',
]);

/** What ownership asks of the program: `mayFlowIntoValue`'s questions, and what a value reads. */
export type OwnershipQueries = CodeQueries & Pick<InputQueries, 'inputsOf'>;

/** What a server render owns, across the program. */
export interface RequestOwned {
  /** Module bindings, each declared at its module's top level. */
  readonly bindings: ReadonlySet<Binding>;
  /**
   * Modules whose default has no binding of its own (`export default { … }`, `export default class
   * { … }`). Only an importer reaches it; the module captures it under a name the record can hold
   * (`link/captured-plan.ts`).
   */
  readonly defaults: ReadonlySet<Module>;
}

/** Every module binding, and every anonymous default, a server render owns. */
export function planRequestOwned(graph: SemanticGraph, code: OwnershipQueries): RequestOwned {
  const owned = new Set<Binding>();
  const defaults = new Set<Module>();
  const aliases: Binding[] = [];
  const seen = new Set<Binding>();

  const own = (binding: Binding, through?: Reference | 'namespace'): void => {
    const node = graph.bindings.get(binding);
    if (node === undefined || node.owner.runner !== null) {
      return;
    }
    if (graph.resolved.serverOnly(binding.file)) {
      return;
    }
    if (isImport(binding)) {
      // `import store from './store'` with `export default { items: [] }`: the program's value, with
      // no binding of its own to own.
      const exported = importedAnonymousDefault(binding);
      if (exported !== null) ownDefault(exported);
      // A package's export (`import { $fetch } from '@auwla/data'`) is the package's state, outside
      // the program: a render has no copy of it to make.
      return;
    }
    // `let rows = build(3); rows.push(x)` reaches `build` without editing it. If an alias receives
    // the function itself, its properties can be edited even without a direct write to `build`.
    if (isUnchangingFunction(graph, binding) && (through === undefined
      || (through !== 'namespace' && !canKeepFunction(through)))) {
      return;
    }
    owned.add(binding);
  };

  // An owned default's value is edited as an alias's is, so what it was made from is followed:
  // `export default { list: shared.items }` hands `shared.items` to whoever edits the default.
  const ownDefault = (exported: Export): void => {
    const module = exported.file;
    if (defaults.has(module) || graph.resolved.serverOnly(module)) {
      return;
    }
    defaults.add(module);
    const value = (exported.node as Extract<Node, { type: 'ExportDefaultDeclaration' }>).declaration;
    for (const read of code.inputsOf(module, value).reads) {
      const target = read.binding ?? read.reference.binding;
      if (target != null && mayFlowIntoValue(read.reference, code)) follow(target, read.reference);
    }
  };

  for (const node of graph.bindings.values()) {
    const writers = node.writes.filter(({ site }) => {
      return site.runner !== null && !graph.resolved.serverOnly(site.binding.file) && counts(site);
    });
    if (writers.length === 0) {
      continue;
    }

    const binding = node.binding;
    const namespace = namespaceModule(binding);
    if (namespace !== null) {
      // `session.cart.push(x)` writes the module's `cart`.
      for (const { site } of writers) {
        const name = site.path[0];
        if (typeof name !== 'string') continue;
        const definition = namespace.resolveExport(name)?.binding;
        if (definition != null) {
          follow(definition, 'namespace');
          continue;
        }
        // `store.default.items.push(x)`, with a default that has no binding.
        const exported = anonymousDefault(namespace, name);
        if (exported !== null) ownDefault(exported);
      }
      continue;
    }

    const definition = importedDefinition(binding) ?? binding;
    own(definition);

    // An edit through a local alias edits the value it was given. A reassignment of the alias
    // only changes the alias.
    if (writers.some(({ site }) => site.kind !== 'assign' && site.kind !== 'update')) {
      aliases.push(definition);
    }
  }

  function follow(target: Binding, through: Reference | 'namespace'): void {
    const definition = importedDefinition(target) ?? target;
    own(definition, through);
    aliases.push(definition);
  }

  // Follow each edited binding to the bindings its values came from: its initializer, and every
  // value assigned to it later. `selected = shared.tags; selected.push(x)` edits `shared`; until
  // 2026-12-04 only the initializer was followed.
  for (let index = 0; index < aliases.length; index++) {
    const alias = aliases[index]!;
    if (seen.has(alias)) continue;
    seen.add(alias);

    const node = graph.bindings.get(alias);
    const declaration = alias.declarations[0];
    const codeDeclaration = declaration === undefined ? null : alias.file.parentOf(declaration);
    if (is.ClassDeclaration(codeDeclaration)) {
      // The class's static setup can give it an alias, just like a variable initializer.
      for (const read of code.inputsOf(alias.file, codeDeclaration).reads) {
        const target = read.binding ?? read.reference.binding;
        if (target != null && mayFlowIntoValue(read.reference, code)) follow(target, read.reference);
      }
    }
    for (const edge of node?.reads ?? []) {
      const target = edge.target.binding;
      if (target == null || edge.reference === null) continue;
      if (mayFlowIntoValue(edge.reference, code)) follow(target, edge.reference);
    }
    for (const { site } of node?.writes ?? []) {
      const value = assignedValue(site);
      if (value === null) continue;
      // What evaluating the value reads, through the helpers it calls, as for an initializer.
      for (const read of code.inputsOf(site.binding.file, value).reads) {
        const target = read.binding ?? read.reference.binding;
        if (target != null && mayFlowIntoValue(read.reference, code)) follow(target, read.reference);
      }
    }
  }

  return { bindings: owned, defaults };
}

/** A call can read a function without putting that function in the value being edited. */
function canKeepFunction(reference: Reference): boolean {
  const file = reference.file;
  let value: Node = reference.node;
  for (const parent of file.ancestors(value)) {
    if (parent === reference.node) continue;
    if (is.CallExpression(parent) || is.NewExpression(parent)) {
      if (parent.callee === value) return false;
      if (is.CallExpression(parent) && is.MemberExpression(parent.callee)) {
        const method = memberKey(parent.callee);
        const fact = method === null || redefinedNames(file).has(method) ? undefined : methodFact(method);
        return fact === undefined || fact.callback < 0 || parent.arguments[fact.callback] !== value;
      }
      return true;
    }
    if (is.TaggedTemplateExpression(parent)) return parent.tag !== value;
    if (!is.ParenthesizedExpression(parent) && !is.TSNonNullExpression(parent)
      && !is.TSAsExpression(parent) && !is.TSSatisfiesExpression(parent)
      && !is.ChainExpression(parent) && !is.LogicalExpression(parent)
      && !is.ConditionalExpression(parent) && !is.SequenceExpression(parent)) {
      return true;
    }
    value = parent;
  }
  return true;
}

/**
 * The value a write gives its binding: `shared.tags` in `selected = shared.tags`, in
 * `selected ??= shared.tags` and `[selected] = [shared.tags]`, and `shared.lists` in
 * `for (selected of shared.lists)`. An update or a member write gives none.
 */
function assignedValue(site: WriteSite): Node | null {
  if (site.kind !== 'assign' || site.path.length > 0) return null;
  const write = site.node;
  return is.AssignmentExpression(write) || is.ForOfStatement(write) || is.ForInStatement(write) ? write.right : null;
}

/** Whether the site writes in the sense the decision means: see the file comment. */
function counts(site: WriteSite): boolean {
  switch (site.kind) {
    case 'assign':
    case 'update':
    case 'member':
    case 'delete':
      return true;
    case 'call': {
      const method = site.method;
      if (typeof method === 'string' && (methodFact(method)?.kind === 'edit' || COLLECTION_EDITS.has(method))) {
        return true;
      }
      return callbackGetsReceiver(site) || holdsProgramMethods(site.binding, site.path, site.method ?? null, new Set());
    }
    case 'argument':
      return calleeDeclaredInProgram(site) || callbackUsesThisArgument(site);
  }
}

/**
 * Whether calling `method` on the object reached from `binding` through `path` may run the
 * program's code with that object, which may edit it or hand `this.items` to code that does:
 * `store.insert(x)` may edit `store`, as `addTo(cart)` may edit `cart`.
 *
 * - An object literal's or a class's own method does when it uses `this` (or `super`), which is
 *   how it gets the object; `{ query(sql) { return sql.length; } }` gets nothing. A method the
 *   literal or class does not define (inherited, computed, held in a field) may.
 * - What a function of the program made (`makeStore()`) may: its methods can edit the state it
 *   closed over, which every render would share.
 * - A package's object (`db.query(x)`, from `createClient()`) and a host's
 *   (`new Intl.NumberFormat()`) are not followed, for the reason `calleeDeclaredInProgram` gives.
 *
 * Until 2026-12-04 only listed edits counted, so a store's own methods carried one request's
 * writes into the next.
 */
function holdsProgramMethods(binding: Binding, path: readonly (string | null)[], method: string | null, seen: Set<Binding>): boolean {
  const definition = importedDefinition(binding) ?? binding;
  if (seen.has(definition)) return false;
  seen.add(definition);

  const namespace = namespaceModule(definition);
  if (namespace !== null) {
    const [name, ...rest] = path;
    if (typeof name !== 'string') return false;
    const member = namespace.resolveExport(name)?.binding;
    if (member != null) return holdsProgramMethods(member, rest, method, seen);
    const exported = anonymousDefault(namespace, name);
    return exported !== null && defaultHoldsProgramMethods(exported, rest, method, seen);
  }

  // `import Store from './store'` naming `export default class { … }`: the default is the value.
  const anonymous = importedAnonymousDefault(definition);
  if (anonymous !== null) {
    return defaultHoldsProgramMethods(anonymous, path, method, seen);
  }

  const file = definition.file;
  const name = definition.declarations[0];
  const declaration = name === undefined ? null : file.parentOf(name);
  // `class Store { static insert() {} }`: a static method gets the class as `this`.
  if (is.ClassDeclaration(declaration)) return path.length === 0 && classMethodUsesThis(file, declaration, method, true);
  if (!is.VariableDeclarator(declaration) || declaration.id !== name || declaration.init === null) return false;
  return valueHoldsProgramMethods(file, unwrapped(declaration.init), path, method, seen);
}

function defaultHoldsProgramMethods(
  exported: Export, path: readonly (string | null)[], method: string | null, seen: Set<Binding>,
): boolean {
  const value = unwrapped((exported.node as Extract<Node, { type: 'ExportDefaultDeclaration' }>).declaration);
  if (is.ClassDeclaration(value)) return path.length === 0 && classMethodUsesThis(exported.file, value, method, true);
  return valueHoldsProgramMethods(exported.file, value, path, method, seen);
}

function valueHoldsProgramMethods(
  file: Binding['file'], value: Node, path: readonly (string | null)[], method: string | null, seen: Set<Binding>,
): boolean {
  if (is.ObjectExpression(value)) {
    if (path.length === 0) return literalMethodUsesThis(file, value, method);
    // `services.db.query()`: what the property holds decides. A computed step may reach any of them.
    const [key, ...rest] = path;
    return value.properties.some((property) => {
      if (!is.Property(property)) return true;
      if (key !== null && !property.computed && propertyName(property.key) !== key) return false;
      return valueHoldsProgramMethods(file, unwrapped(property.value), rest, method, seen);
    });
  }
  if (path.length > 0) return false;
  if (is.ClassExpression(value)) return classMethodUsesThis(file, value, method, true);
  if (is.NewExpression(value) && is.Identifier(value.callee) && declaredInProgram(file, value.callee)) {
    const made = classOf(file, value.callee);
    return made === null || classMethodUsesThis(made.file, made.node, method, false);
  }
  if (is.CallExpression(value)) return is.Identifier(value.callee) && declaredInProgram(file, value.callee);
  if (is.Identifier(value)) {
    const binding = file.referenceOf(value)?.binding;
    return binding != null && holdsProgramMethods(binding, path, method, seen);
  }
  return false;
}

/** Whether the literal's own `method` gets the object: it uses `this`, or is not a method of its own. */
function literalMethodUsesThis(file: Binding['file'], literal: Extract<Node, { type: 'ObjectExpression' }>, method: string | null): boolean {
  if (method === null) return true;
  let found: Node | null = null;
  for (const property of literal.properties) {
    if (!is.Property(property) || property.computed) return true;
    if (propertyName(property.key) === method) found = property.value;
  }
  return found === null || functionUsesThis(file, unwrapped(found));
}

/** The same for a class's own method, static or not; a field holding a function counts by its value. */
function classMethodUsesThis(file: Binding['file'], node: Node, method: string | null, statics: boolean): boolean {
  if (method === null || (!is.ClassDeclaration(node) && !is.ClassExpression(node))) return true;
  // An inherited method may be anyone's.
  if (node.superClass !== null) return true;
  for (const member of node.body.body) {
    if (!is.MethodDefinition(member) && !is.PropertyDefinition(member)) continue;
    if (member.static !== statics || member.computed || propertyName(member.key) !== method) continue;
    if (member.value === null) return true;
    const value = unwrapped(member.value);
    // `insert = (v) => this.items.push(v)`: a field's arrow has the instance as `this`.
    if (is.PropertyDefinition(member) && is.ArrowFunctionExpression(value)) {
      return findAll(value, ['ThisExpression', 'Super']).some((node) => receiverOwner(file, node) === member);
    }
    return functionUsesThis(file, value);
  }
  return true;
}

/** The class `callee` names, when the program declares one; `null` for a function or anything else. */
function classOf(file: Binding['file'], callee: Node): { file: Binding['file']; node: Node } | null {
  const binding = file.referenceOf(callee)?.binding;
  if (binding == null) return null;
  const definition = importedDefinition(binding) ?? binding;
  const name = definition.declarations[0];
  const declaration = name === undefined ? null : definition.file.parentOf(name);
  if (is.ClassDeclaration(declaration)) return { file: definition.file, node: declaration };
  if (is.VariableDeclarator(declaration) && declaration.init !== null && is.ClassExpression(unwrapped(declaration.init))) {
    return { file: definition.file, node: unwrapped(declaration.init) };
  }
  return null;
}

/**
 * Whether `fn` gets the object it is called on: a function (not an arrow, whose `this` is the
 * module's) whose body uses `this` or `super`, its arrows included. A value that is not a function
 * literal may be any function.
 */
function functionUsesThis(file: Binding['file'], fn: Node): boolean {
  if (is.ArrowFunctionExpression(fn)) return false;
  if (!is.FunctionExpression(fn) && !is.FunctionDeclaration(fn)) return true;
  return findAll(fn, ['ThisExpression', 'Super']).some((node) => receiverOwner(file, node) === fn);
}

/** The function or class field whose `this` `node` is: the nearest that is not an arrow. */
function receiverOwner(file: Binding['file'], node: Node): Node | null {
  for (const ancestor of file.ancestors(node)) {
    if (ancestor === node) continue;
    if (is.FunctionExpression(ancestor) || is.FunctionDeclaration(ancestor)
      || is.PropertyDefinition(ancestor) || is.StaticBlock(ancestor)) {
      return ancestor;
    }
  }
  return null;
}

/** A key written as a name, a string or a number. */
function propertyName(key: Node): string | null {
  if (is.Identifier(key)) return key.name;
  if (is.Literal(key) && (typeof key.value === 'string' || typeof key.value === 'number')) return String(key.value);
  return null;
}

/**
 * Whether a built-in method hands its receiver to the program's callback: `forEach`, `map`, `some`
 * and the rest call it with the array (or `Map`, `Set`) after the item and index, and `reduce`
 * after the total too. So `items.forEach((item, i, all) => { kept = all; })` gives `items` to code
 * that keeps it. A callback that is not a function literal may take any argument.
 */
function callbackGetsReceiver(site: WriteSite): boolean {
  const fact = typeof site.method === 'string' ? methodFact(site.method) : undefined;
  const call = site.node;
  if (fact === undefined || fact.callback < 0 || site.method === 'toSorted' || !is.CallExpression(call)) return false;
  const argument = call.arguments[fact.callback];
  if (argument === undefined) return false;
  const resolved = functionIn(site.binding.file, unwrapped(argument));
  if (resolved === null) return true;
  const callback = resolved.fn;
  const position = site.method === 'reduce' || site.method === 'reduceRight' ? 3 : 2;
  if (callback.params.length > position || callback.params.some((param) => is.RestElement(param))) return true;
  // `function () { return arguments[2]; }` reads what it was given without naming it.
  return !is.ArrowFunctionExpression(callback)
    && findAll(callback, 'Identifier').some((name) => name.name === 'arguments');
}

/** A built-in can hand the second argument to its callback as `this`. */
function callbackUsesThisArgument(site: WriteSite): boolean {
  const call = site.node;
  if (!is.CallExpression(call)) return false;
  const callee = unwrapped(call.callee);
  if (!is.MemberExpression(callee)) return false;
  const method = memberKey(callee);
  if (method === null || !CALLBACK_THIS_ARG.has(method)) return false;
  const [callback, receiver] = call.arguments;
  if (callback === undefined || receiver === undefined) return false;
  const { node, file } = site.reference;
  if (node.start < receiver.start || node.end > receiver.end) return false;
  const resolved = functionIn(file, unwrapped(callback));
  return resolved === null || functionUsesThis(resolved.file, resolved.fn);
}

/** `node` past `(…)`, `!`, `as T` and `satisfies T`. */
function unwrapped(node: Node): Node {
  let current = node;
  while (is.ParenthesizedExpression(current) || is.TSNonNullExpression(current)
    || is.TSAsExpression(current) || is.TSSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

/**
 * `addTo(cart)` with `addTo` declared in a module of the program may edit `cart`. A global
 * (`JSON.stringify(cart)`), a package's export or a method (`db.query(cart)`) is not followed:
 * what it does is unknown, and treating every such call as a write would recreate shared clients
 * and caches for every request.
 */
function calleeDeclaredInProgram(site: WriteSite): boolean {
  const node = site.node;
  if (!is.CallExpression(node) && !is.NewExpression(node)) return false;
  return is.Identifier(node.callee) && declaredInProgram(site.binding.file, node.callee);
}

/** Whether the name `callee` uses is declared in a module of the program, not a package or a global. */
function declaredInProgram(file: Binding['file'], callee: Node): boolean {
  const binding = file.referenceOf(callee)?.binding;
  if (binding == null) {
    return false;
  }
  if (importedDefinition(binding) !== null) {
    return true;
  }
  return !isImport(binding);
}

/**
 * A function the program declares (`function build() {}`, `const build = () => …`) that no write
 * `counts`: not reassigned, and no property of it set (`build.cache = x` keeps state on it, so each
 * render owns it, as it would a class with static state).
 */
function isUnchangingFunction(graph: SemanticGraph, binding: Binding): boolean {
  // Writes as `counts` means them: `prices.map(positiveDecimal)` hands the function to a built-in
  // method, which calls it and sets nothing on it.
  if (graph.resolved.writesOf(binding).some(counts)) {
    return false;
  }
  const name = binding.declarations[0];
  const parent = name === undefined ? null : binding.file.parentOf(name);
  if (is.FunctionDeclaration(parent)) {
    return parent.id === name;
  }
  return is.VariableDeclarator(parent) && parent.id === name && parent.init !== null && is.Function(unwrapped(parent.init));
}

/** Declared by an import with no definition in the program: a package's export. */
function isImport(binding: Binding): boolean {
  const declaration = binding.declarations[0] as Node | undefined;
  const parent = declaration === undefined ? null : binding.file.parentOf(declaration);
  return is.ImportSpecifier(parent) || is.ImportDefaultSpecifier(parent) || is.ImportNamespaceSpecifier(parent);
}
