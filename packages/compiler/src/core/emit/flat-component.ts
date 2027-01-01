/**
 * A component's first print without an instance (`wiki/compiler/server-html.md`, "A component with no instance").
 *
 * A component keeps an instance so that it can change: its state, what its props were, what each of
 * its derivations read. On a server nothing it renders is clicked, and most components are printed
 * once. So a component whose setup only declares, and whose markup is one element showing texts and
 * attributes, also gets a program that runs that setup and gives the HTML:
 *
 *     _MD.defineFlat(Price, { template: _text, svg: false, calls: 1, print: (_plan, _view, _props) => {
 *       const _html = _plan.statics;
 *       let { value } = _props;
 *       const shown = _view.gave(_view.calls(), '$' + value.toFixed(2));
 *       return `${_html[1]}${_view.text(shown)}${_html[2]}`;
 *     } });
 *
 * The runtime makes the instance once it has to show anything else (`UnmadeEntry`). What the calls
 * gave goes with it, so none runs again for having been printed this way: `calls` counts those of the
 * setup, which the instance asks for (`handedCalls`), and those of the sites follow in the order the
 * instance guards them (`text.ts`, `guarded`).
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { emitMutations } from '../../features/handlers/mutations';
import { destructuredProps, isComponentCall } from '../../features/components/plan';
import type { ComponentPlan, ModulePlan, Site } from '../plan';
import { NEW_OBJECTS, type SiteEvaluation } from '../plan/evaluation';
import type { Module } from '../resolve';
import { frameworkPackage, importedName } from '../resolve/exports';
import { findAll } from '../syntax';
import { copy } from './copy';
import type { Names } from './names';
import { readsAny } from './locals';
import { expression, numberLiteral, statement } from './quote';
import type { RowComponents } from './row-list';
import { emitFlatMarkup, gave, holdsOneValue, isInert, partsOf, printsFlat } from './text';

/** A component that can be printed without an instance: the setup its markup needs, and its calls. */
export interface FlatComponentPlan {
  readonly component: ComponentPlan;
  readonly setup: readonly Statement[];
  /** The initializers in `setup` that do more than give their value, or give another object each time, in order. */
  readonly calls: readonly Expression[];
  /** The functions and handlers only an event runs: no write in them happens on a server. */
  readonly idle: readonly Node[];
}

/** Whether `component` can be printed without an instance, and how. */
export function planFlatComponent(component: ComponentPlan, plan: ModulePlan, rowComponents: RowComponents): FlatComponentPlan | null {
  const { evaluation } = rowComponents;
  const { module } = plan.module;
  const { fn } = component;
  if ([...module.ancestors(fn)].some((ancestor) => ancestor !== fn && is.Function(ancestor))) return null;
  if (fn.async || fn.generator || fn.params.length > 1 || fn.body === null) return null;
  const param = fn.params[0];
  if (param !== undefined && !is.Identifier(param) && destructuredProps(param) === null) return null;
  // Work and data are an instance's to own, and what waits for data shows its component's policy.
  if (component.sources !== undefined || component.deferred.size > 0 || (component.watched?.length ?? 0) > 0) return null;
  if (plan.effects.helperCleanups || plan.effects.calls.some((call) => call.owner === fn)) return null;
  if (!(printsFlat(component.template, component.sites, rowComponents, true) || holdsOneValue(component.template, component.sites))
    || readsItsInstance(fn, module)) return null;

  const [idleSites, live] = eventSites(component.sites);
  const kept = keptSetup(component, module, evaluation, live, idleSites);
  if (kept === null) return null;
  const idle = idleCode(fn, module, [...kept.dropped, ...idleSites]);
  const runs = (node: Node) => !idle.some((left) => within(node, left));

  // What rendering it writes is an instance's to follow.
  for (const write of [...component.writes, ...component.replayWrites]) if (runs(write.operation)) return null;
  for (const mutation of [...component.mutations, ...component.replayMutations]) {
    if (runs(mutation.operation) && (mutation.kind !== 'call' || mutation.method?.kind === 'edit')) return null;
  }
  for (const binding of module.bindings) {
    if (!binding.declarations.some((name) => within(name, fn))) continue;
    if (binding.references.some((reference) => reference.isWrite && within(reference.node, fn) && runs(reference.node)
      && !binding.declarations.includes(reference.node as never))) return null;
  }
  if ([...live, ...kept.calls].some((node) => evaluation.writes(node))) return null;
  return { component, setup: kept.setup, calls: kept.calls, idle };
}

/**
 * What only an event runs, besides `known`: a handler written on an element, and a function that
 * nothing but such a handler reads. A handler a call makes (`onClick={once(save)}`) is not known to be.
 */
function idleCode(fn: ComponentPlan['fn'], module: Module, known: readonly Node[]): readonly Node[] {
  const idle = [...known];
  for (const element of findAll(fn.body!, 'JSXElement')) {
    if (isComponentCall(element as Node)) continue;
    for (const attribute of element.openingElement.attributes) {
      if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name) || !/^on[A-Z]/.test(attribute.name.name)) continue;
      const { value } = attribute;
      if (is.JSXExpressionContainer(value) && isInert(value.expression)) idle.push(value.expression);
    }
  }
  const functions = [
    ...findAll(fn.body!, 'FunctionDeclaration').flatMap((node) => node.id === null ? [] : [{ node: node as Node, name: node.id }]),
    ...findAll(fn.body!, 'VariableDeclarator').flatMap(({ id, init }) => is.Identifier(id) && is.Function(init) ? [{ node: init as Node, name: id }] : []),
  ];
  for (let found = true; found;) {
    found = false;
    for (const { node, name } of functions) {
      if (idle.includes(node)) continue;
      const binding = module.bindings.find((candidate) => candidate.declarations[0] === name);
      if (binding === undefined || !binding.references.every((reference) => reference.inTypePosition || (!reference.isWrite
        && idle.some((left) => within(reference.node, left))))) continue;
      idle.push(node);
      found = true;
    }
  }
  return idle;
}

/** What an event only a browser has runs, or a ref: nothing on a server does. Then what is rendered. */
function eventSites(sites: readonly Site[], idle: Node[] = [], live: Node[] = []): readonly [Node[], Node[]] {
  for (const site of sites) {
    if (site.kind === 'ref' || (site.kind === 'event' && isInert(site.expression))) idle.push(site.expression);
    else if (site.kind === 'text') live.push(...partsOf(site));
    else live.push(site.expression);
    if (site.kind === 'conditional') for (const branch of site.branches) eventSites(branch.sites, idle, live);
  }
  return [idle, live];
}

function within(node: Node, around: Node): boolean {
  return node.start >= around.start && node.end <= around.end;
}

/** `arguments`, `this` and a `<head>` block read the instance's own call. */
function readsItsInstance(fn: ComponentPlan['fn'], module: Module): boolean {
  if (findAll(fn.body!, 'ThisExpression').length > 0) return true;
  return findAll(fn.body!, ['Identifier']).some((node) => {
    if (node.name === 'arguments') return true;
    const binding = module.referenceOf(node)?.binding;
    return binding != null && importedName(binding) === 'headValue' && frameworkPackage(binding) === '@auwla/runtime';
  });
}

/**
 * The declarations `live` needs, or null when the setup does more than declare. A function nothing
 * of them reads is one only an event runs; anything else is dropped only when evaluating it does
 * nothing.
 */
function keptSetup(
  component: ComponentPlan, module: Module, evaluation: SiteEvaluation, live: readonly Node[], idle: readonly Node[],
): { readonly setup: readonly Statement[]; readonly calls: readonly Expression[]; readonly dropped: readonly Node[] } | null {
  type Declared = { readonly statement: Statement; readonly node: Node; readonly names: readonly Node[]; readonly needed: boolean };
  const declared: Declared[] = [];
  for (const entry of component.setup) {
    if (is.FunctionDeclaration(entry)) {
      if (entry.id === null) return null;
      declared.push({ statement: entry, node: entry, names: [entry.id], needed: false });
      continue;
    }
    if (!is.VariableDeclaration(entry) || (entry.kind !== 'const' && entry.kind !== 'let' && entry.kind !== 'var')) return null;
    for (const declarator of entry.declarations) {
      const { id, init } = declarator;
      if (evaluation.acts(id) || (init !== null && evaluation.takesApart(id, init))) return null;
      const quiet = is.Identifier(id) && (init === null || is.Function(init) || is.Literal(init));
      declared.push({ statement: entry, node: declarator, names: is.Identifier(id) ? [id] : [], needed: !quiet });
    }
  }

  const reached: Node[] = [...live];
  const keep = new Set<Declared>();
  for (let found = true; found;) {
    found = false;
    for (const entry of declared) {
      if (keep.has(entry)) continue;
      const read = entry.needed || module.bindings.some((binding) => entry.names.includes(binding.declarations[0]!)
        && binding.references.some((reference) => !reference.inTypePosition && reached.some((node) => within(reference.node, node))
          && !idle.some((node) => within(reference.node, node))));
      if (!read) continue;
      keep.add(entry);
      reached.push(entry.node);
      found = true;
    }
  }

  const setup: Statement[] = [];
  const calls: Expression[] = [];
  for (const entry of component.setup) {
    const parts = declared.filter((part) => part.statement === entry && keep.has(part));
    if (parts.length === 0) continue;
    if (!is.VariableDeclaration(entry)) {
      setup.push(entry);
      continue;
    }
    for (const { node } of parts) {
      const { init } = node as (typeof entry.declarations)[number];
      if (init !== null && !is.Function(init) && (evaluation.acts(init) || findAll(init, NEW_OBJECTS).length > 0)) calls.push(init);
    }
    setup.push(parts.length === entry.declarations.length ? entry
      : b.VariableDeclaration({ kind: entry.kind, declarations: parts.map(({ node }) => node as (typeof entry.declarations)[number]) }));
  }
  return { setup, calls, dropped: declared.filter((entry) => !keep.has(entry)).map(({ node }) => node) };
}

/**
 * The same calls in the instance's text program: each takes what the first print gave, when the
 * instance was made after one.
 */
export function handedCalls(calls: readonly Expression[], view: string, replacements: ReadonlyMap<Node, Node>): Map<Node, Node> {
  const handed = new Map(replacements);
  for (const [index, call] of calls.entries()) {
    const either = (value: Expression) => expression('$$view.given($$index) ? $$view.was : $$value', {
      view, value, index: numberLiteral(index),
    });
    const value = copy(call, replacements);
    // A step that builds a value from data notes that it ran, with either (`features/sources/flow-dom.ts`).
    if (is.CallExpression(value) && is.MemberExpression(value.callee) && is.Identifier(value.callee.property)
      && value.callee.property.name === 'recordSourceBuilder') {
      value.arguments[1] = either(value.arguments[1] as Expression);
      handed.set(call, value);
    } else {
      handed.set(call, either(value));
    }
  }
  return handed;
}

/** The program's object (`FlatComponent` in `runtime/src/text-view.ts`). */
export function emitFlatComponent(
  { component, setup, calls, idle }: FlatComponentPlan,
  { names, runtime, external, rowComponents, data, storage }: {
    readonly names: Names; readonly runtime: string; readonly external: ReadonlyMap<Node, Node>; readonly rowComponents: RowComponents;
    /** The data runtime, in a module what it shows can wait for (`features/sources/flow-dom.ts`). */
    readonly data: string | undefined;
    /** What its derivations keep of the data they wait for. */
    readonly storage: readonly Statement[];
  },
): Expression {
  const mutations = emitMutations(
    component.mutations.filter((mutation) => !idle.some((left) => within(mutation.operation, left))),
    new Map(), names, runtime, null, external,
  );
  const replacements = new Map(mutations.replacements);
  const view = names.fresh('_view');
  for (const call of calls) replacements.set(call, gave(view, copy(call, mutations.replacements)));
  const props = names.fresh('_props');
  const param = component.fn.params[0];
  const declaration = param === undefined ? [] : [b.VariableDeclaration({
    kind: 'let', declarations: [b.VariableDeclarator({ id: copy(param) as never, init: b.Identifier({ name: props }) })],
  })];
  const policy = names.of(component.fn, '_sourcePolicy');
  const program = emitFlatMarkup(component.template, component, {
    names, runtime, view, replacements, versions: new Map(), evaluation: rowComponents.evaluation, rowComponents, acted: { count: calls.length }, numbering: { next: 1 },
    source: data === undefined ? undefined : { data, policy: expression('$$policy', { policy }) },
    sourceSites: component.sourceSites,
  }, [view, props], [...storage, ...declaration, ...mutations.declarations, ...setup.map((entry) => copy(entry, replacements))], calls.length);
  if (data !== undefined && readsAny(program.print, [data])) {
    program.print.body.unshift(
      b.IfStatement({
        test: expression('!$$data.printsWithoutInstance($$props)', { data, props }), alternate: null,
        consequent: b.BlockStatement({ body: [b.ReturnStatement({ argument: expression('null') }) as Statement] }),
      }),
      ...(readsAny(program.print, [policy]) ? [statement('const $$policy = $$view.policy;', { policy, view })] : []),
    );
  }
  // A component's own id is the one its instance will have (`features/ids/instance-id.ts`).
  const id = names.of(component.fn, '_id');
  if (readsAny(program.print, [id])) program.print.body.unshift(statement('const $$id = $$view.id;', { id, view }));
  return program.object;
}

/** `_MD.defineFlat(Price, …)`. */
export function defineFlat(component: Expression, flat: Expression, runtime: string): Expression {
  return expression('$$runtime.defineFlat($$component, $$flat)', { runtime, component, flat });
}

