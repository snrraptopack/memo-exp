/**
 * Show `items.map((item, index) => <li key={…} …>)`, or the same callback in
 * `Array.from(items, …)` (`mapping-calls.ts`), through compiled rows when the
 * call is a text site's whole value (`runtime/src/row-list.ts`), the old
 * compiler's list shape (`wiki/decisions.md`, 2026-10-25).
 *
 * The row list evaluates the row's sites directly for each item instead of
 * calling the callback, and keeps each row's DOM and handlers. That is the same
 * work in the same order only when:
 *
 * - the call is lowered with row reuse (`methods.ts`, `row-reuse.ts`): an arrow
 *   with at most `(item, index)` and no explicit effect;
 * - the arrow's body is one JSX element, or a block of `const` declarations
 *   ending in `return <element>` (`rowShape`), and its parameters are plain
 *   identifiers the row can assign on each update;
 * - the root's `key`, if any, is its first attribute, so evaluating it before
 *   the row keeps the authored order;
 * - no site shows a value that may convert itself with the program's own `toString`
 *   (`core/resolve/conversions.ts`), which a row would run outside any computation.
 *
 * The element is a host element with one root, or a call of a leaf component
 * (`leafComponent`): one whose instance does nothing but show its props, so its
 * template can be compiled once more as a row that receives the props object.
 *
 * The list replaces the callback, so its stored JSX is not emitted at all.
 */
import type { Binding, Expression, Node } from 'yuku';
import { is } from 'yuku/utils';
import { type Module, findAll } from '../core/syntax';
import type { BindingNode, SemanticGraph } from '../core/graph';
import { effectFree } from './effects';
import { requestReads } from './keyed-comparisons';
import { isPureComponentBody, rowReuse } from './row-reuse';
import type { ComponentPlan, LeafComponentCall, LeafProgramCall, ModulePlan, MutationPlan, RenderValuePlan, RowListPlan, Site, Template } from '../core/plan/model';
import type { FunctionNode } from '../core/resolve/functions';
import { importOf } from '../core/resolve/exports';
import { cleanJsxText, unwrap } from '../core/plan/jsx';
import { staticArrayInfo, staticFieldRead, staticPrimitiveElement } from '../core/plan/static-data';
import { alwaysPrimitive } from '../core/plan/template';
import { destructuredProps, isComponentCall, memberPropAccesses } from '../features/components/plan';
import { attributeValue, needsPropertyName } from '../features/components/dom';
import { hasDynamicScope } from './closed-lists';
import { mappingCall } from './mapping-calls';
import { wrappedBySources } from './methods';
import { methodFact, redefinedNames } from './method-facts';
import type { Optimization } from '.';

type Element = Extract<Node, { type: 'JSXElement' }>;
type RowProp = Extract<RowListPlan['row'], { kind: 'component' }>['props'][number];

/** Whether `expression` is guaranteed to evaluate to a string without side effects or throwing. */
function isProvenString(
  expression: Expression,
  params: ReadonlySet<Binding>,
  module: Module,
  graph: SemanticGraph,
  redefined: ReadonlySet<string>,
): boolean {
  const value = unwrap(expression);
  if (is.Literal(value)) return typeof value.value === 'string' && !('regex' in value && value.regex != null);
  if (is.TemplateLiteral(value)) {
    return value.expressions.every((part) => pureBeforeKey(part, params, module, graph, redefined));
  }
  if (staticFieldRead(value, module, graph)?.string === true) return true;
  if (staticPrimitiveElement(value, module, graph)?.string === true) return true;
  if (is.CallExpression(value) && !value.optional && is.MemberExpression(value.callee)
    && !value.callee.computed && !value.callee.optional && is.Identifier(value.callee.property)) {
    const name = value.callee.property.name;
    if (!redefined.has(name) && methodFact(name)?.stringResult === true
      && !value.arguments.some((arg) => is.SpreadElement(arg))
      && isProvenString(value.callee.object as Expression, params, module, graph, redefined)
      && value.arguments.every((arg) => pureBeforeKey(arg as Expression, params, module, graph, redefined))) {
      return true;
    }
  }
  return false;
}

function pureBeforeKey(
  expression: Expression,
  params: ReadonlySet<Binding>,
  module: Module,
  graph: SemanticGraph,
  redefined: ReadonlySet<string>,
): boolean {
  const value = unwrap(expression);
  if (is.Literal(value)) return !('regex' in value);
  if (is.Identifier(value)) {
    const binding = module.referenceOf(value)?.binding;
    if (binding !== null && binding !== undefined && params.has(binding)) return true;
    return staticPrimitiveElement(value, module, graph) !== null;
  }
  if (staticFieldRead(value, module, graph)?.primitive === true) return true;
  if (is.TemplateLiteral(value)) {
    return value.expressions.every((part) => pureBeforeKey(part, params, module, graph, redefined));
  }
  if (is.BinaryExpression(value)) {
    return value.operator !== 'in' && value.operator !== 'instanceof'
      && pureBeforeKey(value.left as Expression, params, module, graph, redefined)
      && pureBeforeKey(value.right, params, module, graph, redefined);
  }
  if (is.LogicalExpression(value)) {
    return pureBeforeKey(value.left as Expression, params, module, graph, redefined)
      && pureBeforeKey(value.right, params, module, graph, redefined);
  }
  if (is.UnaryExpression(value)) {
    return value.operator !== 'delete'
      && pureBeforeKey(value.argument, params, module, graph, redefined);
  }
  if (is.ConditionalExpression(value)) {
    return pureBeforeKey(value.test, params, module, graph, redefined)
      && pureBeforeKey(value.consequent, params, module, graph, redefined)
      && pureBeforeKey(value.alternate, params, module, graph, redefined);
  }
  if (is.CallExpression(value) && !value.optional && is.MemberExpression(value.callee)
    && !value.callee.computed && !value.callee.optional && is.Identifier(value.callee.property)) {
    const name = value.callee.property.name;
    return !redefined.has(name) && methodFact(name)?.stringResult === true
      && !value.arguments.some((arg) => is.SpreadElement(arg))
      && isProvenString(value.callee.object as Expression, params, module, graph, redefined)
      && value.arguments.every((arg) => pureBeforeKey(arg as Expression, params, module, graph, redefined));
  }
  return false;
}

function callbackParamBindings(callback: RowListPlan['callback'], module: Module): Set<Binding> {
  const result = new Set<Binding>();
  const add = (param: Node | null | undefined) => {
    if (param == null) return;
    const binding = module.bindings.find((candidate) => candidate.declarations[0] === param);
    if (binding !== undefined) result.add(binding);
  };
  for (const param of callback.params) {
    if (is.ArrayPattern(param)) {
      for (const el of param.elements) add(el);
    } else {
      add(param);
    }
  }
  return result;
}

function rowList(
  site: Site,
  general: ModulePlan,
  graph: SemanticGraph,
  components: ReadonlyMap<Node, ComponentPlan>,
  values: ReadonlyMap<Node, RenderValuePlan>,
  calls: ReadonlyMap<Node, MutationPlan>,
  syntheticCalls: Map<Node, MutationPlan>,
  redefined: ReadonlySet<string>,
): RowListPlan | null {
  if (site.kind !== 'text' || site.primitive || site.spread === true || site.rows !== undefined) return null;
  const call = site.expression;
  if (!is.CallExpression(call)) return null;
  const module = general.module.module;
  const mapping = mappingCall(module, call);
  if (mapping === null) return null;
  const callback = mapping.callback;
  if (!is.ArrowFunctionExpression(callback)) return null;
  if (mapping.entries === undefined && !callback.params.every((param) => is.Identifier(param))) return null;

  let existing = calls.get(call);
  if (existing?.method?.rowReuse === undefined) {
    // Static or literal arrays (`['7D', '30D']`, `prompts`, `projects`) have no `MutationPlan`
    // because they never mutate; still allow row-list lowering when the callback is pure.
    if (existing !== undefined || wrappedBySources(general, call) || call.optional) return null;
    if (is.MemberExpression(call.callee) && call.callee.optional) return null;
    const reuse = rowReuse(general, graph, callback);
    if (reuse === null) return null;
    existing = {
      operation: call,
      kind: 'call',
      targets: [],
      method: {
        kind: 'read',
        rowReuse: { ...reuse, form: mapping.form, ...(mapping.entries !== undefined ? { entries: true as const } : {}) },
      },
    };
  }
  const shape = rowShape(callback);
  if (shape === null || observesDeclared(general, callback, shape.declarations, shape.bindings)) return null;
  const { body, declarations } = shape;
  const paramBindings = callbackParamBindings(callback, module);
  const value = values.get(body);
  let rows: RowListPlan | null;
  if (value !== undefined) {
    if (value.template.roots.length !== 1) return null;
    if (value.template.nodes[value.template.roots[0]!]!.kind !== 'element') return null;
    if (value.keyIndex !== null && !value.sites.slice(0, value.keyIndex).every((entry) => pureBeforeKey(entry.expression, paramBindings, module, graph, redefined))) {
      return null;
    }
    // A row writes its text with no computation to collect what an object's own `toString` reads:
    // the general path converts each capture inside the site's (`core/resolve/conversions.ts`).
    if (value.convertingSites !== undefined) return null;
    rows = {
      call, callback,
      ...(mapping.entries !== undefined ? { entries: mapping.entries } : {}),
      key: value.keyIndex === null ? null : value.sites[value.keyIndex]!.expression,
      routes: [], declarations, row: { kind: 'element', value },
    };
  } else {
    rows = componentRow(call, callback, body, declarations, general, graph, components, paramBindings, redefined);
    if (rows !== null && mapping.entries !== undefined) {
      rows = { ...rows, entries: mapping.entries };
    }
  }
  // The key is worked out from the item alone (`createRowList`), before the row's own names.
  if (rows !== null && rows.key !== null && readsDeclared(general.module.module, rows.key, shape.bindings)) return null;
  if (rows !== null && !calls.has(call)) {
    syntheticCalls.set(call, existing);
  }
  return rows;
}

/**
 * The row's element, and the `const` names worked out before it: an expression body, or
 * a block of `const name = value;` statements that ends in `return <element>`. Anything
 * else in the block (another statement, a pattern, a `let`) keeps the general path.
 */
function rowShape(callback: RowListPlan['callback']): {
  readonly body: Element;
  readonly declarations: RowListPlan['declarations'];
  readonly bindings: readonly Node[];
} | null {
  if (!is.BlockStatement(callback.body)) {
    const body = unwrap(callback.body);
    return is.JSXElement(body) ? { body, declarations: [], bindings: [] } : null;
  }
  const statements = callback.body.body;
  const last = statements.at(-1);
  if (last === undefined || !is.ReturnStatement(last) || last.argument === null) return null;
  const body = unwrap(last.argument);
  if (!is.JSXElement(body)) return null;
  const declarations: { name: string; init: Expression }[] = [];
  const bindings: Node[] = [];
  for (const statement of statements.slice(0, -1)) {
    if (!is.VariableDeclaration(statement) || statement.kind !== 'const') return null;
    for (const declarator of statement.declarations) {
      if (!is.Identifier(declarator.id) || declarator.init === null) return null;
      declarations.push({ name: declarator.id.name, init: declarator.init as Expression });
      bindings.push(declarator.id);
    }
  }
  return { body, declarations, bindings };
}

/**
 * Whether the general path observes one of the row's own names as state that can change: a
 * value a handler captures gets a version and a tracked reader, set up in the callback
 * (`SharedOwnerPlan`), so an edit of the object it holds shows. A row declares plain names,
 * which is the same only for a primitive: a `const` that holds one has nothing to edit and
 * never changes, so its observation never reports. Any other observed name stays general.
 */
function observesDeclared(
  general: ModulePlan, callback: RowListPlan['callback'], declarations: RowListPlan['declarations'], declared: readonly Node[],
): boolean {
  if (declared.length === 0) return false;
  const module = general.module.module;
  // Never written, so primitive when its value always is, through the names before it.
  const primitive = new Set<Node>();
  declarations.forEach(({ init }, index) => {
    const earlier = (identifier: Node) => {
      const declaration = module.referenceOf(identifier)?.binding?.declarations[0];
      return declaration !== undefined && primitive.has(declaration);
    };
    if (alwaysPrimitive(init, earlier)) primitive.add(declared[index]!);
  });
  const plain = (entry: BindingNode) => primitive.has(entry.binding.declarations[0]!);
  const observed = (state: readonly BindingNode[]) => state.some((entry) => declared.includes(entry.binding.declarations[0]!) && !plain(entry));
  return [...general.components.values()].some((component) => observed(component.state))
    || general.sharedOwners.some((owner) => observed(owner.state)
      // The callback's own setup observes its state; it may be left out only when that is all plain.
      || ((owner.fn === callback || owner.block === callback.body)
        && (owner.memos.length > 0 || (owner.setup.length > 0 && !owner.state.every(plain)))));
}

/** Whether `node` reads one of the row's own `const` names, declared at these identifiers. */
function readsDeclared(module: Module, node: Node, declared: readonly Node[]): boolean {
  if (declared.length === 0) return false;
  return findAll(node, ['Identifier']).some((identifier) => {
    const binding = module.referenceOf(identifier)?.binding;
    return binding != null && declared.includes(binding.declarations[0]!);
  });
}

/** `<Row key={…} a={…} />` with plain attributes, no children, for a leaf component. */
function componentRow(
  call: RowListPlan['call'], callback: RowListPlan['callback'], element: Element,
  declarations: RowListPlan['declarations'], general: ModulePlan, graph: SemanticGraph,
  components: ReadonlyMap<Node, ComponentPlan>, paramBindings: ReadonlySet<Binding>,
  redefined: ReadonlySet<string>,
): RowListPlan | null {
  if (!isComponentCall(element) || !is.JSXIdentifier(element.openingElement.name)) return null;
  if (element.children.some((child) => !is.JSXText(child) || cleanJsxText(child.value) !== '')) return null;
  const attributes = element.openingElement.attributes;
  const named: { name: string; value: RowListPlan['key'] & object }[] = [];
  for (const attribute of attributes) {
    if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return null;
    const name = attribute.name.name;
    // `suspend` is readiness and `children` is overridden by content: both keep
    // the general component value.
    if (name === 'suspend' || name === 'children') return null;
    named.push({ name, value: attributeValue(attribute.value) });
  }
  const keys = named.filter((attribute) => attribute.name === 'key');
  const keyIndex = named.findIndex((attribute) => attribute.name === 'key');
  if (keys.length > 1) return null;
  if (keyIndex > 0 && !named.slice(0, keyIndex).every((attribute) => pureBeforeKey(attribute.value, paramBindings, general.module.module, graph, redefined))) {
    return null;
  }
  const localListeners = new Set<Node>();
  const fn = leafComponent(element.openingElement.name, general, components, localListeners, call);
  if (fn === null || isExportedDeclaration(general.module.module, fn)) return null;
  return {
    call, callback, key: keys[0]?.value ?? null, routes: [], declarations,
    row: { kind: 'component', component: fn, localListeners, props: named.filter((attribute) => attribute.name !== 'key') },
  };
}

/** A local listener has the lifetime of the row. Its function object must
 * only reach event sites. Reading it during render, returning it to a caller,
 * or running an initializer still needs ordinary component setup. */
function onlyLocalListeners(module: Module, plan: ComponentPlan, localListeners: Set<Node>): boolean {
  if (plan.setup.length === 0) return plan.readonlyBindings.length === 0;
  if (hasDynamicScope(module)) return false;
  const listeners = new Set<Node>();
  const declared = new Set<Binding>();
  for (const site of plan.sites) {
    if (site.kind === 'event') listeners.add(site.expression);
  }
  const listener = (name: Node): boolean => {
    const binding = module.bindings.find(candidate => candidate.declarations[0] === name);
    if (binding === undefined || binding.declarations.length !== 1) return false;
    const uses = binding.references.filter(reference => !reference.inTypePosition);
    declared.add(binding);
    if (!uses.length || uses.some(reference => reference.isWrite || !listeners.has(reference.node))) return false;
    for (const reference of uses) localListeners.add(reference.node);
    return true;
  };
  const safe = plan.setup.every(statement => {
    if (is.FunctionDeclaration(statement)) return statement.id !== null && listener(statement.id);
    if (!is.VariableDeclaration(statement) || statement.kind !== 'const') return false;
    return statement.declarations.every(declaration => is.Identifier(declaration.id)
      && (is.ArrowFunctionExpression(declaration.init) || is.FunctionExpression(declaration.init))
      && listener(declaration.id));
  });
  // A const listener is never assigned, so its ordinary lexical binding
  // suffices. Other readonly bindings still require the component's guards.
  return safe && plan.readonlyBindings.every(node => declared.has(node.binding));
}

/** Walk all sites of a component including conditional branches and nested element rows. */
function visitSites(sites: readonly Site[], visit: (site: Site) => boolean): boolean {
  for (const site of sites) {
    if (!visit(site)) return false;
    if (site.kind === 'conditional') {
      for (const branch of site.branches) {
        if (!visitSites(branch.sites, visit)) return false;
      }
    } else if (site.kind === 'text' && site.rows?.row.kind === 'element') {
      if (!visitSites(site.rows.row.value.sites, visit)) return false;
    }
  }
  return true;
}

/** Whether `fn` transitively reaches `target` through compiled row lists or static leaf calls. */
function reachesComponent(
  fn: FunctionNode,
  target: FunctionNode,
  components: ReadonlyMap<Node, ComponentPlan>,
  visited = new Set<FunctionNode>(),
): boolean {
  if (fn === target) return true;
  if (visited.has(fn)) return false;
  visited.add(fn);
  const plan = components.get(fn);
  if (plan === undefined) return false;
  let reached = false;
  visitSites(plan.sites, (site) => {
    if (site.kind !== 'text') return true;
    if (site.rows?.row.kind === 'component' && reachesComponent(site.rows.row.component, target, components, visited)) {
      reached = true;
      return false;
    }
    if (site.leaf !== undefined && reachesComponent(site.leaf.component, target, components, visited)) {
      reached = true;
      return false;
    }
    return true;
  });
  return reached;
}

/**
 * A module-level component declaration, never reassigned, whose instance only
 * shows its props: no setup beyond local listeners, local state, derivations, writes,
 * takeovers or refs, no edits except of its props inside its handlers, at most
 * one parameter, either a plain `props` or a plain destructuring of it
 * (`destructuredProps`), and one element root. Compiled again at module level,
 * its names resolve as written.
 */
function leafComponent(
  tag: Extract<Node, { type: 'JSXIdentifier' }>,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
  localListeners: Set<Node>,
  pendingCall?: Node,
): FunctionNode | null {
  const module = general.module.module;
  const binding = module.referenceOf(tag)?.binding;
  if (binding === null || binding === undefined || binding.references.some((reference) => reference.isWrite)) return null;
  const declaration = binding.declarations[0];
  let found: [FunctionNode, ComponentPlan] | undefined;
  for (const [fn, plan] of components) {
    if (is.FunctionDeclaration(fn) && fn.id === declaration) found = [fn, plan];
  }
  if (found === undefined) return null;
  const [fn, plan] = found;
  // What waits for data shows its component's pending policy, which each component it shows is given
  // too (`features/sources/flow-dom.ts`, `policyOf`). A row has no instance to receive one.
  const { sourceFlow } = general;
  if (sourceFlow !== undefined) {
    if (plan.sources !== undefined || (plan.sourceSites !== undefined && plan.sourceSites.size > 0)) return null;
    if (findAll(fn.body!, 'JSXElement').some((element) => isComponentCall(element) || sourceFlow.elements.has(element))) return null;
    if ([...sourceFlow.presented].some((shown) => shown.start >= fn.start && shown.end <= fn.end)) return null;
  }
  if ([...module.ancestors(fn)].some((ancestor) => ancestor !== fn && is.Function(ancestor))) return null;
  if (fn.async || fn.generator || fn.params.length > 1) return null;
  // A row has no instance of its own for a helper's `$cleanup` to belong to.
  if (general.effects.helperCleanups) return null;
  // A row is called with the row's values, which `arguments` would show.
  if (findAll(fn.body!, ['Identifier']).some((node) => node.name === 'arguments')) return null;
  // A `<head>` block ranks by its component's depth, which a leaf, having no instance, lacks.
  if (showsHead(module, fn)) return null;
  const param = fn.params[0];
  if (param !== undefined && !is.Identifier(param) && destructuredProps(param) === null) return null;
  // Edits of its props made by its handlers (`props.select(id)` passes `props`
  // as `this`) stay observed in the row; they re-render the list
  // (`core/emit/row-list.ts`). Nothing may edit them while the row renders.
  const inHandler = (operation: Node) => [...module.ancestors(operation)]
    .some((ancestor) => ancestor !== fn && is.Function(ancestor) && ancestor.start >= fn.start && ancestor.end <= fn.end);
  // A call the method facts lowered to a plain read (`String(props.ticket.id)`, `props.tags.join(',')`)
  // or a nested row list already lowered (or currently being lowered self-recursively) edits nothing.
  const plainRead = (mutation: MutationPlan) => mutation.method?.kind === 'read'
    && (mutation.method.rowReuse === undefined || mutation.method.rowList === true || mutation.operation === pendingCall);
  const handlerEdits = plan.mutations.every((mutation) => plainRead(mutation) || (inHandler(mutation.operation)
    && mutation.targets.every((target) => target.binding.kind === 'Prop' && plan.state.includes(target.binding))));
  const idle = onlyLocalListeners(module, plan, localListeners) && plan.deferred.size === 0 && plan.memos.length === 0
    && plan.writes.length === 0 && plan.replayWrites.length === 0 && handlerEdits
    && plan.replayMutations.length === 0 && plan.takeovers.length === 0
    && plan.mutationRoots.length === 0 && plan.state.every((state) => state.kind === 'Prop');
  if (!idle || plan.template.roots.length !== 1) return null;
  // A row writes its text with no computation to collect what an object's own `toString` reads.
  if (plan.convertingSites !== undefined) return null;
  if (plan.template.nodes[plan.template.roots[0]!]!.kind !== 'element') return null;
  if (plan.sites.some((site) => (site.kind === 'attribute' || site.kind === 'property') && site.name === 'ref')) return null;
  // Nested row lists inside a leaf must be unrouted; static unkeyed leaf calls must stay acyclic.
  const validNested = visitSites(plan.sites, (site) => {
    if (site.kind !== 'text') return true;
    if (site.rows !== undefined && site.rows.routes.length > 0) return false;
    if (site.leaf !== undefined && reachesComponent(site.leaf.component, fn, components)) return false;
    return true;
  });
  if (!validNested) return null;
  return fn;
}

/**
 * Whether `fn` shows a `<head>` block. Lowering turned each block into a call of the runtime's
 * `headValue` (`features/head/lower.ts`). The runtime ranks a block by its component's entity
 * depth, so a page's title replaces its layout's (`runtime/src/head.ts`). A leaf has no entity:
 * its block would take its caller's depth and lose to a caller's `<head>` written after it.
 *
 * Any import named `headValue` counts. Keeping a component out of this fast path is always safe.
 */
function showsHead(module: Module, fn: FunctionNode): boolean {
  return findAll(fn.body!, ['CallExpression']).some((call) => {
    if (!is.Identifier(call.callee)) {
      return false;
    }

    const binding = module.referenceOf(call.callee)?.binding;
    return binding != null && importOf(binding)?.name === 'headValue';
  });
}

/** The same member chain on the callback's first parameter (`row.id` and `row.id`). */
function sameChain(module: Module, left: Node, right: Node, param: Binding): boolean {
  if (is.Identifier(left) && is.Identifier(right)) {
    return module.referenceOf(left)?.binding === param && module.referenceOf(right)?.binding === param;
  }
  if (!is.MemberExpression(left) || !is.MemberExpression(right) || left.computed || right.computed
    || left.optional || right.optional || !is.Identifier(left.property) || !is.Identifier(right.property)
    || left.property.name !== right.property.name) return false;
  return sameChain(module, left.object, right.object, param);
}

/**
 * Substitute a leaf's prop with the authored row prop it holds: `props.item` read
 * through the object, or `item` destructured from it.
 */
function componentKey(module: Module, node: Node, key: Node, rows: RowListPlan, param: Binding): boolean {
  if (rows.row.kind !== 'component') return false;
  const { component, props: rowProps } = rows.row;
  const parameter = component.params[0];
  if (parameter === undefined) return false;

  const propNamed = (name: string) => rowProps.find((prop) => prop.name === name);
  const propsObject = is.Identifier(parameter)
    ? module.bindings.find((candidate) => candidate.declarations[0] === parameter)
    : undefined;
  const fields = destructuredProps(parameter);

  const holdsKey = (prop: RowProp | undefined, right: Node): boolean => {
    return prop !== undefined && sameChain(module, prop.value, right, param);
  };

  const match = (left: Node, right: Node): boolean => {
    if (is.Identifier(left)) {
      const declared = module.referenceOf(left)?.binding?.declarations[0];
      const field = fields?.find((candidate) => candidate.local === declared);
      return field !== undefined && holdsKey(propNamed(field.key), right);
    }
    if (!is.MemberExpression(left) || left.computed || left.optional || !is.Identifier(left.property)) return false;
    if (propsObject !== undefined && is.Identifier(left.object) && module.referenceOf(left.object)?.binding === propsObject) {
      return holdsKey(propNamed(left.property.name), right);
    }
    return is.MemberExpression(right) && !right.computed && !right.optional && is.Identifier(right.property)
      && left.property.name === right.property.name && match(left.object, right.object);
  };
  return match(node, key);
}

/**
 * Strict comparison `binding === other` or `other === binding` eligible for O(1) row-list routing.
 * Keeps original operand order in the compiled row while routing updates to the two affected keys.
 */
function qualifiesRowRoute(
  module: Module,
  node: Node,
  binding: Binding,
): Extract<Node, { type: 'BinaryExpression' }> | null {
  const parent = module.parentOf(node);
  if (!is.BinaryExpression(parent) || (parent.operator !== '===' && parent.operator !== '!==')) return null;
  const other = parent.left === node ? parent.right : parent.right === node ? parent.left : null;
  if (other === null || !effectFree(module, other)) return null;
  const readsBinding = findAll(other, 'Identifier')
    .some((identifier) => module.referenceOf(identifier)?.binding === binding);
  return readsBinding ? null : parent;
}

/**
 * Route `selected === row.id` or `row.id === selected` by key (`RowListPlan.routes`): the
 * comparison is `===`/`!==` between a tracked binding and an effect-free key expression.
 * Where the binding is the component's own state and every read of it in the site is routed,
 * the site no longer takes it as an input: the list refreshes the affected rows instead.
 */
function withRoutes(
  rows: RowListPlan, site: Site, general: ModulePlan, component: ComponentPlan,
  inputs: Map<Node, readonly BindingNode[]>, routed: Map<Node, BindingNode>,
  routedTracked: Set<Node>,
): RowListPlan {
  const module = general.module.module;
  const param = rows.entries !== undefined ? rows.entries.itemNode : rows.callback.params[0];
  if (rows.key === null || param === undefined) return rows;
  const parameter = module.bindings.find((binding) => binding.declarations[0] === param);
  if (parameter === undefined) return rows;
  const row = rows.row;
  const regions: Node[] = row.kind === 'element'
    ? row.value.sites.filter((_, index) => index !== row.value.keyIndex).map((entry) => entry.expression)
    : row.props.map((prop) => prop.value);
  const reads: { node: Node; binding: BindingNode }[] = [];
  const collect = (regions: readonly Node[], fn: FunctionNode, owner: ComponentPlan) => {
    // A handler's later read does not participate in rendering this row.
    const within = (node: Node) => regions.some((region) => node.start >= region.start && node.end <= region.end)
      && [...module.ancestors(node)].find((ancestor) => is.Function(ancestor)) === fn;
    for (const read of general.sharedReads.values()) {
      if (read.binding.binding.file !== module) continue;
      for (const reference of read.binding.binding.references) {
        if (!reference.isWrite && !reference.inTypePosition && within(reference.node)) reads.push({ node: reference.node, binding: read.binding });
      }
    }
    for (const read of owner.trackedReads) if (within(read.node)) reads.push(read);
  };
  collect(regions, rows.callback, component);
  if (row.kind === 'component') {
    const leaf = general.components.get(row.component)!;
    collect(leaf.sites.map((site) => site.expression), row.component, leaf);
  }
  const routes: RowListPlan['routes'][number][] = [];
  const requests = requestReads(general);
  for (const { node, binding } of reads) {
    if (requests.has(node)) continue;
    const comparison = qualifiesRowRoute(module, node, binding.binding);
    if (comparison === null) continue;
    const keySide = comparison.left === node ? comparison.right : comparison.left;
    if (!sameChain(module, keySide, rows.key, parameter)
      && !componentKey(module, keySide, rows.key, rows, parameter)) continue;
    routes.push({ node: comparison, binding });
    routed.set(comparison, binding);
    // The compiled row replaces this comparison with an untracked lexical read, so the
    // component's own `trackedReads` no longer needs a key/reader/publisher for it.
    if (node.start >= rows.callback.start && node.end <= rows.callback.end) {
      routedTracked.add(node);
    }
  }
  for (const binding of new Set(routes.map((route) => route.binding))) {
    const uses = binding.binding.references.filter((reference) => !reference.isWrite
      && reference.node.start >= site.expression.start && reference.node.end <= site.expression.end);
    const current = inputs.get(site.expression);
    if (current !== undefined && uses.every((reference) => routes.some((route) =>
      route.node.left === reference.node || route.node.right === reference.node))) {
      inputs.set(site.expression, current.filter((input) => input !== binding));
    }
  }
  return routes.length === 0 ? rows : { ...rows, routes };
}

/** `{ length: 32 }`: constant-length array-like source for `Array.from({ length: N }, ...)`. */
function isConstantLengthObject(node: Node): boolean {
  const value = unwrap(node);
  if (!is.ObjectExpression(value) || value.properties.length !== 1) return false;
  const property = value.properties[0]!;
  return is.Property(property) && property.kind === 'init' && !property.computed && !property.method
    && is.Identifier(property.key) && property.key.name === 'length'
    && is.Literal(property.value) && typeof property.value.value === 'number'
    && Number.isInteger(property.value.value) && property.value.value >= 0;
}

/**
 * Whether a lowered row list over immutable static data (`staticArrayInfo` or constant-length
 * `Array.from({ length: N }, ...)`) makes zero dynamic tracked reads during row creation/update,
 * so it needs no `_siteComputation`.
 */
function isQuietStaticRowList(
  rows: RowListPlan,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
  graph: SemanticGraph,
  component: ComponentPlan,
  routedTracked: ReadonlySet<Node>,
  redefined: ReadonlySet<string>,
): boolean {
  if (component.sourceSites?.has(rows.call) === true) return false;
  const module = general.module.module;
  const mapping = mappingCall(module, rows.call);
  if (mapping === null) return false;
  const innerFrom = (() => {
    const candidate = unwrap(mapping.items);
    if (!is.CallExpression(candidate) || candidate.optional || redefined.has('from')) return null;
    const inner = mappingCall(module, candidate);
    if (inner === null || inner.form !== 'from' || !isConstantLengthObject(inner.items)) return null;
    const cb = inner.callback;
    if (!is.ArrowFunctionExpression(cb) || cb.async || is.BlockStatement(cb.body)) return null;
    if (!cb.params.every((param) => is.Identifier(param))) return null;
    return cb;
  })();
  const staticItems = staticArrayInfo(mapping.items, module, graph) !== null
    || (mapping.form === 'from' && isConstantLengthObject(mapping.items))
    || innerFrom !== null;
  if (!staticItems) return false;

  const routedExpressions = new Set<Node>(rows.routes.map((route) => route.node));
  const sharedBindings = new Set<Binding>([...general.sharedReads.values()].map((read) => read.binding.binding));
  const globalNodes = new Set<Node>(general.globals.accesses.map((access) => access.node));
  const remainingTracked = new Set<Node>(
    component.trackedReads.filter((read) => !routedTracked.has(read.node)).map((read) => read.node),
  );
  const localBindings = callbackParamBindings(rows.callback, module);
  if (innerFrom !== null) {
    for (const binding of callbackParamBindings(innerFrom, module)) localBindings.add(binding);
  }
  const shape = rowShape(rows.callback);
  if (shape !== null) {
    for (const declNode of shape.bindings) {
      const binding = module.bindingOf(declNode);
      if (binding !== null) localBindings.add(binding);
    }
  }
  const localState = new Set<Binding>(component.state.map((node) => node.binding));

  const isQuietExpr = (expr: Expression): boolean => {
    const value = unwrap(expr);
    if (routedExpressions.has(value)) return true;
    if (globalNodes.has(value) || remainingTracked.has(value)) return false;
    if (is.Literal(value)) return !('regex' in value);
    if (is.ArrowFunctionExpression(value) || is.FunctionExpression(value)) return true;
    if (is.Identifier(value)) {
      const binding = module.referenceOf(value)?.binding;
      if (binding == null) return value.name === 'undefined';
      if (sharedBindings.has(binding)) return false;
      if (localBindings.has(binding) || localState.has(binding)) return true;
      if (staticPrimitiveElement(value, module, graph) !== null) return true;
      return graph.bindings.get(binding)?.kind === 'Constant';
    }
    if (is.MemberExpression(value)) {
      if (staticFieldRead(value, module, graph)?.getterFree === true) {
        return !value.computed || isQuietExpr(value.property as Expression);
      }
      if (!value.computed && is.Identifier(value.property) && value.property.name === 'length') {
        return staticArrayInfo(value.object, module, graph) !== null
          || isProvenString(value.object as Expression, localBindings, module, graph, redefined);
      }
      return false;
    }
    if (is.CallExpression(value)) {
      if (!value.optional && is.MemberExpression(value.callee)
        && !value.callee.computed && !value.callee.optional && is.Identifier(value.callee.property)) {
        const name = value.callee.property.name;
        return !redefined.has(name) && methodFact(name)?.stringResult === true
          && !value.arguments.some((arg) => is.SpreadElement(arg))
          && isProvenString(value.callee.object as Expression, localBindings, module, graph, redefined)
          && value.arguments.every((arg) => isQuietExpr(arg as Expression));
      }
      return false;
    }
    if (is.TemplateLiteral(value)) return value.expressions.every(isQuietExpr);
    if (is.BinaryExpression(value)) {
      return value.operator !== 'in' && value.operator !== 'instanceof'
        && isQuietExpr(value.left as Expression) && isQuietExpr(value.right);
    }
    if (is.LogicalExpression(value)) return isQuietExpr(value.left as Expression) && isQuietExpr(value.right);
    if (is.UnaryExpression(value)) return value.operator !== 'delete' && isQuietExpr(value.argument);
    if (is.ConditionalExpression(value)) {
      return isQuietExpr(value.test) && isQuietExpr(value.consequent) && isQuietExpr(value.alternate);
    }
    if (is.ObjectExpression(value)) {
      return value.properties.every((prop) => is.Property(prop) && prop.kind === 'init'
        && !prop.computed && !prop.method && isQuietExpr(prop.value as Expression));
    }
    if (is.ArrayExpression(value)) {
      return value.elements.every((el) => el === null || (!is.SpreadElement(el) && isQuietExpr(el)));
    }
    return false;
  };

  if (innerFrom !== null && !isQuietExpr(innerFrom.body as Expression)) return false;
  if (!rows.declarations.every((decl) => isQuietExpr(decl.init))) return false;
  if (rows.key !== null && !isQuietExpr(rows.key)) return false;

  if (rows.row.kind === 'element') {
    const checkSites = (list: readonly Site[], skipIndex?: number): boolean => list.every((entry, idx) => {
      if (idx === skipIndex) return true;
      if (entry.kind === 'key') return true;
      if (entry.kind === 'ref') return false;
      if (entry.kind === 'event') return isQuietExpr(entry.expression);
      if (entry.kind === 'conditional') {
        return entry.selectorInputs.every(isQuietExpr)
          && entry.branches.every((branch) => checkSites(branch.sites));
      }
      if (entry.kind === 'text') {
        if (!entry.primitive || entry.spread === true || entry.rows !== undefined
          || entry.leaf !== undefined || entry.routeRegion === true) {
          return false;
        }
        return entry.parts === undefined
          ? isQuietExpr(entry.expression)
          : entry.parts.every((part) => typeof part === 'string' || isQuietExpr(part));
      }
      return isQuietExpr(entry.expression);
    });
    return checkSites(rows.row.value.sites, rows.row.value.keyIndex ?? undefined);
  }

  const leafPlan = components.get(rows.row.component);
  if (leafPlan === undefined) return false;
  if (leafPlan.mutations.some((mutation) => mutation.targets.length > 0 && mutation.method?.kind !== 'read')) {
    return false;
  }
  if (leafReadsDynamic(rows.row.component, general, components)) return false;
  return rows.row.props.every((prop) => isQuietExpr(prop.value));
}

/**
 * Whether the only uses of this leaf are rows, each compiled from its own factory. Nothing
 * can then call the component itself, so it is not emitted. An export, a read of its
 * name, a tag anywhere else, or a module that can reach names dynamically keeps it.
 */
function shownOnlyAsRows(module: Module, fn: FunctionNode, rowElements: ReadonlySet<Node>): boolean {
  if (!is.FunctionDeclaration(fn) || fn.id === null || hasDynamicScope(module)) return false;
  // `export function Row` is not a reference of its name.
  if (module.parentOf(fn)?.type !== 'Program') return false;

  const binding = module.bindings.find((candidate) => candidate.declarations[0] === fn.id);
  if (binding === undefined) return false;

  return binding.references.every((reference) => {
    if (reference.inTypePosition) return true;
    const tag = module.parentOf(reference.node);
    if (!is.JSXOpeningElement(tag) && !is.JSXClosingElement(tag)) return false;
    const element = module.parentOf(tag);
    return element !== null && rowElements.has(element);
  });
}

function siteParentInSvg(template: Template, nodeIndex: number): boolean {
  for (const node of template.nodes) {
    if (node.kind === 'element' && node.children.includes(nodeIndex)) {
      return node.namespace === 'svg' && node.tag !== 'foreignObject';
    }
  }
  return false;
}

/** Whether a leaf component (or any static leaf or nested row component it calls) reads dynamic/external state. */
function leafReadsDynamic(
  fn: FunctionNode,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
  visited = new Set<FunctionNode>(),
): boolean {
  if (visited.has(fn)) return false;
  visited.add(fn);
  const plan = components.get(fn);
  if (plan === undefined) return false;
  if (plan.dynamicSites.size > 0) return true;
  let dynamic = false;
  visitSites(plan.sites, (site) => {
    if (site.kind !== 'text') return true;
    if (site.rows?.row.kind === 'component' && leafReadsDynamic(site.rows.row.component, general, components, visited)) {
      dynamic = true;
      return false;
    }
    if (site.leaf !== undefined && leafReadsDynamic(site.leaf.component, general, components, visited)) {
      dynamic = true;
      return false;
    }
    if (is.JSXElement(site.expression) && isComponentCall(site.expression)) {
      const tag = site.expression.openingElement.name;
      if (!is.JSXIdentifier(tag)) {
        dynamic = true;
        return false;
      }
      const child = leafComponent(tag, general, components, new Set());
      if (child === null || leafReadsDynamic(child, general, components, visited)) {
        dynamic = true;
        return false;
      }
    }
    return true;
  });
  return dynamic;
}

/** Whether `fn` is exported from `module`, so `rowOnly` can never drop its component function. */
function isExportedDeclaration(module: Module, fn: FunctionNode): boolean {
  const parent = module.parentOf(fn);
  if (parent !== null && (is.ExportNamedDeclaration(parent) || is.ExportDefaultDeclaration(parent))) return true;
  if (!is.FunctionDeclaration(fn) || fn.id === null) return false;
  const binding = module.bindingOf(fn.id);
  return binding !== null && module.exports.some((entry) => entry.local === binding);
}

/**
 * A static unkeyed child call to a local leaf component (`<TableCell text={'#' + data.id} />`):
 * mounts directly through the leaf's compiled row factory instead of a ValueSlot and full entity.
 */
function staticLeafCall(
  site: Site,
  template: Template,
  ownerFn: Node,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
): LeafComponentCall | null {
  const ownerPlan = components.get(ownerFn);
  if (ownerPlan?.sourceSites?.has(site.expression) === true) return null;
  if (site.kind !== 'text' || site.primitive || site.spread === true || site.rows !== undefined
    || site.leaf !== undefined || site.parts !== undefined || site.routeRegion === true) {
    return null;
  }
  if (template.roots.includes(site.node)) return null;
  const element = site.expression;
  if (!is.JSXElement(element) || !isComponentCall(element) || !is.JSXIdentifier(element.openingElement.name)) {
    return null;
  }
  const flow = general.sourceFlow;
  if (flow !== undefined && (flow.elements.has(element) || flow.suspends.has(element) || flow.groups.includes(element))) {
    return null;
  }
  if (element.children.some((child) => !is.JSXText(child) || cleanJsxText(child.value) !== '')) return null;
  const props: { name: string; value: Expression }[] = [];
  const seenNames = new Set<string>();
  for (const attribute of element.openingElement.attributes) {
    if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return null;
    const name = attribute.name.name;
    if (name === 'key' || name === 'suspend' || name === 'children' || name === '__proto__' || seenNames.has(name)) {
      return null;
    }
    seenNames.add(name);
    props.push({ name, value: attributeValue(attribute.value) });
  }
  const localListeners = new Set<Node>();
  const fn = leafComponent(element.openingElement.name, general, components, localListeners);
  if (fn === null || fn === ownerFn || isExportedDeclaration(general.module.module, fn)) return null;
  const leafPlan = components.get(fn)!;
  if (leafPlan.mutations.some((mutation) => mutation.targets.length > 0 && mutation.method?.kind !== 'read')) return null;
  if (leafPlan.sites.some((entry) => entry.kind === 'property' && entry.name === 'leave')) return null;
  return {
    component: fn,
    localListeners,
    props,
    inSvg: siteParentInSvg(template, site.node),
    needsCollector: leafReadsDynamic(fn, general, components),
  };
}

/**
 * A general-position call to a local stateless leaf component (`<TreeLeaf key={child.id} data={child} />`
 * inside a conditional, branch loop, ternary, or array) that can compile to a lightweight bounded
 * RenderProgram instead of a full component entity.
 */
function leafProgramCall(
  element: Element,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
): LeafProgramCall | null {
  if (!isComponentCall(element) || !is.JSXIdentifier(element.openingElement.name)) return null;
  const flow = general.sourceFlow;
  if (flow !== undefined && (flow.elements.has(element) || flow.suspends.has(element) || flow.groups.includes(element))) {
    return null;
  }
  if (element.children.some((child) => !is.JSXText(child) || cleanJsxText(child.value) !== '')) return null;
  const attributes: { name: string; value: Expression }[] = [];
  const seenNames = new Set<string>();
  let keyIndex: number | null = null;
  for (const attribute of element.openingElement.attributes) {
    if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name)) return null;
    const name = attribute.name.name;
    if (name === 'suspend' || name === 'children' || name === '__proto__') return null;
    const value = attributeValue(attribute.value);
    if (flow !== undefined && (flow.guards.has(value) || flow.presented.has(value))) return null;
    if (needsPropertyName(value)) return null;
    if (name === 'key') {
      if (keyIndex !== null) return null;
      keyIndex = attributes.length;
    } else {
      if (seenNames.has(name)) return null;
      seenNames.add(name);
    }
    attributes.push({ name, value });
  }
  const localListeners = new Set<Node>();
  const fn = leafComponent(element.openingElement.name, general, components, localListeners);
  if (fn === null || isExportedDeclaration(general.module.module, fn)) return null;
  // Never lower a recursive call inside the leaf itself before its program exists.
  if (element.start >= fn.start && element.end <= fn.end) return null;
  const leafPlan = components.get(fn)!;
  if (leafPlan.mutations.some((mutation) => mutation.targets.length > 0 && mutation.method?.kind !== 'read')) return null;
  if (leafPlan.sites.some((entry) => entry.kind === 'property' && entry.name === 'leave')) return null;
  const param = fn.params[0];
  const propNames = attributes.filter((_, index) => index !== keyIndex).map((attr) => attr.name);
  if (param !== undefined && destructuredProps(param) === null) {
    if (!is.Identifier(param) || memberPropAccesses(general.module.module, param, propNames) === null) return null;
  }
  return { component: fn, localListeners, attributes, keyIndex };
}

function rowSites(
  sites: readonly Site[],
  template: Template,
  plan: (site: Site) => RowListPlan | null,
  planNested: (site: Site) => RowListPlan | null,
  planLeaf: (site: Site, template: Template) => LeafComponentCall | null,
  found: Set<Node>,
): readonly Site[] {
  let changed = false;
  const next = sites.map((site): Site => {
    if (site.kind === 'conditional') {
      const branches = site.branches.map((branch) => {
        if (branch.template === null) return branch;
        const nested = rowSites(branch.sites, branch.template, plan, planNested, planLeaf, found);
        return nested === branch.sites ? branch : { ...branch, sites: nested };
      });
      if (branches.every((branch, index) => branch === site.branches[index])) return site;
      changed = true;
      return { ...site, branches };
    }
    if (site.kind === 'text' && site.rows?.row.kind === 'element') {
      const value = site.rows.row.value;
      const nested = rowSites(value.sites, value.template, planNested, planNested, () => null, found);
      if (nested !== value.sites) {
        changed = true;
        return { ...site, rows: { ...site.rows, row: { kind: 'element', value: { ...value, sites: nested } } } };
      }
      return site;
    }
    const rows = plan(site);
    if (rows !== null && site.kind === 'text') {
      changed = true;
      found.add(rows.call);
      if (rows.row.kind === 'element') {
        const value = rows.row.value;
        const nested = rowSites(value.sites, value.template, planNested, planNested, () => null, found);
        if (nested !== value.sites) {
          return { ...site, listStrategy: 'rows', rows: { ...rows, row: { kind: 'element', value: { ...value, sites: nested } } } };
        }
      }
      return { ...site, listStrategy: 'rows', rows };
    }
    const leaf = planLeaf(site, template);
    if (leaf !== null && site.kind === 'text') {
      changed = true;
      return { ...site, leaf };
    }
    return site;
  });
  return changed ? next : sites;
}

/** The stored JSX of every element row in these sites, including nested element rows. */
function collectRows(sites: readonly Site[], shown: Set<Node>): void {
  for (const site of sites) {
    if (site.kind === 'conditional') {
      for (const branch of site.branches) collectRows(branch.sites, shown);
    } else if (site.kind === 'text' && site.rows?.row.kind === 'element') {
      shown.add(site.rows.row.value.node);
      collectRows(site.rows.row.value.sites, shown);
    }
  }
}

/** Whether a leaf component and all nested leaves/row-lists it renders are pure and tracked-only. */
function isPureLeafComponent(
  fn: FunctionNode,
  general: ModulePlan,
  components: ReadonlyMap<Node, ComponentPlan>,
  graph: SemanticGraph,
  visited = new Set<FunctionNode>(),
): boolean {
  if (visited.has(fn)) return true;
  visited.add(fn);
  const plan = components.get(fn);
  if (plan === undefined) return false;
  if (!isPureComponentBody(general, graph, fn)) return false;
  return visitSites(plan.sites, (site) => {
    if (site.kind !== 'text') return true;
    if (site.rows !== undefined) {
      return site.rows.row.kind === 'element'
        || isPureLeafComponent(site.rows.row.component, general, components, graph, visited);
    }
    if (site.leaf !== undefined) {
      return isPureLeafComponent(site.leaf.component, general, components, graph, visited);
    }
    // An unlowered JSX component call inside the leaf may have untracked side effects or state.
    if (is.JSXElement(site.expression) && isComponentCall(site.expression)) return false;
    return true;
  });
}

function markCalls(
  plans: readonly MutationPlan[],
  found: ReadonlySet<Node>,
  reusable: ReadonlySet<Node>,
): readonly MutationPlan[] {
  let changed = false;
  const next = plans.map((plan) => {
    if (plan.method === undefined || !found.has(plan.operation)) return plan;
    changed = true;
    return {
      ...plan,
      method: {
        ...plan.method,
        rowList: true,
        ...(reusable.has(plan.operation) ? { reusable: true } : {}),
      },
    };
  });
  return changed ? next : plans;
}

export const rowLists: Optimization = {
  name: 'row-lists',
  match(general: ModulePlan, graph: SemanticGraph): ModulePlan | null {
    const values = new Map(general.values.map((value) => [value.node as Node, value]));
    const calls = new Map<Node, MutationPlan>();
    for (const owner of [...general.components.values(), ...general.sharedOwners]) {
      for (const mutation of owner.mutations) calls.set(mutation.operation, mutation);
    }
    const found = new Set<Node>();
    const reusable = new Set<Node>();
    const replacedCallbacks = new Set<Node>();
    const replacedBodies = new Set<Node>();
    const routed = new Map<Node, BindingNode>();
    const leaves = new Set<FunctionNode>();
    const rowElements = new Set<Node>();
    let leafCallsFound = 0;
    // Only a component's own sites: the row is declared where its callback is
    // evaluated, in the component's scope. Rows inside stored JSX stay general.
    // Iterate until a fixed point so components whose own nested lists/leaves were
    // lowered on an earlier pass (e.g. `TableRow` containing `TableCell` rows) can
    // qualify as leaf rows for their outer callers (`Table`).
    const redefined = redefinedNames(general.module.module);
    const components = new Map(general.components);
    for (;;) {
      const roundFound = new Set<Node>();
      let roundChanged = false;
      for (const [fn, component] of components) {
        const inputs = new Map(component.siteInputs);
        const dynamicSites = new Set(component.dynamicSites);
        const syntheticCalls = new Map<Node, MutationPlan>();
        const routedTracked = new Set<Node>();
        let dynamicChanged = false;
        const planNested = (site: Site) => {
          const rows = rowList(site, general, graph, components, values, calls, syntheticCalls, redefined);
          if (rows === null) return null;
          replacedCallbacks.add(rows.callback);
          if (is.BlockStatement(rows.callback.body)) {
            replacedBodies.add(rows.callback.body);
          }
          if (rows.row.kind === 'component') {
            leaves.add(rows.row.component);
            rowElements.add(rowShape(rows.callback)!.body);
          }
          if (rows.row.kind === 'element' || isPureLeafComponent(rows.row.component, general, components, graph)) {
            reusable.add(rows.call);
          }
          return rows;
        };
        const plan = (site: Site) => {
          const rows = planNested(site);
          if (rows === null) return null;
          const planned = withRoutes(rows, site, general, component, inputs, routed, routedTracked);
          if (isQuietStaticRowList(planned, general, components, graph, component, routedTracked, redefined)) {
            if (dynamicSites.delete(site.expression)) dynamicChanged = true;
            // The receiver is proven immutable static data, so it can never trigger a re-render.
            const items = mappingCall(general.module.module, planned.call)?.items;
            const receiver = items === undefined ? null : unwrap(items);
            const arrBinding = receiver !== null && is.Identifier(receiver)
              ? general.module.module.referenceOf(receiver)?.binding
              : null;
            if (arrBinding != null) {
              const current = inputs.get(site.expression);
              if (current !== undefined && current.some((input) => input.binding === arrBinding)) {
                inputs.set(site.expression, current.filter((input) => input.binding !== arrBinding));
              }
            }
          }
          return planned;
        };
        const planLeaf = (site: Site, template: Template) => {
          const leaf = staticLeafCall(site, template, fn, general, components);
          if (leaf === null) return null;
          leafCallsFound++;
          leaves.add(leaf.component);
          rowElements.add(site.expression);
          if (leaf.needsCollector && !dynamicSites.has(site.expression)) {
            dynamicSites.add(site.expression);
            dynamicChanged = true;
          }
          return leaf;
        };
        const sites = rowSites(component.sites, component.template, plan, planNested, planLeaf, roundFound);
        if (sites !== component.sites) {
          roundChanged = true;
          const mutations = syntheticCalls.size === 0
            ? component.mutations
            : [...component.mutations, ...syntheticCalls.values()];
          for (const [callNode, mut] of syntheticCalls) calls.set(callNode, mut);
          const trackedReads = routedTracked.size === 0
            ? component.trackedReads
            : component.trackedReads.filter((read) => !routedTracked.has(read.node));
          components.set(fn, {
            ...component,
            sites,
            siteInputs: inputs,
            mutations,
            trackedReads,
            ...(dynamicChanged ? { dynamicSites } : {}),
          });
        }
      }
      if (!roundChanged) break;
      for (const call of roundFound) found.add(call);
      for (const [fn, component] of components) {
        const mutations = markCalls(component.mutations, roundFound, reusable);
        if (mutations !== component.mutations) {
          components.set(fn, { ...component, mutations });
          for (const mutation of mutations) calls.set(mutation.operation, mutation);
        }
      }
    }
    // Lower general-position calls to stateless local leaf components (e.g. `<TreeLeaf />` inside
    // conditionals or branch loops) to lightweight bounded RenderPrograms.
    const leafCalls = new Map<Node, LeafProgramCall>();
    for (const call of general.calls) {
      if (rowElements.has(call)) continue;
      if ([...replacedCallbacks].some((cb) => call.start >= cb.start && call.end <= cb.end)) continue;
      const lowered = leafProgramCall(call, general, components);
      if (lowered === null) continue;
      leafCalls.set(call, lowered);
      leaves.add(lowered.component);
      rowElements.add(call);
    }
    if (found.size === 0 && leafCallsFound === 0 && leafCalls.size === 0) return null;

    // The row list replaced these callbacks: nothing evaluates their JSX as a
    // stored value any more, so its render program must not be emitted.
    const shown = new Set<Node>();
    for (const component of components.values()) {
      collectRows(component.sites, shown);
    }
    const remaining = general.values.filter((value) => !shown.has(value.node));

    // Drop shared-owner plans belonging to replaced row callbacks: `observesDeclared` already
    // proved their `const` bindings are plain primitives, and keeping the dead owner would leave
    // dangling `_read_<name>()` calls inside the compiled row where no reader is emitted.
    const sharedOwners = general.sharedOwners
      .filter((owner) => !((owner.fn !== null && replacedCallbacks.has(owner.fn))
        || (owner.block !== null && replacedBodies.has(owner.block))))
      .map((owner) => {
        const mutations = markCalls(owner.mutations, found, reusable);
        return mutations === owner.mutations ? owner : { ...owner, mutations };
      });
    const module = general.module.module;
    const rowOnly = new Set([...leaves].filter((fn) => shownOnlyAsRows(module, fn, rowElements)));
    return {
      ...general,
      values: remaining,
      components,
      sharedOwners,
      ...(routed.size > 0 ? { routedComparisons: routed } : {}),
      ...(rowOnly.size > 0 ? { rowOnly } : {}),
      ...(leafCalls.size > 0 ? { leafCalls } : {}),
    };
  },
};
