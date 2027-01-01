/** Readiness follows authored control flow, using the shared dependency queries. */
import { walk, type Expression, type Node, type Statement, type VariableDeclarator } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, referencesWithin } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import { dataApi, dataExport, internalSourceCall } from '../../core/graph/data-calls';
import type { InputQueries } from '../../core/graph/inputs';
import type { Site, SourceBranchInputs, SourceBuilderPlan, SourceFlowPlan, SourceInputPlan } from '../../core/plan/model';
import type { BindingNode } from '../../core/graph';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { containsJsx } from '../../core/plan/template';
import { isParameter, runnerOf, type Module, type ResolvedModule } from '../../core/resolve';
import { functionIn } from '../../core/resolve/functions';
import { SourceQueries, isComponentAttribute } from './classify';
import { foldInputs, hasInputs, sameRead } from './fold-inputs';
import { arrayCallbackRoot, sourceReach, type SourceReach } from './reach';
import { outsideEveryRender } from './reach-helpers';

const EMPTY_INPUTS: SourceInputPlan = { reads: [], branches: [] };
const FUNCTIONS = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'] as const;

export function hasSourceFlow(graph: SemanticGraph): boolean {
  return graph.resolved.modules.some(({ module }) => module.imports.some((imported) => {
    return !imported.typeOnly && imported.specifier.startsWith('@auwla/data');
  }));
}

export function planSourceFlow(
  entry: ResolvedModule,
  graph: SemanticGraph,
  queries: InputQueries,
  components: ReadonlySet<Node>,
  sources: SourceQueries,
  /** Whether an element is planned as a component's call, never as stored markup (`core/plan/index.ts`). */
  isCall: (element: Node) => boolean,
): SourceFlowPlan | undefined {
  if (!hasSourceFlow(graph)) {
    return undefined;
  }

  const module = entry.module;
  if (outsideEveryRender(graph, module)) {
    return undefined;
  }

  const reach = sourceReach(graph, components);
  if (reach.freeOfSources(module)) {
    return undefined;
  }

  const payloadReads: Node[] = [];
  const memberObjects: Expression[] = [];
  const presented = new Set<Expression>();
  const guards = new Map<Expression, SourceInputPlan>();
  const retained = new Map<Expression, SourceInputPlan>();
  const patterns = new Map<VariableDeclarator, SourceInputPlan>();
  const groups = findAll(module.program, 'JSXElement').filter((element) => {
    return dataExport(module, element.openingElement.name) === 'Group';
  });

  const moduleSources: { declaration: VariableDeclarator; call: Expression; inputs: SourceInputPlan | null }[] = [];
  const suspends = new Map<Extract<Node, { type: 'JSXElement' }>, readonly Node[]>();

  for (const element of findAll(module.program, 'JSXElement')) {
    const suspended = element.openingElement.attributes.some((attribute) => {
      return is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && attribute.name.name === 'suspend';
    });

    if (suspended) {
      suspends.set(element, suspensionInputs(module, element, queries));
    }
  }

  const inputPlan = (root: Node): SourceInputPlan => planInputs(module, root, queries, sources, reach);
  const elements = new Map<Extract<Node, { type: 'JSXElement' }>, SourceInputPlan>();
  const builders = new Map<Node, SourceBuilderPlan>();
  const callbackStatements = new Map<Statement, SourceInputPlan>();
  const bindingBuilders = new Map<BindingNode, Node[]>();

  for (const binding of graph.bindings.values()) {
    if (binding.binding.file !== module) {
      continue;
    }

    for (const builder of binding.initial?.builders ?? []) {
      const statement = is.ExportNamedDeclaration(builder.statement) ? builder.statement.declaration : builder.statement;

      // `Math.max(count, items.length)` passes only a member of `items`: it is
      // observed as a builder, but `items` does not wait for it (`BodyBuilder.waits`).
      if (statement === null || !builder.waits) {
        continue;
      }

      const steps = is.VariableDeclaration(statement) ? statement.declarations : [statement];

      for (const step of steps) {
        const expression = is.VariableDeclarator(step) ? step.init : step;

        // A step that cannot wait never makes its values wait (`reach.ts`).
        if (expression === null || containsSuspension(expression) || !reach.waits(module, expression)) {
          continue;
        }

        const owner = runnerOf(module, step);
        // Imperative handlers (DOM listeners, effects, forms, timers) run outside render build
        // scopes, so recording source-builder steps inside them is unnecessary and interferes
        // with plain locals like `const timer = setTimeout(...)`.
        if (owner !== null && is.Function(owner) && reach.outsideRender(owner)) {
          continue;
        }
        const returns = findAll(step, 'ReturnStatement').some((returned) => runnerOf(module, returned) === owner);
        const inputs = inputPlan(expression);

        if (returns) {
          continue;
        }

        const previous = builders.get(step);
        const targets = [...new Set([...(previous?.targets ?? []), binding])];
        const definite = new Set(previous?.definite ?? []);

        if (builder.certainty === 'definite') {
          definite.add(binding);
        }

        // A declarator definitely builds the binding it declares: once a later
        // write takes that binding over, the initializer never runs again.
        const declared = is.VariableDeclarator(step) && is.Identifier(step.id) ? module.bindingOf(step.id) : null;
        const declaredNode = declared === null ? undefined : graph.bindings.get(declared);

        if (declaredNode !== undefined) {
          definite.add(declaredNode);
        }

        const reassigned = new Set(previous?.reassigned ?? []);

        if (builder.reassigns === true) {
          reassigned.add(binding);
        }

        builders.set(step, { inputs, targets, definite: [...definite], reassigned: [...reassigned], owner });

        const owned = bindingBuilders.get(binding) ?? [];

        if (!owned.includes(step)) {
          owned.push(step);
        }

        bindingBuilders.set(binding, owned);
      }
    }
  }
  // A guard is the identity when nothing it evaluates can be a handle, a
  // pending marker or a function that reports waiting (`reach.ts`).
  const guard = (root: Expression): void => {
    if (is.Function(unwrap(root)) || is.JSXElement(root) || is.JSXFragment(root) || containsSuspension(root)
      || !reach.guards(module, root)) {
      return;
    }

    const inputs = inputPlan(root);

    guards.set(root, inputs);
  };

  for (const declaration of findAll(module.program, 'VariableDeclarator')) {
    if (declaration.init === null || is.Function(unwrap(declaration.init))) {
      continue;
    }

    const owner = runnerOf(module, declaration);
    const source = sources.sourceValue(module, declaration.init);

    if (source !== null && owner === null) {
      // An alias is the other request itself, loading or not.
      const waits = !is.Identifier(unwrap(declaration.init)) && !containsSuspension(declaration.init)
        && reach.waits(module, declaration.init);
      moduleSources.push({ declaration, call: declaration.init, inputs: waits ? inputPlan(declaration.init) : null });
    }

    if (source !== null && owner !== null && components.has(owner) && !is.Identifier(unwrap(declaration.init))) {
      // A retained source compares every input to decide whether its request
      // changed, so this list is its identity, not only its readiness.
      retained.set(declaration.init, planInputs(module, declaration.init, queries, sources, null));
    }

    if (!is.Identifier(declaration.id)) {
      // `await`/`yield` initializers run inside async callbacks or generators, not inside a
      // synchronous source computation; rewriting `declaration.id` to an array pattern would also
      // collide with callback `await` wrapping (`features/handlers/callbacks.ts`).
      if (!containsSuspension(declaration.init) && reach.guards(module, declaration.init)) {
        patterns.set(declaration, inputPlan(declaration.init));
        guard(declaration.init);
      }

      continue;
    }

    // An alias forwards the same handle. Its eventual payload use determines
    // readiness; assigning it must not prematurely turn it into plain data.
    if (is.Identifier(unwrap(declaration.init)) && source !== null) {
      continue;
    }

    // A retained direct source creation call (`let calls = getCalls()`) whose arguments cannot
    // wait needs no outer `whenSourceInputs(() => [], () => retainSourceValue(...))` wrapper.
    if (retained.has(declaration.init) && !reach.waits(module, declaration.init)) {
      continue;
    }

    // Imperative handlers (DOM listeners, effects, forms, timers) always run outside render build
    // scopes (`isSourceComputation() === false`), so `whenSourceInputs` there is a runtime no-op.
    if (owner !== null && is.Function(owner) && reach.outsideRender(owner)) {
      continue;
    }

    if (owner !== null || source === null) {
      guard(declaration.init);
    }
  }

  for (const returned of findAll(module.program, 'ReturnStatement')) {
    const owner = runnerOf(module, returned);

    if (owner === null || !is.Function(owner) || components.has(owner) || owner.async || owner.generator
      || reach.outsideRender(owner)) {
      continue;
    }

    if (returned.argument !== null && !containsSuspension(returned.argument)) {
      guard(returned.argument);
    }
  }

  for (const fn of findAll(module.program, 'ArrowFunctionExpression')) {
    if (!is.BlockStatement(fn.body) && !components.has(fn) && !fn.async && !reach.outsideRender(fn)) {
      guard(fn.body);
    }
  }

  for (const fn of findAll(module.program, FUNCTIONS)) {
    if (components.has(fn) || !is.BlockStatement(fn.body) || reach.outsideRender(fn)) {
      continue;
    }

    for (const statement of fn.body.body) {
      if (builders.has(statement) || is.VariableDeclaration(statement) || is.ReturnStatement(statement)
        || is.FunctionDeclaration(statement) || containsSuspension(statement)) {
        continue;
      }

      if (findAll(statement, 'ReturnStatement').some((returned) => runnerOf(module, returned) === fn)) {
        continue;
      }

      const inputs = inputPlan(statement);

      if (hasInputs(inputs)) {
        callbackStatements.set(statement as Statement, inputs);
      }
    }
  }

  for (const branch of findAll(module.program, ['IfStatement', 'ConditionalExpression', 'LogicalExpression'])) {
    const owner = runnerOf(module, branch);
    const selectsReturn = is.IfStatement(branch) && owner !== null && components.has(owner)
      && findAll(branch, 'ReturnStatement').some((returned) => runnerOf(module, returned) === owner);
    const selectsMarkup = !is.IfStatement(branch) && findAll(branch, ['JSXElement', 'JSXFragment']).length > 0;

    if (selectsReturn || selectsMarkup) {
      guard(is.LogicalExpression(branch) ? branch.left : branch.test);
    }
  }

  const show = (value: Expression): void => {
    if (!is.Function(value) && presents(module, value, reach, groups)) {
      presented.add(value);
    }

    guard(value);
  };

  // Every part of a condition that a conditional evaluates by itself (`SelectionPlanner`, `conditionals/plan.ts`), as
  // `user.name` of `{open ? <Form /> : user.name}`. A guard around the whole condition leaves these out (`flow-dom.ts`).
  const choose = (expression: Expression): void => {
    const value = unwrap(expression);

    if (is.ConditionalExpression(value)) {
      if (!guards.has(value.test)) guard(value.test);
      choose(value.consequent);
      choose(value.alternate);
    } else if (is.LogicalExpression(value) && !containsJsx(value.left)) {
      if (!guards.has(value.left)) guard(value.left);
      choose(value.right);
    } else if (!isMarkup(value)) {
      show(expression);
    }
  };

  const containers = findAll(module.program, 'JSXExpressionContainer');
  for (const { expression } of containers.filter((container) => !is.JSXAttribute(module.parentOf(container)))) {
    if (!is.JSXEmptyExpression(expression) && isCondition(expression) && containsJsx(expression)) {
      choose(expression);
    }
  }

  // What a component returns is shown like a child, and beside a return of markup it is one of the parts of a condition.
  for (const fn of findAll(module.program, FUNCTIONS)) {
    for (const value of components.has(fn) ? returnedBy(module, fn) : []) {
      if (isCondition(value)) {
        choose(value);
      }

      show(value);
    }
  }

  for (const container of containers) {
    const parent = module.parentOf(container);

    if (is.JSXEmptyExpression(container.expression)) {
      continue;
    }

    if (is.JSXAttribute(parent) && is.JSXIdentifier(parent.name)
      && ['pending', 'error', 'suspend'].includes(parent.name.name)) {
      continue;
    }

    if (is.JSXAttribute(parent)) {
      const forwarded = isComponentAttribute(module, parent);

      if (forwarded && is.Identifier(container.expression)) {
        continue;
      }

      if (forwarded && is.MemberExpression(container.expression)) {
        if (reach.guards(module, container.expression)) {
          guards.set(container.expression, inputPlan(container.expression.object));
        }
        continue;
      }

      guard(container.expression);
    } else {
      show(container.expression);
    }
  }

  for (const element of findAll(module.program, 'JSXElement')) {
    if (groups.includes(element)) {
      continue;
    }

    const intrinsic = intrinsicTag(element);
    const dynamicAttribute = element.openingElement.attributes.some((attribute) => {
      return is.JSXSpreadAttribute(attribute) || (is.JSXAttribute(attribute)
        && is.JSXExpressionContainer(attribute.value));
    });

    // The element's guard also collects waiting reported by its attributes, skipping bare
    // identifier props forwarded raw to a component and attributes already guarded individually.
    if ((intrinsic === null || dynamicAttribute) && openingElementWaits(module, element, intrinsic, reach, guards)) {
      const parts = intrinsic === null ? [inputPlan(element.openingElement.name)] : [];

      for (const attribute of element.openingElement.attributes) {
        if (is.JSXSpreadAttribute(attribute)) {
          parts.push(inputPlan(attribute.argument));
        }
      }

      elements.set(element, inputsInOrder(parts));
    }
  }

  for (const reference of module.references) {
    if (reference.isWrite || reference.inTypePosition || reference.binding === null) {
      continue;
    }

    const parent = module.parentOf(reference.node);

    if (is.ExportSpecifier(parent) || is.JSXOpeningElement(parent) || is.JSXClosingElement(parent)
      || is.JSXMemberExpression(parent) || dataExport(module, reference.node) !== null) {
      continue;
    }

    // `readSourceValue` returns any other value unchanged.
    if (!reach.holds(reference.binding)) {
      continue;
    }

    const use = sources.readUse({ reference });

    if (use.handle || forwardsValue(module, reference.node, components, sources)) {
      continue;
    }

    payloadReads.push(reference.node);
  }

  for (const member of findAll(module.program, 'MemberExpression')) {
    if (!is.Super(member.object) && reach.value(module, member.object)) {
      memberObjects.push(member.object);
    }
  }

  // A request that a declaration names is the declaration's own, which moves it to another address when its inputs change.
  const named = new Set([...retained.keys(), ...moduleSources.map(({ call }) => call)].flatMap(givenCalls));
  // Every call that makes one is listed, a live or streamed server function's too: the component that asked for it has to
  // end it when it leaves (`claimCreatedSource`).
  const calls = findAll(module.program, 'CallExpression').flatMap((call) => {
    const api = dataApi(module, call.callee);

    if (api !== '$read' && api !== '$fetch' && !internalSourceCall(module, call.callee)) {
      return [];
    }

    const owner = runnerOf(module, call);
    const rendered = owner === null || !is.Function(owner) || !reach.outsideRender(owner);

    return [{ call, read: api === '$read', asks: rendered && !named.has(call) }];
  });

  // A row's guard inside the one around its `map`, with nothing in it that waits by itself.
  const rows = new Set([...guards.keys()].filter((root) => {
    const fn = is.ReturnStatement(module.parentOf(root)) ? runnerOf(module, root) : module.parentOf(root);
    const around = is.Function(fn) ? arrayCallbackRoot(module, fn) : null;
    return around !== null && guards.has(around as Expression) && !reach.runsWaiting(module, root)
      && findAll(root, ['JSXElement', 'JSXFragment', 'NewExpression']).length === 0
      && findAll(root, 'CallExpression').every((call) => dataApi(module, call.callee) === null && !internalSourceCall(module, call.callee));
  }));

  const elementWaits = (element: Extract<Node, { type: 'JSXElement' }>): boolean => {
    return elements.has(element) || suspends.has(element) || element.openingElement.attributes.some((attribute) => {
      return is.JSXAttribute(attribute) && is.JSXExpressionContainer(attribute.value)
        && !is.JSXEmptyExpression(attribute.value.expression) && guards.has(attribute.value.expression);
    });
  };
  const shownWaits = (expression: Node): boolean => {
    return findAll(expression, 'JSXElement').some(elementWaits) || presents(module, expression as Expression, reach, groups);
  };

  return {
    payloadReads, pathReads: reach.requestPaths(module), memberObjects, presented, guards, rows, patterns, groups, calls, moduleSources,
    retained, suspends, builders, bindingBuilders, callbackStatements, elements, shownWaits, elementWaits,
    markup: planMarkup(module, elements, suspends, guards, reach, isCall),
  };
}

/** What the component `fn` returns that is not markup. */
function returnedBy(module: Module, fn: Extract<Node, { type: (typeof FUNCTIONS)[number] }>): Expression[] {
  const values = !is.BlockStatement(fn.body) ? [fn.body] : findAll(fn.body, 'ReturnStatement').map((returned) => {
    return runnerOf(module, returned) === fn ? returned.argument : null;
  });

  return values.filter((value): value is Expression => value !== null && !isMarkup(value));
}

function isCondition(expression: Expression): boolean {
  const value = unwrap(expression);
  return is.ConditionalExpression(value) || is.LogicalExpression(value);
}

function isMarkup(expression: Node): boolean {
  const value = unwrap(expression as Expression);
  return is.JSXElement(value) || is.JSXFragment(value);
}

/** The calls whose result `expression` can give as its own value, as `SourceQueries` follows it. */
function givenCalls(expression: Node): Node[] {
  const value = unwrap(expression as Expression);

  if (is.ConditionalExpression(value)) {
    return [...givenCalls(value.consequent), ...givenCalls(value.alternate)];
  }
  if (is.LogicalExpression(value)) {
    return [...givenCalls(value.left), ...givenCalls(value.right)];
  }
  if (is.SequenceExpression(value)) {
    const last = value.expressions.at(-1);
    return last === undefined ? [] : givenCalls(last);
  }

  return is.CallExpression(value) ? [value] : [];
}

/**
 * The elements a template can hold: no spread, no presentation of its own, and no listener that
 * waits, which leaves an element shown without it. Nor one planned as a call all the same, such as
 * an element with `children` as an attribute or one attribute written twice (`isComponentCall`): it
 * is never stored markup, so without its attributes' guards nothing would wait.
 */
function planMarkup(
  module: Module,
  elements: ReadonlyMap<Extract<Node, { type: 'JSXElement' }>, SourceInputPlan>,
  suspends: ReadonlyMap<Node, unknown>,
  guards: ReadonlyMap<Expression, SourceInputPlan>,
  reach: SourceReach,
  isCall: (element: Node) => boolean,
): SourceFlowPlan['markup'] {
  const markup = new Map<Extract<Node, { type: 'JSXElement' }>, SourceFlowPlan['markup'] extends ReadonlyMap<unknown, infer Value> ? Value : never>();

  for (const element of elements.keys()) {
    const tag = intrinsicTag(element);
    // A form's action can be a server function, which its own component reads.
    if (tag === null || tag === 'form' || suspends.has(element) || isCall(element)) {
      continue;
    }

    const reads: SourceInputPlan['reads'][number][] = [];
    const covered: Expression[] = [];
    const named = element.openingElement.attributes.every((attribute) => {
      if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name) || ['pending', 'error'].includes(attribute.name.name)) {
        return false;
      }
      if (!is.JSXExpressionContainer(attribute.value) || is.JSXEmptyExpression(attribute.value.expression)) {
        return true;
      }

      const value = attribute.value.expression;
      const inputs = guards.get(value);
      if (attribute.name.name.startsWith('on') && !is.Function(value) && (inputs !== undefined || reach.waits(module, value))) {
        return false;
      }
      // A choice picks what it waits for as it is made, so that attribute keeps its own guard.
      if (inputs !== undefined && inputs.branches.length === 0) {
        covered.push(value);
        for (const read of inputs.reads) {
          if (!reads.some((known) => sameRead(module, known, read))) reads.push(read);
        }
      }
      return true;
    });

    if (named) {
      markup.set(element, { inputs: { reads, branches: [] }, covered });
    }
  }

  return markup;
}

/**
 * The subset of a component's sites that may read, wait on, or present a source.
 * Non-source sites in a `sourceFlow` component (static icons, local event handlers, plain local
 * state) skip `_siteComputation`, `readPreparationScope`, and eager value slots.
 */
export function planSourceSites(
  sites: readonly Site[],
  module: Module,
  flow: SourceFlowPlan,
  graph: SemanticGraph,
  components: ReadonlySet<Node>,
): Set<Expression> {
  const reach = sourceReach(graph, components);
  const flowNodes: Node[] = [
    ...flow.payloadReads,
    ...flow.pathReads,
    ...flow.memberObjects,
    ...flow.presented,
    ...flow.guards.keys(),
    ...flow.retained.keys(),
    ...flow.suspends.keys(),
    ...flow.elements.keys(),
    ...flow.groups,
    ...flow.calls.map((entry) => entry.call),
  ];
  const flowSet = new Set<Node>(flowNodes);
  const touchesFlow = (root: Node): boolean => {
    if (flowSet.has(root)) return true;
    for (const node of flowNodes) {
      if (node.start >= root.start && node.end <= root.end) return true;
    }
    return false;
  };
  const touches = (root: Node): boolean => {
    if (root.end === 0) return false;
    return reach.guards(module, root) || reach.waits(module, root) || reach.value(module, root) || touchesFlow(root);
  };

  const result = new Set<Expression>();
  for (const site of sites) {
    let needed = false;
    if (site.kind === 'conditional') {
      needed = site.selectorInputs.some(touches);
      if (!needed && site.selection.kind === 'program') {
        needed = site.selection.steps.some((step) => step.kind === 'native' && touches(step.statement));
      }
    } else {
      needed = touches(site.expression);
    }
    if (needed) {
      result.add(site.expression);
    }
  }
  return result;
}

function suspensionInputs(module: Module, root: Node, queries: InputQueries): Node[] {
  const reads: Node[] = [];
  const seen = new Set<object>();
  const visited = new Set<Node>();

  // `file` holds `part`: a component imported from another file is asked of that file, which
  // alone knows its references. Its reads of this module's bindings still count, below.
  const visit = (file: Module, part: Node): void => {
    if (visited.has(part)) {
      return;
    }

    visited.add(part);

    for (const read of queries.inputsOf(file, part).reads) {
      const binding = read.binding ?? read.reference.binding;

      if (binding === null || read.reference.file !== module || seen.has(binding)) {
        continue;
      }

      const scope = binding.scope.node;

      if (!is.Program(scope) && (root.start < scope.start || root.end > scope.end)) {
        continue;
      }

      if (binding.declarations.some((name) => name.start >= root.start && name.end <= root.end)) {
        continue;
      }

      seen.add(binding);
      reads.push(read.reference.node);
    }

    for (const opening of findAll(part, 'JSXOpeningElement')) {
      const component = functionIn(file, opening.name);

      if (component?.fn.body != null) {
        visit(component.file, component.fn.body);
      }
    }
  };

  visit(module, root);

  return reads;
}

function forwardsValue(module: Module, value: Node, components: ReadonlySet<Node>, sources: SourceQueries): boolean {
  let parent = module.parentOf(value);

  while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent))) {
    value = parent;
    parent = module.parentOf(parent);
  }

  if (is.VariableDeclarator(parent) && parent.init === value) {
    return !is.Identifier(parent.id) || sources.sourceValue(module, value) !== null;
  }

  if (is.JSXExpressionContainer(parent)) {
    return is.Identifier(value) && isComponentAttribute(module, module.parentOf(parent));
  }

  if (is.ReturnStatement(parent) && parent.argument === value) {
    const owner = runnerOf(module, parent);

    return owner !== null && !components.has(owner) && sources.sourceValue(module, value) !== null;
  }

  return false;
}

function containsSuspension(root: Node): boolean {
  let suspends = false;

  walk(root, { enter(node, context) {
    if (is.Function(node)) {
      context.skip();
    } else if (is.AwaitExpression(node) || is.YieldExpression(node)) {
      suspends = true;
      context.stop();
    }
  } });

  return suspends;
}

/**
 * Inputs a guard lists. With `reach`, a value that can never wait is not one, and nothing is asked
 * for twice (`foldInputs`); without it, every read is listed.
 */
function planInputs(module: Module, root: Node, queries: InputQueries, sources: SourceQueries, reach: SourceReach | null): SourceInputPlan {
  const plan = collectInputs(module, root, queries, sources, reach, root);

  return reach === null ? plan : foldInputs(module, root, plan);
}

/**
 * Everything `root` reads that may wait, by the condition it depends on. `boundary` is the outermost
 * node where the guard runs: no branch test or read may reference a binding declared inside it.
 */
function collectInputs(
  module: Module,
  root: Node,
  queries: InputQueries,
  sources: SourceQueries,
  reach: SourceReach | null,
  boundary: Node,
): SourceInputPlan {
  const branches: Node[] = [];
  const views: Node[] = [];

  walk(root, { enter(node, context) {
    if (is.JSXElement(node) || is.JSXFragment(node)) {
      views.push(node);
      context.skip();
    } else if (is.Function(node)) {
      context.skip();
    } else if (is.ConditionalExpression(node) || is.LogicalExpression(node)
      || is.IfStatement(node) || is.SwitchStatement(node)) {
      if (branchTestUsesBoundaryLocal(module, node, boundary)) {
        // A branch whose test reads a binding declared inside `boundary` (such as a block-scoped
        // `const` inside an outer `if`) cannot be pre-evaluated before `boundary` runs. Keep any
        // nested JSX views separate and fall back to collecting in-scope reads from the branch.
        for (const view of findAll(node, ['JSXElement', 'JSXFragment'])) {
          views.push(view);
        }
        context.skip();
        return;
      }
      branches.push(node);
      context.skip();
    } else if (is.ForStatement(node) || is.ForOfStatement(node) || is.ForInStatement(node)
      || is.WhileStatement(node) || is.DoWhileStatement(node)) {
      // Different iterations can choose different paths. A loop waits for all
      // sources it might consume, instead of selecting one branch in advance.
      context.skip();
    }
  } });

  const excluded = [...branches, ...views];
  const seen = new Map<object, Set<string>>();
  const reads: SourceInputPlan['reads'][number][] = [];

  for (const read of queries.inputsOf(module, root).reads) {
    const { reference } = read;
    const binding = read.binding ?? reference.binding;
    const position = reference.node;

    if (binding === null || reference.file !== module) {
      continue;
    }

    const scope = binding.scope.node;
    const inScope = is.Program(scope) || (boundary.start >= scope.start && boundary.end <= scope.end);
    const declaredWithin = binding.declarations.some((node) => node.start >= boundary.start && node.end <= boundary.end);
    const insideExcluded = excluded.some((node) => position.start >= node.start && position.end <= node.end);

    if (!inScope || declaredWithin || insideExcluded) {
      continue;
    }

    // Up to the first key it cannot name: `box[i].name` is a path into `box` only.
    const unnamed = read.path?.indexOf(null) ?? -1;
    const named = (unnamed === -1 ? read.path ?? [] : read.path!.slice(0, unnamed)) as readonly string[];

    // A part of a name can be a resource where the name itself is a plain object: of a component's props, of an alias
    // of them, or of a helper's parameter given them. Data descriptors avoid speculative getters. A retained source
    // (`reach` is null) compares the part that is read, whatever it is a part of: `filter.page`, not `filter`.
    const path = reach !== null ? reach.pathToSource(binding, named) : named;

    if (reach !== null && path.length === 0 && !reach.holds(binding)) {
      continue;
    }

    // `$track(props.user)`, `const user = props.user`: where the path ends says what it is read for.
    const ofName = path.length === 0 || (reach === null && !isParameter(binding));
    const use = ofName ? sources.readUse(read) : sources.pathUse(module, endOfPath(module, position, path.length));
    const handed = use.handed === true;
    const signature = JSON.stringify([!use.payload, handed, path]);
    const uses = seen.get(binding) ?? new Set<string>();

    if (uses.has(signature)) {
      continue;
    }

    reads.push({ value: reference.node, status: !use.payload, ...(handed ? { handed } : {}), path });
    uses.add(signature);
    seen.set(binding, uses);
  }

  const inputs = (part: Node): SourceInputPlan => collectInputs(module, part, queries, sources, reach, boundary);

  return { reads, branches: branches.map((branch): SourceBranchInputs => {
    if (is.SwitchStatement(branch)) {
      return {
        kind: 'switch',
        test: branch.discriminant,
        testInputs: inputs(branch.discriminant),
        cases: branch.cases.map((entry) => ({
          test: entry.test,
          testInputs: entry.test === null ? EMPTY_INPUTS : inputs(entry.test),
          // Without its test, which is not run when the case before it falls through to this one.
          body: inputsInOrder(entry.consequent.map(inputs)),
          ends: endsCase(entry.consequent),
        })),
      };
    }

    const logical = is.LogicalExpression(branch);
    const test = logical ? branch.left : (branch as Extract<Node, { type: 'IfStatement' | 'ConditionalExpression' }>).test;
    const consequent = logical ? branch.right : (branch as Extract<Node, { type: 'IfStatement' | 'ConditionalExpression' }>).consequent;
    const alternate = logical ? null : (branch as Extract<Node, { type: 'IfStatement' | 'ConditionalExpression' }>).alternate;

    return {
      kind: 'branch',
      operator: logical ? branch.operator : '?',
      test,
      testInputs: inputs(test),
      consequent: inputs(consequent),
      alternate: alternate === null ? EMPTY_INPUTS : inputs(alternate),
    };
  }) };
}

/** The member expression that reads `length` keys from the name at `name`: `props.user` in `props.user.name`. */
function endOfPath(module: Module, name: Node, length: number): Node {
  let end = name;

  for (let index = 0; index < length; index++) {
    end = module.parentOf(end)!;
  }

  return end;
}

function inputsInOrder(plans: readonly SourceInputPlan[]): SourceInputPlan {
  return { reads: plans.flatMap((plan) => plan.reads), branches: plans.flatMap((plan) => plan.branches) };
}

function openingElementWaits(
  module: Module,
  element: Extract<Node, { type: 'JSXElement' }>,
  intrinsic: string | null,
  reach: SourceReach,
  guards: ReadonlyMap<Expression, SourceInputPlan>,
): boolean {
  if (intrinsic === null && reach.waits(module, element.openingElement.name)) {
    return true;
  }

  for (const attribute of element.openingElement.attributes) {
    if (is.JSXSpreadAttribute(attribute)) {
      if (reach.waits(module, attribute.argument)) {
        return true;
      }
      continue;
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

    // Component props that forward a bare identifier (`<ChatInfo chat={chat} />`) pass the
    // handle/marker through raw without unwrapping or waiting at the parent site.
    if (intrinsic === null && name !== 'key' && is.Identifier(expr)) {
      continue;
    }

    // On a component call (`intrinsic === null`), `createSourceComponentValue` is always emitted
    // and consumes every prop's `WaitingSourceInputs`, so attributes already in `guards` do not
    // need a second outer `whenSourceInputs(() => [], () => createSourceComponentValue(...))`.
    // Intrinsic elements (`intrinsic !== null`) stay in `elements` so dynamic waiting attributes
    // go through `createSourceComponentValue` rather than a static template setter.
    if (guards.has(expr)) {
      if (intrinsic === null) {
        continue;
      }
      return true;
    }

    if (reach.waits(module, expr)) {
      return true;
    }
  }

  return false;
}

/**
 * A JSX child is presented through its boundary when its value may be a
 * pending marker. Suspended regions and groups keep their presentation.
 */
function presents(module: Module, child: Expression, reach: SourceReach, groups: readonly Node[]): boolean {
  const suspends = findAll(child, 'JSXElement').some((element) => {
    return groups.includes(element) || element.openingElement.attributes.some((attribute) => {
      return is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && attribute.name.name === 'suspend';
    });
  });

  return suspends || reach.guards(module, child) || reach.waits(module, child);
}

function branchTestUsesBoundaryLocal(
  module: Module,
  branch: Extract<Node, { type: 'ConditionalExpression' | 'LogicalExpression' | 'IfStatement' | 'SwitchStatement' }>,
  boundary: Node,
): boolean {
  const tests: Node[] = is.SwitchStatement(branch)
    ? [branch.discriminant, ...branch.cases.flatMap((entry) => entry.test === null ? [] : [entry.test])]
    : is.LogicalExpression(branch)
      ? [branch.left]
      : [branch.test];

  return tests.some((test) => referencesBoundaryLocal(module, test, boundary));
}

/** Whether `root` reads any binding declared inside `boundary` rather than in scope at `boundary`. */
function referencesBoundaryLocal(module: Module, root: Node, boundary: Node): boolean {
  for (const reference of referencesWithin(module, root)) {
    if (reference.isWrite || reference.inTypePosition || reference.binding === null) {
      continue;
    }

    const binding = reference.binding;
    const scope = binding.scope.node;
    if (is.Program(scope)) {
      continue;
    }

    // A binding created inside `root` itself (such as a callback parameter in the test) is valid.
    if (scope.start >= root.start && scope.end <= root.end) {
      continue;
    }

    const inBoundaryScope = boundary.start >= scope.start && boundary.end <= scope.end;
    const declaredInBoundary = binding.declarations.some((node) => {
      return node.start >= boundary.start && node.end <= boundary.end;
    });
    if (!inBoundaryScope || declaredInBoundary) {
      return true;
    }
  }

  return false;
}

function endsCase(statements: readonly Node[]): boolean {
  const last = statements.at(-1);

  if (is.BlockStatement(last)) {
    return endsCase(last.body);
  }

  return last !== undefined && (is.BreakStatement(last) || is.ReturnStatement(last)
    || is.ThrowStatement(last) || is.ContinueStatement(last));
}
