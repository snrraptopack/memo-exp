/** Native declarations and definite body builders, retaining their source order. */
import type { Node, Statement, VariableDeclaration, VariableDeclarator } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../../core/graph';
import { variableDeclaration, type InputQueries } from '../../core/graph/inputs';
import type { Module } from '../../core/resolve';
import type { FieldPlan, MemoGroupPlan, MemoPlan } from '../../core/plan/model';
import { storageOwner } from '../../core/plan/storage';
import { isImmutableStaticData, moduleStaticData, type StaticDataInfo } from '../../core/plan/static-data';
import { cannotReplay, nestedVarStatement } from './computations';
import type { PlainFunctionValues } from '../../core/plan/plain-functions';
import { literalFields } from './literal-fields';
import { effectFree } from '../../optimize/effects';
import { fixedDeclaration } from './fixed';

export function planMemos(
  graph: SemanticGraph, queries: InputQueries, components: ReadonlySet<Node | null>, plain: PlainFunctionValues,
): ReadonlyMap<Node | null, readonly MemoGroupPlan[]> {
  const staticData = moduleStaticData(graph);
  const isStaticData = (binding: import('yuku').Binding): boolean => {
    if (staticData.has(binding)) return true;
    const node = graph.bindings.get(binding);
    return node !== undefined && storageOwner(node) !== null && isImmutableStaticData(node, node.binding.file, graph);
  };
  const declarations = new Map<VariableDeclarator, BindingNode[]>();
  for (const node of graph.bindings.values()) {
    const owner = storageOwner(node);
    if (!components.has(owner) || (owner !== null && !is.Function(owner) && !is.BlockStatement(owner))) continue;
    const declarator = variableDeclaration(node.binding);
    if (declarator === null) continue;
    const declaration = node.binding.file.parentOf(declarator);
    if (!is.VariableDeclaration(declaration)) continue;
    let parent = node.binding.file.parentOf(declaration);
    if (is.ExportNamedDeclaration(parent)) parent = node.binding.file.parentOf(parent);
    const atTop = owner === null ? is.Program(parent) : parent === (is.BlockStatement(owner) ? owner : owner.body);
    if (!atTop && nestedVarStatement(node.binding) === null) continue;
    const targets = declarations.get(declarator) ?? [];
    targets.push(node);
    declarations.set(declarator, targets);
  }

  const owners = new Map<Node | null, MemoPlan[]>();
  for (const [declarator, targets] of declarations) {
    const needsMemo = targets.some((target) => {
      const reactive = target.kind === 'Derived'
        || target.kind === 'Opaque'
        || target.kind === 'Source';

      const hasPossibleBuilder = target.initial?.builders.some((builder) => builder.certainty === 'possible');

      return reactive || hasPossibleBuilder;
    });

    if (!needsMemo || !targets.some((target) => plain.replays(target))) {
      continue;
    }
    const first = targets[0]!;
    const module = first.binding.file;
    // `const value = await load()` runs once, when its function reaches it.
    if (cannotReplay(module, declarator)) {
      continue;
    }
    const builders = new Set<Statement | VariableDeclarator>();
    const builderTargets = new Map<Node, Set<BindingNode>>();
    const possibleBuilders = new Map<Node, Set<BindingNode>>();
    const addBuilder = (node: Statement | VariableDeclarator, target: BindingNode) => {
      builders.add(node);
      const outputs = builderTargets.get(node) ?? new Set<BindingNode>();
      outputs.add(target);
      builderTargets.set(node, outputs);
    };
    for (const target of targets) {
      for (const builder of target.initial?.builders ?? []) {
        const statement = is.ExportNamedDeclaration(builder.statement)
          ? builder.statement.declaration
          : builder.statement;

        if (statement === null) {
          continue;
        }

        if (builder.certainty !== 'definite') {
          const steps = is.VariableDeclaration(statement)
            ? statement.declarations.filter((entry) => entry.init !== null && (
              target.writes.some(({ site }) => site.node.start >= entry.start && site.node.end <= entry.end)
              || (builder.invocation === 'runtime' && queries.inputsOf(module, entry).opaque)
            )) : [statement];
          for (const step of steps) {
            const outputs = possibleBuilders.get(step) ?? new Set<BindingNode>();
            outputs.add(target);
            possibleBuilders.set(step, outputs);
          }
          continue;
        }
        if (is.VariableDeclaration(statement)) {
          // A declaration can also build an earlier binding: `const b = a += n`.
          // Share that declarator's step instead of redeclaring b during replay.
          for (const entry of statement.declarations) {
            if (entry.init === null) continue;
            const invoked = queries.inputsOf(module, entry.init).writes;
            const writesTarget = target.writes.some(({ site }) => {
              return (site.node.start >= entry.start && site.node.end <= entry.end) || invoked.includes(site);
            });
            if (writesTarget) addBuilder(entry, target);
          }
        } else {
          addBuilder(statement as Statement, target);
        }
      }
    }
    // A declaration that can never change, and that nothing later builds, runs once as written:
    // no computation around it and no branch running it again (`fixed.ts`).
    if (builders.size === 0 && possibleBuilders.size === 0 && fixedDeclaration(module, declarator, isStaticData)) {
      continue;
    }
    const inputs = new Set<BindingNode>();
    const roots: Node[] = [declarator.id, ...builders];
    if (declarator.init !== null) roots.unshift(declarator.init);
    const intrinsic = roots.some((root) => queries.inputsOf(module, root).reads.some((read) => {
      const binding = read.binding ?? read.reference.binding;
      const dependency = binding === null ? undefined : graph.bindings.get(binding);
      return dependency !== undefined && !targets.includes(dependency)
        && (dependency.writes.length > 0 || dependency.kind === 'Derived');
    }));
    roots.push(...possibleBuilders.keys());
    for (const root of roots) {
      for (const read of queries.inputsOf(module, root).reads) {
        const binding = read.binding ?? read.reference.binding;
        const dependency = binding === null ? undefined : graph.bindings.get(binding);
        if (dependency === undefined || targets.includes(dependency)) continue;
        if (dependency.binding.declarations.some((name) => name.start >= root.start && name.end <= root.end)) continue;
        inputs.add(dependency);
      }
    }
    // Anything else that builds it starts again from its initial value each time.
    const alone = targets.length === 1 && is.Identifier(declarator.id) && builders.size === 0 && possibleBuilders.size === 0;
    const fields = alone ? literalFields(declarator.init)?.map((field): FieldPlan => {
      const reads = is.Function(field.value) ? null : queries.inputsOf(module, field.value);
      const dependencies = new Set<BindingNode>();
      for (const read of reads?.reads ?? []) {
        const binding = read.binding ?? read.reference.binding;
        const dependency = binding === null ? undefined : graph.bindings.get(binding);
        if (dependency !== undefined && !targets.includes(dependency)) dependencies.add(dependency);
      }
      return {
        ...field,
        inputs: [...dependencies],
        // Known read methods and pure host functions hide no reads (`list.slice()`).
        unseen: (reads?.opaque === true && !effectFree(module, field.value))
          || [...dependencies].some((dependency) => dependency.kind === 'Source'),
      };
    }) : undefined;
    const memo: MemoPlan = {
      intrinsic,
      declaration: module.parentOf(declarator) as VariableDeclaration,
      declarator,
      nested: nestedVarStatement(first.binding) !== null,
      targets, inputs: [...inputs],
      builders: [...builders].sort((left, right) => left.start - right.start),
      builderTargets: new Map([...builderTargets].map(([node, outputs]) => [node, [...outputs]])),
      possibleBuilders: new Map([...possibleBuilders].map(([node, outputs]) => [node, [...outputs]])),
      ...(fields === undefined ? {} : { fields }),
    };
    const owner = storageOwner(first);
    const list = owners.get(owner) ?? [];
    list.push(memo);
    owners.set(owner, list);
  }
  return new Map([...owners].map(([owner, memos]) => [owner, groupMemos(memos, queries, staticData)]));
}

/**
 * The groups one module emits, always dynamic since they refresh through readers.
 *
 * Module-level groups of every file are planned as one list, and `upstream` holds
 * indexes into that list, so they are recounted here. A group in another file is
 * dropped from `upstream`: this module has no flag for it, and sees its changes
 * through the version its reader records.
 */
export function groupsOfModule(groups: readonly MemoGroupPlan[], module: Module): readonly MemoGroupPlan[] {
  const own = groups.filter((group) => group.computations[0]!.targets[0]!.binding.file === module);
  return own.map((group) => ({
    ...group,
    dynamic: true,
    upstream: group.upstream.flatMap((edge) => {
      const index = own.indexOf(groups[edge.group]!);
      return index < 0 ? [] : [{ ...edge, group: index }];
    }),
  }));
}

interface Group {
  computations: MemoPlan[];
  steps: Set<Statement | VariableDeclarator>;
}

/** A shared statement is indivisible: reset its outputs and replay it once. */
function groupMemos(memos: readonly MemoPlan[], queries: InputQueries, staticData: ReadonlyMap<import('yuku').Binding, StaticDataInfo>): MemoGroupPlan[] {
  const groups: Group[] = [];
  for (const memo of memos) {
    const declared = memo.nested ? [] : [memo.declarator];
    const group: Group = { computations: [memo], steps: new Set([...declared, ...memo.builders, ...memo.possibleBuilders.keys()] as (Statement | VariableDeclarator)[]) };
    for (let index = 0; index < groups.length;) {
      const other = groups[index]!;
      if (![...other.steps].some((step) => group.steps.has(step))) {
        index++;
        continue;
      }
      group.computations.push(...other.computations);
      for (const step of other.steps) group.steps.add(step);
      groups.splice(index, 1);
      // The enlarged group may now connect to one previously visited.
      index = 0;
    }
    groups.push(group);
  }
  const owners = new Map<BindingNode, Group>();
  for (const group of groups) {
    for (const memo of group.computations) {
      for (const target of memo.targets) owners.set(target, group);
    }
  }
  return groups.map((group) => {
    const inputs = new Set<BindingNode>();
    for (const memo of group.computations) {
      for (const input of memo.inputs) {
        if (storageOwner(input) === null && staticData.has(input.binding)) continue;
        if (owners.get(input) !== group) inputs.add(input);
      }
    }
    const upstream = [...inputs].flatMap((binding) => {
      const owner = owners.get(binding);
      return owner === undefined ? [] : [{ group: groups.indexOf(owner), binding }];
    });
    const outputs = new Map<Node, Set<BindingNode>>();
    const possibleOutputs = new Map<Node, Set<BindingNode>>();
    for (const memo of group.computations) {
      for (const step of [...(memo.nested ? [] : [memo.declarator]), ...memo.builders]) {
        const targets = outputs.get(step) ?? new Set<BindingNode>();
        const written = step === memo.declarator ? memo.targets : memo.builderTargets.get(step)!;
        for (const target of written) targets.add(target);
        outputs.set(step, targets);
      }
      for (const [step, written] of memo.possibleBuilders) {
        const targets = outputs.get(step) ?? new Set<BindingNode>();
        const possible = possibleOutputs.get(step) ?? new Set<BindingNode>();
        for (const target of written) { targets.add(target); possible.add(target); }
        outputs.set(step, targets);
        possibleOutputs.set(step, possible);
      }
    }
    return {
      dynamic: [...inputs].some((input) => storageOwner(input) !== storageOwner(group.computations[0]!.targets[0]!))
        || [...group.steps].some((step) => queries.inputsOf(group.computations[0]!.targets[0]!.binding.file, step).opaque),
      computations: group.computations,
      inputs: [...inputs],
      upstream,
      steps: [...group.steps].sort((left, right) => left.start - right.start),
      outputs: new Map([...outputs].map(([step, targets]) => [step, [...targets]])),
      possibleOutputs: new Map([...possibleOutputs].map(([step, targets]) => [step, [...targets]])),
    };
  });
}
