/** Version-checked native computations, replayed in their authored order. */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../../core/graph';
import type { ComponentPlan, MemoGroupPlan, MemoPlan } from '../../core/plan/model';
import type { Names } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { expression, statement } from '../../core/emit/quote';
import { liftVarDeclarations, patternNames } from '../../core/emit/patterns';
import { snapshotCalls } from '../../core/resolve/ambient';
import type { TakeoverEmit } from './takeover';

/**
 * Setup statements after a component's first return run inside its selector,
 * once each segment is reached (`conditionals-and-lists.md`, "Early returns").
 * `flags[segment]` is true once that segment has run.
 */
export interface DeferredSetup {
  readonly statements: ReadonlyMap<Statement, number>;
  readonly flags: readonly string[];
}

export function emitMemos(
  plan: Pick<ComponentPlan, 'setup' | 'memos' | 'watched'>, versions: ReadonlyMap<BindingNode, string>, names: Names,
  mountReplacements: ReadonlyMap<Node, Node>, replayReplacements: ReadonlyMap<Node, Node>,
  takeovers: TakeoverEmit,
  runtime: string,
  trackKeys: ReadonlyMap<BindingNode, string>,
  notify?: { readonly batch: string; readonly entity?: string },
  deferred: DeferredSetup = { statements: new Map(), flags: [] },
  values: ReadonlyMap<BindingNode, Expression> = new Map(),
  pendingSteps: ReadonlyMap<Node, Expression> = new Map(),
  /** Per step and target: also run when its builder observation sees a change. */
  observedChanges: ReadonlyMap<Node, ReadonlyMap<BindingNode, Expression>> = new Map(),
) {
  const setup: Statement[] = [];
  const snapshots: Statement[] = [];
  const checks: Statement[] = [];
  const finish: Statement[] = [];
  const finishByGroup = new Map<MemoGroupPlan, Statement[]>();
  const settle = (group: MemoGroupPlan, statement: Statement) => {
    finish.push(statement);
    finishByGroup.set(group, [...(finishByGroup.get(group) ?? []), statement]);
  };
  // The deferred statement around a node, if any.
  const deferredAround = (node: Node): Statement | undefined => {
    for (const statement of deferred.statements.keys()) {
      if (node.start >= statement.start && node.end <= statement.end) return statement;
    }
    return undefined;
  };
  const steps = new Map<Node, { group: MemoGroupPlan; body: Statement[] }>();
  const dirty = new Map<MemoGroupPlan, string>();
  const tracking = new Map<MemoGroupPlan, string>();
  const observed = new Map<BindingNode, string>();
  const possibleFlags = new Map<Node, string>();
  const observationBefore = new Map<Node, Statement[]>();
  const observationAfter = new Map<Node, Statement[]>();
  const initialTracking = new Map<Node, { computation: string; changed: Expression }>();
  const sharedBuilders = new Map<Node, Statement>();
  const snapshotInitializers = new Set<Node>();

  const trackInitializer = (
    group: MemoGroupPlan,
    step: Extract<Node, { type: 'VariableDeclarator' }>,
  ): void => {
    if (initialTracking.has(step) || snapshotInitializers.has(step)) {
      return;
    }

    const computation = names.fresh('_initializerComputation');
    const create = notify === undefined
      ? 'const $$computation = $$runtime.createComputation();'
      : `const $$computation = $$runtime.createComputation($$batch.mark${notify.entity === undefined ? '' : ', $$entity'});`;

    setup.push(statement(create, { computation, runtime, ...notify }));

    const conditions: Expression[] = [expression('$$computation.changed()', { computation })];
    const memo = group.computations.find((memo) => memo.declarator === step);

    // Track the initializer's own inputs separately from the group's. A source
    // completion changes its output version, but does not create another request.
    for (const input of memo?.initializerInputs ?? memo?.inputs ?? []) {
      const version = versions.get(input);

      if (version === undefined) {
        continue;
      }

      const seen = names.fresh('_initializerFrom');

      snapshots.push(statement('let $$seen = $$version;', { seen, version }));
      conditions.push(expression('$$seen !== $$version', { seen, version }));
      settle(group, statement('$$seen = $$version;', { seen, version }));
    }

    const changed = conditions.reduce((left, right) => {
      return b.LogicalExpression({ operator: '||', left, right });
    });

    initialTracking.set(step, { computation, changed });
  };

  /**
   * A member of a group re-run only for a sibling's change keeps its value: creating it
   * again would lose edits made to it since (`first.set(key, 2)`). Not a member with a
   * definite builder, which starts again from its initial value every time.
   */
  const keepsValue = (group: MemoGroupPlan, memo: MemoPlan): boolean => {
    return group.steps.length > 1 && !memo.nested && memo.builders.length === 0;
  };

  for (const group of plan.memos) {
    for (const memo of group.computations) {
      const init = memo.declarator.init;
      const module = memo.targets[0]!.binding.file;
      if (is.CallExpression(init) && snapshotCalls(module).includes(init)) {
        snapshotInitializers.add(memo.declarator);
      } else if (memo.targets.some((target) => target.kind === 'Source') || keepsValue(group, memo)) {
        trackInitializer(group, memo.declarator);
      }
    }

    for (const [step, targets] of group.possibleOutputs) {
      const used = names.fresh('_builderUsed');
      possibleFlags.set(step, used);
      setup.push(statement('let $$used = false;', { used }));
      const callbacks = targets.map((target) => {
        let enabled = observed.get(target);
        const intrinsic = group.computations.some((memo) => memo.targets.includes(target) && memo.intrinsic);
        if (enabled === undefined && !intrinsic) {
          enabled = names.fresh('_derives');
          observed.set(target, enabled);
          setup.push(statement('let $$enabled = false;', { enabled }));
        }
        const also = observedChanges.get(step)?.get(target);
        const tail = also === undefined ? '' : ' $$also;';
        return expression(enabled === undefined
          ? `() => { $$used = true;${tail} }`
          : `() => { $$used = true; $$enabled = true;${tail} }`, {
          used, ...(also === undefined ? {} : { also }), ...(enabled === undefined ? {} : { enabled }),
        });
      });
      // A step proven to build nothing has nothing to find, so its flags simply stay false.
      if (group.idleBuilders?.has(step) !== true) {
        const observation = names.fresh('_builderObservation');
        observationBefore.set(step, [statement('const $$observation = $$runtime.observeMutation($$reads, $$callbacks);', {
          observation, runtime,
          reads: b.ArrayExpression({ elements: targets.map((target) => {
            const value = values.get(target) ?? expression('$$binding', { binding: target.binding.name });

            return expression('() => $$value', { value });
          }) }),
          callbacks: b.ArrayExpression({ elements: callbacks }),
        })]);
        observationAfter.set(step, [statement('$$observation.finish();', { observation })]);
      }
      if (is.VariableDeclarator(step)) {
        trackInitializer(group, step);
      }
    }
  }

  const active = (targets: readonly BindingNode[]): Expression => {
    return targets.reduce<Expression>((left, target) => {
      const flag = takeovers.flags.get(target);
      const enabled = observed.get(target);
      let right = flag === undefined ? expression('true') : expression('!$$flag', { flag });
      if (enabled !== undefined) right = expression('$$right && $$enabled', { right, enabled });
      return b.LogicalExpression({ operator: '||', left, right });
    }, expression('false'));
  };

  for (const group of plan.memos) {
    const changed = names.fresh('_recompute');
    dirty.set(group, changed);
    const conditions = [];
    for (const step of group.steps) {
      // Its whole condition: an input may be another member of this group, which the
      // group's own inputs leave out (`first.get(key)` after `first.set(key, 2)`).
      const collector = initialTracking.get(step);
      if (collector !== undefined) conditions.push(collector.changed);
    }
    if (group.dynamic) {
      const computation = names.fresh('_computation');
      tracking.set(group, computation);
      conditions.push(expression('$$computation.changed()', { computation }));
    }
    for (const input of group.inputs) {
      const version = versions.get(input);
      if (version === undefined) continue;
      const seen = names.fresh('_from');
      snapshots.push(statement('let $$seen = $$version;', { seen, version }));
      conditions.push(expression('$$seen !== $$version', { seen, version }));
      settle(group, statement('$$seen = $$version;', { seen, version }));
    }
    for (const memo of group.computations) {
      for (const target of memo.targets) {
        const taken = takeovers.flags.get(target);
        const enabled = observed.get(target);
        if (taken === undefined && enabled === undefined) continue;
        const seen = names.fresh('_fromTaken');
        const version = versions.get(target)!;
        snapshots.push(statement('let $$seen = $$version;', { seen, version }));
        // A later override is now an external input for active siblings of a
        // shared builder, even though it was originally an internal output.
        const external = taken === undefined ? expression('false') : expression('$$taken', { taken });
        const held = enabled === undefined ? external : expression('$$external || !$$enabled', { external, enabled });
        conditions.push(expression('($$held) && $$seen !== $$version', { held, seen, version }));
        settle(group, statement('$$seen = $$version;', { seen, version }));
      }
    }
    const condition = conditions.reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }), expression('false'));
    checks.push(statement('let $$changed = $$condition;', { changed, condition }));
    // A `var` declared inside its builder changes when that builder replays.
    const declaredBy = new Map<Node, Statement[]>();
    for (const memo of group.computations) {
      if (!memo.nested) continue;
      const declaring = memo.builders.find((builder) => {
        return memo.declarator.start >= builder.start && memo.declarator.end <= builder.end;
      })!;
      const bumps = memo.targets.filter((target) => !takeovers.targets.has(target))
        .map((target) => statement('$$version++;', { version: versions.get(target)! }));
      declaredBy.set(declaring, [...(declaredBy.get(declaring) ?? []), ...bumps]);
    }
    for (const memo of group.computations) {
      if (memo.nested) continue;
      // Later body writes can build this binding. Its snapshot initializer is
      // still read once, unless its first value is waiting for a source.
      if (snapshotInitializers.has(memo.declarator) && !pendingSteps.has(memo.declarator)) continue;
      const replacements = new Map(replayReplacements);
      for (const target of memo.targets) {
        const receiver = takeovers.targets.get(target);
        if (receiver === undefined) continue;
        for (const declaration of target.binding.declarations) replacements.set(declaration, receiver);
      }
      const only = memo.targets.length === 1 ? memo.targets[0]! : null;
      const fields = only !== null && !takeovers.targets.has(only) ? memo.fields : undefined;

      // A field that reads nothing is never computed again: `{ id: nextId++ }` runs once.
      const changing = (fields ?? []).filter((field) => field.unseen || field.inputs.some((input) => versions.has(input)));
      for (const field of fields ?? []) {
        // Reading a name or creating a function does nothing, and neither `{ token }` nor
        // `{ run() {} }` has a value that could be anything else.
        if (changing.includes(field) || is.Identifier(field.value) || is.Function(field.value)) continue;
        replacements.set(field.value, expression('void 0'));
      }

      const declarator = copy(memo.declarator, replacements);
      walk(declarator.id, { Property(node) { if (node.shorthand) node.shorthand = false; } });
      const value = declarator.init ?? expression('void 0');
      const assign = statement('($$target = $$value);', { target: declarator.id, value });
      const body = [assign];
      if (fields !== undefined) {
        // Each key is listed only when what its own value reads has changed.
        const keys = changing.map((field) => {
          const name = JSON.stringify(field.key);
          if (field.unseen) return expression(name);

          const moved = field.inputs.flatMap((input) => {
            const version = versions.get(input);
            if (version === undefined) return [];

            const seen = names.fresh('_fieldFrom');
            snapshots.push(statement('let $$seen = $$version;', { seen, version }));
            settle(group, statement('$$seen = $$version;', { seen, version }));
            return [expression('$$seen !== $$version', { seen, version })];
          }).reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
          return expression(`($$moved) && ${name}`, { moved });
        });
        body[0] = statement('($$target = $$runtime.mergeFields($$target, $$value, $$keys, () => { $$version++; }));', {
          target: declarator.id, value, runtime, version: versions.get(only!)!,
          keys: b.ArrayExpression({ elements: keys }),
        });
      } else if (only !== null && !takeovers.targets.has(only) && is.Identifier(declarator.id) && memo.builders.length === 0 && !group.dynamic) {
        // Computing the same primitive again is not a change (`wiki/decisions.md`, 2026-11-05).
        // With later statements building it, or readiness, this is not its final value.
        const before = names.fresh('_before');
        body.unshift(statement('const $$before = $$target;', { before, target: declarator.id.name }));
        body.push(statement('if (!$$runtime.unchangedWrite($$before, $$target)) $$version++;', {
          before, target: declarator.id.name, runtime, version: versions.get(only)!,
        }));
      } else {
        for (const target of memo.targets) {
          if (takeovers.targets.has(target)) continue;
          body.push(statement('$$version++;', { version: versions.get(target)! }));
        }
      }
      steps.set(memo.declarator, { group, body });
    }
    for (const builder of group.steps) {
      if (is.VariableDeclarator(builder)) continue;
      let body = copy(builder, replayReplacements) as Statement;
      // Replay runs in `_update`; a `var` here is the component's, declared by setup.
      liftVarDeclarations(body);
      // Keep an authored exception boundary in one place when setup and replay
      // execute the same builder. An arrow retains lexical this/arguments/super.
      if (is.TryStatement(builder) && canShareBuilder(builder)) {
        const run = names.fresh('_build');
        setup.push(statement('const $$run = () => { $$body };', { run, body }));
        body = statement('$$run();', { run });
        sharedBuilders.set(builder, body);
      }
      steps.set(builder, { group, body: [body, ...(declaredBy.get(builder) ?? [])] });
    }
  }

  // Settle pending recomputations before replay starts. This handles a loop
  // accumulator declared before its input, and cyclic builder groups, without
  // expanding transitive source reads into every memo. A taken binding cuts its
  // upstream edge: downstream calls then run only when its held value changes.
  const propagate = names.fresh('_propagate');
  const propagation: Statement[] = [];
  for (const group of plan.memos) {
    for (const dependency of group.upstream) {
      const changed = dirty.get(group)!;
      const upstream = dirty.get(plan.memos[dependency.group]!)!;
      propagation.push(statement(`if (!$$changed && $$upstream && $$active) {
        $$changed = true;
        $$propagate = true;
      }`, { changed, upstream, active: active([dependency.binding]), propagate }));
    }
    const computation = tracking.get(group);
    if (computation === undefined) continue;
    for (const upstreamGroup of plan.memos) {
      if (upstreamGroup === group) continue;
      for (const memo of upstreamGroup.computations) {
        for (const target of memo.targets) {
          const key = trackKeys.get(target);
          if (key === undefined) continue;
          const collectors = [computation, ...group.steps.flatMap((step) => {
            const collector = initialTracking.get(step);
            return collector === undefined ? [] : [collector.computation];
          })];
          const depends = collectors.map((computation) => expression('$$computation.dependsOn($$key)', { computation, key }))
            .reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
          propagation.push(statement(`if (!$$changed && $$upstream && $$active && $$depends) {
            $$changed = true; $$propagate = true;
          }`, {
            changed: dirty.get(group)!, upstream: dirty.get(upstreamGroup)!,
            active: active([target]), depends, propagate,
          }));
        }
      }
    }
  }
  if (propagation.length > 0) {
    checks.push(statement('let $$propagate = true;', { propagate }));
    checks.push(b.WhileStatement({
      test: b.Identifier({ name: propagate }),
      body: b.BlockStatement({ body: [statement('$$propagate = false;', { propagate }), ...propagation] }),
    }));
  }

  const planned = new Set(plan.memos.flatMap((group) => group.computations.map((memo) => memo.declarator)));
  // Capture opaque dependencies across every source-ordered step of a group.
  // Each step enters the same collector; snapshots settle after the final step.
  const collectors = new Map<Node, { computation: string; first: boolean; last: boolean }[]>();
  for (const group of plan.memos) {
    const computation = tracking.get(group);
    if (computation === undefined) continue;
    for (const [index, step] of group.steps.entries()) {
      const list = collectors.get(step) ?? [];
      list.push({ computation, first: index === 0, last: index === group.steps.length - 1 });
      collectors.set(step, list);
    }
  }
  // Collectors are declared before any initializer uses them.
  for (const computation of tracking.values()) {
    setup.push(statement(notify === undefined
      ? 'const $$computation = $$runtime.createComputation();'
      : `const $$computation = $$runtime.createComputation($$batch.mark${notify.entity === undefined ? '' : ', $$entity'});`, {
      computation, runtime, ...notify,
    }));
  }
  // Body statements that build nothing run again when what they read changes (`watched.ts`).
  // Each records the versions of its inputs once it has run, so its own writes are not changes,
  // and a computation collects what it reads out of sight (another module's state, a call the
  // compiler cannot see into), dropping what it wrote itself when it ends.
  const watches = new Map<Node, { computation?: string; snapshots: { version: string; seen: string }[]; possible: boolean }>();
  for (const entry of plan.watched ?? []) {
    const snapshots = entry.inputs.flatMap((input) => {
      const version = versions.get(input);
      if (version === undefined) return [];
      const seen = names.fresh('_ranWith');
      setup.push(statement('let $$seen = -1;', { seen }));
      return [{ version, seen }];
    });
    let computation: string | undefined;
    // A statement that may build a value runs inside its group's collector, whose observation of
    // what it builds must stay the innermost frame: it is checked by its inputs' versions alone.
    if (!entry.possible && (entry.opaque || entry.inputs.some((input) => !versions.has(input)))) {
      computation = names.fresh('_statementReads');
      setup.push(statement(notify === undefined
        ? 'const $$computation = $$runtime.createComputation();'
        : `const $$computation = $$runtime.createComputation($$batch.mark${notify.entity === undefined ? '' : ', $$entity'});`, {
        computation, runtime, ...notify,
      }));
    }
    if (snapshots.length > 0 || computation !== undefined) {
      watches.set(entry.statement, { ...(computation === undefined ? {} : { computation }), snapshots, possible: entry.possible });
    }
  }
  const watchBefore = (root: Node): Statement[] => {
    const computation = watches.get(root)?.computation;
    return computation === undefined ? [] : [statement('$$computation.begin();', { computation })];
  };
  /** `shares`: inside a group's collector, which also needs what the statement read. */
  const watchAfter = (root: Node, shares: boolean): Statement[] => {
    const watch = watches.get(root);
    if (watch === undefined) return [];
    const result: Statement[] = [];
    if (watch.computation !== undefined) {
      if (shares) {
        // The collector around it gets every read, its own writes included, as it did before the
        // statement had a computation: leave the frame, share, and only then settle, which drops
        // what the statement wrote from its own inputs.
        result.push(statement('$$computation.end(false);', { computation: watch.computation }));
        result.push(statement('$$computation.share();', { computation: watch.computation }));
      }
      result.push(statement('$$computation.end();', { computation: watch.computation }));
    }
    for (const { seen, version } of watch.snapshots) result.push(statement('$$seen = $$version;', { seen, version }));
    return result;
  };
  /** Whether a value the watched statement read changed since it last ran. */
  const watchChanged = (root: Node): Expression | undefined => {
    const watch = watches.get(root);
    if (watch === undefined) return undefined;
    const conditions = watch.snapshots.map(({ seen, version }) => expression('$$seen !== $$version', { seen, version }));
    if (watch.computation !== undefined) conditions.push(expression('$$computation.changed()', { computation: watch.computation }));
    return conditions.reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
  };

  const before = (root: Node) => {
    const result = (collectors.get(root) ?? []).map(({ computation, first }) => statement(`$$computation.begin(${first});`, { computation }));
    const initializer = initialTracking.get(root);
    if (initializer !== undefined) result.push(statement('$$computation.begin();', { computation: initializer.computation }));
    // Innermost: what the statement reads is its own, and is shared with the collectors above.
    result.push(...watchBefore(root));
    return result;
  };
  const after = (root: Node) => {
    const result: Statement[] = [...watchAfter(root, collectors.has(root) || initialTracking.has(root))];
    const initializer = initialTracking.get(root);
    if (initializer !== undefined) result.push(statement('$$computation.end();', { computation: initializer.computation }));
    result.push(...(collectors.get(root) ?? []).map(({ computation, last }) => statement(`$$computation.end(${last});`, { computation })));
    return result;
  };
  // A deferred segment settles a group's snapshots when it completes the
  // group's last step, so reaching it does not count as a later change.
  const settledBy = new Map<Statement, MemoGroupPlan[]>();
  for (const group of plan.memos) {
    const around = group.steps.map(deferredAround);
    if (around.length === 0 || around.some((statement) => statement === undefined)) continue;
    const last = around.reduce((latest, statement) => statement!.start > latest!.start ? statement : latest)!;
    settledBy.set(last, [...(settledBy.get(last) ?? []), group]);
  }

  const deferredCode = new Map<Statement, Statement[]>();
  for (const original of plan.setup) {
    const isDeferred = deferred.statements.has(original);
    const target: Statement[] = isDeferred ? [] : setup;
    if (isDeferred) deferredCode.set(original, target);

    if (isDeferred && is.FunctionDeclaration(original)) {
      // JavaScript creates a declared function on entry to its scope.
      setup.push(copy(original, mountReplacements));
    } else if (!is.VariableDeclaration(original)) {
      const body = sharedBuilders.get(original) ?? copy(original, mountReplacements);
      if (isDeferred) {
        // It runs inside the selector, but its `var`s belong to the component.
        const declared = liftVarDeclarations(body);
        if (declared.length > 0) setup.push(statement(`var ${declared.join(', ')};`, {}));
      }
      target.push(...before(original), ...(observationBefore.get(original) ?? []),
        ...(isDeferred ? hoistClass(body, setup) : [body]), ...(observationAfter.get(original) ?? []), ...after(original));
    } else {
      // Splitting a declaration preserves evaluation order and the enclosing
      // lexical scope, including TDZs and defaults referring to earlier names.
      for (const declarator of original.declarations) {
        const declaration = copy(original, mountReplacements);
        declaration.declarations = [copy(declarator, mountReplacements)];
        if (planned.has(declarator) && declaration.kind === 'const') declaration.kind = 'let';
        target.push(...before(declarator), ...(observationBefore.get(declarator) ?? []),
          ...(isDeferred ? hoistDeclaration(declaration, setup) : [declaration]),
          ...(observationAfter.get(declarator) ?? []), ...after(declarator));
      }
    }
    for (const group of settledBy.get(original) ?? []) {
      target.push(...(finishByGroup.get(group) ?? []));
    }
  }
  const replay = [...steps].sort(([left], [right]) => left.start - right.start).map(([original, step]) => {
    const outputs = step.group.outputs.get(original)!;
    const possible = step.group.possibleOutputs.get(original) ?? [];
    const definite = outputs.filter((target) => !possible.includes(target));
    let eligible = possibleFlags.has(original)
      ? expression('$$definite || ($$used && $$possible)', {
        definite: active(definite), used: possibleFlags.get(original)!, possible: active(possible),
      }) : active(outputs);
    const initializer = initialTracking.get(original);
    if (initializer !== undefined) {
      const used = possibleFlags.get(original);
      // A possible builder that did change this value builds it from here on: replaying
      // that builder needs the initial value again.
      const memo = step.group.computations.find((computation) => computation.declarator === original);
      const isSource = memo?.targets.some((target) => target.kind === 'Source') ?? false;
      const changed = isSource ? initializer.changed : [...(memo?.possibleBuilders.keys() ?? [])].reduce((left, builder) => {
        const flag = possibleFlags.get(builder);
        return flag === undefined ? left : expression('$$left || $$flag', { left, flag });
      }, initializer.changed);

      if (used === undefined) {
        eligible = expression('($$changed) && $$definite', {
          changed,
          definite: active(definite),
        });
      } else {
        eligible = expression('($$used && $$possible) || (($$changed) && $$definite)', {
          used,
          possible: active(possible),
          changed,
          definite: active(definite),
        });
      }
    }
    const pending = pendingSteps.get(original);

    if (pending !== undefined) {
      // An opaque builder that has not run yet cannot have demonstrated a
      // mutation. Its blocked first execution still has to be retried.
      const untaken = outputs.map((target) => {
        const taken = takeovers.flags.get(target);

        return taken === undefined ? expression('true') : expression('!$$taken', { taken });
      }).reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }), expression('false'));

      const retry = expression('$$pending && $$active', {
        pending,
        active: untaken,
      });
      eligible = snapshotInitializers.has(original)
        ? retry
        : expression('$$eligible || ($$retry)', { eligible, retry });
    }
    let test = expression('$$changed && $$active', {
      changed: dirty.get(step.group)!, active: eligible,
    });
    // A step after a return computes nothing until control first reaches it.
    const around = deferredAround(original);
    if (around !== undefined) {
      test = expression('$$reached && $$test', { reached: deferred.flags[deferred.statements.get(around)!]!, test });
    }
    // A statement that may build a value, not yet seen to, also runs again when what it read
    // changed (`watched.ts`), observed as on its first run, since this run may build it.
    const watched = watches.get(original)?.possible === true ? watchChanged(original) : undefined;
    const used = possibleFlags.get(original);
    const alternate = watched === undefined ? null : b.IfStatement({
      test: used === undefined ? watched : expression('!$$used && ($$watched)', { used, watched }),
      consequent: b.BlockStatement({ body: [
        ...watchBefore(original),
        ...(observationBefore.get(original) ?? []),
        ...step.body,
        ...(observationAfter.get(original) ?? []),
        ...watchAfter(original, false),
      ] }),
      alternate: null,
    });
    return [original.start, b.IfStatement({
      test,
      consequent: b.BlockStatement({ body: [
        ...before(original),
        ...(pendingSteps.has(original) ? observationBefore.get(original) ?? [] : []),
        ...step.body,
        ...(pendingSteps.has(original) ? observationAfter.get(original) ?? [] : []),
        ...after(original),
      ] }),
      alternate,
    })] as const;
  });

  // A statement that builds nothing runs again on its own, in its authored place among the steps.
  for (const watched of plan.watched ?? []) {
    const changed = watchChanged(watched.statement);
    if (changed === undefined || watched.possible) continue;
    const body = copy(watched.statement, mountReplacements);
    // Replay runs in `_update`; a `var` here is the component's, declared by setup.
    liftVarDeclarations(body);
    replay.push([watched.statement.start, b.IfStatement({
      test: changed,
      consequent: b.BlockStatement({ body: [...watchBefore(watched.statement), body, ...watchAfter(watched.statement, false)] }),
      alternate: null,
    })]);
  }
  replay.sort(([left], [right]) => left - right);
  return { setup, snapshots, deferred: deferredCode, update: [...checks, ...replay.map(([, replayed]) => replayed), ...finish] };
}

/**
 * A deferred declaration's names live in the component's scope, where every
 * branch and handler can see them. The declaration becomes an assignment.
 */
function hoistDeclaration(declaration: Extract<Statement, { type: 'VariableDeclaration' }>, setup: Statement[]): Statement[] {
  const declarator = declaration.declarations[0]!;
  const declared = patternNames(declarator.id);
  if (declared.length > 0) {
    setup.push(statement(`${declaration.kind === 'var' ? 'var' : 'let'} ${declared.join(', ')};`, {}));
  }
  return [statement('($$target = $$value);', { target: declarator.id, value: declarator.init ?? expression('void 0') })];
}

/** A deferred class declaration: its name is hoisted, its class assigned when reached. */
function hoistClass(body: Statement, setup: Statement[]): Statement[] {
  if (!is.ClassDeclaration(body) || body.id === null) return [body];
  setup.push(statement(`let ${body.id.name};`, {}));
  // A class declaration and a class expression have the same fields.
  const value = { ...body, type: 'ClassExpression' } as unknown as Expression;
  return [statement('$$name = $$value;', { name: body.id.name, value })];
}

function canShareBuilder(root: Node): boolean {
  let safe = true;
  walk(root, { enter(node, context) {
    if (is.Function(node)) { context.skip(); return; }
    if (is.ReturnStatement(node) || is.AwaitExpression(node) || is.YieldExpression(node)
      || (is.VariableDeclaration(node) && node.kind === 'var')
      || (is.CallExpression(node) && is.Identifier(node.callee) && node.callee.name === 'eval')
      || is.BreakStatement(node) || is.ContinueStatement(node)) {
      safe = false;
      context.stop();
    }
  } });
  return safe;
}
