/** Initializers and body builders, kept separately from later takeover candidates. */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, referencesWithin } from '../../core/syntax';
import type { Binding, Module, Resolved } from '../../core/resolve';
import { declaringRunner, isRuntimeBinding, runnerOf } from '../../core/resolve';
import { lifecycleKind } from '../../core/resolve/ambient';
import { functionValue } from '../../core/resolve/functions';
import { bodyStatement, parameterPattern, variableDeclaration } from '../../core/graph/inputs';
import type { InputQueries } from '../../core/graph/inputs';
import { formAction } from '../../core/graph/data-calls';
import type { BindingComputation } from '../../core/graph/classification';
import type { BodyBuilder, ReadFact } from '../../core/graph';
import { alwaysPrimitive } from '../../core/plan/template';
import { callOnlyReads } from '../../optimize/effects';

export function collectComputations(
  resolved: Resolved,
  queries: InputQueries,
): ReadonlyMap<Binding, BindingComputation> {
  const candidates = new Map<Binding, BodyBuilder[]>();
  /** Bindings the body may give another value, rather than only pass on or call a method of. */
  const replaced = new Set<Binding>();

  function addBuilder(
    binding: Binding, statement: Node, kind: string, waits: boolean, invocation?: 'runtime',
  ) {
    const passedOn = kind === 'call' || kind === 'argument';
    if (!passedOn) replaced.add(binding);
    const certainty = passedOn || invocation !== undefined ? 'possible' : 'definite';
    // Only a callback that is run may do so, or not: any other statement that gives it a value certainly does.
    const reassigns = !passedOn && invocation !== undefined;
    const list = candidates.get(binding) ?? [];
    const existing = list.findIndex((builder) => builder.statement === statement);
    if (existing === -1) {
      list.push({ statement, certainty, invocation, waits, ...(reassigns ? { reassigns } : {}) });
    } else {
      const previous = list[existing]!;
      list[existing] = {
        ...previous,
        ...(reassigns ? { reassigns } : {}),
        certainty: certainty === 'definite' ? certainty : previous.certainty,
        waits: previous.waits || waits,
      };
    }
    candidates.set(binding, list);
  }

  /** Only a member passed as an argument (`f(items.length)`) does not make `items` wait. */
  function siteWaits(site: { kind: string; path: readonly unknown[] }): boolean {
    return !(site.kind === 'argument' && site.path.length > 0);
  }

  for (const entry of resolved.modules) {
    const module = entry.module;
    for (const [binding, writes] of entry.writes) {
      const owner = declaringRunner(module, binding);
      for (const site of writes) {
        if (site.runner !== owner) continue;
        const targetOwner = builderOwner(binding);
        const statement = bodyStatement(module, site.node, targetOwner);
        if (statement === null || ownedBy(binding, statement)) continue;
        // A return consumes a value; it is not part of building that value. A
        // statement that returns belongs to the component's selector, whose
        // guards re-run it (`conditionals-and-lists.md`, "Early returns").
        if (cannotReplay(module, statement, targetOwner)) continue;
        // `items.includes(x)` only reads `items`, so it does not build it.
        if (site.kind === 'call' && callOnlyReads(module, site.node)) continue;
        addBuilder(binding, statement, site.kind, siteWaits(site));
      }
    }

    for (const call of findAll(module.program, ['CallExpression', 'NewExpression'])) {
      const owner = runnerOf(module, call);
      const facts = queries.callFacts(module, call);
      for (const site of facts.writes) {
        const binding = site.binding;
        // A child invocation writing a parent's state does not rebuild the parent.
        if (binding.file !== module || declaringRunner(module, binding) !== owner) continue;
        const targetOwner = builderOwner(binding);
        const statement = bodyStatement(module, call, targetOwner);
        if (statement === null || cannotReplay(module, statement, targetOwner)) continue;
        if (ownedBy(binding, statement)) continue;
        addBuilder(binding, statement, site.kind, siteWaits(site));
      }

      // An unknown caller may run a supplied callback now, later, or both.
      // Retain a possible builder, without subscribing setup to its captures.
      if (!facts.opaque) continue;
      // `$effect(cb)` runs `cb` after the commit, so it never builds a first value.
      if (lifecycleKind(module, call) !== null) continue;
      for (const argument of call.arguments) {
        const summary = queries.summaryOf(functionValue(module, argument));
        if (summary === undefined || summary.fn.body === null) continue;
        // Creating a form stores its action. Only submission can run it.
        if (formAction(module, argument, call)) continue;
        const invoked = queries.inputsOf(summary.module, summary.fn.body);
        for (const site of [...summary.writes, ...invoked.writes]) {
          const binding = site.binding;
          if (binding.file !== module || declaringRunner(module, binding) !== owner) continue;
          const targetOwner = builderOwner(binding);
          const statement = bodyStatement(module, call, targetOwner);
          if (statement === null || cannotReplay(module, statement, targetOwner)) continue;
          if (!ownedBy(binding, statement)) addBuilder(binding, statement, site.kind, true, 'runtime');
        }
      }
    }
  }

  const computations = new Map<Binding, BindingComputation>();
  for (const entry of resolved.modules) {
    for (const binding of entry.module.bindings) {
      if (!isRuntimeBinding(binding)) continue;
      const declaration = variableDeclaration(binding);
      const parameter = parameterPattern(binding);
      const builders = !replaced.has(binding) && startsPrimitive(binding, declaration) ? [] : candidates.get(binding) ?? [];
      // A `var` declared inside a body statement is computed by that whole
      // statement (`for (var i = 0; i < n; i++)`): it declares and builds it.
      const declaring = nestedVarStatement(binding);
      if (declaring !== null && !builders.some((builder) => builder.statement === declaring)) {
        builders.push({ statement: declaring, certainty: 'definite', waits: true });
      }
      const reads: ReadFact[] = [];
      const seen = new Set<ReadFact['reference']>();
      // `opaque`: the computation itself has reads the compiler cannot see.
      // `checked`: the runtime must also observe possible builders, which join
      // the computation only if their first run changes the value.
      let opaque = false;
      let checked = false;

      function collect(root: Node, certainty: BodyBuilder['certainty'] = 'definite') {
        const inputs = queries.inputsOf(binding.file, root);
        if (certainty === 'definite') opaque ||= inputs.opaque;
        checked ||= inputs.opaque;
        for (const read of inputs.reads) {
          const dependency = read.binding ?? read.reference.binding;
          if (dependency === binding || seen.has(read.reference)) continue;
          if (dependency !== null && dependency.file === binding.file && declaresInside(dependency, root)) continue;
          seen.add(read.reference);
          reads.push(read);
        }
      }

      if (declaration?.init) collect(declaration.init);
      if (parameter !== null) collect(parameter);
      if (declaration !== null && !is.Identifier(declaration.id)) {
        // Defaults and computed exclusions in a native destructuring pattern
        // are part of the initial computation, just like its right-hand side.
        collect(declaration.id);
      }
      if (declaration !== null) {
        const statement = binding.file.parentOf(declaration);
        const loop = statement && binding.file.parentOf(statement);
        if ((is.ForOfStatement(loop) || is.ForInStatement(loop)) && loop.left === statement) collect(loop.right);
      }
      for (const builder of builders) {
        collect(builder.statement, builder.certainty);
        checked ||= builder.certainty === 'possible';
      }
      const takeovers = (entry.writes.get(binding) ?? []).filter((site) => {
        return (site.kind === 'assign' || site.kind === 'update') && site.runner !== declaringRunner(entry.module, binding);
      });
      computations.set(binding, {
        binding,
        initial: declaration === null && parameter === null && builders.length === 0 ? null : {
          initializer: declaration?.init ?? null,
          pattern: declaration?.id ?? parameter ?? undefined,
          builders,
          opaque: checked,
        },
        reads,
        opaque,
        takeovers,
      });
    }
  }
  return computations;
}

/**
 * Whether `binding` certainly holds a primitive until something gives it another value. A primitive
 * cannot be edited, so passing it to a call does not build it: `let filter = ''` in
 * `rows.filter((row) => row.title.includes(filter))`. Before 2026-12-26 that made the statement a
 * builder of `filter`, so with loaded rows `filter` waited while they did, the callback reading it
 * returned a possible source to unknown code, and every component of the app carried readiness.
 */
function startsPrimitive(binding: Binding, declarator: ReturnType<typeof variableDeclaration>): boolean {
  if (declarator === null || !is.Identifier(declarator.id)) return false;
  if (declarator.init !== null) return alwaysPrimitive(declarator.init);
  // `let filter;` holds `undefined`, but `for (const row of rows)` gives its variable a value.
  const declaration = binding.file.parentOf(declarator);
  const loop = declaration === null ? null : binding.file.parentOf(declaration);
  return !((is.ForOfStatement(loop) || is.ForInStatement(loop)) && loop.left === declaration);
}

/**
 * Whether writes inside `statement` belong to a binding the statement itself
 * declares, and so build nothing outside it. Not so for a `var`, which
 * outlives the statement that declares it.
 */
function ownedBy(binding: Binding, statement: Node): boolean {
  return declaresInside(binding, statement) && nestedVarStatement(binding) !== statement;
}

/**
 * The body statement around a `var` declared below the top of its body
 * (in a loop header, a block or a branch), or null. Not one that returns: its
 * `var`s belong to each run of the component's selector
 * (`conditionals-and-lists.md`, "Early returns").
 */
export function nestedVarStatement(binding: Binding): Node | null {
  const declarator = variableDeclaration(binding);
  const declaration = declarator === null ? null : binding.file.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'var') return null;
  const statement = bodyStatement(binding.file, declaration, builderOwner(binding));
  if (statement === null || statement === declaration || cannotReplay(binding.file, statement)) return null;
  // `export var x` is still at the top of its module.
  if (is.ExportNamedDeclaration(statement) && statement.declaration === declaration) return null;
  return statement;
}

/**
 * Whether `root` can only run where it was written, so it cannot be run again by
 * itself in a later update. It returns from its function, suspends it (a refresh is
 * synchronous), or jumps to a loop or label outside itself. These belong to the
 * function they are in, and mean nothing anywhere else.
 */
export function cannotReplay(module: Module, root: Node, owner?: Node | null): boolean {
  let found = false;
  walk(root, {
    enter(node, context) {
      if (is.Function(node)) {
        context.skip();
        return;
      }

      const leaves = is.ReturnStatement(node) || is.AwaitExpression(node) || is.YieldExpression(node)
        || ((is.BreakStatement(node) || is.ContinueStatement(node)) && jumpsOutOf(module, node, root));
      if (leaves) {
        found = true;
        context.stop();
      }
    },
  });
  return found || (owner !== undefined && readsOuterBlockLocal(module, root, owner));
}

/**
 * Whether `root` references a lexical binding declared in a nested block strictly inside `owner`
 * and enclosing `root`. Replaying `root` at `owner`'s top level (`_update` / `_refreshShared`)
 * would reference that block-local binding (or its `_read_*` helper) out of scope.
 */
function readsOuterBlockLocal(module: Module, root: Node, owner: Node | null): boolean {
  for (const reference of referencesWithin(module, root)) {
    if (reference.inTypePosition || reference.binding === null) {
      continue;
    }

    const scope = reference.binding.scope.node;
    if (is.Program(scope) || is.Function(scope)) {
      continue;
    }
    if (owner !== null && (scope.start <= owner.start || scope.end >= owner.end)) {
      continue;
    }
    if (scope.start < root.start && scope.end >= root.end) {
      return true;
    }
  }
  return false;
}

/** Whether a `break` or `continue` lands outside `root`, rather than on a loop inside it. */
function jumpsOutOf(
  module: Module,
  jump: Extract<Node, { type: 'BreakStatement' | 'ContinueStatement' }>,
  root: Node,
): boolean {
  for (const ancestor of module.ancestors(jump)) {
    if (jump.label !== null) {
      if (is.LabeledStatement(ancestor) && ancestor.label.name === jump.label.name) return false;
    } else if (isLoop(ancestor) || (is.BreakStatement(jump) && is.SwitchStatement(ancestor))) {
      return false;
    }
    if (ancestor === root) return true;
  }
  return true;
}

function isLoop(node: Node): boolean {
  return is.ForStatement(node) || is.ForInStatement(node) || is.ForOfStatement(node)
    || is.WhileStatement(node) || is.DoWhileStatement(node);
}

function declaresInside(binding: Binding, node: Node): boolean {
  return binding.declarations.some((declaration) => {
    return declaration.start >= node.start && declaration.end <= node.end;
  });
}

function builderOwner(binding: Binding): Node | null {
  const runner = declaringRunner(binding.file, binding);
  const declarator = variableDeclaration(binding);
  const declaration = declarator === null ? null : binding.file.parentOf(declarator);
  const block = declaration === null ? null : binding.file.parentOf(declaration);
  return is.VariableDeclaration(declaration) && declaration.kind !== 'var' && is.BlockStatement(block) ? block : runner;
}
