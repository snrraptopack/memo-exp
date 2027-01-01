/** Shared owners keep native values; readers expose versions across lexical/module boundaries. */
import { b, type Expression, type Node, type Statement, type Binding } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, memberKey, type Module } from '../../core/syntax';
import type { BindingNode } from '../../core/graph';
import type { ModulePlan, SharedOwnerPlan, SharedReadPlan } from '../../core/plan/model';
import { derivedFrom } from '../../core/plan/derived-from';
import { wrapHeldReads } from '../../core/emit/held-reads';
import { importedDefinition, namespaceModule, runnerOf } from '../../core/resolve';
import { relativeModule } from '../../core/resolve/imports';
import { anonymousDefault } from '../../core/resolve/exports';
import type { Names } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { expression, statement } from '../../core/emit/quote';

export interface SharedOwnerEmit {
  /**
   * Plain state of a module, factory or block: no derivation, takeover, effect, ref or
   * source, so nothing recomputes on read. It needs no build scope, refresh or completion,
   * only versions and keys. A write during its own setup has no readers yet to tell.
   */
  readonly simple: boolean;
  /**
   * What ran the call that makes this state must not depend on it for what the call itself reads (`settlesItsReads`).
   */
  readonly settles: boolean;
  readonly runtime: string;
  readonly invocation: string;
  readonly plan: SharedOwnerPlan;
  readonly versions: ReadonlyMap<BindingNode, string>;
  readonly keys: ReadonlyMap<BindingNode, string>;
  readonly scope: string;
  readonly frame: string;
  readonly batch: string;
  readonly refresh: string;
  readonly ready: string;
  readonly declarations: readonly Statement[];
  /**
   * One notifier per binding, shared by its watched root and its edits. The
   * runtime then knows an edit through `data` already notified `data`'s root
   * and need not walk that root to find it (`runtime/src/mutation.ts`).
   */
  readonly notifiers: ReadonlyMap<BindingNode, string>;
  /** Compact unchanged-write assigners already destructured from `createSharedCell`. */
  readonly assigners: ReadonlyMap<BindingNode, string>;
}

export function emitSharedState(
  plan: ModulePlan, names: Names, runtime: string, initial: ReadonlyMap<Node, Node>, data?: string,
  requestOwned?: ReadonlySet<Binding>,
) {
  const replacements = new Map(initial);
  const imports: Statement[] = [];
  const owners: SharedOwnerEmit[] = [];
  const importedValues = new Map<Binding, readonly Expression[]>();
  let usesNamespaceReceiver = false;
  for (const read of plan.sharedReads.values()) {
    if (read.binding.binding.file === plan.module.module) {
      names.reserve(read.name);
    }
  }
  for (const owner of plan.sharedOwners) {
    const versions = new Map<BindingNode, string>();
    const keys = new Map<BindingNode, string>();
    const scope = names.fresh('_sharedScope');
    const frame = names.fresh('_sharedFrame');
    const batch = names.fresh('_sharedWrites');
    const refresh = names.fresh('_refreshShared');
    const ready = names.fresh('_sharedReady');
    const invocation = names.fresh('_effectInvocation');
    const declarations: Statement[] = [];
    const notifiers = new Map<BindingNode, string>();
    const assigners = new Map<BindingNode, string>();
    const observed = owner.state.some((binding) => plan.sharedReads.get(binding)?.observer !== undefined);
    // A `const` only matters here if something assigns to it, which must throw.
    const assignsConst = owner.readonlyBindings.some((binding) => {
      return binding.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update');
    });
    const simple = !observed && data === undefined && !assignsConst
      && owner.memos.length === 0 && owner.takeovers.length === 0 && owner.replayMutations.length === 0
      && owner.replayWrites.length === 0
      && !plan.effects.groups.some((group) => group.owner === owner.fn)
      && !plan.refs.some((ref) => owner.state.includes(ref.binding));
    const useCells = simple
      && (requestOwned === undefined || !owner.state.some((binding) => requestOwned.has(binding.binding)));
    if (useCells) {
      declarations.push(statement('const $$batch = $$runtime.createSharedWrites([], []);', { batch, runtime }));
    }
    for (const binding of owner.state) {
      const read = plan.sharedReads.get(binding);
      const version = names.fresh(`_${binding.binding.name}Version`);
      // Named per binding (`Names.of`) so a row list routing on it can pass them.
      const declared = binding.binding.declarations[0]!;
      const key = names.of(declared, '_sharedKey');
      const notify = names.fresh(`_mutated_${binding.binding.name}`);
      versions.set(binding, version);
      keys.set(binding, key);
      notifiers.set(binding, notify);
      const compared = read === undefined ? [] : [...plan.keyedComparisons ?? []].filter(([, target]) => target === binding);
      const routed = read !== undefined && [...plan.routedComparisons ?? []].some(([, target]) => target === binding);
      const needsAssign = useCells && binding.writes.some(({ site }) => {
        if (site.kind !== 'assign' || site.timing !== 'later') return false;
        const op = site.node;
        return is.AssignmentExpression(op) && !['&&=', '||=', '??='].includes(op.operator);
      });
      if (useCells) {
        const current = read !== undefined && (compared.length > 0 || routed)
          ? names.of(declared, `_version_${binding.binding.name}`)
          : null;
        const assign = needsAssign ? names.fresh(`_assign_${binding.binding.name}`) : null;
        if (assign !== null) assigners.set(binding, assign);
        const elements: (Extract<Node, { type: 'Identifier' }> | null)[] = [
          read !== undefined ? b.Identifier({ name: read.name }) : null,
          b.Identifier({ name: notify }),
        ];
        if (assign !== null || current !== null) elements.push(assign !== null ? b.Identifier({ name: assign }) : null);
        if (current !== null) {
          elements.push(b.Identifier({ name: key }));
          elements.push(b.Identifier({ name: current }));
        }
        declarations.push(b.VariableDeclaration({
          kind: 'const',
          declarations: [b.VariableDeclarator({
            id: b.ArrayPattern({ elements }),
            init: expression('$$runtime.createSharedCell(() => $$binding, $$batch)', {
              runtime, binding: binding.binding.name, batch,
            }),
          })],
        }) as unknown as Statement);
        if (read === undefined) {
          continue;
        }
        if (owner.fn === null && owner.block === null) {
          declarations.push(statement('export { $$reader };', { reader: read.name }));
        }
        const declaredClass = plan.module.module.parentOf(declared);
        for (const reference of binding.binding.references) {
          if (reference.isWrite || reference.inTypePosition) {
            continue;
          }
          if (is.ClassDeclaration(declaredClass)
            && [...reference.file.ancestors(reference.node)].includes(declaredClass.body)) {
            continue;
          }
          const parent = plan.module.module.parentOf(reference.node);
          if (is.ExportSpecifier(parent) || plan.handlerReads?.has(reference.node)) {
            continue;
          }
          replacements.set(reference.node, expression('$$reader()', { reader: read.name }));
        }
        if (current !== null) {
          const peek = names.of(declared, `_peek_${binding.binding.name}`);
          declarations.push(statement('function $$peek() { return $$binding; }', { peek, binding: binding.binding.name }));
          for (const [node] of compared) {
            if (!is.BinaryExpression(node)) continue;
            const equals = expression('$$runtime.trackEquals($$peek(), $$other, $$peek, $$current, $$key)', {
              runtime, peek, other: node.right, current, key,
            });
            replacements.set(node, node.operator === '!==' ? expression('!$$equals', { equals }) : equals);
          }
        }
        continue;
      }
      declarations.push(statement('let $$version = 0;', { version }));
      // A cyclic namespace call can reach the observer before this module's
      // body executes. Only observed keys need a safely testable hoisted slot.
      const keyDeclaration = read?.observer === undefined ? 'const $$key = {};' : 'var $$key = {};';
      declarations.push(statement(keyDeclaration, { key }));
      // Returns its argument so `_mutated_x(x = 1)` keeps the expression's value.
      const written = names.fresh('_value');
      declarations.push(statement('function $$notify($$written) { $$version++; $$batch.mark($$key); return $$written; }', { notify, version, batch, key, written }));
      if (read === undefined) {
        continue;
      }
      // A reader refreshes the shared owner before exposing its version or
      // value (`_refreshShared` skips an active or unchanged owner). One version
      // function per binding: a computation reading it again records nothing new.
      const current = names.of(declared, `_version_${binding.binding.name}`);
      declarations.push(simple
        ? statement('function $$current() { return $$version; }', { current, version })
        : statement(`function $$current() {
        if ($$runtime.isBuilding()${observed ? ' && $$ready' : ''}) $$refresh();
        return $$version;
      }`, { current, refresh, runtime, version, ready }));
      const hasReadiness = data !== undefined && plan.sourceFlow?.bindingBuilders.has(binding);
      const readiness = names.fresh('_readReadiness');
      const value = hasReadiness ? expression('$$readiness ? $$data.sourceBindingInput($$binding, $$cell, $$readiness === true ? void 0 : $$readiness) : $$binding', {
        readiness,
        data: data!,
        binding: binding.binding.name,
        cell: names.of(declared, '_sourceBinding'),
      }) : expression('$$binding', { binding: binding.binding.name });

      declarations.push(statement(`function $$reader(${hasReadiness ? '$$readiness' : ''}) {
        ${simple ? '' : 'if ($$runtime.isBuilding()) $$refresh();'}
        return $$runtime.trackRead($$current, $$value, $$key);
      }`, { reader: read.name, current, refresh, runtime, value, key, readiness }));
      if (read.observer !== undefined) {
        // A namespace is an exotic native object. Observe its version without
        // copying it, changing a method's receiver, or eagerly reading exports
        // that might still be in the temporal dead zone of a module cycle.
        // With a snapshot it is compared around a call, which reads nothing for whoever makes the call.
        const snapshot = names.fresh('_snapshot');
        declarations.push(statement(`function $$observer($$snapshot) {
          if ($$key !== void 0) {
            if (!$$snapshot) $$runtime.trackRead($$current, void 0, $$key);
            else if ($$ready) return $$binding;
          }
        }`, { observer: read.observer, runtime, current, key, ready, snapshot, binding: binding.binding.name }));
        declarations.push(statement('export { $$observer };', { observer: read.observer }));
      }
      if (owner.fn === null && owner.block === null) {
        declarations.push(statement('export { $$reader };', { reader: read.name }));
      }
      const declaredClass = plan.module.module.parentOf(declared);
      for (const reference of binding.binding.references) {
        if (reference.isWrite || reference.inTypePosition) {
          continue;
        }
        // A class declaration's body has its own name, including during static setup when
        // the outer binding is still uninitialized. yuku currently resolves it to the outer name.
        if (is.ClassDeclaration(declaredClass)
          && [...reference.file.ancestors(reference.node)].includes(declaredClass.body)) {
          continue;
        }
        const parent = plan.module.module.parentOf(reference.node);
        if (is.ExportSpecifier(parent) || plan.handlerReads?.has(reference.node)) {
          continue;
        }
        replacements.set(reference.node, expression('$$reader()', { reader: read.name }));
      }
      if (compared.length > 0 || routed) {
        // `x === e` reads `x` first, then `e`, as written; the reader depends
        // only on the result (`optimize/keyed-comparisons.ts`), or a row list
        // reads it untracked and refreshes the rows keyed by it (`row-lists.ts`).
        const peek = names.of(declared, `_peek_${binding.binding.name}`);
        declarations.push(statement(`function $$peek() {
          ${simple ? '' : 'if ($$runtime.isBuilding()) $$refresh();'}
          return $$binding;
        }`, { peek, refresh, runtime, binding: binding.binding.name }));
        for (const [node] of compared) {
          if (!is.BinaryExpression(node)) continue;
          const equals = expression('$$runtime.trackEquals($$peek(), $$other, $$peek, $$current, $$key)', {
            runtime, peek, other: node.right, current, key,
          });
          replacements.set(node, node.operator === '!==' ? expression('!$$equals', { equals }) : equals);
        }
      }
    }
    if (!simple) {
      declarations.push(statement(`const $$scope = $$runtime.createBuildScope(true, ${owner.block !== null});`, { scope, runtime }));
      declarations.push(statement('const $$invocation = $$runtime.isEffectInvocation();', { invocation, runtime }));
      // Module namespace observers can be called before module evaluation. A
      // hoisted flag guards their data reads; lexical owners retain activation scope.
      declarations.push(statement(observed ? 'var $$ready = false;' : 'let $$ready = false;', { ready }));
    }
    // A write wakes readers of what it wrote and of every derived binding,
    // which recomputes on read; readers of other state stay asleep.
    const recomputed = new Set<BindingNode>();
    for (const group of owner.memos) {
      for (const computation of group.computations) {
        for (const target of computation.targets) recomputed.add(target);
      }
      for (const targets of [...group.outputs.values(), ...group.possibleOutputs.values()]) {
        for (const target of targets) recomputed.add(target);
      }
    }
    const keyList = (bindings: Iterable<BindingNode>) => b.ArrayExpression({
      elements: [...bindings].flatMap((binding) => {
        const key = keys.get(binding);
        return key === undefined ? [] : [expression('$$key', { key })];
      }),
    });
    if (!useCells) {
      declarations.push(statement('const $$batch = $$runtime.createSharedWrites($$keys, $$recomputed);', {
        batch, runtime, keys: keyList(keys.keys()), recomputed: keyList(recomputed),
      }));
    }
    owners.push({ simple, settles: settlesItsReads(plan, owner), runtime, plan: owner, versions, keys, scope, frame, batch, refresh, ready, invocation, declarations, notifiers, assigners });
  }
  type ReadableModule = Pick<SharedReadPlan, 'path'>;
  const imported = new Map<ReadableModule, Map<string, string>>();
  const readsByBinding = new Map([...plan.sharedReads.values()].map((read) => [read.binding.binding, read]));

  const importShared = (read: ReadableModule, exported: string, base: string): string => {
    const aliases = imported.get(read) ?? new Map<string, string>();
    let alias = aliases.get(exported);

    if (alias === undefined) {
      alias = names.fresh(base);
      const source = JSON.stringify(relativeModule(plan.module.path, read.path));
      imports.push(statement(`import { ${exported} as ${alias} } from ${source};`));
      aliases.set(exported, alias);
      imported.set(read, aliases);
    }
    return alias;
  };

  for (const binding of plan.module.module.bindings) {
    const namespace = namespaceModule(binding);
    if (namespace !== null) {
      const observers = new Set<string>();
      const observerOf = new Map<Binding, string>();

      for (const name of namespace.exportedNames()) {
        const definition = namespace.resolveExport(name)?.binding;
        const read = definition == null ? undefined : readsByBinding.get(definition);
        if (read?.observer === undefined) {
          continue;
        }
        const observer = importShared(read, read.observer, '_importedObserve');
        observers.add(observer);
        observerOf.set(definition!, observer);
      }

      for (const capture of plan.capturedNamespaces?.get(namespace) ?? []) {
        observers.add(importShared(capture, capture.observer, '_importedObserve'));
      }

      // Separate reads preserve identity in the general mutation observer. A
      // newly allocated array would look replaced after every unchanged call.
      importedValues.set(binding, [...observers].map((observer) => expression('$$observer(true)', { observer })));

      for (const reference of binding.references) {
        if (reference.isWrite || reference.inTypePosition) {
          continue;
        }
        // A namespace holds the module's native exports, which in a server build are the
        // process's copy (`request-dom.ts`). `store.cart` reads this render's copy instead, and so
        // does `store.default` for a captured default each render owns.
        const parent = plan.module.module.parentOf(reference.node);
        const name = is.MemberExpression(parent) && parent.object === reference.node ? memberKey(parent) : null;
        if (name === null) {
          continue;
        }
        const definition = namespace.resolveExport(name)?.binding;
        const read = definition != null && requestOwned?.has(definition) === true ? readsByBinding.get(definition) : undefined;
        const exported = read === undefined ? anonymousDefault(namespace, name) : null;
        const capture = exported === null ? undefined : plan.capturedNamespaces?.get(namespace)
          ?.find((entry) => entry.exported === exported && entry.requestOwned === true);
        const target = read ?? capture;
        if (target === undefined) {
          continue;
        }
        const reader = importShared(target, read?.name ?? capture!.reader, '_importedRead');
        if (callsMember(plan.module.module, parent!)) {
          usesNamespaceReceiver = true;
          replacements.set(parent!, expression('$$runtime.namespaceReceiver($$reader(), $$namespace)', {
            runtime, reader, namespace: binding.name,
          }));
        } else {
          replacements.set(parent!, expression('$$reader()', { reader }));
        }
      }

      if (observers.size > 0) {
        for (const reference of binding.references) {
          const parent = plan.module.module.parentOf(reference.node);
          if (reference.isWrite || reference.inTypePosition || is.ExportSpecifier(parent) || replacements.has(parent!)) {
            continue;
          }

          // `store.cart` reads that one name. A method called on the namespace may read any other of its names (`this`).
          const name = is.MemberExpression(parent) && parent.object === reference.node && !callsMember(plan.module.module, parent)
            ? memberKey(parent) : null;
          const only = name === null ? null : namespace.resolveExport(name)?.binding ?? null;
          const read = only === null ? [...observers] : [observerOf.get(only) ?? []].flat();
          if (read.length === 0) continue;

          const calls = read.map((observer) => expression('$$observer()', { observer }));
          const value = copy(reference.node) as Extract<Node, { type: 'Identifier' }>;
          value.type = 'Identifier';
          replacements.set(reference.node, b.SequenceExpression({
            expressions: [...calls, value],
          }));
        }
      }
      continue;
    }

    const captured = plan.capturedImports?.get(binding);
    const definition = importedDefinition(binding);
    const read = definition === null ? undefined : readsByBinding.get(definition);
    if (read === undefined && captured === undefined) {
      continue;
    }
    const reader = captured !== undefined
      ? importShared(captured, captured.reader, '_importedRead')
      : importShared(read!, read!.name, '_importedRead');
    for (const reference of binding.references) {
      const parent = plan.module.module.parentOf(reference.node);
      if (reference.isWrite || reference.inTypePosition || is.ExportSpecifier(parent)) {
        continue;
      }
      // A native import is a live binding. A captured default has only its reader.
      if (captured === undefined && plan.handlerReads?.has(reference.node)) {
        continue;
      }
      replacements.set(reference.node, expression('$$reader()', { reader }));
    }
  }
  const groups = [...plan.components.values(), ...plan.sharedOwners].flatMap((owner) => owner.memos);
  wrapHeldReads(replacements, groups, runtime);
  return { replacements, imports, owners, importedValues, usesNamespaceReceiver };
}

/**
 * Whether a call that makes state may read that state while it runs: by itself, or through a callback that something it
 * calls runs at once. What ran the call, such as an effect, would then depend on it, and run again when it changes, to
 * make another (`wiki/compiler/effects.md`, "State an effect makes"). Not for a function with markup of its own, whose
 * reads belong to what it shows, nor for a component's blocks, which are there for its markup as well.
 */
function settlesItsReads(plan: ModulePlan, owner: SharedOwnerPlan): boolean {
  const { fn } = owner;
  if (fn === null || plan.components.has(fn as never) || findAll(fn, ['JSXElement', 'JSXFragment']).length > 0) {
    return false;
  }
  const read = owner.state.filter((binding) => plan.sharedReads.has(binding));
  if (read.length === 0) {
    return false;
  }

  const module = plan.module.module;
  const runsHere = (node: Node) => runnerOf(module, node) === fn;
  const readsItself = read.some((binding) => {
    return binding.binding.references.some((reference) => !reference.isWrite && !reference.inTypePosition && runsHere(reference.node));
  });
  return readsItself || findAll(owner.block ?? fn, ['CallExpression', 'NewExpression', 'TaggedTemplateExpression']).some(runsHere);
}

/** A direct call or a tag uses the namespace as its receiver, even through parentheses. */
function callsMember(module: Module, member: Node): boolean {
  let value = member;
  let parent = module.parentOf(value);
  while (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent) || is.TSNonNullExpression(parent)
    || is.TSSatisfiesExpression(parent) || is.ChainExpression(parent)) {
    value = parent;
    parent = module.parentOf(value);
  }
  return (is.CallExpression(parent) && parent.callee === value)
    || (is.TaggedTemplateExpression(parent) && parent.tag === value);
}

/** Finalize snapshots before any authored return without moving its evaluation. */
export function finishSharedOwner(
  owner: SharedOwnerEmit,
  setup: readonly Statement[],
  snapshots: readonly Statement[],
  update: readonly Statement[],
  names: Names,
  onEnter: readonly Statement[] = [],
) {
  const { scope, frame, ready, refresh, batch } = owner;

  // Its setup runs as written, watching the bindings that can hold objects.
  if (owner.simple) {
    const authored = [...setup, ...snapshots];
    const ends = (argument: Expression) => settled(owner, argument);
    const returns = owner.settles ? leavingRewritten(owner, authored, ends, ends) : new Map<Node, Node>();
    const body = authored.flatMap((node) => {
      return [copy(node, returns), ...watchBindingsDeclaredBy(owner, node)];
    });
    if (owner.settles && fallsOffTheEnd(authored)) {
      body.push(statement('$$left;', { left: ends(expression('void 0')) }));
    }
    return body;
  }

  const declarations: Statement[] = [];
  const initialize: Statement[] = [];
  for (const original of snapshots) {
    if (!is.VariableDeclaration(original)) {
      continue;
    }
    for (const entry of original.declarations) {
      declarations.push(b.VariableDeclaration({
        kind: 'let',
        declarations: [b.VariableDeclarator({ id: copy(entry.id), init: null })],
      }));
      if (entry.init !== null) {
        initialize.push(statement('$$target = $$value;', { target: entry.id, value: entry.init }));
      }
    }
  }
  const complete = names.fresh('_completeShared');
  const value = names.fresh('_result');
  const given = b.Identifier({ name: value });
  declarations.push(statement('function $$complete($$value) { $$ready = true; $$scope.leave($$frame); return $$given; }', {
    complete, value, ready, scope, frame, given: owner.settles ? settled(owner, given) : given,
  }));
  const completion = declarations.at(-1)!;
  if (is.FunctionDeclaration(completion)) {
    completion.body!.body.unshift(...initialize);
  }
  declarations.push(b.FunctionDeclaration({
    id: b.Identifier({ name: refresh }), params: [], async: false, generator: false, expression: false,
    body: b.BlockStatement({ body: [
      b.IfStatement({
        // Unchanged since the last refresh began: nothing was written that
        // could change a derivation or a watched root.
        test: expression('$$invocation || !$$ready || !$$batch.stale() || $$scope.active()', { invocation: owner.invocation, ready, scope, batch }),
        consequent: b.ReturnStatement({ argument: null }), alternate: null,
      }),
      statement('$$batch.refreshing();', { batch }),
      statement('const $$frame = $$scope.enter();', { frame, scope }),
      ...onEnter,
      ...update,
      // A lazy derivation may replace its graph after the input write already
      // published. Release cached mutation reaches before leaving this refresh.
      statement('$$batch.check();', { batch }),
      statement('$$scope.leave($$frame);', { scope, frame }),
    ] }),
  }));
  const returns = leavingRewritten(
    owner, setup,
    (argument) => expression('$$complete($$argument)', { complete, argument }),
    (argument) => expression('$$scope.finish($$frame, $$argument)', { scope, frame, argument: owner.settles ? settled(owner, argument) : argument }),
  );
  const body: Statement[] = [
    ...declarations,
    statement(owner.plan.block === null ? 'const $$frame = $$scope.enter();'
      : 'const $$frame = $$scope.enter(() => $$complete(void 0));', { frame, scope, complete }),
    ...onEnter,
  ];
  for (const node of setup) {
    body.push(copy(node, returns), ...watchBindingsDeclaredBy(owner, node));
  }
  if (fallsOffTheEnd(setup)) {
    body.push(statement('$$complete(void 0);', { complete }));
  }
  return body;
}

/** `_sharedWrites.settled(value)`: the call that made the state ends here, or waits. */
function settled(owner: SharedOwnerEmit, argument: Expression): Expression {
  return expression('$$batch.settled($$argument)', { batch: owner.batch, argument });
}

/**
 * Whether a setup's last statement can be followed by one that ends it. A setup ending in `return` (rewritten to do so
 * itself) or `throw` never gets there, and a call after it is unreachable code, which browsers warn about ("unreachable
 * code after return statement").
 */
function fallsOffTheEnd(setup: readonly Statement[]): boolean {
  const last = setup.at(-1) as Node | undefined;
  return last === undefined || !(is.ReturnStatement(last) || is.ThrowStatement(last));
}

/** Each place where an owner's own activation ends before its last statement (`leave`), or waits for something (`wait`). */
function leavingRewritten(
  owner: SharedOwnerEmit,
  setup: readonly Statement[],
  leave: (argument: Expression) => Expression,
  wait: (argument: Expression) => Expression,
): Map<Node, Node> {
  const returns = new Map<Node, Node>();
  if (owner.plan.fn !== null) {
    const { fn } = owner.plan;
    const module = owner.plan.state[0]!.binding.file;
    const authored = new Set<string>();
    const awaits = new Set<string>();
    // Inside the function alone: a module can have thousands of owners, and each asks.
    for (const node of findAll(fn, 'AwaitExpression')) {
      if (runnerOf(module, node) === fn) {
        awaits.add(`${node.start}:${node.end}`);
      }
    }
    for (const node of findAll(fn, 'ReturnStatement')) {
      if (runnerOf(module, node) !== fn) {
        continue;
      }
      authored.add(`${node.start}:${node.end}`);
    }
    for (const root of setup) {
      for (const node of findAll(root, 'AwaitExpression').reverse()) {
        if (!awaits.has(`${node.start}:${node.end}`)) {
          continue;
        }
        const awaited = copy(node, returns);
        awaited.argument = wait(awaited.argument);
        returns.set(node, awaited);
      }
      for (const node of findAll(root, 'ReturnStatement')) {
        if (!authored.has(`${node.start}:${node.end}`)) {
          continue;
        }
        const argument = node.argument === null ? expression('void 0') : copy(node.argument, returns);
        const returned = copy(node);
        returned.argument = leave(argument);
        returns.set(node, returned);
      }
    }
  }
  if (owner.plan.block !== null) {
    const block = owner.plan.block;
    const module = owner.plan.state[0]!.binding.file;
    for (const node of findAll(block, ['BreakStatement', 'ContinueStatement'])) {
      if (runnerOf(module, node) !== owner.plan.fn) {
        continue;
      }

      const target = [...module.ancestors(node)].find((parent) => isJumpTarget(node, parent));
      if (target === undefined || (target.start >= block.start && target.end <= block.end)) {
        continue;
      }
      // Only a jump leaving this lexical activation completes it. A break from
      // a loop nested inside the block still belongs to the same setup.
      returns.set(node, b.BlockStatement({
        body: [statement('$$left;', { left: leave(expression('void 0')) }), copy(node)],
      }));
    }
  }
  return returns;
}

/** A binding joins the mutation roots right after its declaration, unless it stays primitive. */
function watchBindingsDeclaredBy(owner: SharedOwnerEmit, node: Statement): Statement[] {
  const watches: Statement[] = [];
  const read = derivedFrom(owner.plan.memos);
  for (const binding of owner.plan.state) {
    if (owner.plan.primitive?.has(binding) === true) continue;

    const name = binding.binding.declarations[0]!;
    const entry = node as unknown as Node;
    const declaration = is.ExportNamedDeclaration(entry) ? entry.declaration : entry;
    if (declaration === null) {
      continue;
    }

    const ids = declaredIdentifiers(declaration);
    if (!ids.some((id) => id.name === binding.binding.name && id.start === name.start)) {
      continue;
    }

    // State of which nothing is derived is asked for by its keys as a whole (`shared-writes.ts`, `followers`).
    const key = owner.plan.memos.length === 0 || read.has(binding) ? undefined : owner.keys.get(binding);
    watches.push(statement(`$$runtime.watchSharedRoots($$batch, [{ read: () => $$binding, notify: $$notify${key === undefined ? '' : ', key: $$key'} }]);`, {
      runtime: owner.runtime, batch: owner.batch, binding: binding.binding.name, notify: owner.notifiers.get(binding)!,
      ...(key === undefined ? {} : { key }),
    }));
  }
  return watches;
}

function isJumpTarget(jump: Extract<Node, { type: 'BreakStatement' | 'ContinueStatement' }>, parent: Node): boolean {
  if (jump.label !== null) {
    return is.LabeledStatement(parent) && parent.label.name === jump.label.name;
  }
  if (is.BreakStatement(jump) && is.SwitchStatement(parent)) {
    return true;
  }
  return is.ForStatement(parent)
    || is.ForInStatement(parent)
    || is.ForOfStatement(parent)
    || is.WhileStatement(parent)
    || is.DoWhileStatement(parent);
}

function declaredIdentifiers(declaration: Node) {
  if (is.VariableDeclaration(declaration)) {
    return declaration.declarations.flatMap((entry) => findAll(entry.id, 'Identifier'));
  }
  if (is.ClassDeclaration(declaration) && declaration.id !== null) {
    return [declaration.id];
  }
  // What a JSON file holds (`shared-plan.ts`, `importsData`).
  if (is.ImportDeclaration(declaration)) {
    return declaration.specifiers.map((specifier) => specifier.local);
  }
  return [];
}
