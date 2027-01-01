/** Group actual assignment operations by the analyzer bindings they write. */
import { walk, type Binding, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, type Module } from '../../core/syntax';
import type { BindingNode, SemanticGraph } from '../../core/graph';
import { runnerOf, type ResolvedModule } from '../../core/resolve';
import type { MutationPlan, WritePlan } from '../../core/plan/model';
import { unwrap } from '../../core/plan/jsx';
import { holdsNumbers, holdsOwnContainer, isKeptInside, isOnlyPrimitive, keepsPackagesInside } from '../../core/plan/kept-inside';
import { containsJsx } from '../../core/plan/template';
import { variableDeclaration } from '../../core/graph/inputs';
import { frameworkPackage, isValueImport } from '../../core/resolve/exports';
import { editedUseOfResult } from '../../optimize/aliased-results';
import { hasDynamicScope } from '../../optimize/closed-lists';
import { callOnlyReads, ownFunctionOf } from '../../optimize/effects';
import { methodFact } from '../../optimize/method-facts';
import { reportsThroughParameters } from './compiled-calls';

export function planReadonlyBindings(bindings: readonly BindingNode[]): readonly BindingNode[] {
  return bindings.filter((target) => {
    const declarator = variableDeclaration(target.binding);
    if (declarator === null) return false;
    const declaration = target.binding.file.parentOf(declarator);
    return is.VariableDeclaration(declaration) && declaration.kind === 'const';
  });
}

export function planWrites(bindings: readonly BindingNode[]): readonly WritePlan[] {
  const operations = new Map<Node, Set<BindingNode>>();
  for (const binding of bindings) {
    for (const { site } of binding.writes) {
      if (site.kind !== 'assign' && site.kind !== 'update') continue;
      const node = site.node;
      if (!is.AssignmentExpression(node) && !is.UpdateExpression(node)
        && !is.ForOfStatement(node) && !is.ForInStatement(node)) continue;
      const targets = operations.get(node) ?? new Set<BindingNode>();
      targets.add(binding);
      operations.set(node, targets);
    }
  }
  return [...operations].map(([operation, targets]) => ({ operation, targets: [...targets] }));
}

export function planMutations(bindings: readonly BindingNode[]): readonly MutationPlan[] {
  const operations = new Map<Node, { kind: 'store' | 'delete' | 'call'; targets: { binding: BindingNode; member: Node }[] }>();
  const byBinding = new Map(bindings.map((binding) => [binding.binding, binding]));
  for (const binding of bindings) {
    const module = binding.binding.file;
    for (const { site } of binding.writes) {
      if (site.kind === 'assign' || site.kind === 'update') continue;
      // A framework call (`mount('root', App)`, a route link's `buildRoutePath(path, { id })`)
      // never edits the values it receives, whichever state they come from.
      if (site.kind === 'argument' && is.CallExpression(site.node) && frameworkCall(module, site.node)) continue;
      let member: Node = site.reference.node;
      for (const parent of module.ancestors(member)) {
        if (parent === site.node) break;
        if (is.MemberExpression(parent)) member = parent;
      }
      const kind = site.kind === 'call' || site.kind === 'argument' ? 'call' : site.kind === 'delete' ? 'delete' : 'store';
      // `Object.values(counters).forEach((c) => c.n++)`: the edit is in the use of the result,
      // so the observation wraps that use (`optimize/aliased-results.ts`).
      const edited = site.kind === 'argument' && is.CallExpression(site.node) ? editedUseOfResult(module, site.node) : null;
      const node = edited ?? site.node;
      const entry = operations.get(node) ?? { kind, targets: [] };
      const reached = kind === 'call' ? [binding, ...stateBehindAccessors(binding, byBinding)] : [binding];
      for (const target of reached) {
        if (!entry.targets.some((existing) => existing.binding === target)) entry.targets.push({ binding: target, member });
      }
      operations.set(node, entry);
    }
  }
  return [...operations].map(([operation, entry]) => ({ operation, ...entry }));
}

/**
 * `const store = { get list() { return items; } }`, then `store.list.push(2)`. Watching `store`
 * cannot see that edit, because a snapshot never runs a getter. What its own getters read is what
 * such a call can reach, so those are watched too.
 */
function stateBehindAccessors(binding: BindingNode, byBinding: ReadonlyMap<Binding, BindingNode>): BindingNode[] {
  const module = binding.binding.file;
  const name = binding.binding.declarations[0];
  const declarator = name === undefined ? null : module.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.init === null) return [];
  const init = unwrap(declarator.init);
  if (!is.ObjectExpression(init)) return [];

  const found = new Set<BindingNode>();
  for (const property of init.properties) {
    if (!is.Property(property) || property.kind !== 'get') continue;
    walk(property.value, {
      Identifier: (node) => {
        const read = module.referenceOf(node)?.binding;
        const state = read ? byBinding.get(read) : undefined;
        if (state !== undefined && state !== binding) found.add(state);
      },
    });
  }
  return [...found];
}

/**
 * Whether `call` invokes a compiled, synchronous, non-component function whose every return
 * satisfies `check(fnModule, expr, visiting)`. Shared by `isFreshLocal` and `foreign-crossings`.
 */
export function returnsOnly(
  module: Module,
  call: Extract<Node, { type: 'CallExpression' }>,
  check: (fnModule: Module, expr: Node, visiting: Set<Node>) => boolean,
  visiting: Set<Node>,
): boolean {
  const own = ownFunctionOf(module, call);
  if (own === null || !is.Function(own.fn) || own.fn.async || own.fn.generator || containsJsx(own.fn)) return false;
  if (hasDynamicScope(own.module)) return false;
  visiting.add(call);
  if (!is.BlockStatement(own.fn.body)) {
    return check(own.module, own.fn.body as Node, visiting);
  }
  let hasReturn = false;
  let allMatch = true;
  walk(own.fn.body, {
    enter(current, ctx) {
      if (is.Function(current)) {
        ctx.skip();
        return;
      }
      if (is.ReturnStatement(current)) {
        hasReturn = true;
        if (current.argument === null || !check(own.module, current.argument, visiting)) {
          allMatch = false;
          ctx.stop();
        }
      }
    },
  });
  return hasReturn && allMatch;
}

/** Whether `node` allocates a brand-new value not held anywhere outside its caller. */
function allocatesFresh(module: Module, node: Node, visiting = new Set<Node>()): boolean {
  const init = unwrap(node);
  if (visiting.has(init)) return false;
  if (is.ArrayExpression(init) || is.ObjectExpression(init) || is.NewExpression(init)) return true;
  if (is.CallExpression(init) && is.MemberExpression(init.callee) && !init.callee.computed
    && is.Identifier(init.callee.property) && methodFact(init.callee.property.name)?.kind === 'copy') {
    return true;
  }
  return is.CallExpression(init) && returnsOnly(module, init, allocatesFresh, visiting);
}

/** A new value, which nothing else holds while it is only read, stored into or returned. */
function isFreshLocal(binding: Binding): boolean {
  const module = binding.file;
  const name = binding.declarations[0];
  const declarator = name === undefined ? null : module.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.init === null) return false;

  if (!allocatesFresh(module, declarator.init)) return false;

  return binding.references.every((reference) => {
    if (reference.inTypePosition) return true;
    const parent = module.parentOf(reference.node);
    return is.ReturnStatement(parent) || (is.MemberExpression(parent) && parent.object === reference.node);
  });
}

/**
 * `const row = rows[0]; row.label = 'b'`, or a row's own `item.done = true`. These
 * names are not state, but what they hold can be: such an edit reports through the
 * alias index, which finds the state holding the object, as an imported value's does.
 *
 * A function's parameters are included, so that compiled code reports what it edits
 * through them and its callers need no snapshot (`compiled-calls.ts`, `wiki/compiler/handlers.md`
 * step 1). Not included: a value the function just allocated, which nothing else holds
 * yet; and an event listener's parameter, the event.
 */
function aliasBindings(graph: SemanticGraph, entry: ResolvedModule, tracked: ReadonlySet<BindingNode>): readonly BindingNode[] {
  const module = entry.module;
  const aliases: BindingNode[] = [];

  for (const binding of module.bindings) {
    const node = graph.bindings.get(binding);
    if (node === undefined || tracked.has(node) || node.writes.length === 0 || node.kind === 'Prop') continue;
    if (isValueImport(binding) || isFreshLocal(binding) || isOnlyPrimitive(binding)) continue;

    const name = binding.declarations[0];
    const root = name === undefined ? null : patternRoot(module, name);
    const parent = root === null ? null : module.parentOf(root);
    if (is.VariableDeclarator(parent)) {
      aliases.push(node);
    } else if (parent !== null && is.Function(parent) && parent.id !== root
      && (containsJsx(parent) || reportsThroughParameters(module, parent))) {
      aliases.push(node);
    }
  }
  return aliases;
}

/**
 * The declared pattern a name sits in: `[index, task]` for `task` in
 * `([index, task]) => <li/>` (an `entries()` row), or in `const { item } = row`. Its
 * owner decides as a plain name's would: what a destructured name holds can be
 * state too.
 */
function patternRoot(module: ResolvedModule['module'], name: Node): Node {
  let node = name;
  for (;;) {
    const parent = module.parentOf(node);
    const inPattern = is.ArrayPattern(parent) || is.ObjectPattern(parent) || is.RestElement(parent)
      || (is.AssignmentPattern(parent) && parent.left === node)
      || (is.Property(parent) && parent.value === node && is.ObjectPattern(module.parentOf(parent)));
    if (parent === null || !inPattern) return node;
    node = parent;
  }
}

/** The name a chain through a call starts from: `held` in `held.get('a').label`. Null without a call. */
function callChainRoot(module: ResolvedModule['module'], graph: SemanticGraph, object: Node): BindingNode | null {
  let root = unwrap(object);
  let throughCall = false;
  while (is.MemberExpression(root) || is.CallExpression(root)) {
    if (is.CallExpression(root)) {
      throughCall = true;
      root = unwrap(root.callee);
    } else {
      root = unwrap(root.object);
    }
  }
  if (!throughCall || !is.Identifier(root)) return null;
  const binding = module.referenceOf(root)?.binding;
  return binding === null || binding === undefined ? null : graph.bindings.get(binding) ?? null;
}

/**
 * `first().label = 'b'`, `first().count++`, `delete first().label`,
 * `first().tags.push(1)`: an edit with no name to hold what it edits.
 */
function planCallRootedEdits(graph: SemanticGraph, entry: ResolvedModule, owners: ReadonlySet<Node | null>): readonly MutationPlan[] {
  const module = entry.module;
  const plans: MutationPlan[] = [];

  const plan = (operation: Node, target: Node, kind: MutationPlan['kind']): void => {
    if (owners.has(runnerOf(module, operation))) return;
    // `delete rows.at(1)?.tag`: the property is the end of an optional chain.
    const whole = unwrap(target);
    const member = is.ChainExpression(whole) ? unwrap(whole.expression) : whole;
    if (!is.MemberExpression(member)) return;
    const root = callChainRoot(module, graph, member.object);
    if (root !== null) plans.push({ operation, kind, targets: [{ binding: root, member }], chained: kind === 'call' });
  };

  for (const assignment of findAll(module.program, 'AssignmentExpression')) plan(assignment, assignment.left, 'store');
  for (const update of findAll(module.program, 'UpdateExpression')) plan(update, update.argument, 'store');
  for (const unary of findAll(module.program, 'UnaryExpression')) {
    if (unary.operator === 'delete') plan(unary, unary.argument, 'delete');
  }
  for (const call of findAll(module.program, 'CallExpression')) {
    // `list.find(…)` is the chain, not an edit: a known read keeps it a plain call.
    if (is.MemberExpression(unwrap(call.callee)) && !callOnlyReads(module, call)) plan(call, call.callee, 'call');
  }
  return plans;
}

/**
 * Imports are immutable bindings, but their values can still be mutated. So can
 * what other names hold, and neither has a version of its own to bump.
 */
export function planImportedMutations(
  graph: SemanticGraph,
  entry: ResolvedModule,
  owners: ReadonlySet<Node | null>,
  /** State a component or module owner already reports through its own version. */
  tracked: ReadonlySet<BindingNode>,
): ReadonlyMap<Node | null, readonly MutationPlan[]> {
  const bindings = entry.module.imports.flatMap((imported) => {
    const binding = imported.local === null ? undefined : graph.bindings.get(imported.local);
    return imported.typeOnly || binding === undefined ? [] : [binding];
  });
  const grouped = new Map<Node | null, MutationPlan[]>();
  const planned = [
    ...planMutations(bindings),
    ...withoutKept(planMutations(aliasBindings(graph, entry, tracked))),
    ...withoutKept(planCallRootedEdits(graph, entry, owners)),
  ];

  for (const mutation of planned) {
    // A framework call (`mount('root', App)`) never edits the values it receives.
    if (is.CallExpression(mutation.operation) && frameworkCall(entry.module, mutation.operation)) {
      continue;
    }

    let owner: Node | null = null;
    for (const ancestor of entry.module.ancestors(mutation.operation)) {
      if (owners.has(ancestor)) {
        owner = ancestor;
        break;
      }
    }
    const plans = grouped.get(owner) ?? [];
    plans.push(mutation);
    grouped.set(owner, plans);
  }
  return grouped;
}

/**
 * The edits that somebody may have to be told of. What a function keeps to itself (`core/plan/kept-inside.ts`) no reader has:
 * `places[3] = 1` and `places.fill(0)` stay as written, and `meshes[3].position.fromArray(places)` is called without a look
 * at `meshes` and all that is in it before and after: what a package may have changed of the program's own is looked at by
 * the call itself (`callHanded`). Two edits are still told of. A property of a package's object, since the page may have the
 * same object from the package; and what a method of an object in a list does, since that object may be somebody else's.
 */
function withoutKept(plans: readonly MutationPlan[]): readonly MutationPlan[] {
  return plans.flatMap((plan) => {
    const targets = plan.targets.filter(({ binding, member }) => {
      // Handed on, `spot.fromArray(places)`. A list is still told of: an object in it may be somebody else's.
      if (!is.MemberExpression(member)) return !(holdsNumbers(binding.binding) && isKeptInside(binding.binding)) && !keepsPackagesInside(binding.binding);
      const ofContainer = is.Identifier(unwrap(member.object)) && holdsOwnContainer(binding.binding);
      if (ofContainer && isKeptInside(binding.binding)) return false;
      return plan.kind !== 'call' || !keepsPackagesInside(binding.binding);
    });
    return targets.length === 0 ? [] : [targets.length === plan.targets.length ? plan : { ...plan, targets }];
  });
}

function frameworkCall(module: ResolvedModule['module'], call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const binding = is.Identifier(call.callee) ? module.referenceOf(call.callee)?.binding ?? null : null;
  return binding !== null && frameworkPackage(binding) !== null;
}

/** One observer per operation, even when it receives both local and imported values. */
export function mergeMutations(
  local: readonly MutationPlan[],
  imported: readonly MutationPlan[],
): readonly MutationPlan[] {
  if (imported.length === 0) {
    return local;
  }
  const operations = new Map(local.map((plan) => [plan.operation, plan]));

  for (const plan of imported) {
    const existing = operations.get(plan.operation);
    if (existing === undefined) {
      operations.set(plan.operation, plan);
      continue;
    }
    const targets = [...existing.targets];
    for (const target of plan.targets) {
      if (!targets.some((candidate) => candidate.binding === target.binding)) {
        targets.push(target);
      }
    }
    operations.set(plan.operation, { ...existing, targets });
  }
  return [...operations.values()];
}
