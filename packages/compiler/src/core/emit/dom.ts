/** DOM emission from the render plan, with feature-owned state and write emission. */
import { b, type Expression, type Node, type Statement, type Binding } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';
import type { CompileModulesOptions } from '../../options';
import { DEFAULT_RUNTIME_PATH } from '../../options';
import type { ComponentPlan, ModulePlan, Site } from '../plan';
import type { BindingNode } from '../graph';
import { siteNotes, statesNoted, type SiteNotes } from './site-notes';
import { keepObservedChains } from './chains';
import { copy, finishCopy } from './copy';
import { withoutUnusedLocals } from './locals';
import { Names, type ComponentBitmask } from './names';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { readFieldsName } from './read-fields';
import { emitNodes } from './template';
import { emitText } from './text';
import { defineFlat, emitFlatComponent, handedCalls, planFlatComponent } from './flat-component';
import { textComponent, withoutMounts, withoutUnread } from './whole-pages';
import { emitInertText, emitTextComponent, propsParameter, withText } from './text-component';
import { emitLocalState } from '../../features/state/dom';
import { emitConstWrites, emitWrites } from '../../features/handlers/dom';
import { emitCallbackBoundaries, planCallbackBoundaries } from '../../features/handlers/callbacks';
import { inForeignProgram, watchedSources } from '../../features/handlers/foreign-values';
import { planForeignCrossings } from '../../features/handlers/foreign-crossings';
import { countUpdatingSites, emitSites } from './sites';
import { declaredNames } from '../../features/routes/route-modules';
import { siteWaits } from '../plan/template';
import { printGuardedList, type PrintedListInfo } from './printed-fill';
import type { RouteRead, RouteReads } from './route-runs';
import { emitMemos } from '../../features/derived/dom';
import { emitMadeObjects, emitStaleChecks } from '../../features/stale';
import { emitTakeovers } from '../../features/derived/takeover';
import { emitRecovery } from './recovery';
import { emitMutations } from '../../features/handlers/mutations';
import { emitShared } from './shared';
import { emitAwaitBoundaries, plainCopy } from './await';
import { emitRenderValue } from './render-value';
import { shareProgramShapes } from './program-shapes';
import { RowComponents } from './row-list';
import { emitComponentCall } from '../../features/components/dom';
import { componentKey } from './component-key';
import { emitProps } from '../../features/props/dom';
import { declaredWithFunction, functionIn } from '../resolve/functions';
import { importedDefinition, namespaceModule } from '../resolve';
import { isFrameworkMount } from '../resolve/exports';
import { topLevelMounts } from '../resolve/mounts';
import { emitRefs } from '../../features/refs/dom';
import { emitEffectGroups, emitLifecycleCalls } from '../../features/effects/dom';
import { emitSources } from '../../features/sources/dom';
import { emitSourceFlow, sourceReadinessStorage } from '../../features/sources/flow-dom';
import { markProcessWide } from '../../features/state/request-dom';
import { emitSnapshots } from '../../features/state/snapshot';
import { emitInstanceIds } from '../../features/ids/instance-id';
import { keepComponentState } from '../../features/hot/kept-state';
import { snapshotCalls } from '../resolve/ambient';

/** A lazy route's component as the printed module reads it (`features/routes/split.ts`). */
interface RouteSplitRead extends RouteRead {
  readonly local: string;
}

/**
 * Whether code here reads state another module owns. A file of plain helpers can have
 * nothing else to emit, and its reads must still reach the page. Only forwarding an
 * import with `export { x }` reads nothing.
 */
function readsImportedState(plan: ModulePlan): boolean {
  const module = plan.module.module;
  const shared = new Set([...plan.sharedReads.values()].map((read) => read.binding.binding));

  return module.bindings.some((binding) => {
    const definition = importedDefinition(binding);

    if (definition === null || !shared.has(definition)) {
      return false;
    }

    return binding.references.some((reference) => {
      return !reference.isWrite && !reference.inTypePosition && !is.ExportSpecifier(module.parentOf(reference.node));
    });
  });
}

/** Every operation of the module that changes state: a write, an edit or a global's store. */
function writeOperations(plan: ModulePlan): Node[] {
  const owners = [...plan.components.values(), ...plan.sharedOwners];
  return [
    ...owners.flatMap((owner) => [...owner.writes, ...owner.replayWrites].map((write) => write.operation)),
    ...[...owners.flatMap((owner) => [...owner.mutations, ...owner.replayMutations]), ...plan.importedMutations ?? []]
      // A call known to edit nothing it was given (`items.map`) is not a write.
      .filter((mutation) => mutation.method?.kind !== 'read')
      .map((mutation) => mutation.operation),
    ...plan.globals.accesses.filter((access) => access.write).map((access) => access.node),
  ];
}

/**
 * Calls an observation takes over (`mutations.ts`): it copies the call itself, and wraps what
 * crosses there (`observedCrossing`), so no wrapper of the module's goes on it. Not a known
 * method's call, nor a compiled one, which the observation does not copy that way.
 */
function observedCalls(plan: ModulePlan): Set<Node> {
  const owners = [...plan.components.values(), ...plan.sharedOwners];
  return new Set([...owners.flatMap((owner) => [...owner.mutations, ...owner.replayMutations]), ...plan.importedMutations ?? []]
    .filter((mutation) => mutation.kind === 'call' && mutation.method === undefined && mutation.compiled !== true)
    .map((mutation) => mutation.operation));
}

/** Preserve module syntax and exports, replacing planned functions on a fresh tree. */
export function emitDom(plan: ModulePlan, options: CompileModulesOptions, routeSplits: readonly RouteSplitRead[] = []): Node {
  const module = plan.module.module;
  const buildsOrWrites = plan.components.size > 0 || plan.sharedOwners.length > 0
    || plan.values.length > 0 || plan.calls.length > 0 || plan.effects.calls.length > 0
    || plan.sourceFlow !== undefined || (plan.capturedImports?.size ?? 0) > 0
    || (plan.importedMutations?.length ?? 0) > 0
    || module.bindings.some((binding) => namespaceModule(binding) !== null);
  const hasRenderWork = buildsOrWrites || plan.componentReferences.size > 0;
  // A `try` restores a build and an `await` flushes writes (`recovery.ts`, `await.ts`); server-only
  // code that renders nothing has neither a build nor writes to keep. Naming a component renders
  // nothing: the entry's `app.ssr(App)` needs the runtime, and its route handlers' `await`s don't.
  const guardsWrites = !(plan.serverOnly === true && !buildsOrWrites)
    && findAll(module.program, ['TryStatement', 'AwaitExpression']).length > 0;
  // A server build gives each render its own copy of state a render writes (`request-dom.ts`).
  const serverState = options.routedEnvironment === 'server' ? plan.requestOwned : undefined;
  // A value taken once reads through the runtime, untracked (`features/state/snapshot.ts`).
  const snapshots = snapshotCalls(module).length > 0;
  // What the module's package imports and unhosted globals hold is foreign code's: the runtime
  // compares it at each boundary (`foreign-values.ts`, `watchedSources`). Not on the server, where
  // a render runs once, nor in server-only code.
  const watched = options.routedEnvironment === 'server' || plan.serverOnly === true || !inForeignProgram(module)
    ? null : watchedSources(module);
  const watches = watched !== null && (watched.imports.length > 0 || watched.globals.length > 0);
  // Where values cross to and from foreign code (`foreign-crossings.ts`).
  const crossings = watched === null ? [] : planForeignCrossings(module, observedCalls(plan));
  const hotMounts = options.hot === true && options.routedEnvironment !== 'server' && topLevelMounts(module).length > 0;
  const usesRuntime = hasRenderWork || guardsWrites || snapshots || hotMounts
    || plan.refs.length > 0
    || plan.globals.accesses.length > 0 || plan.globals.codeFromText
    || watches || crossings.length > 0;
  if (!usesRuntime && !readsImportedState(plan)) {
    return copy(module.program);
  }

  const names = new Names(module, options.routedEnvironment === 'server');
  const wholePages = names.server && options.wholePages === true;
  for (const capture of plan.capturedExports ?? []) {
    names.reserve(capture.reader);
    names.reserve(capture.observer);
  }
  const runtime = names.fresh('_MD');
  const data = names.fresh('_data');
  const routeReads: RouteReads = {
    pages: new Map(routeSplits.map((split) => [split.local, split])),
    // The router's `routeRegion`, by the name this module imports it under (`features/routes/lower.ts`).
    regions: new Set(module.imports.flatMap((entry) => {
      return entry.specifier === '@auwla/router/internal' && entry.name === 'routeRegion' && entry.local !== null ? [entry.local.name] : [];
    })),
    runtime,
  };
  const runtimePath = JSON.stringify(options.runtimePath ?? DEFAULT_RUNTIME_PATH);
  // A file that only reads imported state needs its readers and nothing of the runtime.
  const hoisted: Statement[] = usesRuntime ? [statement(`import * as $$runtime from ${runtimePath};`, { runtime })] : [];
  if (plan.sourceFlow !== undefined) {
    hoisted.push(statement('import * as $$data from "@auwla/data/internal";', { data }));
  }
  const lifecycle = emitLifecycleCalls(plan, names, runtime, data);
  if (snapshots) emitSnapshots(module, runtime, lifecycle);
  // An id unique to the component instance (`features/ids/instance-id.ts`).
  emitInstanceIds(module, runtime, (component) => names.of(component, '_id'), lifecycle);
  // Before any edit is emitted: an observed call inside an optional chain wraps the rewritten link.
  const chains = keepObservedChains(plan, lifecycle, names, hoisted);
  const shared = emitShared(plan, names, runtime, lifecycle, plan.sourceFlow === undefined ? undefined : data, serverState, plan.serverOnly === true && !hasRenderWork);
  if (shared.usesRuntime && !usesRuntime) {
    hoisted.unshift(statement(`import * as $$runtime from ${runtimePath};`, { runtime }));
  }
  const sourceFlow = emitSourceFlow(plan, names, runtime, data, shared.replacements, routeReads.pages);
  hoisted.push(...sourceFlow.declarations);
  const replacements = sourceFlow.replacements;
  // A global the program writes is an input wherever it is read (`runtime/src/globals.ts`).
  for (const access of plan.globals.accesses) {
    const name = access.name === null ? b.Literal({ value: null, raw: 'null' }) : stringLiteral(access.name);
    const template = access.write ? '$$runtime.publishGlobal($$name, $$value)'
      : access.callee === true ? '($$runtime.trackGlobal($$name, void 0), $$value)'
        : '$$runtime.trackGlobal($$name, $$value)';
    replacements.set(access.node, expression(template, { runtime, name, value: access.node }));
  }
  if (plan.globals.codeFromText) hoisted.push(statement('$$runtime.noteCodeFromText();', { runtime }));
  if (watches) {
    // Read again at each check: a package's `let` export, or a global a script defines later. A
    // global is read without running its getter (`globalData`), and by its own name only where
    // the module reads it so, which nothing in the module shadows (`WatchedGlobal`).
    const read = [
      ...watched.imports.map((binding) => binding.name),
      ...watched.globals.map(({ name, bare }) => bare
        ? `${runtime}.globalData(${JSON.stringify(name)}, () => typeof ${name} === "undefined" ? void 0 : ${name})`
        : `${runtime}.globalData(${JSON.stringify(name)})`),
    ];
    hoisted.push(statement(`$$runtime.watchForeign(() => [${read.join(', ')}]);`, { runtime }));
  }
  // A function that writes state and is handed to other code commits as it returns. Registered
  // before any component is composed, so every copy of the function gets it. A component's body,
  // and the body of a function holding its own state (`emitShared` completes its returns), are
  // composed by their own emitters.
  const composed = new Set<Node>([...plan.components.keys(), ...plan.sharedOwners.flatMap((owner) => owner.fn ?? [])]);
  emitCallbackBoundaries(planCallbackBoundaries(module, writeOperations(plan), composed), names, runtime, replacements);
  const trailing: Statement[] = [];
  for (const crossing of crossings) crossing({ runtime, names, replacements, trailing, chains });
  for (const reference of module.references) {
    if (reference.isWrite || reference.inTypePosition) {
      continue;
    }
    if (!plan.componentReferences.has(reference.node)) {
      continue;
    }
    const parent = module.parentOf(reference.node);
    if (is.JSXOpeningElement(parent) || is.JSXClosingElement(parent) || is.JSXMemberExpression(parent)
      || is.ExportSpecifier(parent) || is.ExportDefaultDeclaration(parent)) {
      continue;
    }
    // `mount('root', App)` looks up App's root factory and never calls or exposes
    // the function, so it needs no callable adapter or the renderer behind one.
    if (is.CallExpression(parent) && parent.arguments.includes(reference.node as never) && isFrameworkMount(module, parent)) {
      continue;
    }
    const discarded = is.CallExpression(parent) && parent.callee === reference.node
      && is.ExpressionStatement(module.parentOf(parent));
    // A component of this module has a text program. One declared in a `namespace` is marked here,
    // where it is used as a value: the module's own marks can't name it.
    const found = names.server ? functionIn(module, reference.node) : null;
    const marked = found !== null && found.file === module && plan.components.has(found.fn);
    replacements.set(reference.node, expression(discarded
      ? '$$runtime.componentSetup($$component)'
      : marked ? '$$runtime.componentValue($$runtime.defineText($$component))'
      : '$$runtime.componentValue($$component)', {
      runtime, component: reference.node,
    }));
  }
  // A top-level `mount(...)` is the module's entry (`core/resolve/mounts.ts`): a server never
  // mounts, and under hot replacement evaluating the module again must not mount a second app.
  topLevelMounts(module).forEach((call, index) => {
    if (options.routedEnvironment === 'server') {
      // The root stays named, for a build's run (`features/delivery/run.ts`); the target, which
      // may read the browser's `document`, is never evaluated.
      const component = call.arguments[1];
      replacements.set(call, component === undefined || is.SpreadElement(component) || is.SpreadElement(call.arguments[0])
        ? expression('void 0', {})
        : expression('$$runtime.entryRoot($$component)', { runtime, component }));
    } else if (options.hot === true) {
      const key = stringLiteral(`${plan.module.path}#mount${index}`);
      replacements.set(call, expression('$$runtime.mountOnce($$key, () => $$call)', { runtime, key, call }));
    }
  });
  // Site notes are the devtools' (`runtime/src/site-notes.ts`), which read a browser's nodes. A
  // server's build notes none: its texts have no node to note.
  const notes = options.hot === true && options.routedEnvironment !== 'server' ? siteNotes(plan, module.source) : undefined;
  for (const call of plan.calls) {
    if (plan.sourceFlow?.groups.includes(call)) {
      continue;
    }
    // Module-level components and function expressions are registered where
    // they are defined (below). Only a declaration nested in a function is
    // registered where its tag is evaluated, which is hoisted in its scope.
    const tag = call.openingElement.name;
    const found = plan.componentReferences.has(tag) ? functionIn(module, tag) : null;
    const fn = found?.fn ?? null;
    // An imported declaration is at its own module's top level: never nested.
    const nested = found !== null && found.file === module && is.FunctionDeclaration(found.fn)
      && [...module.ancestors(found.fn)].some((ancestor) => ancestor !== found.fn && is.Function(ancestor));
    const value = emitComponentCall(call, runtime, nested,
      plan.sourceFlow === undefined ? undefined : sourceFlow.policyOf(call),
      plan.sourceFlow === undefined ? undefined : data,
      fn !== null && declaredWithFunction(module, tag), notes,
      options.hot === true ? undefined : plan.boundedCalls?.get(call), names.server);

    replacements.set(call, sourceFlow.suspendValue(call, sourceFlow.elementValue(call, value)));
  }
  hoisted.push(...shared.imports);
  // Stored markup's programs, written after the templates they clone: programs of one shape are
  // made by one factory, whose call reads its templates (`program-shapes.ts`).
  const programs: Statement[] = [];
  const printedLists = new Map<Node, PrintedListInfo>();
  for (const value of plan.values) {
    // A fragment wrapping a single unkeyed component call (`<><Icon name="check" /></>`,
    // emitted by JSX+ `if` blocks inside rows) already evaluates to a compiled render value,
    // so forward it directly instead of wrapping it in a fragment `_renderProgram`.
    if (plan.sourceFlow === undefined && notes === undefined && is.JSXFragment(value.node)
      && value.sites.length === 1 && value.template.roots.length === 1
      && value.template.nodes.length === 1 && value.template.nodes[0]!.kind === 'placeholder'
      && value.convertingSites === undefined) {
      const only = value.sites[0]!;
      if (only.kind === 'text' && !only.primitive && only.parts === undefined && only.spread !== true
        && only.rows === undefined && only.leaf === undefined && only.routeRegion !== true
        && is.JSXElement(only.expression) && replacements.has(only.expression)
        && plan.leafCalls?.has(only.expression) !== true
        && !only.expression.openingElement.attributes.some((attr) =>
          is.JSXAttribute(attr) && is.JSXIdentifier(attr.name) && attr.name.name === 'key')) {
        replacements.set(value.node, replacements.get(only.expression)!);
        continue;
      }
    }
    const emitted = emitRenderValue(value, names, runtime, plan.sourceFlow !== undefined && value.sites.some(siteWaits), plan.evaluation, notes);
    programs.push(emitted.declaration);
    replacements.set(value.node, sourceFlow.markupValue(value.node, emitted.replacement as Expression));
    if (emitted.printedList !== null) printedLists.set(value.node, emitted.printedList);
  }
  if (names.server && plan.sourceFlow !== undefined && printedLists.size > 0) {
    for (const component of plan.components.values()) {
      for (const site of component.sites) {
        if (site.kind === 'text' && site.spread !== true && component.convertingSites?.has(site.expression) !== true) {
          printGuardedList(site.expression, module, printedLists, replacements, names, runtime, data, shared.replacements);
        }
      }
    }
  }

  const rowComponents = new RowComponents(plan, names, runtime, replacements);
  if (plan.leafCalls !== undefined) {
    const bounded = options.hot === true ? expression('false') : expression('true');
    for (const [call, leafCall] of plan.leafCalls) {
      const program = rowComponents.reserveProgram(leafCall);
      const captured = b.ArrayExpression({ elements: leafCall.attributes.map((attr) => attr.value) });
      const value = leafCall.keyIndex === null
        ? expression('$$runtime.createRenderValue($$program, $$values, void 0, $$bounded)', {
          runtime, program, values: captured, bounded,
        })
        : expression('$$runtime.createKeyedRenderValue($$program, $$values, $$index, $$bounded)', {
          runtime, program, values: captured, index: numberLiteral(leafCall.keyIndex), bounded,
        });
      replacements.set(call, value);
    }
    rowComponents.emitPrograms();
  }
  // A parent setup can contain a component declaration. Compose the nested
  // function first, before finishCopy seals the parent's emitted tree.
  const components = [...plan.components.values()].sort((left, right) => right.fn.start - left.fn.start);
  // A server renders once per request: nothing there goes out of date.
  const staleChecks = (options.staleChecks ?? options.hot === true) && options.routedEnvironment !== 'server';
  const flats: Statement[] = [];
  for (const component of components) {
    // Its rows have their own factory, and nothing else can call it.
    if (plan.rowOnly?.has(component.fn) === true) {
      replacements.set(component.fn, b.EmptyStatement({}));
      continue;
    }

    if (notes !== undefined) {
      const key = componentKey(module, plan.module.path, component.fn);
      keepComponentState(component, module, { key, id: names.of(component.fn, '_id') }, runtime, replacements);
    }
    const storage = sourceReadinessStorage(plan, component.fn, names);
    const emit = (text?: Parameters<typeof emitComponent>[17]) => emitComponent(component, names, runtime, replacements, rowComponents, plan.refs, plan.effects.groups,
      plan.effects.calls.some((call) => call.owner === component.fn), plan.effects.helperCleanups, data, plan.sourceFlow !== undefined, shared, {
        storage: storage.map((entry) => copy(entry)),
        blocked: sourceFlow.blockedSteps,
        taken: sourceFlow.takenBindings,
        changed: sourceFlow.changedBindings,
        effectInputProbes: sourceFlow.effectInputProbes,
      }, staleChecks ? componentKey(module, plan.module.path, component.fn) : undefined, routeReads,
      notes,
      {
        module,
        printedLists: names.server && plan.sourceFlow === undefined && printedLists.size > 0
          ? printedLists
          : undefined,
      }, text);
    let emitted: Node;
    let flat: Expression | null = null;
    if (!names.server) {
      emitted = emit();
    } else {
      const planned = planFlatComponent(component, plan, rowComponents);
      const calls = planned?.calls ?? [];
      if (wholePages) {
        const parameters = [names.of(component.fn, '_id'), names.fresh('_parent'), names.fresh('_props')];
        emitted = textComponent(component, parameters, emit({ props: parameters[2]!, calls }), runtime);
      } else {
        emitted = emit();
        withText(emitted, emit({ props: propsParameter(emitted), calls }));
      }
      if (planned !== null) {
        flat = emitFlatComponent(planned, {
          names, runtime, external: replacements, rowComponents, data: plan.sourceFlow === undefined ? undefined : data, storage,
        });
      }
    }
    const enclosingFunction = [...module.ancestors(component.fn)].find((ancestor) => {
      return ancestor !== component.fn && is.Function(ancestor);
    });
    const rootId = componentKey(module, plan.module.path, component.fn);
    if (!is.FunctionDeclaration(component.fn)) {
      emitted = enclosingFunction === undefined
        ? expression('$$runtime.defineComponent($$component, $$root)', {
          runtime, component: emitted, root: stringLiteral(rootId),
        })
        : expression('$$runtime.defineComponent($$component)', { runtime, component: emitted });
      if (names.server) emitted = expression('$$runtime.defineText($$component)', { runtime, component: emitted });
      if (flat !== null) emitted = defineFlat(emitted as Expression, flat, runtime);
    } else if (enclosingFunction === undefined && component.fn.id !== null) {
      hoisted.push(statement('$$runtime.defineComponent($$component, $$root);', {
        runtime, component: component.fn.id.name, root: stringLiteral(rootId),
      }));
      if (names.server) hoisted.push(statement('$$runtime.defineText($$component);', { runtime, component: component.fn.id.name }));
      if (flat !== null) flats.push(statement('$$define;', { define: defineFlat(b.Identifier({ name: component.fn.id.name }), flat, runtime) }));
    }
    const insideComponent = [...module.ancestors(component.fn)].some((ancestor) => {
      return ancestor !== component.fn && plan.components.has(ancestor);
    });
    // Nested components still need their enclosing instance's lexical read
    // and write rewrites. Seal only after that enclosing composition is done.
    replacements.set(component.fn, insideComponent ? emitted : finishCopy(emitted));
  }

  if (wholePages) {
    const listed = new Set([...printedLists.values()].map(({ program }) => program));
    withoutMounts([...rowComponents.declarations, ...programs], listed);
  }
  const shownBy = [...rowComponents.declarations, ...shareProgramShapes(programs, names)];
  hoisted.unshift(...names.importStatements);
  hoisted.push(...names.hoisted, ...shownBy, ...flats);
  const output = copy(module.program, replacements);
  const sharedBody = shared.moduleBody();
  if (sharedBody !== null) {
    const composed = copy(sharedBody, replacements);
    const directives = composed.filter((node) => is.ExpressionStatement(node) && typeof node.directive === 'string');
    output.body = [...directives, ...composed.filter((node) => !directives.includes(node))] as typeof output.body;
  }
  if (wholePages) {
    // The templates and rows only a view shows.
    const generated = new Set([...names.templates.values(), ...shownBy.flatMap((entry) => declaredNames(entry))]);
    hoisted.splice(0, hoisted.length, ...withoutUnread(hoisted, [...output.body, ...trailing], generated));
  }
  // A module's directive prologue must remain before generated declarations.
  let insertion = 0;
  for (const entry of output.body) {
    if (!is.ExpressionStatement(entry) || typeof entry.directive !== 'string') {
      break;
    }
    insertion++;
  }
  output.body.splice(insertion, 0, ...hoisted);
  output.body.push(...trailing as typeof output.body);
  // The `try` and `await` boundaries call the runtime, so they follow `guardsWrites` exactly as
  // the import does. Server-only code that renders nothing gets neither, even when it reads
  // shared state, which still brings it here for its readers with no runtime import at all.
  // Running the passes regardless left `_MD.` calls and no `_MD` (Triaxis, 2026-11-19).
  let emitted: Extract<Node, { type: 'Program' }>;
  if (guardsWrites) {
    emitted = emitAwaitBoundaries(emitRecovery(output, names, runtime), runtime) as Extract<Node, { type: 'Program' }>;
  } else {
    emitted = plainCopy(output);
  }
  // Imports, templates, registrations and module source descriptions belong to the process,
  // never to one render's state. Marked on the final tree: `await.ts` clones it whole, which
  // keeps no origins, but both passes keep its top-level statements in place.
  if (serverState !== undefined) {
    markProcessWide(emitted.body.slice(insertion, insertion + hoisted.length) as Statement[]);
  }
  return emitted;
}

function emitComponent(
  plan: ComponentPlan,
  names: Names,
  runtime: string,
  external: ReadonlyMap<Node, Node>,
  rowComponents: RowComponents,
  refs: ModulePlan['refs'],
  effectGroups: ModulePlan['effects']['groups'],
  ownsLifecycle: boolean,
  helperCleanups: boolean,
  data: string,
  sourceFlow: boolean,
  shared: {
    readonly importedValues: ReadonlyMap<Binding, readonly Expression[]>;
    readonly moduleNotifiers: ReadonlyMap<import('../graph').BindingNode, string>;
  },
  readiness: {
    readonly storage: readonly Statement[];
    readonly blocked: ReadonlyMap<Node, Expression>;
    readonly taken: ReadonlyMap<import('../graph').BindingNode, Expression>;
    readonly changed: ReadonlyMap<Node, ReadonlyMap<import('../graph').BindingNode, Expression>>;
    readonly effectInputProbes: ReadonlyMap<Node, Node>;
  },
  /** With stale checks on, where the component is defined (`features/stale`). */
  staleKey?: string,
  /** The module's lazy route components, by local name (`route-runs.ts`). */
  routeReads?: RouteReads,
  /** In a development build, the module's text: each site notes what it shows (`SitesContext.notes`). */
  notes?: SiteNotes,
  /** Module context and optional server-only printable list capture map (`createPrintedList`). */
  printedListContext?: {
    readonly module: import('../syntax').Module;
    readonly printedLists?: ReadonlyMap<Node, PrintedListInfo>;
  },
  /** Emits the component's text program instead, a block at the start of the ordinary one (`text.ts`). */
  text?: {
    readonly props: string;
    /** The calls of its setup, whose values a flat program can hand it (`flat-component.ts`). */
    readonly calls: readonly Expression[];
  },
): Node {
  const document = names.fresh('_document');
  const id = names.of(plan.fn, '_id');
  const parent = names.fresh('_parent');
  const versions = emitLocalState(plan.state, names);
  // Value slots and optimized text guards can need disposal even without
  // local state. Keep their batch/entity ownership until that cleanup runs.
  const ownsRegions = plan.sites.some((site) => {
    return site.kind === 'conditional'
      || (site.kind === 'text' && (!site.primitive || site.guardDisposal === true));
  });
  const ownsRefs = (sites: readonly Site[]): boolean => sites.some((site) => {
    return site.kind === 'ref' || (site.kind === 'conditional' && site.branches.some((branch) => ownsRefs(branch.sites)));
  });
  const groups = effectGroups.filter((group) => group.owner === plan.fn);
  const ownsWork = plan.dynamicSites.size > 0
    || ownsRegions
    || groups.length > 0
    || ownsLifecycle
    || ownsRefs(plan.sites)
    || plan.sources !== undefined;
  const needsBatch = plan.state.length > 0 || ownsWork;
  if (inert(plan, ownsWork || helperCleanups)) {
    return text === undefined ? emitInert(plan, names, runtime, id, parent) : emitInertText(plan, names, runtime, id, rowComponents.evaluation);
  }
  const batch = needsBatch || sourceFlow ? names.fresh('_writes') : null;
  const update = names.fresh('_update');
  const entity = names.fresh('_entity');
  const scope = names.fresh('_scope');
  const setupFrame = names.fresh('_setupFrame');
  const updateFrame = names.fresh('_updateFrame');
  const namespace = names.fresh('_namespace');
  const setupOnly = names.fresh('_setupOnly');

  const versionedFromSites = new Set<import('../graph').BindingNode>();
  const collectVersioned = (list: readonly import('../plan/model').Site[]): void => {
    for (const site of list) {
      if (site.kind === 'text' && site.rows !== undefined) {
        for (const route of site.rows.routes) {
          if (versions.has(route.binding)) versionedFromSites.add(route.binding);
        }
      }
      if (site.kind === 'conditional') {
        if (site.selection.kind === 'program') {
          for (const step of site.selection.steps) {
            if (step.kind !== 'native') continue;
            for (const guard of step.guards) {
              for (const input of guard.inputs) {
                if (versions.has(input)) versionedFromSites.add(input);
              }
            }
          }
        }
        for (const branch of site.branches) collectVersioned(branch.sites);
      }
    }
  };
  collectVersioned(plan.sites);

  let bitmask: ComponentBitmask | undefined;
  if (plan.state.length > 0) {
    // Keep monotonic versions only for bindings read by `trackedReads`, routed `rowList`s,
    // returning-block guards, watched statements, or dev `notes` (`noteStateChanges`).
    const versioned = new Set<import('../graph').BindingNode>(versionedFromSites);
    for (const read of plan.trackedReads) versioned.add(read.binding);
    for (const entry of plan.watched ?? []) {
      for (const input of entry.inputs) {
        if (versions.has(input)) versioned.add(input);
      }
    }
    if (notes !== undefined) {
      for (const binding of plan.state) versioned.add(binding);
    }
    const wordCount = Math.ceil(plan.state.length / 30);
    const words = Array.from({ length: wordCount }, () => ({
      dirty: names.fresh('_dirty'),
      mask: names.fresh('_mask'),
    }));
    const slots = new Map<import('../graph').BindingNode, { readonly word: number; readonly bit: number }>();
    plan.state.forEach((binding, index) => {
      slots.set(binding, { word: Math.floor(index / 30), bit: 1 << (index % 30) });
    });
    bitmask = {
      words,
      dirty: words[0]!.dirty,
      mask: words[0]!.mask,
      slots,
      versioned,
    };
  }

  const props = emitProps(plan, versions, names, runtime, batch, external, bitmask);
  const before = names.fresh('_previousSource');
  const next = names.fresh('_nextSource');
  const beforeAssignment = sourceFlow ? expression('($$before, $$next) => $$data.noteSourceReplacement($$before, $$next, $$id)', {
    before,
    next,
    data,
    id,
  }) : undefined;
  const takeovers = emitTakeovers(plan.takeovers, versions, names, runtime, scope, batch!, new Map(), readiness.taken, beforeAssignment, bitmask);
  const trackKeys = new Map<import('../graph').BindingNode, string>();
  // One function per binding gives its version: a read in a row runs once per row, so an inline
  // `() => version` there was a closure made per row per pass, and the runtime's same-reader check
  // (`trackRead`, `existing.read === version`) never matched it (`wiki/compiler/handlers.md`).
  const trackVersions = new Map<import('../graph').BindingNode, string>();
  const versionOf = (binding: import('../graph').BindingNode): string => {
    let reader = trackVersions.get(binding);
    if (reader === undefined) {
      reader = names.fresh('_readVersion');
      trackVersions.set(binding, reader);
    }
    return reader;
  };
  const readonly = new Map([
    ...external,
    ...props.replacements,
    ...takeovers.replacements,
    ...emitConstWrites(plan.readonlyBindings, names, runtime),
  ]);
  const trackedByNode = new Map<Node, (typeof plan.trackedReads)[number]>();
  for (const read of plan.trackedReads) {
    trackedByNode.set(read.node, read);
    const key = trackKeys.get(read.binding) ?? names.fresh('_readKey');
    trackKeys.set(read.binding, key);
    readonly.set(read.node, expression('$$runtime.trackRead($$version, $$binding, $$key)', {
      runtime,
      version: versionOf(read.binding),
      binding: copy(read.node, readonly),
      key,
    }));
  }
  // Map `ownedSourceEffect` input probes onto raw `trackRead(...)` / `props.replacements` without
  // `flow.payloadReads` so reactive `let` bindings still re-run the effect while source handles
  // stay raw for `waitingSourceInputs(...)`.
  for (const [probe, target] of readiness.effectInputProbes) {
    const prop = props.replacements.get(target);
    const tracked = trackedByNode.get(target);
    if (tracked !== undefined) {
      readonly.set(probe, expression('$$runtime.trackRead($$version, $$binding, $$key)', {
        runtime,
        version: versionOf(tracked.binding),
        binding: prop !== undefined ? copy(prop, props.replacements) : probe,
        key: trackKeys.get(tracked.binding)!,
      }));
    } else if (prop !== undefined) {
      readonly.set(probe, prop);
    }
  }
  // `x === e` with a tracked `x`: the reader depends only on the comparison.
  // `x` is read first, then `e`, as written (`optimize/keyed-comparisons.ts`).
  for (const [node, binding] of plan.keyedComparisons ?? []) {
    if (!is.BinaryExpression(node)) continue;
    const equals = expression('$$runtime.trackEquals($$binding, $$other, () => $$binding, $$version, $$key)', {
      runtime, binding: binding.binding.name, other: node.right, version: versionOf(binding),
      key: trackKeys.get(binding)!,
    });
    readonly.set(node, node.operator === '!==' ? expression('!$$equals', { equals }) : equals);
  }
  const handled = new Set(plan.takeovers);
  const sources = { ...emitSources(plan.sources, data), importedValues: shared.importedValues, moduleNotifiers: shared.moduleNotifiers, bitmask };
  const mutations = emitMutations(plan.mutations, versions, names, runtime, batch, readonly, sources);
  const writes = batch === null
    ? { replacements: mutations.replacements, declarations: [] }
    : emitWrites(plan.writes, versions, names, runtime, batch, mutations.replacements, handled, plan.primitive, bitmask);
  // Only writes executed by replay itself are silent. A function created by a
  // replayed initializer may run later and must keep its ordinary write commits.
  const refReplacements = emitRefs(refs.filter((ref) => plan.state.includes(ref.binding)), runtime, writes.replacements);
  const effects = emitEffectGroups(groups, scope, id, names, runtime, refReplacements, plan.deferred, plan.setup);
  const replayBase = new Map(effects.replacements);
  const restoreReplayInput = (node: Node): void => {
    const source = readonly.get(node);

    if (source === undefined) {
      replayBase.delete(node);
    } else {
      replayBase.set(node, source);
    }
  };

  for (const write of plan.replayWrites) restoreReplayInput(write.operation);
  for (const write of plan.replayMutations) {
    restoreReplayInput(write.operation);
    for (const target of write.targets) restoreReplayInput(target.member);
  }
  const replayBitmask = bitmask === undefined ? undefined : { ...bitmask, writeTarget: 'mask' as const };
  const replayMutations = emitMutations(plan.replayMutations, versions, names, runtime, null, replayBase, {
    ...sources,
    bitmask: replayBitmask,
    ...(bitmask === undefined ? {} : { replayScope: scope }),
  });
  const replay = emitWrites(plan.replayWrites, versions, names, runtime, null, replayMutations.replacements, handled, plan.primitive, replayBitmask);
  // One flag per setup segment after a return: whether control reached it.
  const reached = [...new Set(plan.deferred.values())].map(() => names.fresh('_reached'));
  const view = text === undefined ? '' : names.fresh('_view');
  const mounted = text === undefined ? effects.replacements : handedCalls(text.calls, view, effects.replacements);
  const memos = emitMemos(plan, versions, names, mounted, replay.replacements, takeovers, runtime, trackKeys,
    // A text program asks its derivations whether they changed; nothing has to tell it.
    batch === null || text !== undefined ? undefined : { batch, entity },
    { statements: plan.deferred, flags: reached }, sources.values,
    readiness.blocked, readiness.changed, bitmask);
  const once = (statements: readonly Statement[]): Statement[] => {
    const flag = reached[plan.deferred.get(statements[0]!)!]!;
    return [...effects.reach(statements), b.IfStatement({
      test: expression('!$$flag', { flag }),
      consequent: b.BlockStatement({
        body: [statement('$$flag = true;', { flag }), ...statements.flatMap((entry) => memos.deferred.get(entry) ?? [])],
      }),
      alternate: null,
    })];
  };
  const sourceContext = sourceFlow ? { data, policy: expression('$$policy', { policy: names.of(plan.fn, '_sourcePolicy') }) } : undefined;
  // The scope's first statements are the same in both programs of a server component.
  const declarations = (unifiedMask: boolean): Statement[] => [
    ...reached.map((flag) => statement('let $$flag = false;', { flag })),
    ...(bitmask === undefined ? [] : [
      ...bitmask.words.map((word) => statement('let $$dirty = 0;', { dirty: word.dirty })),
      ...bitmask.words.map((word) => statement(unifiedMask ? 'let $$mask = -1;' : 'let $$mask = 0;', { mask: word.mask })),
      ...[...bitmask.versioned].map((binding) => statement('let $$version = 0;', { version: versions.get(binding)! })),
    ]),
    ...[...trackKeys.values()].map((key) => statement('const $$key = {};', { key })),
    ...[...trackVersions].map(([binding, reader]) => statement('const $$reader = () => $$version;', {
      reader, version: versions.get(binding)!,
    })),
    ...readiness.storage,
    ...mutations.declarations,
    ...replayMutations.declarations,
    ...writes.declarations,
    ...replay.declarations,
  ];
  if (text !== undefined) {
    const emitted = emitText(plan.template, plan, {
      names, runtime, view, versions, replacements: effects.replacements, once, rowComponents,
      evaluation: rowComponents.evaluation, bitmask, siteInputs: plan.siteInputs,
      module: printedListContext?.module, printedLists: printedListContext?.printedLists,
      select: (site, value) => site.expression === plan.fn.body ? effects.select(value) : value,
      source: sourceContext,
      sourceSites: plan.sourceSites,
      whole: true,
    });
    return emitTextComponent({
      names, runtime, view, id, update, scope, setupFrame, updateFrame, bitmask, versions, trackKeys, emitted,
      batch: batch ?? names.fresh('_writes'), entity,
      declarations: [
        statement('const $$own = $$given;', { own: props.parameter, given: text.props }),
        ...declarations(false),
      ],
      roots: plan.mutationRoots,
      held: (binding) => sources.values.get(binding) ?? b.Identifier({ name: binding.binding.name }),
      opened: [
        ...(helperCleanups ? [statement('$$runtime.ownCleanups($$scope, $$id);', { runtime, scope, id })] : []),
        ...takeovers.declarations,
        ...effects.declarations,
        ...(sourceFlow ? [
          statement('$$data.ownSourceFrame($$frame, $$id);', { data, frame: setupFrame, id }),
          statement('const $$policy = $$props?.presentation;', { policy: names.of(plan.fn, '_sourcePolicy'), props: props.parameter }),
        ] : []),
        ...props.setup,
        ...memos.setup,
        ...memos.snapshots,
        ...props.receive,
      ],
      memos: memos.update,
    });
  }
  const slots = emitNodes(plan.template, plan.sites, { names, runtime, document, namespace, whole: true });
  const unifiedMask = bitmask !== undefined && !names.server && plan.deferred.size === 0
    && countUpdatingSites(plan.sites, plan, versions) >= 3;
  const sites = emitSites(plan, {
    names, runtime, batch, entity, id, document, versions, replacements: effects.replacements,
    ref: slots.ref, hole: slots.hole, follows: slots.follows, routeReads, once, namespace, rowComponents, notes,
    module: printedListContext?.module,
    printedLists: printedListContext?.printedLists,
    bitmask,
    unifiedMask,
    select: (site, value) => site.expression === plan.fn.body ? effects.select(value) : value,
    source: sourceContext,
  });
  const needsScope = !(plan.quietScope === true
    && groups.length === 0
    && !ownsLifecycle
    && !helperCleanups
    && !sourceFlow
    && props.setup.length === 0
    && props.receive.length === 0
    && sites.dispose.length === 0);
  const body: Statement[] = declarations(unifiedMask);
  if (needsScope) {
    if (batch !== null) {
      // Setup already owns collectors and can mount children. `openComponent` creates
      // the entity, write batch, build scope, registers the entity, and enters setup.
      body.push(statement('const [$$entity, $$batch, $$scope, $$setupFrame] = $$runtime.openComponent($$id, $$parent, $$update);', {
        entity, batch, scope, setupFrame, runtime, id, parent, update,
      }));
    } else {
      body.push(statement('const $$scope = $$runtime.createBuildScope();', { scope, runtime }));
    }
    body.push(
      ...(helperCleanups ? [statement('$$runtime.ownCleanups($$scope, $$id);', { runtime, scope, id })] : []),
      ...takeovers.declarations,
      ...effects.declarations,
      ...(batch === null ? [statement('const $$setupFrame = $$scope.enter();', { setupFrame, scope })] : []),
      ...(sourceFlow ? [
        statement('$$data.ownSourceFrame($$frame, $$id);', { data, frame: setupFrame, id }),
        statement('const $$policy = $$props?.presentation;', {
          policy: names.of(plan.fn, '_sourcePolicy'),
          props: props.parameter,
        }),
      ] : []),
      ...props.setup,
      ...memos.setup,
      ...memos.snapshots,
      ...props.receive,
      b.IfStatement({
        test: b.Identifier({ name: setupOnly }),
        consequent: b.BlockStatement({ body: [
          statement('$$scope.leave($$setupFrame);', { scope, setupFrame }),
          b.ReturnStatement({ argument: null }),
        ] }),
        alternate: null,
      }),
      ...(batch === null ? [] : [statement('$$batch.beginMount();', { batch })]),
      ...(bitmask === undefined ? [] : bitmask.words.map((word) => statement('$$dirty = 0;', { dirty: word.dirty }))),
    );
  } else {
    body.push(
      ...memos.setup,
      ...memos.snapshots,
      b.IfStatement({
        test: b.Identifier({ name: setupOnly }),
        consequent: b.ReturnStatement({ argument: null }),
        alternate: null,
      }),
    );
    if (batch !== null) {
      body.push(statement('const $$entity = { id: $$id, parent: $$parent, render: $$update };', { entity, id, parent, update }));
      body.push(statement('const $$batch = $$runtime.createWriteBatch($$entity);', { batch, runtime, entity }));
    }
  }
  body.push(
    statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
    ...slots.statements,
    ...sites.mount,
  );
  const sync = unifiedMask ? names.fresh('_sync') : null;
  const siteCleanup = (): Statement => {
    const cleanup = statement('$$runtime.cleanupSites($$id, () => {});', { runtime, id });
    if (cleanup.type === 'ExpressionStatement' && cleanup.expression.type === 'CallExpression') {
      const callback = cleanup.expression.arguments[1]!;
      if (callback.type === 'ArrowFunctionExpression' && callback.body.type === 'BlockStatement') callback.body.body = [...sites.dispose];
    }
    return cleanup;
  };
  if (sync !== null) {
    // Register disposal before `_sync()` mounts slots, refs, or conditionals so a partial mount
    // failure still cleans up everything already mounted.
    if (sites.dispose.length > 0) body.push(siteCleanup());
    body.push(
      b.FunctionDeclaration({
        id: b.Identifier({ name: sync }),
        params: [],
        body: b.BlockStatement({ body: [...sites.update] }),
        async: false,
        generator: false,
        expression: false,
      }),
      statement('$$sync();', { sync }),
      ...bitmask!.words.map((word) => statement('$$mask = 0;', { mask: word.mask })),
    );
  }
  // A callback can read this instance while another component collects its
  // dependencies. Publish local versions after the owner's update settles so
  // those consumers receive the same notifications as shared-state readers.
  const publications = [...trackKeys].map(([binding, key]) => ({
    key,
    version: versions.get(binding)!,
    seen: names.fresh('_publishedVersion'),
  }));
  for (const { version, seen } of publications) {
    body.push(statement('let $$seen = $$version;', { seen, version }));
  }
  const publish: Statement[] = [];
  for (const { version, seen, key } of publications) {
    publish.push(statement(`if ($$seen !== $$version) {
      $$seen = $$version;
      $$runtime.publishVersions([$$key]);
    }`, { seen, version, runtime, key }));
  }
  if (sites.dispose.length > 0 && sync === null) {
    body.push(siteCleanup());
  }
  if (batch !== null) {
    if (!needsScope) {
      // Quiet setup runs no authored code and owns no cleanup, so register only after mount succeeds.
      body.push(statement('$$runtime.registerEntity($$entity);', { runtime, entity }));
    }
    // `direct`: the notifier this component's edits through the binding call,
    // so such an edit need not walk the root to find it (`runtime/src/mutation.ts`).
    const roots = plan.mutationRoots.map((binding) => {
      const direct = mutations.notifiers.get(binding);
      const slot = bitmask!.slots.get(binding)!;
      const word = bitmask!.words[slot.word]!;
      const notifyBody = bitmask!.versioned.has(binding)
        ? '$$version++; if ($$scope.building()) $$mask |= $$bit; else { $$dirty |= $$bit; $$batch.mark(); }'
        : 'if ($$scope.building()) $$mask |= $$bit; else { $$dirty |= $$bit; $$batch.mark(); }';
      // A source is what gives the value, and its data comes and goes by itself.
      const fields = sources.values.has(binding) ? null : readFieldsName(plan, binding, names);
      const key = plan.publishedRoots?.has(binding) === true ? trackKeys.get(binding) : undefined;
      return expression(`({ read: () => $$binding, notify: () => { ${notifyBody} }${
        direct === undefined ? '' : ', direct: $$direct'}${fields === null ? '' : ', fields: $$fields'}${key === undefined ? '' : ', key: $$key'} })`, {
        ...(fields === null ? {} : { fields }), ...(key === undefined ? {} : { key }),
        binding: sources.values.get(binding) ?? expression('$$binding', { binding: binding.binding.name }),
        version: versions.get(binding)!,
        dirty: word.dirty,
        mask: word.mask,
        bit: numberLiteral(slot.bit),
        batch, scope, ...(direct === undefined ? {} : { direct }),
      });
    });
    if (roots.length > 0) {
      body.push(statement('$$runtime.watchMutationRoots($$entity, $$roots);', {
        runtime, entity, roots: b.ArrayExpression({ elements: roots }),
      }));
    }
    const stale = staleKey === undefined ? null : emitStaleChecks(plan, replay.replacements, runtime, entity, staleKey);
    if (stale !== null) body.push(stale);
    const made = staleKey === undefined ? null : emitMadeObjects(plan, runtime, entity, staleKey);
    if (made !== null) body.push(made);
    const bitmaskEnter = bitmask === undefined
      ? []
      : bitmask.words.flatMap((word) => [
        statement('$$mask |= $$dirty;', { mask: word.mask, dirty: word.dirty }),
        statement('$$dirty = 0;', { dirty: word.dirty }),
      ]);
    const bitmaskLeave = bitmask === undefined
      ? []
      : bitmask.words.map((word) => statement('$$mask = 0;', { mask: word.mask }));
    const siteUpdates: Statement[] = sync !== null
      ? [statement('$$sync();', { sync })]
      : [...sites.update];
    const updateBody: Statement[] = needsScope
      ? [
        statement('const $$updateFrame = $$scope.enter();', { updateFrame, scope }),
        ...bitmaskEnter,
        ...memos.update, ...siteUpdates, ...publish,
        ...bitmaskLeave,
        // A root binding reassigned since its last walk marked this component;
        // re-index it now rather than checking every root on every store.
        ...(roots.length === 0 ? [] : [statement('$$runtime.checkMutationRoots($$entity);', { runtime, entity })]),
        statement('$$scope.leave($$updateFrame);', { scope, updateFrame }),
      ]
      : [...bitmaskEnter, ...memos.update, ...siteUpdates, ...publish, ...bitmaskLeave];
    body.push(b.FunctionDeclaration({
      id: b.Identifier({ name: update }), params: [],
      body: b.BlockStatement({ body: updateBody }), async: false, generator: false, expression: false,
    }));
    body.push(statement('$$batch.activate();', { batch }));
  }

  if (needsScope) {
    body.push(statement('$$scope.leave($$setupFrame);', { scope, setupFrame }));
  }
  body.push(...returnNodes(plan, slots, names, document, runtime));
  if (notes !== undefined) {
    noteStateChanges(body, versions, id, runtime);
    const states = statesNoted(plan.state, body, notes, id, runtime);
    // Before the nodes are returned, when each of them has its first value.
    if (states !== null) body.splice(body.length - 1, 0, states);
  }
  return componentFunction(plan, [id, parent, props.parameter, namespace, setupOnly], body, [document, ...slots.navigation]);
}

/**
 * In a development build, every change of a state binding's version also tells the runtime which
 * binding changed (`noteWrite(id, name)`), for the devtools' recording: an assignment, an edit of
 * its data, or a derived value computed again. The version update keeps its value.
 */
function noteStateChanges(body: Node[], versions: ReadonlyMap<BindingNode, string>, id: string, runtime: string): void {
  const named = new Map([...versions].map(([binding, version]) => [version, binding.binding.name]));
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index++) node[index] = visit(node[index]);
      return node;
    }
    if (typeof node !== 'object' || node === null || typeof (node as { type?: unknown }).type !== 'string') return node;
    const record = node as Record<string, unknown> & { type: string };
    for (const key of Object.keys(record)) {
      const child = record[key];
      if (typeof child === 'object' && child !== null) record[key] = visit(child);
    }
    if (record.type === 'UpdateExpression' && is.Identifier(record.argument as Node)) {
      const name = named.get((record.argument as { name: string }).name);
      if (name !== undefined) {
        return b.SequenceExpression({ expressions: [
          expression('$$runtime.noteWrite($$id, $$name)', { runtime, id, name: stringLiteral(name) }),
          record as unknown as Expression,
        ] });
      }
    }
    return node;
  };
  visit(body);
}

/**
 * Whether a component's setup runs nothing of its own: no authored statement, state, site, effect
 * or lifecycle (`owns`), and parameters that bind without running code. Its props are state only
 * to be read, and with no statement or site nothing reads them. Such a component only clones its
 * template (`emitInert`).
 */
function inert(plan: ComponentPlan, owns: boolean): boolean {
  return !owns
    && plan.state.every((binding) => binding.kind === 'Prop')
    && plan.setup.length === 0
    && plan.deferred.size === 0
    && plan.sites.length === 0
    && plan.memos.length === 0
    && (plan.watched?.length ?? 0) === 0
    && plan.fn.params.every((parameter) => is.Identifier(parameter));
}

/**
 * A component whose setup runs nothing (`inert`): it clones its template and returns it. With
 * nothing to update, dispose or own, it needs no entity, batch or build frame, even in a module
 * that loads data, whose components otherwise each keep a batch and a source frame.
 *
 *     export function Logo(_id, _parent, _props, _namespace, _setupOnly) {
 *       if (_setupOnly) return;
 *       return _MD.cloneTemplate(_template);
 *     }
 */
function emitInert(plan: ComponentPlan, names: Names, runtime: string, id: string, parent: string): Node {
  const props = names.fresh('_props');
  const namespace = names.fresh('_namespace');
  const setupOnly = names.fresh('_setupOnly');
  const document = names.fresh('_document');
  const slots = emitNodes(plan.template, plan.sites, { names, runtime, document, namespace, whole: true });
  const body: Statement[] = [
    b.IfStatement({
      test: b.Identifier({ name: setupOnly }),
      consequent: b.ReturnStatement({ argument: null }),
      alternate: null,
    }),
    statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
    ...slots.statements,
    ...returnNodes(plan, slots, names, document, runtime),
  ];
  return componentFunction(plan, [id, parent, props, namespace, setupOnly], body, [document, ...slots.navigation]);
}

/**
 * The component's nodes: its clone, or an empty fragment when it renders nothing. A server's is an
 * empty view (`emptyView`), which takes the number the browser's fragment takes and prints nothing.
 */
function returnNodes(plan: ComponentPlan, slots: { whole(): string }, names: Names, document: string, runtime: string): Statement[] {
  if (plan.template.roots.length > 0) {
    return [b.ReturnStatement({ argument: b.Identifier({ name: slots.whole() }) })];
  }
  if (names.server) {
    return [b.ReturnStatement({ argument: expression('$$runtime.emptyView()', { runtime }) })];
  }
  const fragment = names.fresh('_fragment');
  return [
    statement('const $$fragment = $$document.createDocumentFragment();', { fragment, document }),
    b.ReturnStatement({ argument: b.Identifier({ name: fragment }) }),
  ];
}

/** The authored function, given the compiled parameters and body. */
function componentFunction(plan: ComponentPlan, params: readonly string[], body: Statement[], candidates: readonly string[]): Node {
  const fn = copy(plan.fn);
  fn.params = params.map((name) => b.Identifier({ name }));
  fn.body = b.BlockStatement({ body: withoutUnusedLocals(body, candidates) });
  if (fn.type === 'ArrowFunctionExpression') fn.expression = false;
  return fn;
}
