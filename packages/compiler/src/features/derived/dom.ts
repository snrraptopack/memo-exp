/** Version-checked native computations, replayed in their authored order. */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../../core/graph';
import type { ComponentPlan, MemoGroupPlan, MemoPlan } from '../../core/plan/model';
import type { ComponentBitmask, Names } from '../../core/emit/names';
import { bitmaskBumpStatements, bitmaskTest } from '../../core/emit/names';
import { copy } from '../../core/emit/copy';
import { expression, numberLiteral, statement } from '../../core/emit/quote';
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

/** The generated names of a group whose values are made anew one by one, and the bit of each value. */
interface PartialGroup {
  readonly steps: string;
  readonly again: string;
  readonly bits: ReadonlyMap<BindingNode, number>;
  /** The component's mask word that has these very bits, or null where they are the group's own. */
  readonly word: string | null;
}

export function emitMemos(
  plan: Pick<ComponentPlan, 'setup' | 'memos' | 'watched' | 'primitive'>, versions: ReadonlyMap<BindingNode, string>, names: Names,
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
  bitmask?: ComponentBitmask,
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

  // Groups of which an update makes only some values anew (`MemoGroupPlan.mutual`): each value is a bit, and the runtime
  // follows them through the steps (`runtime/src/build-group.ts`).
  const partial = new Map<MemoGroupPlan, PartialGroup>();
  for (const group of plan.memos) {
    const targets = group.computations.flatMap((memo) => memo.targets);
    const plain = group.computations.every((memo) => {
      return !memo.nested && !memo.targets.some((target) => target.kind === 'Source')
        && !(is.CallExpression(memo.declarator.init) && snapshotCalls(memo.targets[0]!.binding.file).includes(memo.declarator.init));
    });
    // A step that waits is tried again on its own terms: such a group is made anew as a whole.
    if (group.mutual === undefined || !plain || targets.length > 30
      || group.steps.some((step) => pendingSteps.has(step) || deferredAround(step) !== undefined)) continue;

    const slots = targets.map((target) => bitmask?.slots.get(target));
    const shared = slots.every((slot) => slot !== undefined && slot.word === slots[0]!.word);
    partial.set(group, {
      steps: names.fresh('_steps'),
      again: names.fresh('_again'),
      bits: new Map(targets.map((target, index) => [target, shared ? slots[index]!.bit : 1 << index])),
      word: shared ? bitmask!.words[slots[0]!.word]!.mask : null,
    });
  }
  const bitsOf = (group: PartialGroup, targets: Iterable<BindingNode>): number => {
    return [...targets].reduce((bits, target) => bits | (group.bits.get(target) ?? 0), 0);
  };

  /**
   * The values of its own that a group reads, and compares by their versions (`MemoGroupPlan.mutual`). One that only a
   * function reads there (`moods.map((mood) => days.filter(…))`) is not known here, and stays an input of the run.
   */
  const comparedHere = (group: MemoGroupPlan): readonly BindingNode[] => {
    const targets = group.computations.flatMap((memo) => memo.targets);
    if (targets.length === 1) return targets;
    return partial.has(group) ? [...new Set([...group.mutual!.values()].flatMap(({ reads }) => reads))] : [];
  };
  /** `createComputation(…)` for a group. */
  const createCollector = (group: MemoGroupPlan): Expression => {
    const create = notify === undefined
      ? expression('$$runtime.createComputation()', { runtime })
      : expression(`$$runtime.createComputation($$batch.mark${notify.entity === undefined ? '' : ', $$entity'})`, { runtime, ...notify });
    const keys = comparedHere(group).flatMap((target) => trackKeys.get(target) ?? []);
    return keys.length === 0 ? create : expression('$$create.builds($$keys)', {
      create, keys: b.ArrayExpression({ elements: keys.map((key) => b.Identifier({ name: key })) }),
    });
  };
  /** Compares which object a held input is, where another input's version is compared. */
  const heldChange = (group: MemoGroupPlan, input: BindingNode): Expression => {
    const seen = names.fresh('_heldFrom');
    const value = () => copy(values.get(input) ?? b.Identifier({ name: input.binding.name })) as Expression;
    snapshots.push(statement('let $$seen = $$value;', { seen, value: value() }));
    settle(group, statement('$$seen = $$value;', { seen, value: value() }));
    return expression('$$seen !== $$value', { seen, value: value() });
  };

  const trackInitializer = (
    group: MemoGroupPlan,
    step: Extract<Node, { type: 'VariableDeclarator' }>,
  ): void => {
    if (initialTracking.has(step) || snapshotInitializers.has(step)) {
      return;
    }

    const computation = names.fresh('_initializerComputation');
    setup.push(statement('const $$computation = $$create;', { computation, create: createCollector(group) }));

    const conditions: Expression[] = [expression('$$computation.changed()', { computation })];
    const memo = group.computations.find((memo) => memo.declarator === step);

    // Track the initializer's own inputs separately from the group's. A source
    // completion changes its output version, but does not create another request.
    const within = partial.get(group);
    const ownInputs = (memo?.initializerInputs ?? memo?.inputs ?? []).filter((input) => within?.bits.has(input) !== true);
    for (const input of ownInputs) {
      if (group.held?.inputs.has(input) === true && versions.has(input)) conditions.push(heldChange(group, input));
    }
    const initInputs = ownInputs.filter((input) => group.held?.inputs.has(input) !== true);
    if (bitmask !== undefined) {
      const maskTest = bitmaskTest(bitmask, initInputs);
      if (maskTest !== null) {
        conditions.push(expression(maskTest));
      }
    } else {
      for (const input of initInputs) {
        const version = versions.get(input);

        if (version === undefined) {
          continue;
        }

        const seen = names.fresh('_initializerFrom');

        snapshots.push(statement('let $$seen = $$version;', { seen, version }));
        conditions.push(expression('$$seen !== $$version', { seen, version }));
        settle(group, statement('$$seen = $$version;', { seen, version }));
      }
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

    const within = partial.get(group);
    if (within !== undefined) {
      const steps = group.steps.map((step) => {
        const { reads, edits } = group.mutual!.get(step)!;
        const possible = group.possibleOutputs.get(step) ?? [];
        const makes = group.outputs.get(step)!.filter((target) => !possible.includes(target));
        return `[${bitsOf(within, reads)}, ${bitsOf(within, edits)}, ${bitsOf(within, makes)}, 0]`;
      });
      setup.push(statement(`const $$steps = [${steps.join(', ')}];`, { steps: within.steps }));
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
        const seen = within === undefined ? ''
          : ` ${within.steps}[${group.steps.indexOf(step as MemoGroupPlan['steps'][number])}][3] |= ${within.bits.get(target)!};`;
        const tail = seen + (also === undefined ? '' : ' $$also;');
        return expression(enabled === undefined
          ? `() => { $$used = true;${tail} }`
          : `() => { $$used = true; $$enabled = true;${tail} }`, {
          used, ...(also === undefined ? {} : { also }), ...(enabled === undefined ? {} : { enabled }),
        });
      });
      // A step proven to build nothing has nothing to find, so its flags simply stay false.
      if (group.idleBuilders?.has(step) !== true) {
        const observation = names.fresh('_builderObservation');
        const observe = group.reportingBuilders?.has(step) === true ? 'observeCompiled' : 'observeMutation';
        observationBefore.set(step, [statement(`const $$observation = $$runtime.${observe}($$reads, $$callbacks);`, {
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

  const isDeferredGroup = (group: MemoGroupPlan): boolean => {
    return group.steps.some((step) => deferredAround(step) !== undefined);
  };

  const active = (targets: readonly BindingNode[]): Expression => {
    if (targets.length === 0) return expression('false');
    const parts: Expression[] = [];
    for (const target of targets) {
      const flag = takeovers.flags.get(target);
      const enabled = observed.get(target);
      if (flag === undefined && enabled === undefined) return expression('true');
      if (flag !== undefined && enabled !== undefined) {
        parts.push(expression('!$$flag && $$enabled', { flag: copy(flag), enabled }));
      } else if (flag !== undefined) {
        parts.push(expression('!$$flag', { flag: copy(flag) }));
      } else {
        parts.push(expression('$$enabled', { enabled: enabled! }));
      }
    }
    return disjoin(parts);
  };

  /** Whether this update makes `target` of `group` anew, or may. */
  const remade = (group: MemoGroupPlan, target: BindingNode): Expression => {
    const whole = b.Identifier({ name: dirty.get(group)! });
    const within = partial.get(group);
    return within === undefined ? whole
      : expression(`($$whole || $$again & ${within.bits.get(target) ?? 0})`, { whole, again: within.again });
  };
  /** Which values of a partial group a handler has assigned, or null where none can be. */
  const takenBits = (group: PartialGroup): Expression | null => {
    const parts = [...group.bits].flatMap(([target, bit]) => {
      const flag = takeovers.flags.get(target);
      return flag === undefined ? [] : [expression(`($$flag ? ${bit} : 0)`, { flag: copy(flag) })];
    });
    return parts.length === 0 ? null : parts.reduce((left, right) => b.BinaryExpression({ operator: '|', left, right }));
  };
  /** `let _again = madeAgain(_steps, edited)`: the values that the edits since the last update make anew. */
  const editedAgain = (group: MemoGroupPlan, within: PartialGroup): Statement => {
    const read = new Set([...group.mutual!.values()].flatMap(({ edits }) => edits));
    if (read.size === 0) return statement('let $$again = 0;', { again: within.again });
    const edited = within.word !== null
      ? expression(`$$mask & ${bitsOf(within, read)}`, { mask: within.word })
      : [...read].map((target) => {
        const bit = within.bits.get(target)!;
        const slot = bitmask?.slots.get(target);
        if (slot !== undefined) return expression(`($$mask & ${slot.bit} ? ${bit} : 0)`, { mask: bitmask!.words[slot.word]!.mask });

        const seen = names.fresh('_fromEdited');
        const version = versions.get(target)!;
        snapshots.push(statement('let $$seen = $$version;', { seen, version }));
        settle(group, statement('$$seen = $$version;', { seen, version }));
        return expression(`($$seen !== $$version ? ${bit} : 0)`, { seen, version });
      }).reduce<Expression>((left, right) => b.BinaryExpression({ operator: '|', left, right }), numberLiteral(0));
    const taken = takenBits(within);
    return taken === null
      ? statement('let $$again = $$runtime.madeAgain($$steps, $$edited);', { again: within.again, runtime, steps: within.steps, edited })
      : statement('let $$again = $$runtime.madeAgain($$steps, $$edited, 0, $$taken);', {
        again: within.again, runtime, steps: within.steps, edited, taken,
      });
  };
  /**
   * Once it is known whether something outside the group changed: the values made anew then. An initializer is run for
   * its own inputs, and with each step that was seen to build its value.
   */
  const wholeAgain = (group: MemoGroupPlan, within: PartialGroup): Statement => {
    const starts = group.computations.map((memo) => {
      const bits = bitsOf(within, memo.targets);
      const collector = initialTracking.get(memo.declarator);
      if (collector === undefined) return numberLiteral(bits);

      const reasons: Expression[] = [collector.changed];
      for (const step of [memo.declarator, ...memo.possibleBuilders.keys()]) {
        const used = possibleFlags.get(step);
        if (used !== undefined) reasons.push(b.Identifier({ name: used }));
      }
      // Its group comes first where the steps of both alternate, so its versions do not tell yet.
      for (const dependency of group.upstream) {
        if (memo.initializerInputs?.includes(dependency.binding) === true && !canElidePropagation) {
          reasons.push(remade(plan.memos[dependency.group]!, dependency.binding));
        }
      }
      return expression(`($$reasons ? ${bits} : 0)`, { reasons: disjoin(reasons) });
    }).reduce<Expression>((left, right) => b.BinaryExpression({ operator: '|', left, right }), b.Identifier({ name: within.again }));
    const taken = takenBits(within);
    return statement(`if ($$whole) $$again = $$runtime.madeAgain($$steps, 0, $$starts${taken === null ? '' : ', $$taken'});`, {
      whole: dirty.get(group)!, again: within.again, runtime, steps: within.steps, starts, ...(taken === null ? {} : { taken }),
    });
  };

  const sharedFrom = new Map<string, string>();
  const groupConditions = new Map<MemoGroupPlan, Expression>();
  const groupVersionTerms = new Map<MemoGroupPlan, readonly string[]>();

  for (const group of plan.memos) {
    const changed = names.fresh('_recompute');
    dirty.set(group, changed);
    const conditions: Expression[] = [];
    const versionTerms: string[] = [];
    let onlyVersionComparisons = true;
    const deferredGroup = isDeferredGroup(group);

    for (const step of group.steps) {
      // Its whole condition: an input may be another member of this group, which the
      // group's own inputs leave out (`first.get(key)` after `first.set(key, 2)`).
      const collector = initialTracking.get(step);
      if (collector !== undefined) {
        conditions.push(collector.changed);
        onlyVersionComparisons = false;
      }
    }
    if (group.dynamic) {
      const computation = names.fresh('_computation');
      tracking.set(group, computation);
      conditions.push(expression('$$computation.changed()', { computation }));
      onlyVersionComparisons = false;
    }
    const editedInputs = group.inputs.filter((input) => group.held?.inputs.has(input) !== true);
    for (const input of group.inputs) {
      if (editedInputs.includes(input) || !versions.has(input)) continue;
      conditions.push(heldChange(group, input));
      onlyVersionComparisons = false;
    }
    if (bitmask !== undefined) {
      const maskTest = bitmaskTest(bitmask, editedInputs);
      if (maskTest !== null) {
        conditions.push(expression(maskTest));
        versionTerms.push(`mask:${maskTest}`);
      }
    } else {
      for (const input of editedInputs) {
        const version = versions.get(input);
        if (version === undefined) continue;
        let seen: string;
        if (!deferredGroup) {
          const existing = sharedFrom.get(version);
          if (existing !== undefined) {
            seen = existing;
          } else {
            seen = names.fresh('_from');
            sharedFrom.set(version, seen);
            snapshots.push(statement('let $$seen = $$version;', { seen, version }));
            finish.push(statement('$$seen = $$version;', { seen, version }));
          }
        } else {
          seen = names.fresh('_from');
          snapshots.push(statement('let $$seen = $$version;', { seen, version }));
          settle(group, statement('$$seen = $$version;', { seen, version }));
        }
        conditions.push(expression('$$seen !== $$version', { seen, version }));
        versionTerms.push(`${seen}!==${version}`);
      }
    }
    const allGroupTargets = new Set(group.computations.flatMap((memo) => memo.targets));
    for (const memo of partial.has(group) ? [] : group.computations) {
      for (const target of memo.targets) {
        const taken = takeovers.flags.get(target);
        const enabled = observed.get(target);
        if (taken === undefined && enabled === undefined) continue;
        // A single-target takeover group has no sibling to feed once taken, so
        // `(_store.taken) && ...` would be tautologically false inside `!_store.taken`.
        if (enabled === undefined && allGroupTargets.size === 1) continue;
        const external = taken === undefined ? expression('false') : copy(taken);
        const held = enabled === undefined ? external : disjoin([external, expression('!$$enabled', { enabled })]);
        const targetSlot = bitmask?.slots.get(target);
        if (targetSlot !== undefined) {
          conditions.push(expression('($$held) && ($$mask & $$bit)', {
            held, mask: bitmask!.words[targetSlot.word]!.mask, bit: numberLiteral(targetSlot.bit),
          }));
        } else {
          const seen = names.fresh('_fromTaken');
          const version = versions.get(target)!;
          snapshots.push(statement('let $$seen = $$version;', { seen, version }));
          // A later override is now an external input for active siblings of a
          // shared builder, even though it was originally an internal output.
          conditions.push(expression('($$held) && $$seen !== $$version', { held, seen, version }));
          settle(group, statement('$$seen = $$version;', { seen, version }));
        }
        onlyVersionComparisons = false;
      }
    }
    const condition = disjoin(conditions);
    groupConditions.set(group, condition);
    if (onlyVersionComparisons && versionTerms.length > 0) {
      groupVersionTerms.set(group, versionTerms);
    }
    // A `var` declared inside its builder changes when that builder replays.
    const declaredBy = new Map<Node, Statement[]>();
    for (const memo of group.computations) {
      if (!memo.nested) continue;
      const declaring = memo.builders.find((builder) => {
        return memo.declarator.start >= builder.start && memo.declarator.end <= builder.end;
      })!;
      const activeTargets = memo.targets.filter((target) => !takeovers.targets.has(target));
      const bumps = bitmask === undefined
        ? activeTargets.map((target) => statement('$$version++;', { version: versions.get(target)! }))
        : bitmaskBumpStatements(bitmask, activeTargets, versions, 'mask');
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
        // A guarded object is first made here, once what it reads has loaded: then every field is.
        const waits = memo.declarator.init !== null && replayReplacements.has(memo.declarator.init) && is.Identifier(memo.declarator.id);
        replacements.set(field.value, waits
          ? expression('$$runtime.hasFields($$target) ? void 0 : $$value', {
            runtime, target: (memo.declarator.id as { name: string }).name, value: copy(field.value, replayReplacements),
          })
          : expression('void 0'));
      }

      const declarator = copy(memo.declarator, replacements);
      walk(declarator.id, { Property(node) { if (node.shorthand) node.shorthand = false; } });
      const value = declarator.init ?? expression('void 0');
      const assign = statement(is.Identifier(declarator.id) ? '$$target = $$value;' : '($$target = $$value);', { target: declarator.id, value });
      const body = [assign];
      if (fields !== undefined) {
        // Each key is listed only when what its own value reads has changed.
        const keys = changing.map((field) => {
          const name = JSON.stringify(field.key);
          if (field.unseen) return expression(name);

          if (bitmask !== undefined) {
            const moved = bitmaskTest(bitmask, field.inputs);
            return moved === null ? expression('false') : expression(`(${moved}) && ${name}`);
          }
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
        const mergeSlot = bitmask?.slots.get(only!);
        const mergeNotify = mergeSlot === undefined
          ? '$$version++;'
          : bitmask!.versioned.has(only!)
            ? '$$mask |= $$bit; $$version++;'
            : '$$mask |= $$bit;';
        body[0] = statement(`($$target = $$runtime.mergeFields($$target, $$value, $$keys, () => { ${mergeNotify} }));`, {
          target: declarator.id, value, runtime, version: versions.get(only!)!,
          mask: mergeSlot === undefined ? '' : bitmask!.words[mergeSlot.word]!.mask,
          bit: numberLiteral(mergeSlot?.bit ?? 0),
          keys: b.ArrayExpression({ elements: keys }),
        });
      } else if (only !== null && !takeovers.targets.has(only) && is.Identifier(declarator.id) && memo.builders.length === 0 && !group.dynamic) {
        // Computing the same primitive again is not a change (`wiki/decisions.md`, 2026-11-05).
        // With later statements building it, or readiness, this is not its final value.
        const before = names.fresh('_before');
        body.unshift(statement('const $$before = $$target;', { before, target: declarator.id.name }));
        const slot = bitmask?.slots.get(only);
        const bumpExpr = slot === undefined
          ? '$$version++;'
          : bitmask!.versioned.has(only)
            ? '{ $$mask |= $$bit; $$version++; }'
            : '$$mask |= $$bit;';
        const unchanged = plan.primitive?.has(only) === true
          ? `if (!Object.is($$before, $$target)) ${bumpExpr}`
          : `if (!$$runtime.unchangedWrite($$before, $$target)) ${bumpExpr}`;
        body.push(statement(unchanged, {
          before, target: declarator.id.name, runtime, version: versions.get(only)!,
          mask: slot === undefined ? '' : bitmask!.words[slot.word]!.mask, bit: numberLiteral(slot?.bit ?? 0),
        }));
      } else {
        const directTargets = memo.targets.filter((target) => !takeovers.targets.has(target));
        if (bitmask === undefined) {
          for (const target of directTargets) {
            body.push(statement('$$version++;', { version: versions.get(target)! }));
          }
        } else {
          body.push(...bitmaskBumpStatements(bitmask, directTargets, versions, 'mask'));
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

  const stepBounds = new Map<MemoGroupPlan, { readonly min: number; readonly max: number }>();
  for (const group of plan.memos) {
    if (group.steps.length === 0) continue;
    let min = Infinity;
    let max = -Infinity;
    for (const step of group.steps) {
      if (step.start < min) min = step.start;
      if (step.end > max) max = step.end;
    }
    stepBounds.set(group, { min, max });
  }

  // When every upstream group finishes strictly before its downstream group starts,
  // replay in source order already updates upstream versions first, so upfront
  // dirty flags and propagation loops are unnecessary.
  const canElidePropagation = (tracking.size === 0 || (bitmask !== undefined && plan.memos.every((group) => group.steps.length === 1)))
    && plan.memos.every((group) => {
    const bounds = stepBounds.get(group);
    return group.upstream.every((dependency) => {
      const upstream = plan.memos[dependency.group]!;
      const upstreamBounds = stepBounds.get(upstream);
      return bounds !== undefined
        && upstreamBounds !== undefined
        && upstreamBounds.max <= bounds.min
        && upstream.possibleOutputs.size === 0
        && !isDeferredGroup(group)
        && !isDeferredGroup(upstream)
        && versions.has(dependency.binding)
        && !upstream.steps.some((step) => snapshotInitializers.has(step) || pendingSteps.has(step) || initialTracking.has(step));
    });
  });

  // Settle pending recomputations before replay starts. This handles a loop
  // accumulator declared before its input, and cyclic builder groups, without
  // expanding transitive source reads into every memo. A taken binding cuts its
  // upstream edge: downstream calls then run only when its held value changes.
  const propagate = names.fresh('_propagate');
  if (!canElidePropagation) {
    for (const group of plan.memos) {
      checks.push(statement('let $$changed = $$condition;', {
        changed: dirty.get(group)!,
        condition: groupConditions.get(group)!,
      }));
      const within = partial.get(group);
      if (within !== undefined) checks.push(editedAgain(group, within));
    }
    const propagation: { readonly statement: Statement; readonly backEdge: boolean }[] = [];
    for (let groupIndex = 0; groupIndex < plan.memos.length; groupIndex++) {
      const group = plan.memos[groupIndex]!;
      for (const dependency of group.upstream) {
        const changed = dirty.get(group)!;
        const guard = conjoin([remade(plan.memos[dependency.group]!, dependency.binding), active([dependency.binding])]);
        propagation.push({
          backEdge: dependency.group >= groupIndex,
          statement: statement(`if (!$$changed && $$guard) {
            $$changed = true;
            $$propagate = true;
          }`, { changed, guard, propagate }),
        });
      }
      const computation = tracking.get(group);
      if (computation === undefined) continue;
      for (let upstreamIndex = 0; upstreamIndex < plan.memos.length; upstreamIndex++) {
        const upstreamGroup = plan.memos[upstreamIndex]!;
        if (upstreamGroup === group) continue;
        for (const memo of upstreamGroup.computations) {
          for (const target of memo.targets) {
            const key = trackKeys.get(target);
            if (key === undefined) continue;
            const collectors = [computation, ...group.steps.flatMap((step) => {
              const collector = initialTracking.get(step);
              return collector === undefined ? [] : [collector.computation];
            })];
            const depends = collectors.map((collector) => expression('$$computation.dependsOn($$key)', { computation: collector, key }))
              .reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
            const guard = conjoin([remade(upstreamGroup, target), active([target]), depends]);
            propagation.push({
              backEdge: upstreamIndex >= groupIndex,
              statement: statement(`if (!$$changed && $$guard) {
                $$changed = true;
                $$propagate = true;
              }`, {
                changed: dirty.get(group)!, guard, propagate,
              }),
            });
          }
        }
      }
    }
    if (propagation.length > 0) {
      const needsLoop = propagation.some((entry) => entry.backEdge);
      if (needsLoop) {
        checks.push(statement('let $$propagate = true;', { propagate }));
        checks.push(b.WhileStatement({
          test: b.Identifier({ name: propagate }),
          body: b.BlockStatement({ body: [statement('$$propagate = false;', { propagate }), ...propagation.map((e) => e.statement)] }),
        }));
      } else {
        for (const entry of propagation) {
          if (is.IfStatement(entry.statement) && is.BlockStatement(entry.statement.consequent)) {
            entry.statement.consequent.body = entry.statement.consequent.body.slice(0, 1);
          }
          checks.push(entry.statement);
        }
      }
    }
    for (const [group, within] of partial) checks.push(wholeAgain(group, within));
  }
  for (const group of partial.keys()) {
    const computation = tracking.get(group);
    // The step that settles it may not be among those that ran.
    if (computation !== undefined) {
      finish.push(statement('if ($$whole) { $$computation.begin(false); $$computation.end(true); }', { whole: dirty.get(group)!, computation }));
    }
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
  for (const [group, computation] of tracking) {
    setup.push(statement('const $$computation = $$create;', { computation, create: createCollector(group) }));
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
  interface ReplayEntry {
    readonly start: number;
    readonly group: MemoGroupPlan | null;
    readonly statement: Statement;
    readonly mergeKey: string | null;
  }

  const replay: ReplayEntry[] = [...steps].sort(([left], [right]) => left.start - right.start).map(([original, step]) => {
    const outputs = step.group.outputs.get(original)!;
    const possible = step.group.possibleOutputs.get(original) ?? [];
    const definite = outputs.filter((target) => !possible.includes(target));
    const definiteActive = active(definite);
    const possibleActive = active(possible);
    let eligible: Expression;
    if (possibleFlags.has(original)) {
      const possibleTerm = conjoin([b.Identifier({ name: possibleFlags.get(original)! }), possibleActive]);
      eligible = isBooleanLiteral(definiteActive, true)
        ? expression('true')
        : disjoin([definiteActive, possibleTerm]);
    } else {
      eligible = active(outputs);
    }
    const initializer = initialTracking.get(original);
    if (initializer !== undefined) {
      const used = possibleFlags.get(original);
      // A possible builder that did change this value builds it from here on: replaying
      // that builder needs the initial value again.
      const memo = step.group.computations.find((computation) => computation.declarator === original);
      const isSource = memo?.targets.some((target) => target.kind === 'Source') ?? false;
      const changed = isSource ? initializer.changed : [...(memo?.possibleBuilders.keys() ?? [])].reduce<Expression>((left, builder) => {
        const flag = possibleFlags.get(builder);
        return flag === undefined ? left : b.LogicalExpression({ operator: '||', left, right: b.Identifier({ name: flag }) });
      }, initializer.changed);

      if (used === undefined) {
        eligible = conjoin([changed, definiteActive]);
      } else {
        eligible = disjoin([
          conjoin([b.Identifier({ name: used }), possibleActive]),
          conjoin([changed, definiteActive]),
        ]);
      }
    }
    const pending = pendingSteps.get(original);

    if (pending !== undefined) {
      // An opaque builder that has not run yet cannot have demonstrated a
      // mutation. Its blocked first execution still has to be retried.
      const untaken = outputs.some((target) => !takeovers.flags.has(target))
        ? expression('true')
        : disjoin(outputs.map((target) => expression('!$$taken', { taken: copy(takeovers.flags.get(target)!) })));

      const retry = conjoin([pending, untaken]);
      eligible = snapshotInitializers.has(original)
        ? retry
        : disjoin([eligible, retry]);
    }
    const singleElidedStep = canElidePropagation && step.group.steps.length === 1;
    const dirtyOrCondition = singleElidedStep
      ? groupConditions.get(step.group)!
      : b.Identifier({ name: dirty.get(step.group)! });
    let test = conjoin([dirtyOrCondition, eligible]);
    const within = partial.get(step.group);
    if (within !== undefined) {
      const made = numberLiteral(bitsOf(within, definite));
      const changes = expression(`$$steps[${step.group.steps.indexOf(original as MemoGroupPlan['steps'][number])}][3]`, { steps: within.steps });
      const makes = possible.length === 0 ? made
        : definite.length === 0 ? changes : b.BinaryExpression({ operator: '|', left: made, right: changes });
      test = expression('$$again & ($$makes)', { again: within.again, makes });
    }
    // A step after a return computes nothing until control first reaches it.
    const around = deferredAround(original);
    if (around !== undefined) {
      test = conjoin([b.Identifier({ name: deferred.flags[deferred.statements.get(around)!]! }), test]);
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
    const mergeKey = singleElidedStep
      && isBooleanLiteral(eligible, true)
      && around === undefined
      && alternate === null
      && groupVersionTerms.has(step.group)
      ? groupVersionTerms.get(step.group)!.join('||')
      : null;
    return {
      start: original.start,
      group: step.group,
      mergeKey,
      statement: b.IfStatement({
        test,
        consequent: b.BlockStatement({ body: [
          ...before(original),
          ...(pendingSteps.has(original) ? observationBefore.get(original) ?? [] : []),
          ...step.body,
          ...(pendingSteps.has(original) ? observationAfter.get(original) ?? [] : []),
          ...after(original),
        ] }),
        alternate,
      }),
    };
  });

  // A statement that builds nothing runs again on its own, in its authored place among the steps.
  for (const watched of plan.watched ?? []) {
    const changed = watchChanged(watched.statement);
    if (changed === undefined || watched.possible) continue;
    const body = copy(watched.statement, mountReplacements);
    // Replay runs in `_update`; a `var` here is the component's, declared by setup.
    liftVarDeclarations(body);
    replay.push({
      start: watched.statement.start,
      group: null,
      mergeKey: null,
      statement: b.IfStatement({
        test: changed,
        consequent: b.BlockStatement({ body: [...watchBefore(watched.statement), body, ...watchAfter(watched.statement, false)] }),
        alternate: null,
      }),
    });
  }
  replay.sort((left, right) => left.start - right.start);

  const replayedStatements: Statement[] = [];
  const declaredGroups = new Set<MemoGroupPlan>();
  let previous: { readonly mergeKey: string; readonly statement: Extract<Statement, { type: 'IfStatement' }> } | null = null;
  for (const entry of replay) {
    if (canElidePropagation && entry.group !== null && entry.group.steps.length > 1 && !declaredGroups.has(entry.group)) {
      declaredGroups.add(entry.group);
      replayedStatements.push(statement('let $$changed = $$condition;', {
        changed: dirty.get(entry.group)!,
        condition: groupConditions.get(entry.group)!,
      }));
      const within = partial.get(entry.group);
      if (within !== undefined) replayedStatements.push(editedAgain(entry.group, within), wholeAgain(entry.group, within));
      previous = null;
    }
    if (entry.mergeKey !== null && previous !== null && previous.mergeKey === entry.mergeKey
      && is.IfStatement(entry.statement) && is.BlockStatement(entry.statement.consequent)
      && is.BlockStatement(previous.statement.consequent)) {
      previous.statement.consequent.body.push(...entry.statement.consequent.body);
    } else {
      replayedStatements.push(entry.statement);
      previous = entry.mergeKey !== null && is.IfStatement(entry.statement)
        ? { mergeKey: entry.mergeKey, statement: entry.statement }
        : null;
    }
  }
  return { setup, snapshots, deferred: deferredCode, update: [...checks, ...replayedStatements, ...finish] };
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
  return [statement(is.Identifier(declarator.id) ? '$$target = $$value;' : '($$target = $$value);', { target: declarator.id, value: declarator.init ?? expression('void 0') })];
}

/** A deferred class declaration: its name is hoisted, its class assigned when reached. */
function hoistClass(body: Statement, setup: Statement[]): Statement[] {
  if (!is.ClassDeclaration(body) || body.id === null) return [body];
  setup.push(statement(`let ${body.id.name};`, {}));
  // A class declaration and a class expression have the same fields.
  const value = { ...body, type: 'ClassExpression' } as unknown as Expression;
  return [statement('$$name = $$value;', { name: body.id.name, value })];
}

function isBooleanLiteral(node: Expression, value: boolean): boolean {
  return is.Literal(node) && node.value === value;
}

function disjoin(parts: readonly Expression[]): Expression {
  const kept = parts.filter((part) => !isBooleanLiteral(part, false));
  if (kept.length === 0) return expression('false');
  return kept.reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
}

function conjoin(parts: readonly Expression[]): Expression {
  const kept = parts.filter((part) => !isBooleanLiteral(part, true));
  if (kept.length === 0) return expression('true');
  return kept.reduce((left, right) => b.LogicalExpression({ operator: '&&', left, right }));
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
