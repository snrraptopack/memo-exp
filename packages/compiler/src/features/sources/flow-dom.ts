/** Compose readiness, handle reads and lexical presentation on fresh syntax. */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { type Module, findAll } from '../../core/syntax';
import type { ModulePlan, SourceInputPlan } from '../../core/plan/model';
import type { Names } from '../../core/emit/names';
import { hasLink, keepShortCircuits, observedLinks } from '../../core/emit/chains';
import { copy, finishCopy, originOf } from '../../core/emit/copy';
import { patternNames } from '../../core/emit/patterns';
import { expression, numberLiteral, statement, stringLiteral } from '../../core/emit/quote';
import { fieldsReadAt } from '../../core/emit/read-fields';
import { cleanJsxText } from '../../core/plan/jsx';
import { snapshotCalls } from '../../core/resolve/ambient';
import { runnerOf } from '../../core/resolve/writes';
import type { BindingNode } from '../../core/graph';

export function emitSourceFlow(
  plan: ModulePlan,
  names: Names,
  _runtime: string,
  data: string,
  initial: ReadonlyMap<Node, Node>,
  splitRoutes: ReadonlyMap<string, unknown> = new Map(),
) {
  const flow = plan.sourceFlow;
  const replacements = new Map(initial);
  const declarations: Statement[] = [];
  const module = plan.module.module;
  const groupPolicies = new Map(flow?.groups.map((group) => [group, names.fresh('_groupPolicy')]) ?? []);
  const blockedSteps = sourceBlockedSteps(plan, names, data);
  const takenBindings = sourceTakeovers(plan, names, data);
  const changedBindings = sourceChanges(plan, names, data);

  /** Lazy route-split component imports are removed by `splitRouteImports` and are never reactive suspension inputs. */
  const isSplitRouteInput = (node: Node): boolean =>
    splitRoutes.size > 0 && (is.Identifier(node) || is.JSXIdentifier(node)) && splitRoutes.has(node.name);
  /** Convert any remaining `JSXIdentifier` collected from a JSX tag into a valid JS `Identifier`. */
  const asExpression = (copied: Node): Expression =>
    is.JSXIdentifier(copied) ? b.Identifier({ name: copied.name }) : (copied as Expression);

  const policyOf = (node: Node): Expression => {
    for (const ancestor of module.ancestors(node)) {
      const policy = groupPolicies.get(ancestor as never);

      if (policy !== undefined && is.JSXElement(ancestor)
        && ancestor.children.some((child) => node.start >= child.start && node.end <= child.end)) {
        return expression('$$policy', { policy });
      }

      if (plan.components.has(ancestor)) {
        return expression('$$policy', { policy: names.of(ancestor, '_sourcePolicy') });
      }
    }

    return expression('void 0');
  };

  const suspendValue = (node: Extract<Node, { type: 'JSXElement' }>, value: Expression): Expression => {
    const inputs = flow?.suspends.get(node);

    if (inputs === undefined) {
      return value;
    }

    // A keyed element's key is the region's identity too: a new key prepares a new instance
    // behind the pending policy (`data/src/source-presentation.ts`).
    const key = node.openingElement.attributes.find((attribute) => {
      return is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && attribute.name.name === 'key';
    });
    const keyValue = key !== undefined && is.JSXAttribute(key) && is.JSXExpressionContainer(key.value)
      && !is.JSXEmptyExpression(key.value.expression) ? key.value.expression as Expression
      : key !== undefined && is.JSXAttribute(key) && key.value !== null && is.Literal(key.value) ? key.value as Expression
      : null;

    const template = keyValue === null
      ? '$$data.createSuspendedSourceValue($$site, () => $$value, $$policy, () => $$inputs)'
      : '$$data.createSuspendedSourceValue($$site, () => $$value, $$policy, () => $$inputs, $$key)';
    return expression(template, {
      data,
      site: stringLiteral(`${plan.module.path}:${node.start}`),
      value,
      policy: policyOf(node),
      inputs: b.ArrayExpression({
        elements: inputs
          .filter((input) => !isSplitRouteInput(input))
          .map((input) => asExpression(finishCopy(copy(input as Expression, initial)))),
      }),
      ...(keyValue === null ? {} : { key: finishCopy(copy(keyValue, initial)) }),
    });
  };

  const elementValue = (node: Extract<Node, { type: 'JSXElement' }>, value: Expression): Expression => {
    const inputs = flow?.elements.get(node);

    if (inputs === undefined) {
      return value;
    }

    // `createSourceComponentValue` already consumes every prop's `WaitingSourceInputs` and
    // presents pending/error UI. When the element itself has no tag/spread inputs and every
    // dynamic attribute is already guarded (or a function/literal/identifier), an outer
    // `presentSourceValue(whenSourceInputs(() => [], () => ...))` is redundant.
    if (inputs.reads.length === 0 && inputs.branches.length === 0 && allElementAttributesGuarded(node, flow!)) {
      return value;
    }

    const guarded = sourceInputs(inputs, names, data, replacements, (input) => finishCopy(copy(input as Expression, initial)));
    const result = expression('$$data.whenSourceInputs(() => $$inputs, () => $$value)', {
      data,
      inputs: guarded.inputs,
      value: copy(value, guarded.replacements),
    });

    return expression('$$data.presentSourceValue($$value, $$policy)', {
      data,
      value: withChoices(guarded.cache, result),
      policy: policyOf(node),
    });
  };

  const effectInputProbes = new Map<Node, Node>();
  /** Stored markup, unless its element waits (`SourceFlowPlan.markup`), which then waits as a whole. */
  let markupValue = (_node: Node, value: Expression): Expression => value;

  if (flow === undefined) {
    return { replacements, policyOf, declarations, suspendValue, elementValue, markupValue, blockedSteps, takenBindings, changedBindings, effectInputProbes };
  }

  const raw = (node: Node, ignore?: Node): Expression => {
    // A readiness input must retain its handle. Freeze only this generated read,
    // so later payload rewrites cannot turn a probe into an unguarded read.
    let value = copy(node as Expression, initial);
    const binding = module.bindingOf(node);
    const target = binding === null ? undefined : [...flow.bindingBuilders.keys()].find((entry) => entry.binding === binding);

    // Shared readers expose readiness only to a guard. Imperative reads still
    // return the actual native value, even while a possible builder is waiting.
    if (initial.has(node) && is.CallExpression(value) && is.Identifier(value.callee) && value.arguments.length === 0) {
      value.arguments.push(ignore === undefined ? expression('true') : expression('$$step', { step: names.of(ignore, '_sourceStep') }));
    }

    if (target !== undefined) {
      value = expression('$$data.sourceBindingInput($$value, $$cell, $$ignore)', {
        data,
        value,
        cell: names.of(target.binding.declarations[0]!, '_sourceBinding'),
        ignore: ignore === undefined ? expression('void 0') : expression('$$step', { step: names.of(ignore, '_sourceStep') }),
      });
    }

    return finishCopy(value);
  };

  // Detach `ownedSourceEffect`'s input list from `flow.payloadReads` so source handles stay raw
  // for `waitingSourceInputs(...)` while preserving reactivity:
  // - shared/module bindings (`initial.has(node)`) freeze against `initial` (`_read_x()`),
  // - component-local bindings and props use a fresh probe identifier that `emitComponent` maps
  //   onto raw `trackRead(...)` / `props.replacements` without unwrapping source handles.
  for (const { call, kind, inputs } of plan.effects.calls) {
    if (kind !== '$effect') continue;
    const emitted = replacements.get(call);
    if (emitted === undefined || !is.CallExpression(emitted)) continue;
    const reader = emitted.arguments[2];
    if (reader === undefined || !is.ArrowFunctionExpression(reader) || !is.ArrayExpression(reader.body)) continue;
    reader.body.elements = inputs.map((node) => {
      if (initial.has(node) || !is.Identifier(node)) {
        return asExpression(raw(node));
      }
      const probe = b.Identifier({ name: node.name });
      effectInputProbes.set(probe, node);
      const binding = module.bindingOf(node);
      const target = binding === null ? undefined : [...flow.bindingBuilders.keys()].find((entry) => entry.binding === binding);
      if (target !== undefined) {
        return expression('$$data.sourceBindingInput($$value, $$cell, void 0)', {
          data,
          value: probe,
          cell: names.of(target.binding.declarations[0]!, '_sourceBinding'),
        });
      }
      return probe;
    });
  }

  const fieldsAt = fieldsReadAt(plan, names);
  /** `node`: where the program reads it. A component that reads some fields of the data hears of edits to those only. */
  const readSource = (node: Node, value: Expression): Expression => {
    const read = fieldsAt(node);
    // No request gives the object of props itself.
    return read === null || read.ofProps ? expression('$$data.readSourceValue($$value)', { data, value })
      : expression('$$data.readSourceValue($$value, $$fields)', { data, value, fields: read.fields });
  };
  const payloadReadSet = new Set(flow.payloadReads);
  for (const node of flow.payloadReads) {
    replacements.set(node, readSource(node, copy(node as Expression, initial)));
  }

  const requests = new Set<Node>(flow.calls.map(({ call }) => call));
  const readInPlace = new Set<Node>();
  for (const object of flow.memberObjects) {
    // `flow.payloadReads` already unwrapped this identifier; avoid emitting `readSourceValue(readSourceValue(x))`.
    if (payloadReadSet.has(object)) {
      continue;
    }
    // `$fetch(url).name`: read outside of what claims the request, which would get the data in its place.
    if (requests.has(object)) {
      readInPlace.add(object);
      continue;
    }
    replacements.set(object, readSource(object, copy(object, replacements)));
  }

  for (const path of flow.pathReads) {
    // `props?.user`: around its chain, whose tests `keepShortCircuits` can write in it.
    const chain = module.parentOf(path);
    const whole = is.ChainExpression(chain) ? chain : path;
    replacements.set(whole, readSource(path, copy(whole as Expression, replacements)));
  }

  for (const { call, read, asks } of flow.calls) {
    const created = copy(call, replacements);
    // Another feature may have wrapped the call (`observeMutation(…).finish($read(alias))`, the
    // argument passed to code that could edit it). The replay belongs to the call itself, the
    // innermost copy of it, not to the wrapper's `finish`.
    const own = [created, ...findAll(created, 'CallExpression')].filter((node) => originOf(node) === call).at(-1) ?? created;

    if (read && is.CallExpression(own) && own.arguments.length === 1) {
      // `refresh()` makes the promise again: from its initializer when a `const` in the same
      // function names it (`const promise = loadUser(); $read(promise)`), else from the argument.
      const bound = boundPromiseInitializer(module, call);
      own.arguments.push(expression('() => $$promise', {
        promise: copy(bound ?? call.arguments[0]!, replacements),
      }));
    }

    const claimed = asks
      ? expression('$$data.askSource(() => $$created)', { data, created })
      : expression('$$data.captureCreatedSource(() => $$created)', { data, created });

    replacements.set(call, readInPlace.has(call) ? readSource(call, claimed) : claimed);
  }

  for (const [root, inputs] of flow.retained) {
    const guarded = sourceInputs(inputs, names, data, replacements, raw, 'retainedPathInput');
    const value = copy(root, guarded.replacements);

    const retained = expression('$$data.retainSourceValue($$site, () => $$inputs, () => $$value)', {
      data,
      site: stringLiteral(`${plan.module.path}:${root.start}`),
      inputs: guarded.inputs,
      value,
    });

    replacements.set(root, withChoices(guarded.cache, retained));
  }

  for (const { declaration, call, inputs } of flow.moduleSources) {
    const reference = names.fresh('_moduleSource');
    let value = copy(call, replacements);

    // Whoever reads it waits for these first, as a component's declaration does.
    if (inputs !== null) {
      const guarded = sourceInputs(inputs, names, data, replacements, raw);

      value = withChoices(guarded.cache, expression('$$data.whenSourceInputs(() => $$inputs, () => $$value)', {
        data,
        inputs: guarded.inputs,
        value: copy(call, guarded.replacements),
      }));
    }

    declarations.push(statement('const $$reference = $$data.describeSourceValue($$site, () => $$value);', {
      reference,
      data,
      site: stringLiteral(`${plan.module.path}:${declaration.start}`),
      value,
    }));

    // The declaration runs again when an input of the call changes; the request follows it.
    replacements.set(call, expression('$$data.followModuleSource($$reference)', { data, reference }));
  }

  const preGuard = new Map<Node, Node | undefined>();

  for (const [root, inputs] of flow.guards) {
    const builder = [...flow.builders.keys()].find((step) => is.VariableDeclarator(step) && step.init === root);
    // When `root` is a conditional/logical expression whose parts were also guarded, for a conditional
    // that evaluates them by themselves (`choose`, `flow-plan.ts`), restore the pre-guard node of each
    // inside `root`'s own `whenSourceInputs`, so non-conditional slots do not nest a duplicate, while
    // `replacements.get(part)` stays intact for `conditionals/dom.ts` (`selectSourceBranch`).
    const guardBase = unwrapNestedBranchTests(root, replacements, preGuard);
    const guarded = sourceInputs(inputs, names, data, guardBase, (node) => raw(node, builder));
    const value = detachNestedBranchTests(copy(root, guarded.replacements), preGuard);
    const body = expression(flow.rows.has(root)
      ? '$$data.whenRowInputs(() => $$inputs, () => $$value)'
      : '$$data.whenSourceInputs(() => $$inputs, () => $$value)', {
      data,
      inputs: guarded.inputs,
      value,
    });

    preGuard.set(root, replacements.get(root));
    replacements.set(root, withChoices(guarded.cache, body));
  }

  // One guard for the element, instead of one for each attribute.
  for (const { covered } of flow.markup.values()) {
    for (const value of covered) {
      const previous = preGuard.get(value);
      if (previous === undefined) replacements.delete(value);
      else replacements.set(value, previous);
    }
  }
  markupValue = (node, value) => {
    const waits = flow.markup.get(node as never);
    if (waits === undefined) {
      return value;
    }
    const guarded = sourceInputs(waits.inputs, names, data, replacements, raw);
    return expression('$$data.presentSourceValue($$data.whenSourceInputs(() => $$inputs, () => $$value), $$policy)', {
      data, inputs: guarded.inputs, value, policy: policyOf(node),
    });
  };

  for (const [root, builder] of flow.builders) {
    const step = names.of(root, '_sourceStep');

    if (is.VariableDeclarator(root)) {
      if (root.init !== null) {
        replacements.set(root.init, expression('$$data.recordSourceBuilder($$step, $$value)', {
          data,
          step,
          value: copy(root.init, replacements),
        }));
      }

      continue;
    }

    const guarded = sourceInputs(builder.inputs, names, data, replacements, (node) => raw(node, root));
    const body = copy(root, guarded.replacements);
    const choices = guarded.cache === null ? [] : [statement('const $$cache = [];', { cache: guarded.cache })];

    if (!declaresVar(module, root)) {
      const run = expression('() => {}', {});
      if (is.ArrowFunctionExpression(run)) run.body = b.BlockStatement({ body: [body as Statement] });

      replacements.set(root, b.BlockStatement({ body: [
        ...choices,
        statement('$$data.runSourceBuilder($$step, () => $$inputs, $$run);', { data, step, inputs: guarded.inputs, run }),
      ] }));
      continue;
    }

    // Around it, a function would keep the `var` to itself. Such a statement waits for the sources it names only.
    const waiting = names.fresh('_builderWaiting');
    const evaluation = names.fresh('_builderEvaluation');

    replacements.set(root, b.BlockStatement({ body: [
      ...choices,
      statement('const $$evaluation = $$data.beginSourceEvaluation();', { evaluation, data }),
      statement('const $$waiting = $$data.sourceBuilderWaiting(() => $$inputs);', { waiting, data, inputs: guarded.inputs }),
      b.IfStatement({
        test: expression('$$waiting === void 0', { waiting }),
        consequent: b.BlockStatement({ body: [body as Statement] }),
        alternate: statement('$$data.recordSourceWaiting($$waiting);', { data, waiting }),
      }),
      statement('$$data.settleSourceStep($$step, $$data.finishSourceEvaluation($$evaluation));', { step, data, evaluation }),
    ] }));
  }

  for (const [root, inputs] of flow.callbackStatements) {
    const guarded = sourceInputs(inputs, names, data, replacements, raw);
    const waiting = names.fresh('_callbackWaiting');
    const body = copy(root, guarded.replacements);

    replacements.set(root, b.BlockStatement({ body: [
      ...(guarded.cache === null ? [] : [statement('const $$cache = [];', { cache: guarded.cache })]),
      statement('const $$waiting = $$data.sourceBuilderWaiting(() => $$inputs);', { waiting, data, inputs: guarded.inputs }),
      b.IfStatement({
        test: expression('$$waiting === void 0', { waiting }),
        consequent: b.BlockStatement({ body: [body] }),
        alternate: statement('$$data.recordSourceWaiting($$waiting);', { data, waiting }),
      }),
    ] }));
  }

  for (const [declaration] of flow.patterns) {
    const bindings = module.bindings.filter((binding) => binding.declarations.some((node) => {
      return node.start >= declaration.id.start && node.end <= declaration.id.end;
    }));

    const payload = names.fresh('_patternPayload');
    const nativePattern = finishCopy(copy(declaration.id, replacements));
    const values = b.ArrayExpression({ elements: bindings.map((binding) => expression('$$name', { name: binding.name })) });
    const compute = expression('($$payload) => { const $$pattern = $$payload; return $$values; }', {
      payload,
      pattern: nativePattern,
      values,
    });

    const value = declaration.init === null ? expression('void 0') : copy(declaration.init, replacements);
    const namesPattern = b.ArrayPattern({ elements: bindings.map((binding) => copy(binding.declarations[0]!) as Extract<Node, { type: 'Identifier' }>) });

    replacements.set(declaration.id, namesPattern);
    replacements.set(declaration.init!, expression('$$data.destructureSourceInputs($$value, () => [], $$compute, $$count)', {
      data,
      value,
      compute,
      count: numberLiteral(bindings.length),
    }));
  }

  for (const root of flow.presented) {
    replacements.set(root, expression('$$data.presentSourceValue($$value, $$policy)', {
      data,
      value: copy(root, replacements),
      policy: policyOf(root),
    }));
  }

  for (const group of flow.groups) {
    const policy = groupPolicies.get(group)!;
    const properties: Extract<Node, { type: 'ObjectExpression' }>['properties'] = [];

    for (const attribute of group.openingElement.attributes) {
      if (is.JSXSpreadAttribute(attribute)) {
        properties.push(b.SpreadElement({ argument: attribute.argument }));
      } else if (is.JSXIdentifier(attribute.name) && attribute.name.name !== 'suspend') {
        const rawValue = attribute.value === null ? expression('true')
          : is.JSXExpressionContainer(attribute.value) ? attribute.value.expression as Expression
          : attribute.value as Expression;
        // Wrap direct JSX passed to `pending={<div>...</div>}` lazily so reactive expressions
        // inside the fallback only evaluate and subscribe while the group is actually pending.
        const value = attribute.name.name === 'pending' && (is.JSXElement(rawValue) || is.JSXFragment(rawValue))
          ? b.ArrowFunctionExpression({
            id: null,
            params: [],
            body: rawValue,
            expression: true,
            async: false,
            generator: false,
          })
          : rawValue;
        properties.push(b.Property({
          key: stringLiteral(attribute.name.name),
          value,
          kind: 'init',
          method: false,
          shorthand: false,
          computed: false,
        }) as never);
      }
    }

    const children: Expression[] = [];

    for (const child of group.children) {
      if (is.JSXText(child)) {
        const text = cleanJsxText(child.value);

        if (text !== '') {
          children.push(stringLiteral(text));
        }
      } else if (is.JSXExpressionContainer(child)) {
        if (!is.JSXEmptyExpression(child.expression)) {
          children.push(child.expression);
        }
      } else if (is.JSXSpreadChild(child)) {
        children.push(b.SpreadElement({ argument: child.expression }) as unknown as Expression);
      } else {
        children.push(child as Expression);
      }
    }

    const childrenValue = b.ArrayExpression({ elements: children });
    const suspended = flow.suspends.get(group);
    const content = suspended === undefined ? childrenValue : expression('$$data.createSuspendedSourceValue($$site, () => $$children, $$policy, () => $$inputs)', {
      data,
      site: stringLiteral(`${plan.module.path}:${group.start}`),
      children: childrenValue,
      policy,
      inputs: b.ArrayExpression({
        elements: suspended
          .filter((node) => !isSplitRouteInput(node))
          .map((node) => asExpression(raw(node))),
      }),
    });

    replacements.set(group, expression('(($$policy) => $$children)($$data.mergeSourcePresentation($$inherited, $$props))', {
      policy,
      children: content,
      data,
      inherited: policyOf(group),
      props: b.ObjectExpression({ properties }),
    }));
  }

  // `forms.result?.photos.map(…)`: a read wrapped in `readSourceValue(…)` ends the chain there, as an
  // observed call does. A chain holding both is rewritten here, once (`keepObservedChains`).
  const sourceReads = new Set<Node>(flow.memberObjects);
  const sourceChains = findAll(module.program, 'ChainExpression').filter((chain) => hasLink(chain, sourceReads));
  keepShortCircuits(sourceChains, new Set([...sourceReads, ...observedLinks(plan)]), replacements, names, declarations, {
    links: sourceReads,
    wrap: (value, link) => readSource(link, value as Expression),
  });

  for (const fn of findAll(module.program, ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])) {
    // A nested block can own reactive bindings without owning the function's readiness.
    if (plan.components.has(fn) || plan.sharedOwners.some((owner) => owner.fn === fn && owner.block === null)
      || !is.BlockStatement(fn.body)) {
      continue;
    }

    const storage = sourceReadinessStorage(plan, fn, names);

    if (storage.length > 0) {
      const body = copy(fn.body, replacements);

      replacements.set(fn.body, b.BlockStatement({ body: [...storage, ...body.body] }));
    }
  }

  return { replacements, policyOf, declarations, suspendValue, elementValue, markupValue, blockedSteps, takenBindings, changedBindings, effectInputProbes };
}

/** Each invocation owns its pending builder records, alongside native bindings. */
export function sourceReadinessStorage(plan: ModulePlan, owner: Node | null, names: Names): Statement[] {
  const flow = plan.sourceFlow;
  const declarations: Statement[] = [];

  for (const [root, builder] of flow?.builders ?? []) {
    if (builder.owner === owner) {
      // `builds` counts the values it definitely builds that no write took over
      // yet (`takeSourceBinding`); a step that builds none definitely has none.
      const step = names.of(root, '_sourceStep');

      declarations.push(builder.definite.length === 0
        ? statement('const $$step = { waiting: void 0 };', { step })
        : statement('const $$step = { waiting: void 0, builds: $$builds };', {
          step,
          builds: expression(String(builder.definite.length)),
        }));
    }
  }

  for (const binding of flow === undefined ? [] : readinessBindings(flow)) {
    if (binding.owner.runner !== owner) {
      continue;
    }

    const steps = flow!.bindingBuilders.get(binding) ?? [];
    const stepOf = (step: Node) => expression('$$step', { step: names.of(step, '_sourceStep') });
    const possible = steps.filter((step) => !flow!.builders.get(step)!.definite.includes(binding));

    const holes = {
      cell: names.of(binding.binding.declarations[0]!, '_sourceBinding'),
      steps: b.ArrayExpression({ elements: steps.map(stepOf) }),
      possible: b.ArrayExpression({ elements: possible.map(stepOf) }),
    };
    // Rare, so only those that have some name them.
    const reassigns = possible.filter((step) => flow!.builders.get(step)!.reassigned.includes(binding));

    declarations.push(reassigns.length === 0
      ? statement('const $$cell = { taken: false, steps: $$steps, possible: $$possible };', holes)
      : statement('const $$cell = { taken: false, steps: $$steps, possible: $$possible, reassigns: $$reassigns };', {
        ...holes,
        reassigns: b.ArrayExpression({ elements: reassigns.map(stepOf) }),
      }));
  }

  return declarations;
}

/**
 * For each step, what its builder observation runs when it sees the step
 * change a value it only may change. The memo engine owns that observation;
 * readiness only needs to hear of the change (`noteSourceChange`).
 */
export function sourceChanges(
  plan: ModulePlan, names: Names, data: string | undefined,
): ReadonlyMap<Node, ReadonlyMap<BindingNode, Expression>> {
  const flow = plan.sourceFlow;

  if (flow === undefined || data === undefined) {
    return new Map();
  }

  return new Map([...flow.builders].map(([step, builder]) => [step, new Map(builder.targets
    .filter((target) => !builder.definite.includes(target))
    .map((target) => [target, expression('$$data.noteSourceChange($$step, $$cell)', {
      data,
      step: names.of(step, '_sourceStep'),
      cell: names.of(target.binding.declarations[0]!, '_sourceBinding'),
    })]))]));
}

export function sourceBlockedSteps(plan: ModulePlan, names: Names, data: string | undefined): ReadonlyMap<Node, Expression> {
  const flow = plan.sourceFlow;
  const blocked = new Map([...(flow?.builders.keys() ?? [])].map((step) => [step,
    expression('$$step.waiting !== void 0', { step: names.of(step, '_sourceStep') }),
  ]));
  if (flow === undefined || data === undefined) return blocked;

  const module = plan.module.module;
  for (const call of snapshotCalls(module)) {
    if (!flow.guards.has(call)) continue;
    const declaration = module.parentOf(call);
    if (!is.VariableDeclarator(declaration) || blocked.has(declaration)) continue;

    // A pending pattern puts a waiting marker in each binding. A later write
    // can replace one of those markers while other bindings still need values.
    const [first, ...rest] = patternNames(declaration.id).map((binding) => {
      return expression('$$binding instanceof $$data.WaitingSourceInputs', { binding, data });
    });
    if (first === undefined) continue;
    const waiting = rest.reduce((left, right) => expression('$$left || $$right', { left, right }), first);
    blocked.set(declaration, waiting);
  }
  return blocked;
}

/** A later write takes the binding over and releases the steps it alone kept running. */
export function sourceTakeovers(
  plan: ModulePlan, names: Names, data: string | undefined,
): ReadonlyMap<BindingNode, Expression> {
  const flow = plan.sourceFlow;

  if (flow === undefined || data === undefined) {
    return new Map();
  }

  return new Map([...readinessBindings(flow)].map((binding) => {
    const builds = [...flow.builders]
      .filter(([, builder]) => builder.definite.includes(binding))
      .map(([step]) => expression('$$step', { step: names.of(step, '_sourceStep') }));

    return [binding, expression('$$data.takeSourceBinding($$cell, $$builds)', {
      data,
      cell: names.of(binding.binding.declarations[0]!, '_sourceBinding'),
      builds: b.ArrayExpression({ elements: builds }),
    })];
  }));
}

/**
 * The bindings with a readiness cell: those that wait for builder steps, and
 * those a step definitely builds (including the one a declarator declares),
 * whose takeover releases that step.
 */
function readinessBindings(flow: NonNullable<ModulePlan['sourceFlow']>): Set<BindingNode> {
  return new Set([
    ...flow.bindingBuilders.keys(),
    ...[...flow.builders.values()].flatMap((builder) => builder.definite),
  ]);
}

/**
 * `const promise = loadUser(); $read(promise)`, in one function and never written: the
 * initializer that makes the promise, which `refresh()` runs again (`wiki/compiler/sources.md`,
 * "Refreshing a promise"). Null for any other argument, such as a promise from another function,
 * which refreshes as itself.
 */
function boundPromiseInitializer(module: Module, call: Extract<Node, { type: 'CallExpression' }>): Expression | null {
  const argument = call.arguments[0];
  if (argument === undefined || !is.Identifier(argument)) return null;

  const binding = module.referenceOf(argument)?.binding ?? null;
  const name = binding?.declarations[0];
  if (binding === null || name === undefined || binding.references.some((reference) => reference.isWrite)) return null;

  const declarator = module.parentOf(name);
  if (!is.VariableDeclarator(declarator) || declarator.id !== name || declarator.init === null) return null;
  const declaration = module.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return null;

  const functionOf = (node: Node) => [...module.ancestors(node)].find((ancestor) => is.Function(ancestor)) ?? null;
  return functionOf(declarator) === functionOf(call) ? declarator.init as Expression : null;
}

/** Whether `root` declares a `var` of the function that it is in, which code after it can read. */
function declaresVar(module: Module, root: Node): boolean {
  const runner = runnerOf(module, root);
  return findAll(root, 'VariableDeclaration').some((node) => node.kind === 'var' && runnerOf(module, node) === runner);
}

function withChoices(cache: string | null, value: Expression): Expression {
  return cache === null ? value : expression('(($$cache) => $$value)([])', { cache, value });
}

function allElementAttributesGuarded(
  element: Extract<Node, { type: 'JSXElement' }>,
  flow: NonNullable<ModulePlan['sourceFlow']>,
): boolean {
  for (const attribute of element.openingElement.attributes) {
    if (is.JSXSpreadAttribute(attribute)) {
      return false;
    }
    if (!is.JSXAttribute(attribute) || !is.JSXExpressionContainer(attribute.value)
      || is.JSXEmptyExpression(attribute.value.expression)) {
      continue;
    }
    const name = is.JSXIdentifier(attribute.name) ? attribute.name.name : null;
    if (name !== null && ['pending', 'error', 'suspend'].includes(name)) {
      continue;
    }
    const expr = attribute.value.expression;
    if (flow.guards.has(expr) || is.Literal(expr) || is.Function(expr) || is.Identifier(expr)) {
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Restores pre-guard replacements for the parts of a condition that have a guard of their own, for a conditional that
 * evaluates them by themselves (`selectSourceBranch`): its tests, and what it chooses. An outer `whenSourceInputs` guard on
 * `root` covers them, so they need no other in it, while `replacements` keeps theirs for the conditional.
 */
function unwrapNestedBranchTests(
  root: Expression,
  replacements: ReadonlyMap<Node, Node>,
  preGuard: ReadonlyMap<Node, Node | undefined>,
): ReadonlyMap<Node, Node> {
  if (!is.ConditionalExpression(root) && !is.LogicalExpression(root)) {
    return replacements;
  }

  let base: Map<Node, Node> | null = null;
  const restore = (part: Expression): void => {
    // Keep a `ChainExpression` intact so `keepShortCircuits` can still rewrite it.
    if (!preGuard.has(part) || is.ChainExpression(part)) {
      return;
    }
    base ??= new Map(replacements);
    const previous = preGuard.get(part);
    if (previous === undefined) {
      base.delete(part);
    } else {
      base.set(part, previous);
    }
  };

  const visit = (node: Expression): void => {
    if (is.ConditionalExpression(node)) {
      restore(node.test);
      visit(node.consequent);
      visit(node.alternate);
    } else if (is.LogicalExpression(node)) {
      restore(node.left);
      visit(node.right);
    } else {
      restore(node);
    }
  };

  visit(root);
  return base ?? replacements;
}

/**
 * Shallow-clones the copied parts of a condition that were unwrapped by `unwrapNestedBranchTests` so their
 * top-level node identity is detached from `replacements.get(part)` on subsequent `copy()` passes
 * while keeping child AST origins intact for inner rewrites (`keepShortCircuits`, etc.).
 */
function detachNestedBranchTests(
  copied: Expression,
  preGuard: ReadonlyMap<Node, Node | undefined>,
): Expression {
  const detached = (part: Expression): Expression => {
    const origin = originOf(part);
    return preGuard.has(origin) && !is.ChainExpression(origin) ? { ...part } : part;
  };
  const visit = (node: Expression): Expression => {
    if (is.ConditionalExpression(node)) {
      node.test = detached(node.test);
      node.consequent = visit(node.consequent);
      node.alternate = visit(node.alternate);
      return node;
    }

    if (is.LogicalExpression(node)) {
      node.left = detached(node.left);
      node.right = visit(node.right);
      return node;
    }

    return detached(node);
  };

  return is.ConditionalExpression(copied) || is.LogicalExpression(copied) ? visit(copied) : copied;
}

/** `pathReader`: what reads a path of a name. A guard looks for a request there, and a retained request for what changed. */
function sourceInputs(
  plan: SourceInputPlan,
  names: Names,
  data: string,
  initial: ReadonlyMap<Node, Node>,
  raw: (node: Node) => Expression,
  pathReader: 'sourcePathInput' | 'retainedPathInput' = 'sourcePathInput',
) {
  const replacements = new Map(initial);
  const cache = plan.branches.length === 0 ? null : names.fresh('_sourceChoices');
  let nextChoice = 0;

  const choice = (test: Expression): Expression => {
    const index = nextChoice++;
    const value = copy(test, initial);
    const cached = expression('$$data.sourceChoice($$cache, $$index, () => $$value)', {
      data,
      cache: cache!,
      index: numberLiteral(index),
      value,
    });

    replacements.set(test, cached);

    return cached;
  };

  const inputsOf = (input: SourceInputPlan): Expression => {
    const elements: Extract<Node, { type: 'ArrayExpression' }>['elements'] = input.reads.map((read) => {
      let value = raw(read.value);

      if (read.path.length > 0) {
        value = expression('$$data.$$reader($$value, $$keys)', {
          data,
          reader: pathReader,
          value,
          keys: b.ArrayExpression({ elements: read.path.map(stringLiteral) }),
        });
      }

      if (read.handed) return expression('$$data.sourceHandedInput($$value)', { data, value });
      return read.status ? expression('$$data.sourceStatusInput($$value)', { data, value }) : value;
    });

    for (const branch of input.branches) {
      const testInputs = inputsOf(branch.testInputs);
      const test = choice(branch.test);
      let selected: Expression;

      if (branch.kind === 'branch') {
        selected = expression('$$data.sourceBranchInputs($$operator, () => $$testInputs, () => $$test, () => $$first, () => $$second)', {
          data,
          operator: stringLiteral(branch.operator),
          testInputs,
          test,
          first: inputsOf(branch.consequent),
          second: inputsOf(branch.alternate),
        });
      } else {
        const cases = branch.cases.map((entry) => expression('({ test: $$test, inputs: () => $$inputs, body: () => $$body, ends: $$ends })', {
          test: entry.test === null ? expression('null') : expression('() => $$value', { value: choice(entry.test) }),
          inputs: inputsOf(entry.testInputs),
          body: inputsOf(entry.body),
          ends: expression(entry.ends ? 'true' : 'false'),
        }));

        selected = expression('$$data.sourceSwitchInputs(() => $$inputs, () => $$test, $$cases)', {
          data,
          inputs: testInputs,
          test,
          cases: b.ArrayExpression({ elements: cases }),
        });
      }

      // It gives a list itself, so where it is all there is, it needs no other around it.
      if (input.reads.length === 0 && input.branches.length === 1) {
        return selected;
      }

      elements.push(b.SpreadElement({ argument: selected }));
    }

    return b.ArrayExpression({ elements });
  };

  return { inputs: inputsOf(plan), cache, replacements };
}
