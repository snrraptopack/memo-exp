/** Native declarations and definite body builders, retaining their source order. */
import type { Node, Statement, VariableDeclaration, VariableDeclarator } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode, SemanticGraph } from '../../core/graph';
import { variableDeclaration, type InputQueries } from '../../core/graph/inputs';
import { importedDefinition, runnerOf, type Module } from '../../core/resolve';
import type { FieldPlan, MemoGroupPlan, MemoPlan } from '../../core/plan/model';
import { storageOwner } from '../../core/plan/storage';
import { isImmutableStaticData, moduleStaticData, type StaticDataInfo } from '../../core/plan/static-data';
import { cannotReplay, nestedVarStatement } from './computations';
import type { PlainFunctionValues } from '../../core/plan/plain-functions';
import { literalFields } from './literal-fields';
import { effectFree } from '../../optimize/effects';
import { fixedDeclaration } from './fixed';
import { memberDefinition } from '../../core/plan/foreign-reads';
import { countsAsObject, madeByLibrary } from '../../core/plan/made-by-library';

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
    // What only a call that may build it reads is no input of the initializer: `world.add(box)` reads `box`, and
    // `new World()` does not.
    const initializerInputs = new Set<BindingNode>();
    const roots: Node[] = [declarator.id, ...builders];
    if (declarator.init !== null) roots.unshift(declarator.init);
    const ofInitializer = new Set(roots);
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
        if (ofInitializer.has(root)) initializerInputs.add(dependency);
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
      targets, inputs: [...inputs], initializerInputs: [...initializerInputs],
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
  return new Map([...owners].map(([owner, memos]) => [owner, groupMemos(memos, queries, staticData, graph)]));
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

/** Whether what `step` builds in `target` is a library's object. An initializer makes the value, so of that it is asked as it is. */
function buildsObject(target: BindingNode, step: Node): boolean {
  return is.VariableDeclarator(step) ? madeByLibrary(target) : countsAsObject(target, step);
}

/**
 * What each step of a group reads of the group's own values (`MemoGroupPlan.mutual`). Only a call that may build something
 * needs it: whether it did is known as it runs. Null where no step reads another value of the group, or where all that
 * reads one is a single statement, whose flags tell the same (`features/derived/dom.ts`).
 *
 * An edit of a value makes the step that reads it run again, with two exceptions:
 * - the step changes that value itself (`world.add(box)`). It would run for its own change, and a handler's `box.turn++`
 *   would make both anew, and be lost;
 * - the value is a library's object, and so is all that the step builds (`new Mesh(paint)`). The mesh holds the paint
 *   itself, so the edit is there already. A scene's objects are made once, however much a loop moves them.
 */
function planMutual(
  group: Group, owners: ReadonlyMap<BindingNode, Group>, outputs: ReadonlyMap<Node, ReadonlySet<BindingNode>>,
  possibleOutputs: ReadonlyMap<Node, ReadonlySet<BindingNode>>, queries: InputQueries, graph: SemanticGraph,
): MemoGroupPlan['mutual'] | null {
  if (group.computations.length === 1 && group.computations[0]!.targets.length === 1) return null;
  const module = group.computations[0]!.targets[0]!.binding.file;
  const mutual = new Map<Node, { reads: BindingNode[]; edits: BindingNode[] }>();
  let reading = 0;
  let exempt = false;
  for (const step of group.steps) {
    const reads = new Set<BindingNode>();
    for (const read of queries.inputsOf(module, step).reads) {
      const binding = read.binding ?? read.reference.binding;
      const node = binding === null ? undefined : graph.bindings.get(binding);
      if (node !== undefined && owners.get(node) === group) reads.add(node);
    }
    const built = outputs.get(step) ?? new Set();
    const possible = possibleOutputs.get(step) ?? new Set();
    const amongLibrary = [...built].every((target) => buildsObject(target, step));
    const edits = [...reads].filter((read) => {
      const held = amongLibrary && countsAsObject(read, step);
      exempt ||= held;
      return !held;
    });
    if ([...reads].some((read) => !built.has(read) || possible.has(read))) reading++;
    mutual.set(step, { reads: [...reads], edits });
  }
  const statements = [...group.steps].filter((step) => !is.VariableDeclarator(step)).length;
  if (reading === 0 || reading === 1 && statements === 1 && !exempt) return null;
  return mutual;
}

/**
 * The second exception of `planMutual`, for an object that is not one of the group's own: `new Mesh(paint)`, where `paint`
 * is another file's, or declared where nothing makes it again. Null where the group has none.
 */
function planHeld(
  group: Group, owners: ReadonlyMap<BindingNode, Group>, outputs: ReadonlyMap<Node, ReadonlySet<BindingNode>>,
  queries: InputQueries, graph: SemanticGraph,
): MemoGroupPlan['held'] | null {
  const module = group.computations[0]!.targets[0]!.binding.file;
  const held = new Set<BindingNode>();
  const full = new Set<BindingNode>();
  const names = new Map<Node, BindingNode>();
  for (const step of group.steps) {
    const amongLibrary = [...outputs.get(step) ?? []].every((target) => buildsObject(target, step));
    for (const { binding, reference } of queries.inputsOf(module, step).reads) {
      const member = reference.file.parentOf(reference.node);
      const exported = is.MemberExpression(member) && member.object === reference.node ? memberDefinition(reference.file, member) : null;
      const read = exported ?? binding ?? reference.binding;
      const node = read === null ? undefined : graph.bindings.get(importedDefinition(read) ?? read);
      if (node === undefined || owners.get(node) === group) continue;

      // A name inside a function that the step calls is read by others too.
      const direct = reference.file === module && reference.node.start >= step.start && reference.node.end <= step.end
        && runnerOf(module, reference.node) === runnerOf(module, step);
      if (amongLibrary && direct && countsAsObject(node, step)) {
        held.add(node);
        names.set(exported === null ? reference.node : member!, node);
      } else {
        full.add(node);
      }
    }
  }
  if (names.size === 0) return null;
  return { inputs: new Set([...held].filter((node) => !full.has(node))), reads: new Set(names.keys()) };
}

/** A shared statement is indivisible: reset its outputs and replay it once. */
function groupMemos(
  memos: readonly MemoPlan[], queries: InputQueries, staticData: ReadonlyMap<import('yuku').Binding, StaticDataInfo>, graph: SemanticGraph,
): MemoGroupPlan[] {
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
    const mutual = possibleOutputs.size === 0 ? null : planMutual(group, owners, outputs, possibleOutputs, queries, graph);
    const held = planHeld(group, owners, outputs, queries, graph);
    return {
      ...(mutual === null ? {} : { mutual }),
      ...(held === null ? {} : { held }),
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
