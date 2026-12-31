/**
 * plan: graph → one `ModulePlan` per module (`wiki/compiler/core.md`, "plan").
 *
 * Setup keeps native storage. Phase 4 also plans expression returns and return-only
 * if/else tails as lazy regions, retaining the authored graph and syntax identities.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, type Module } from '../syntax';
import { isReactive, type BindingNode, type SemanticGraph } from '../graph';
import { variableDeclaration, type InputQueries } from '../graph/inputs';
import { planEvaluation } from './evaluation';
import { isWrittenGlobal, runnerOf, type ResolvedModule } from '../resolve';
import { functionValue, type FunctionNode } from '../resolve/functions';
import { isTrackedGlobal, planGlobalAccesses } from '../resolve/globals';
import type {
  ComponentPlan, MemoGroupPlan, ModulePlan, RenderValuePlan, SharedOwnerPlan,
  SharedReadPlan, Site, Template,
} from './model';
import { buildTemplate, containsJsx, unsupported, type TemplateContext } from './template';
import { canPlanConditional, planReturnProgram } from '../../features/conditionals/plan';
import { unwrap } from './jsx';
import { planLocalState } from '../../features/state/plan';
import { mergeMutations, planImportedMutations, planMutations, planReadonlyBindings, planWrites } from '../../features/handlers/plan';
import { markCompiledCalls } from '../../features/handlers/compiled-calls';
import { plainFunctionValues } from './plain-functions';
import { moduleStaticData, staticFieldRead } from './static-data';
import { groupsOfModule, planMemos } from '../../features/derived/plan';
import { planWatched } from '../../features/derived/watched';
import { planSharedReads, sharedSetup } from '../../features/state/shared-plan';
import { planRequestOwned } from '../../features/state/request-owned';
import { primitiveConstants } from '../../features/state/primitive-constants';
import { planReceiverTargets } from '../../features/handlers/receivers';
import { storeTargets } from '../../features/handlers/store-methods';
import { storageOwner } from './storage';
import { planReturns } from '../../features/conditionals/returns';
import { isComponentCall } from '../../features/components/plan';
import { planRefs, refMutations, refWrites } from '../../features/refs/plan';
import { planEffects } from '../../features/effects/plan';
import { planSources, planSourceMemos } from '../../features/sources/plan';
import { SourceQueries } from '../../features/sources/classify';
import { hasSourceFlow, planSourceFlow, planSourceSites } from '../../features/sources/flow-plan';
import { validateSourceActions } from '../../features/sources/actions';
import { inForeignProgram, markForeignProgram } from '../../features/handlers/foreign-values';
import { beginKeeping } from './kept-inside';

export type { ComponentPlan, ModulePlan, Site, Template, TemplateNode } from './model';

/** Whole-program planning facts shared between incremental reuse checks and `planModules`. */
export interface ProgramPlanFacts {
  readonly foreignProgram: boolean;
  readonly plain: ReturnType<typeof plainFunctionValues>;
  readonly requestOwned: ReturnType<typeof planRequestOwned>;
  readonly sharedReads: ReadonlyMap<BindingNode, SharedReadPlan>;
  readonly holdsPrimitive: (node: BindingNode) => boolean;
}

export function preparePlanFacts(
  graph: SemanticGraph,
  queries: InputQueries,
  components: ReadonlySet<Node>,
  server = false,
): ProgramPlanFacts {
  // Whether foreign code is anywhere in the program decides what may reach it (`foreign-values.ts`).
  // Server-only code runs apart from the page's data, so its packages are not counted. A server
  // build renders once and finds no change later, so nothing in it is foreign code's to watch.
  markForeignProgram(
    graph.resolved.modules.map((entry) => entry.module),
    (module) => server || graph.resolved.serverOnly(module),
    graph.resolved.runtimePath,
  );
  beginKeeping(graph, components);
  const foreignProgram = graph.resolved.modules.some((entry) => inForeignProgram(entry.module));
  const plain = plainFunctionValues(graph, components, queries);
  const requestOwned = planRequestOwned(graph, queries);
  const sharedReads = planSharedReads(graph, components, plain, server ? requestOwned.bindings : undefined);
  const holdsPrimitive = primitiveConstants(graph);
  return { foreignProgram, plain, requestOwned, sharedReads, holdsPrimitive };
}

export function planModules(
  graph: SemanticGraph,
  queries: InputQueries,
  components: ReadonlySet<Node>,
  server = false,
  skip?: ReadonlySet<string>,
  prepared?: ProgramPlanFacts,
): ModulePlan[] {
  const { plain, requestOwned, sharedReads } = prepared ?? preparePlanFacts(graph, queries, components, server);
  const state = planLocalState(graph, components);
  const owners = new Set<Node | null>([...components, ...[...sharedReads.keys()].map(storageOwner)]);
  const memos = planMemos(graph, queries, owners, plain);
  const refs = planRefs(graph);
  const tracked = new Set<BindingNode>([...[...state.values()].flat(), ...sharedReads.keys()]);
  const planned: ModulePlan[] = [];
  for (const entry of graph.resolved.modules) {
    if (skip?.has(entry.path)) continue;
    // Edits in server-only code are not observed: no render follows what it changes, and without
    // planned edits its functions need no callback boundary either (`handlers/callbacks.ts`).
    const imported = graph.resolved.serverOnly(entry.module)
      ? new Map<Node | null, readonly import('./model').MutationPlan[]>()
      : planImportedMutations(graph, entry, owners, tracked);
    const plan = planModule(graph, queries, components, entry, state, memos, sharedReads, refs, imported);

    // Only a server build uses these (`features/state/request-dom.ts`); the browser has one user.
    // The whole program's set: an importer reaching one through a namespace reads it differently.
    const withBindings = requestOwned.bindings.size === 0 ? plan : { ...plan, requestOwned: requestOwned.bindings };
    planned.push(requestOwned.defaults.has(entry.module) ? { ...withBindings, requestOwnedDefault: true } : withBindings);
  }
  return planned;
}

function planModule(
  graph: SemanticGraph,
  queries: InputQueries,
  components: ReadonlySet<Node>,
  entry: ResolvedModule,
  state: ReadonlyMap<Node, readonly BindingNode[]>,
  memos: ReadonlyMap<Node | null, readonly MemoGroupPlan[]>,
  sharedReads: ReadonlyMap<BindingNode, SharedReadPlan>,
  allRefs: ModulePlan['refs'],
  imported: ReadonlyMap<Node | null, readonly import('./model').MutationPlan[]>,
): ModulePlan {
  const module = entry.module;
  const refs = allRefs.filter((ref) => ref.binding.binding.file === module);
  const effects = planEffects(graph, queries, entry, components);
  const sourceQueries = new SourceQueries(new Map(graph.functions.map((summary) => [summary.fn, summary])));
  const sourceFlow = planSourceFlow(entry, graph, queries, components, sourceQueries, isComponentCall);
  const claimed = new Set<Node>();
  const context: TemplateContext = {
    sources: sourceFlow,
    path: entry.path,
    source: module.source,
    reactive: (expression) => readsReactive(graph, queries, entry, expression),
    claimMarkup: (node) => {
      claimed.add(node);
    },
  };
  const functions = findAll(module.program, ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
  // A module without readiness can still send a request while a component is set up.
  if (sourceFlow !== undefined || (hasSourceFlow(graph) && !graph.resolved.serverOnly(module))) {
    validateSourceActions(graph, entry, components);
  }

  const plans = new Map<Node, ComponentPlan>();
  const moduleBindings = [...sharedReads.keys()].filter((binding) => binding.binding.file === module);
  const lexicalBlocks = new Set(moduleBindings.map(storageOwner).filter(is.BlockStatement));
  for (const fn of functions) {
    if (!components.has(fn)) {
      continue;
    }
    const computations = memos.get(fn) ?? [];
    const targets = computations.flatMap((group) => group.computations.flatMap((memo) => memo.targets));
    const local = [...new Set([...(state.get(fn) ?? []), ...targets])];
    const component = planComponent(fn, context, graph, queries, entry, effects.groups);
    const { siteInputs, dynamicSites, convertingSites } = planSiteInputs(component.sites, fn, graph, queries, entry);
    const ownedRefs = refs.filter((ref) => local.includes(ref.binding));
    const writes = [...planWrites(local), ...refWrites(ownedRefs)];
    const mutations = markCompiledCalls(mergeMutations([...planMutations(local), ...refMutations(ownedRefs)], imported.get(fn) ?? []), graph);
    const readonlyBindings = planReadonlyBindings(local);
    const takeovers = targets.filter((target) => {
      return target.takeovers.length > 0 && !readonlyBindings.includes(target);
    });
    const replayWrites = writes.filter((write) => {
      if (runnerOf(module, write.operation) !== fn) {
        return false;
      }
      return computations.some((group) => group.steps.some((root) => {
        return write.operation.start >= root.start && write.operation.end <= root.end;
      }));
    });
    const replayMutations = mutations.filter((write) => {
      if (runnerOf(module, write.operation) !== fn) {
        return false;
      }
      return computations.some((group) => group.steps.some((root) => {
        return write.operation.start >= root.start && write.operation.end <= root.end;
      }));
    });
    // One entry per read node. Several escaping functions can reach the same
    // read (`displace(3)` and `displace(4)` both reach `displace`'s body), and
    // each entry wraps the node once more when emitted.
    const trackedReads: { node: Node; binding: BindingNode }[] = [];
    const tracked = new Set<Node>();
    // A step that an edit of the value does not make run again (`MemoGroupPlan.mutual`) has nothing to track of it either:
    // `world` in `for (…) { world.add(new Mesh()); }`.
    const heldByStep = (node: Node, binding: BindingNode): boolean => computations.some((group) => {
      return [...group.mutual ?? []].some(([step, { reads, edits }]) => {
        return node.start >= step.start && node.end <= step.end && reads.includes(binding) && !edits.includes(binding);
      });
    }) && runnerOf(module, node) === fn;
    const track = (node: Node, binding: BindingNode): void => {
      if (tracked.has(node) || heldByStep(node, binding)) return;
      tracked.add(node);
      trackedReads.push({ node, binding });
    };
    for (const escaping of graph.escaping) {
      for (const read of escaping.reads) {
        if (read.target.binding === null || !local.includes(read.target as BindingNode) || read.reference === null) {
          continue;
        }
        track(read.reference.node, read.target as BindingNode);
      }
    }
    for (const group of effects.groups) {
      if (group.owner !== fn) continue;
      for (const read of group.reads) {
        if (local.includes(read.binding)) track(read.node, read.binding);
      }
    }
    for (const binding of local) {
      for (const reference of binding.binding.references) {
        if (reference.isWrite || reference.inTypePosition) {
          continue;
        }
        const reader = runnerOf(module, reference.node);
        const insideChild = reader !== null && reader !== fn && components.has(reader);
        const insideLexicalBlock = [...module.ancestors(reference.node)].some((ancestor) => {
          return is.BlockStatement(ancestor) && lexicalBlocks.has(ancestor);
        });
        if (!insideLexicalBlock && !insideChild) {
          continue;
        }
        track(reference.node, binding);
      }
    }
    const mutationRoots = local.filter((binding) => {
      const declarator = variableDeclaration(binding.binding);
      if (declarator === null) {
        return false;
      }
      const declaration = module.parentOf(declarator);
      return declaration !== null && module.parentOf(declaration) === fn.body;
    });
    const sourceSites = sourceFlow === undefined ? undefined : planSourceSites(allSites(component.sites), module, sourceFlow, graph, components);
    if (sourceSites !== undefined) {
      for (const expr of sourceSites) dynamicSites.add(expr);
    }
    const planned: ComponentPlan = {
      ...component,
      state: local,
      writes,
      replayWrites,
      mutations,
      replayMutations,
      readonlyBindings,
      takeovers,
      siteInputs,
      memos: sourceFlow === undefined ? computations : computations.map((group) => ({ ...group, dynamic: true })),
      watched: planWatched({
        fn,
        setup: component.setup,
        deferred: component.deferred,
        memos: computations,
        registersLifecycle: (statement) => effects.groups.some((group) => {
          return group.owner === fn && group.root.start >= statement.start && group.root.end <= statement.end;
        }),
      }, module, graph, queries),
      trackedReads,
      dynamicSites,
      ...(sourceSites === undefined ? {} : { sourceSites }),
      ...(convertingSites.size === 0 ? {} : { convertingSites }),
      mutationRoots,
    };
    const sources = planSources(planned);
    if (sources === undefined) {
      plans.set(fn, planned);
    } else {
      plans.set(fn, {
        ...planned,
        sources,
        memos: planSourceMemos(planned.memos, sources, graph, queries),
      });
    }
  }

  // Remaining JSX is a native stored/passed/returned value. Capture its site
  // inputs where it is evaluated, retaining lexical scope and evaluation order.
  const values: RenderValuePlan[] = [];
  const calls: Extract<Node, { type: 'JSXElement' }>[] = [];
  for (const jsx of findAll(module.program, ['JSXElement', 'JSXFragment'])) {
    if (claimed.has(jsx)) {
      continue;
    }
    const waitsAsMarkup = is.JSXElement(jsx) && sourceFlow?.markup.has(jsx) === true;
    if (isComponentCall(jsx) || (is.JSXElement(jsx) && sourceFlow?.elements.has(jsx) && !waitsAsMarkup)) {
      calls.push(jsx);
      continue;
    }
    const value = buildTemplate(jsx, { ...context, captureValues: true });
    let keyIndex: number | null = null;
    if (is.JSXElement(jsx)) {
      const root = value.template.roots[0];
      for (const [index, site] of value.sites.entries()) {
        if (site.kind === 'key' && site.node === root) {
          keyIndex = index;
        }
      }
    }
    // Shown later, when the value is mounted; converted now, where its captures are evaluated.
    const convertingSites = new Set(value.sites.filter((site) => {
      return showsAsText(site) && queries.conversionMayRunCode(module, site.expression);
    }).map((site) => site.expression));
    values.push({ node: jsx, ...value, keyIndex, ...(convertingSites.size === 0 ? {} : { convertingSites }) });
  }
  const sharedOwners: SharedOwnerPlan[] = [];
  const shared = moduleBindings;
  for (const owner of new Set(shared.map(storageOwner))) {
    if (owner !== null && !is.BlockStatement(owner) && (!is.Function(owner) || !is.BlockStatement(owner.body))) {
      continue;
    }
    const bindings = shared.filter((binding) => storageOwner(binding) === owner);
    // A shared setup must collect its own executed reads instead of adding them
    // to the component or factory computation that happened to invoke it.
    const computations = groupsOfModule(memos.get(owner) ?? [], module);
    const targets = computations.flatMap((group) => group.computations.flatMap((memo) => memo.targets));
    const local = [...new Set([...bindings, ...targets])];
    const ownedRefs = refs.filter((ref) => local.includes(ref.binding));
    const writes = [...planWrites(local), ...refWrites(ownedRefs)];
    const mutations = markCompiledCalls(mergeMutations([...planMutations(local), ...refMutations(ownedRefs)], imported.get(owner) ?? []), graph);
    const runner = bindings[0]!.owner.runner;
    const replayed = (operation: Node) => {
      return runnerOf(module, operation) === runner && computations.some((group) => {
        return group.steps.some((root) => operation.start >= root.start && operation.end <= root.end);
      });
    };
    const readonlyBindings = planReadonlyBindings(local);
    let setup: readonly Statement[];
    if (owner === null) {
      const memoDeclarations = computations.flatMap((group) => {
        return group.computations.map((memo) => memo.declarator);
      });
      setup = sharedSetup(module.program.body, new Set(memoDeclarations));
    } else if (is.BlockStatement(owner)) {
      setup = owner.body as Statement[];
    } else {
      setup = (owner.body as Extract<Node, { type: 'BlockStatement' }>).body as Statement[];
    }

    sharedOwners.push({
      fn: runner as SharedOwnerPlan['fn'],
      block: is.BlockStatement(owner) ? owner : null,
      state: local,
      setup,
      memos: computations,
      writes,
      mutations,
      replayWrites: writes.filter((write) => replayed(write.operation)),
      replayMutations: mutations.filter((write) => replayed(write.operation)),
      readonlyBindings,
      takeovers: targets.filter((target) => target.takeovers.length > 0 && !readonlyBindings.includes(target)),
    });
  }
  return {
    serverOnly: graph.resolved.serverOnly(module),
    importedMutations: sharedOwners.some((owner) => owner.fn === null && owner.block === null)
      ? []
      : markCompiledCalls(imported.get(null) ?? [], graph),
    sourceFlow,
    effects,
    refs,
    module: entry,
    globals: planGlobalAccesses(module, graph.resolved.globals),
    components: plans,
    sharedOwners,
    sharedReads,
    receiverTargets: planReceiverTargets(module),
    storeTargets: storeTargets(graph, moduleBindings),
    values,
    calls,
    componentReferences: new Set(module.references.flatMap((reference) => {
      const fn = functionValue(module, reference.node);
      return fn !== null && components.has(fn) ? [reference.node] : [];
    })),
    evaluation: planEvaluation(graph, queries, entry, sourceFlow !== undefined),
  };
}

function allSites(sites: readonly Site[]): Site[] {
  const result: Site[] = [];
  for (const site of sites) {
    result.push(site);
    if (site.kind === 'conditional') {
      for (const branch of site.branches) {
        result.push(...allSites(branch.sites));
      }
    }
  }
  return result;
}

/**
 * `<Label />` reads `Label`. If that is a function at module level that nothing reassigns,
 * in this file or the one it came from, there is no change to notice. Any other tag can
 * change with no assignment here: one derived from state, a prop, or a function declared
 * in a callback, which is a new function each time.
 */
function isFixedTag(module: Module, node: Node, binding: BindingNode): boolean {
  // A read through a function another file holds is in that file: not a tag of this one, and
  // `parentOf` would walk this whole file to find no parent.
  if (!is.JSXIdentifier(node)) return false;
  const parent = module.parentOf(node);

  return is.JSXOpeningElement(parent) && parent.name === node
    && binding.owner.runner === null && functionValue(module, node) !== null;
}

function planSiteInputs(
  sites: readonly Site[],
  owner: FunctionNode,
  graph: SemanticGraph,
  queries: InputQueries,
  entry: ResolvedModule,
) {
  const siteInputs = new Map<Expression, readonly BindingNode[]>();
  const dynamicSites = new Set<Expression>();
  const convertingSites = new Set<Expression>();
  const staticData = moduleStaticData(graph);

  for (const site of allSites(sites)) {
    const knownStaticField = site.kind !== 'conditional' && site.kind !== 'ref' && site.kind !== 'key'
      ? staticFieldRead(site.expression, entry.module, graph)
      : null;
    // Showing an object as text calls its own `toString`, which may read anything: the site
    // collects its reads, and converts the value while collecting (`conversions.ts`).
    if (knownStaticField?.primitive !== true && showsAsText(site) && queries.conversionMayRunCode(entry.module, site.expression)) {
      dynamicSites.add(site.expression);
      convertingSites.add(site.expression);
    }
    const inputs = new Set<BindingNode>();
    // Branch text and attributes have their own guards. Including them here
    // would repeat a selector even when only the selected branch's text changed.
    const expressions = site.kind === 'conditional' ? site.selectorInputs : [site.expression];
    for (const expression of expressions) {
      if (expression.end === 0) {
        continue;
      }
      const facts = queries.inputsOf(entry.module, expression);
      if (facts.opaque && knownStaticField?.getterFree !== true) {
        dynamicSites.add(site.expression);
      }
      for (const read of facts.reads) {
        const binding = read.binding ?? read.reference.binding;
        // A global the program writes is tracked where it is read (`trackGlobal`), so the site
        // collects its reads, as for a binding stored elsewhere.
        if (binding === null && isTrackedGlobal(graph.resolved.globals, read.reference.name)) {
          dynamicSites.add(site.expression);
          continue;
        }
        const node = binding === null ? undefined : graph.bindings.get(binding);
        if (node === undefined) {
          continue;
        }
        if (isFixedTag(entry.module, read.reference.node, node)) {
          continue;
        }
        if (storageOwner(node) === null && staticData.has(node.binding)) {
          continue;
        }
        inputs.add(node);
        // Stored elsewhere, it may change where this component cannot see; a constant
        // primitive cannot change at all (`features/state/primitive-constants.ts`).
        if (storageOwner(node) !== owner && !primitiveConstants(graph)(node)) {
          dynamicSites.add(site.expression);
        }
      }
    }
    siteInputs.set(site.expression, [...inputs]);
  }
  return { siteInputs, dynamicSites, convertingSites };
}

/**
 * A site that writes its value as text: a child shown as text (not a list of rows), an attribute
 * (not `class`, `style` or `action`, which take objects of their own), and the `value` and
 * `innerHTML` properties. `checked`, `selected` and `muted` take a boolean and convert nothing.
 */
function showsAsText(site: Site): boolean {
  if (site.kind === 'text') return site.listStrategy !== 'rows';
  if (site.kind === 'attribute') return site.name !== 'class' && site.name !== 'style' && site.name !== 'action';
  if (site.kind === 'property') return (site.name === 'value' && site.select !== true) || site.name === 'innerHTML';
  return false;
}

/**
 * `{ …setup; return <markup />; }`, an arrow whose body is the markup, or a
 * body whose returns interleave with setup (a selector program).
 */
function planComponent(
  fn: FunctionNode,
  context: TemplateContext,
  graph: SemanticGraph,
  queries: InputQueries,
  entry: ResolvedModule,
  effects: ModulePlan['effects']['groups'],
) {
  type Markup = Extract<Node, { type: 'JSXElement' | 'JSXFragment' }>;
  const body = fn.body;
  if (body === null) {
    return unsupported(context, fn, 'a component without a body');
  }
  const noDeferred = new Map<Statement, number>();

  if (!is.BlockStatement(body)) {
    return { fn, setup: [] as Statement[], deferred: noDeferred, ...buildTemplate(returnedMarkup(body as Expression), context) };
  }

  const module = entry.module;
  const returned = planReturns(body.body as Statement[], {
    hasLifecycle: (statement) => effects.some((group) => group.owner === fn && group.root.start >= statement.start && group.root.end <= statement.end),
    readsBlockLocal: (markup, block) => usesBlockLocal(module, markup, block, false),
    usesBlockLocal: (node, block) => usesBlockLocal(module, node, block, true),
    selectsMarkup: (expression) => {
      const value = unwrap(expression);
      return is.ConditionalExpression(value) && containsJsx(value) && canPlanConditional(value, containsJsx);
    },
    inputsOf: (statement) => {
      const facts = queries.inputsOf(module, statement);
      const inputs = new Set<BindingNode>();
      for (const read of facts.reads) {
        const binding = read.binding ?? read.reference.binding;
        const node = binding === null ? undefined : graph.bindings.get(binding);
        if (node !== undefined) inputs.add(node);
      }
      return { inputs: [...inputs], opaque: facts.opaque };
    },
  });
  if (returned.kind === 'expression') {
    return { fn, setup: returned.setup, deferred: noDeferred, ...buildTemplate(returnedMarkup(returned.expression), context) };
  }

  const program = planReturnProgram(returned.tail, {
    hasMarkup: containsJsx,
    template: (node) => buildTemplate(node, context),
  });
  // The body itself keys the selector site: it is the program's one identity.
  const site: Site = {
    kind: 'conditional',
    node: 0,
    expression: body as unknown as Expression,
    namespace: 'html',
    reactive: true,
    ...program,
  };
  const template: Template = { nodes: [{ kind: 'placeholder' }], roots: [0], namespace: 'html', markup: '<!---->' };
  return { fn, setup: returned.setup, deferred: returned.deferred, template, sites: [site] };

  function returnedMarkup(expression: Expression): Markup {
    const value = unwrap(expression);
    if (is.JSXElement(value) || is.JSXFragment(value)) {
      return value;
    }
    return b.JSXFragment({
      openingFragment: b.JSXOpeningFragment({}),
      closingFragment: b.JSXClosingFragment({}),
      children: [b.JSXExpressionContainer({ expression })],
    });
  }
}

/**
 * Whether `node` uses a variable declared inside `block` but outside `node`.
 * For returned markup a `var` does not count: it belongs to the component's
 * scope, where a template branch can see it. For a guarded statement it does:
 * its value comes from the block's own run.
 */
function usesBlockLocal(module: ResolvedModule['module'], node: Node, block: Statement, countVar: boolean): boolean {
  return findAll(node, ['Identifier', 'JSXIdentifier']).some((name) => {
    const declared = module.referenceOf(name)?.binding?.declarations[0];
    if (declared === undefined) {
      return false;
    }
    const inBlock = declared.start >= block.start && declared.end <= block.end;
    const inNode = declared.start >= node.start && declared.end <= node.end;
    return inBlock && !inNode && (countVar || !declaredWithVar(module, declared));
  });
}

function declaredWithVar(module: ResolvedModule['module'], name: Node): boolean {
  for (const ancestor of module.ancestors(name)) {
    if (is.VariableDeclaration(ancestor)) return ancestor.kind === 'var';
    if (is.Function(ancestor) || is.BlockStatement(ancestor)) return false;
  }
  return false;
}

/**
 * Whether evaluating `expression` reads something that can change: a reactive
 * binding, or a global the program writes. An unknown call alone does not make
 * it so (`wiki/compiler/output.md`, "Phase 3 design", rule 4).
 */
function readsReactive(graph: SemanticGraph, queries: InputQueries, entry: ResolvedModule, expression: Expression): boolean {
  if (expression.end === 0) return false;
  const inputs = queries.inputsOf(entry.module, expression);
  return inputs.reads.some((read) => {
    const binding = read.binding ?? read.reference.binding;
    if (binding === null) return isWrittenGlobal(graph.resolved.globals, read.reference.name);
    const node = graph.bindings.get(binding);
    return node === undefined ? false : isReactive(node);
  });
}
