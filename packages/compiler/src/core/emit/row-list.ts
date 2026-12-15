/**
 * The rows of a text site whose value is a `map` call
 * (`optimize/row-lists.ts`, `runtime/src/row-list.ts`): a key function and a
 * row factory, declared where the callback is evaluated so they read the same
 * bindings. The factory takes the callback's own parameter names; a row's
 * update assigns them, so handlers created with the row read the current item.
 *
 * A leaf component row is compiled once more at module level, beside the
 * component, as `function _Row_row(props, owner)`: its template and sites with
 * the props object as its parameter, which the row's update assigns. A leaf that
 * destructures its props gets those names as locals, and the update assigns each.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { ModulePlan, RowListPlan, Site, Template } from '../plan/model';
import type { Names } from './names';
import { copy } from './copy';
import { withoutUnusedLocals } from './locals';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { emitNodes, type ViewHole } from './template';
import { emitSites, renderOwner, type SitesContext } from './sites';
import { destructuredProps } from '../../features/components/plan';
import { emitMutations, seenEdits } from '../../features/handlers/mutations';

type BlockStatement = Extract<Statement, { type: 'BlockStatement' }>;

/**
 * `const list = createRowList(anchor, owner, key, create);`, declared before the site is evaluated.
 * A server view's site holds it in its hole instead (`viewRowList`, `runtime/src/view.ts`).
 */
export function emitRowList(plan: RowListPlan, anchor: string, context: SitesContext, hole: ViewHole | null = null): {
  readonly list: string;
  readonly declarations: readonly Statement[];
} {
  const { names, runtime } = context;
  const replacements = new Map(context.replacements);
  const untracked = new Map<Node, Node>();
  for (const route of plan.routes) {
    const binding = route.binding.binding;
    const local = context.versions.has(route.binding);
    const left = local ? expression(binding.name)
      : expression('$$peek()', { peek: names.of(binding.declarations[0]!, `_peek_${binding.name}`) });
    // The compiled row reads without tracking; the list refreshes these rows.
    const comparison = b.BinaryExpression({ operator: route.node.operator, left, right: route.node.right });
    untracked.set(route.node, comparison);
    replacements.set(route.node, comparison);
  }
  const rowContext = { ...context, replacements };
  const list = names.of(plan.call, '_rowList');
  const params = plan.callback.params.map((param) => (param as { name: string }).name);
  // The row's own `const` names: declared once per row, and worked out again after
  // each new item is taken, so its sites and handlers read the current values.
  const declare = plan.declarations.map(({ name, init }) => statement('let $$name = $$init;', {
    name, init: copy(init, replacements),
  }));
  const recompute = () => plan.declarations.map(({ name, init }) => statement('$$name = $$init;', {
    name, init: copy(init, replacements),
  }));
  const namespace = names.fresh('_rowNamespace');
  const inherited = context.namespace ?? expression('void 0');
  const declarations: Statement[] = [hole === null
    ? statement('const $$namespace = $$runtime.renderNamespace($$anchor.parentNode, $$inherited);', {
      namespace, runtime, anchor, inherited,
    })
    : statement('const $$namespace = $$view.n($$k, $$inherited);', {
      namespace, view: hole.view, k: numberLiteral(hole.k), inherited,
    })];
  if (plan.moved?.edited === true) declarations.push(statement('let $$seen = 0;', { seen: seenEdits(plan.call, names) }));

  let body: Statement[];
  if (plan.row.kind === 'element') {
    const value = plan.row.value;
    const sites = value.keyIndex === null ? value.sites : value.sites.filter((_, index) => index !== value.keyIndex);
    // A row has one destination namespace. Share its sites and entry across
    // HTML/SVG, as stored values and leaf component rows already do. Every row
    // shares one owner for its value slots, as component rows do.
    let owner: string | undefined;
    if (sites.some((site) => site.kind === 'text' && !site.primitive)) {
      owner = names.fresh('_rowOwner');
      declarations.push(statement('const $$owner = $$value;', { owner, value: renderOwner({ ...context, namespace }) }));
    }
    body = [...declare, ...emitRow(value.template, sites, { ...rowContext, namespace, owner }, (emitted, root) => {
      const next = params.map((param) => names.fresh(`_${param}`));
      return entry(root, next, [...assign(params, next), ...recompute(), ...emitted.update], emitted.dispose);
    })];
  } else {
    const rows = context.rowComponents;
    if (rows === undefined) throw new Error('auwla: a component row list needs the module\'s row components');
    const owner = names.fresh('_rowOwner');
    const value = renderOwner({ ...context, namespace });
    if (value.type === 'ObjectExpression') {
      // A row's handler edit of its props re-renders the list (`RowComponents`).
      value.properties.push(b.Property({
        key: b.Identifier({ name: 'invalidate' }), value: expression('() => $$list.invalidate()', { list }),
        kind: 'init', method: false, shorthand: false, computed: false,
      }) as (typeof value.properties)[number]);
    }
    declarations.push(statement('const $$owner = $$value;', { owner, value }));
    const props = () => b.ObjectExpression({
      properties: (plan.row as Extract<RowListPlan['row'], { kind: 'component' }>).props.map(({ name, value }) => b.Property({
        key: stringLiteral(name), value: copy(value, replacements), kind: 'init',
        method: false, shorthand: false, computed: false,
      }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]),
    });
    const row = names.fresh('_row');
    const next = params.map((param) => names.fresh(`_${param}`));
    const factory = rows.factory(plan.row, untracked);
    body = [
      ...declare,
      statement('const $$row = $$factory($$props, $$owner);', { row, owner, props: props(), factory: factory.name }),
      b.ReturnStatement({ argument: entry(`${row}.node`, next, [
        ...assign(params, next),
        ...recompute(),
        statement('$$row.update($$props);', { row, props: props() }),
      ], factory.disposes ? [statement('$$row.dispose();', { row })] : []) }),
    ];
  }
  const create = arrow(params, b.BlockStatement({ body }));
  const key = plan.key === null ? expression('null') : arrow(params, copy(plan.key, replacements));
  const keyPath: string[] = [];
  let member = plan.key;
  while (member !== null && is.MemberExpression(member) && is.Identifier(member.property)) {
    keyPath.unshift(member.property.name);
    member = member.object;
  }
  const path = plan.routes.length === 0 ? expression('void 0')
    : plan.moved !== undefined ? expression('null') : b.ArrayExpression({ elements: keyPath.map(stringLiteral) });
  declarations.push(hole === null
    ? statement('const $$list = $$runtime.createRowList($$anchor, $$owner, $$key, $$create, $$path);', {
      list, runtime, anchor, owner: renderOwner(context), key, create, path,
    })
    : statement('const $$list = $$runtime.viewRowList($$view, $$k, $$owner, $$key, $$create, $$path);', {
      list, runtime, view: hole.view, k: numberLiteral(hole.k), owner: renderOwner(context), key, create, path,
    }));
  for (const binding of new Set(plan.routes.map((route) => route.binding))) {
    const local = context.versions.get(binding);
    const declared = binding.binding.declarations[0]!;
    const peek = local === undefined
      ? expression(names.of(declared, `_peek_${binding.binding.name}`))
      : expression('() => $$binding', { binding: binding.binding.name });
    const version = local === undefined
      ? expression(names.of(declared, `_version_${binding.binding.name}`))
      : expression('() => $$version', { version: local });
    declarations.push(statement('$$list.route($$peek, $$version, $$key);', {
      list, peek, version, key: local === undefined ? expression(names.of(declared, '_sharedKey')) : expression('void 0'),
    }));
  }
  return { list, declarations };
}

/** A compiled leaf row. Its entry has a `dispose` only when there is something to dispose. */
interface RowFactory {
  readonly name: string;
  disposes: boolean;
}

/** Leaf component rows, each compiled once per module (`emitRowList`). */
export class RowComponents {
  readonly declarations: Statement[] = [];
  readonly #factories = new Map<Node, Map<string, RowFactory>>();

  constructor(
    private readonly plan: ModulePlan,
    private readonly names: Names,
    private readonly runtime: string,
    /** Module-wide rewrites only: the copy reads its props without the component's own tracking. */
    private readonly replacements: ReadonlyMap<Node, Node>,
  ) {}

  factory(
    row: Extract<RowListPlan['row'], { kind: 'component' }>,
    untracked: ReadonlyMap<Node, Node>,
  ): RowFactory {
    const { component: fn, localListeners, scalarText = new Set<Node>() } = row;
    const propNames = row.props.map(prop => prop.name);
    const routed = [...untracked].filter(([node]) => node.start >= fn.start && node.end <= fn.end);
    const scalars = [...scalarText].map((node) => node.start).join(',');
    const signature = `${routed.map(([node]) => node.start).join(',')}|${JSON.stringify(propNames)}|${scalars}`;
    let factories = this.#factories.get(fn);
    if (factories === undefined) this.#factories.set(fn, factories = new Map());
    const known = factories.get(signature);
    if (known !== undefined) return known;
    const component = this.plan.components.get(fn)!;
    const { names, runtime } = this;
    const name = names.fresh(`_${is.FunctionDeclaration(fn) && fn.id !== null ? fn.id.name : 'component'}_row`);
    // Registered before its sites are compiled, so a row that shows itself ends here.
    const factory: RowFactory = { name, disposes: false };
    factories.set(signature, factory);
    const param = fn.params[0];
    const props = param !== undefined && is.Identifier(param) ? param.name : names.fresh('_props');
    const fields = (param === undefined ? null : destructuredProps(param)) ?? [];
    const owner = names.fresh('_rowOwner');
    const document = names.fresh('_document');
    const id = names.fresh('_rowId');
    const batch = names.fresh('_rowWrites');
    const entity = names.fresh('_rowEntity');
    const namespace = names.fresh('_rowNamespace');
    // Its handlers' edits of its props stay observed, as in the component;
    // they notify the list, which shows its rows again (`optimize/row-lists.ts`).
    const invalidate = names.fresh('_invalidate');
    const replacements = new Map([...this.replacements, ...routed]);
    const handlers = emitMutations(component.mutations, new Map(), names, runtime, null, replacements, {
      notifiers: new Map(component.state.map((binding) => [binding, invalidate])),
    });
    const context: SitesContext = {
      names, runtime, batch, entity, id, document, namespace, localListeners,
      versions: new Map(), replacements: handlers.replacements, ref: () => '', rows: true,
    };
    const sites = withScalarText(component.sites, scalarText);
    const body = emitRow(component.template, sites, context, (emitted, root) => {
      const next = names.fresh('_nextProps');
      // The general receiver keeps the props object while its fields are the
      // same. Where the object is only read through members, its identity is
      // unobservable, so the row takes the new object without comparing. Both
      // objects come from this list's literal, so its fields are known here.
      // A destructuring leaf never holds the object, only what it read from it.
      const receive = param !== undefined && !is.Identifier(param)
        ? fields.map(({ key, local }) => statement('$$local = $$next[$$key];', { local: local.name, next, key: stringLiteral(key) }))
        : param !== undefined && !membersOnly(this.plan, param)
          ? keepSameProps(props, next, propNames)
          : [statement('$$props = $$next;', { props, next })];
      factory.disposes = emitted.dispose.length > 0;
      return entry(root, [next], [...receive, ...emitted.update], emitted.dispose);
    });
    const declaration = statement(`function ${name}($$props, $$owner) {}`, { props, owner });
    if (is.FunctionDeclaration(declaration)) {
      declaration.body!.body = withoutUnusedLocals([
        statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
        statement('const $$id = $$owner.id;', { id, owner }),
        statement('const $$batch = $$owner.batch;', { batch, owner }),
        statement('const $$entity = $$owner.entity;', { entity, owner }),
        statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
        ...(component.mutations.length === 0 ? [] : [statement('const $$invalidate = $$owner.invalidate;', { invalidate, owner })]),
        ...fields.map(({ key, local }) => statement('let $$local = $$props[$$key];', { local: local.name, props, key: stringLiteral(key) })),
        ...handlers.declarations,
        // The leaf proof permits only listener declarations here. Copy them
        // once beside the live prop bindings their bodies close over.
        ...component.setup.map(local => copy(local, handlers.replacements)),
        ...body,
      ], [document, id, batch, entity, namespace]);
    }
    this.declarations.push(declaration);
    return factory;
  }
}

/**
 * Text this list proved primitive writes directly. Text fusion ran after the proof, so
 * a fused site counts when every part it took was proven.
 */
function withScalarText(sites: readonly Site[], scalarText: ReadonlySet<Node>): readonly Site[] {
  return sites.map((site) => {
    if (site.kind !== 'text' || site.primitive) return site;
    const parts = site.parts === undefined ? [site.expression] : site.parts.filter((part) => typeof part !== 'string');
    return parts.every((part) => scalarText.has(part)) ? { ...site, primitive: true, guardDisposal: false } : site;
  });
}

/** `if (props.a !== next.a || props.b !== next.b) props = next;`. No field: nothing can differ. */
function keepSameProps(props: string, next: string, fields: readonly string[]): Statement[] {
  if (fields.length === 0) return [];

  const differs = fields
    .map((field) => expression('$$props[$$field] !== $$next[$$field]', { props, next, field: stringLiteral(field) }))
    .reduce((left, right) => b.LogicalExpression({ operator: '||', left, right }));
  return [b.IfStatement({
    test: differs,
    consequent: statement('$$props = $$next;', { props, next }),
    alternate: null,
  })];
}

/** Whether every use of the parameter reads a member, never calling one with it as `this`. */
function membersOnly(plan: ModulePlan, param: Extract<Node, { type: 'Identifier' }>): boolean {
  const module = plan.module.module;
  const binding = module.bindings.find((candidate) => candidate.declarations[0] === param);
  if (binding === undefined) return false;
  return binding.references.every((reference) => {
    if (reference.inTypePosition) return true;
    const parent = module.parentOf(reference.node);
    if (reference.isWrite || !is.MemberExpression(parent) || parent.object !== reference.node) return false;
    const grandparent = module.parentOf(parent);
    return !(is.CallExpression(grandparent) && grandparent.callee === parent);
  });
}

/** A row's nodes and sites, ending with the entry `finish` returns for its root. */
function emitRow(
  shape: Template,
  sites: readonly Site[],
  context: SitesContext,
  finish: (emitted: ReturnType<typeof emitSites>, root: string) => Expression,
): Statement[] {
  const { names, runtime } = context;
  const slots = emitNodes(shape, sites, {
    names, runtime, document: context.document, namespace: context.namespace,
  });
  const emitted = emitSites({ sites, siteInputs: new Map(), dynamicSites: new Set() },
    { ...context, ref: slots.ref, hole: slots.hole, rows: true, once: undefined });
  const body = [
    ...slots.statements,
    ...emitted.mount,
    b.ReturnStatement({ argument: finish(emitted, slots.root(shape.roots[0]!)) }),
  ];
  // A server view declares every site's node; a text written into its hole reads none.
  return names.server ? withoutUnusedLocals(body, slots.navigation) : body;
}

function assign(params: readonly string[], next: readonly string[]): Statement[] {
  return params.map((param, index) => statement('$$param = $$next;', { param, next: next[index]! }));
}

/** `{ node, update(...next) { … }, dispose() { … } }`, with no `dispose` when it would be empty. */
function entry(node: string, next: readonly string[], update: readonly Statement[], dispose: readonly Statement[]): Expression {
  const value = expression(dispose.length === 0 ? '({ node: $$node, update() {} })' : '({ node: $$node, update() {}, dispose() {} })', {
    node: expression(node),
  });
  if (value.type !== 'ObjectExpression') return value;
  for (const property of value.properties) {
    if (property.type !== 'Property' || property.key.type !== 'Identifier' || property.value.type !== 'FunctionExpression') {
      continue;
    }
    if (property.key.name === 'update') {
      property.value.params = next.map((name) => b.Identifier({ name }));
      property.value.body!.body = [...update];
    } else if (property.key.name === 'dispose') {
      property.value.body!.body = [...dispose];
    }
  }
  return value;
}

function arrow(params: readonly string[], body: Expression | BlockStatement): Expression {
  return b.ArrowFunctionExpression({
    id: null,
    params: params.map((name) => b.Identifier({ name })),
    body,
    async: false,
    generator: false,
    expression: body.type !== 'BlockStatement',
  });
}
