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
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { mappingCall } from '../../optimize/mapping-calls';
import type { LeafProgramCall, ModulePlan, MutationPlan, RowListPlan, Site, Template } from '../plan/model';
import { eventName, intrinsicTag } from '../plan/jsx';
import type { Module } from '../syntax';
import type { Names } from './names';
import { copy } from './copy';
import { readsAny, withoutUnusedLocals } from './locals';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { emitNodes, type ViewHole } from './template';
import { emitPrintedFill } from './printed-fill';
import { emitSites, renderOwner, type SitesContext } from './sites';
import { addProperty, buildPrintSpec, siteValue } from './render-value';
import { emitFlatProgram, emitTextProgram } from './text';
import { destructuredProps, memberPropAccesses } from '../../features/components/plan';
import { needsPropertyName } from '../../features/components/dom';
import { emitMutations, seenEdits } from '../../features/handlers/mutations';

type BlockStatement = Extract<Statement, { type: 'BlockStatement' }>;

/** A row's routed comparisons (`RowListPlan.routes`), each reading its binding without tracking it. */
export function untrackedRoutes(plan: RowListPlan, context: Pick<SitesContext, 'names' | 'versions'>): ReadonlyMap<Node, Node> {
  const untracked = new Map<Node, Node>();
  for (const route of plan.routes) {
    const binding = route.binding.binding;
    const local = context.versions.has(route.binding);
    const peek = local ? expression(binding.name)
      : expression('$$peek()', { peek: context.names.of(binding.declarations[0]!, `_peek_${binding.name}`) });
    // The compiled row reads without tracking; preserve original operand order.
    const onLeft = binding.references.some((reference) => reference.node === route.node.left);
    const comparison = b.BinaryExpression({
      operator: route.node.operator,
      left: onLeft ? peek : route.node.left,
      right: onLeft ? route.node.right : peek,
    });
    untracked.set(route.node, comparison);
  }
  return untracked;
}

/**
 * `const list = createRowList(anchor, owner, key, create);`, declared before the site is evaluated.
 * A server view's site holds it in its hole instead (`viewRowList`, `runtime/src/view.ts`).
 */
export function emitRowList(
  plan: RowListPlan,
  anchor: string,
  context: SitesContext,
  hole: ViewHole | null = null,
  ownerRef?: string,
  staticNamespace: 'inherit' | 'html' | 'svg' | null = null,
  mountOnly = false,
  deferInit = false,
): {
  readonly list: string;
  readonly declarations: readonly Statement[];
  readonly init: readonly Statement[];
} {
  const { names, runtime } = context;
  const untracked = untrackedRoutes(plan, context);
  const replacements = new Map([...context.replacements, ...untracked]);
  const rowContext = { ...context, replacements };
  const list = names.of(plan.call, '_rowList');
  const params = plan.entries !== undefined
    ? [plan.entries.item, plan.entries.index]
    : plan.callback.params.map((param) => (param as { name: string }).name);
  // The row's own `const` names: declared once per row, and worked out again after
  // each new item is taken, so its sites and handlers read the current values.
  const declare = plan.declarations.map(({ name, init }) => statement('let $$name = $$init;', {
    name, init: copy(init, replacements),
  }));
  const recompute = () => plan.declarations.map(({ name, init }) => statement('$$name = $$init;', {
    name, init: copy(init, replacements),
  }));
  const inherited = context.namespace ?? expression('void 0');
  const declarations: Statement[] = [];
  const init: Statement[] = [];
  const target = deferInit ? init : declarations;
  let namespace: string | Expression;
  let sameAsOwner = false;
  if (hole !== null) {
    const nsName = names.fresh('_rowNamespace');
    namespace = nsName;
    target.push(statement('const $$namespace = $$view.n($$k, $$inherited);', {
      namespace: nsName, view: hole.view, k: numberLiteral(hole.k), inherited,
    }));
  } else if (staticNamespace === 'inherit') {
    namespace = inherited;
    sameAsOwner = true;
  } else if (staticNamespace === 'html' || staticNamespace === 'svg') {
    namespace = stringLiteral(staticNamespace);
  } else {
    const nsName = names.fresh('_rowNamespace');
    namespace = nsName;
    target.push(statement('const $$namespace = $$runtime.renderNamespace($$anchor.parentNode, $$inherited);', {
      namespace: nsName, runtime, anchor, inherited,
    }));
  }
  if (plan.moved?.edited === true) declarations.push(statement('let $$seen = 0;', { seen: seenEdits(plan.call, names) }));
  if (deferInit) declarations.push(statement('let $$list;', { list }));

  let create: Expression;
  let needsWatch = false;
  let printedArgs: { readonly print: Expression; readonly stride: number; readonly capture: Expression } | null = null;
  if (plan.row.kind === 'element') {
    const value = plan.row.value;
    const sites = value.keyIndex === null ? value.sites : value.sites.filter((_, index) => index !== value.keyIndex);
    // A row has one destination namespace. Share its sites and entry across
    // HTML/SVG, as stored values and leaf component rows already do. Every row
    // shares one owner for its value slots, as component rows do.
    let owner: string | undefined;
    if (sites.some((site) => site.kind === 'text' && !site.primitive)) {
      if (sameAsOwner && ownerRef !== undefined) {
        owner = ownerRef;
      } else {
        owner = names.fresh('_rowOwner');
        target.push(statement('const $$owner = $$value;', { owner, value: renderOwner({ ...context, namespace }) }));
      }
    }
    const canUnifyRow = !names.server && !mountOnly && countPlainRowSites(sites) >= 4;
    const rowEmitted = emitRow(value.template, sites, { ...rowContext, namespace, owner }, (emitted, root, unifiedApply) => {
      if (mountOnly) return mountOnlyEntry(root, emitted.dispose);
      const next = params.map((param) => names.fresh(`_${param}`));
      const updateBody = unifiedApply !== undefined
        ? [...assign(params, next), ...recompute(), statement('$$apply();', { apply: unifiedApply })]
        : [...assign(params, next), ...recompute(), ...emitted.update];
      return entry(root, next, updateBody, emitted.dispose);
    }, canUnifyRow);
    const body = [...declare, ...rowEmitted.statements];
    create = arrow(params, b.BlockStatement({ body }));
    if (names.server && hole !== null && plan.declarations.length === 0 && plan.routes.length === 0 && rowEmitted.template !== undefined) {
      const printed = emitPrintedFill(value.template, sites, rowEmitted.hole, rowEmitted.cuts ?? null, names, runtime);
      const spec = printed !== null && printed.writer !== null ? buildPrintSpec(rowEmitted.template, printed) : null;
      if (spec !== null) {
        const printName = names.fresh('_rowPrint');
        declarations.push(statement('const $$print = $$spec;', { print: printName, spec }));
        const buf = names.fresh('_buf');
        const offset = names.fresh('_o');
        const captureBody = sites.map((site, index) => captureSlot(buf, offset, index, copy(siteValue(site), replacements)));
        printedArgs = {
          print: expression(printName),
          stride: sites.length,
          capture: arrow([buf, offset, ...params], b.BlockStatement({ body: captureBody })),
        };
      }
    }
  } else {
    const rows = context.rowComponents;
    if (rows === undefined) throw new Error('auwla: a component row list needs the module\'s row components');
    const rowPlan = plan.row;
    const factory = rows.factory(rowPlan, untracked);
    let owner: string;
    if (sameAsOwner && ownerRef !== undefined && !factory.invalidates) {
      owner = ownerRef;
    } else {
      owner = names.fresh('_rowOwner');
      const value = renderOwner({ ...context, namespace });
      if (factory.invalidates && value.type === 'ObjectExpression') {
        needsWatch = true;
        // A row's handler edit of its props re-renders the list (`RowComponents`).
        value.properties.push(b.Property({
          key: b.Identifier({ name: 'invalidate' }), value: expression('() => $$list.invalidate()', { list }),
          kind: 'init', method: false, shorthand: false, computed: false,
        }) as (typeof value.properties)[number]);
      }
      target.push(statement('const $$owner = $$value;', { owner, value }));
    }
    if (factory.positional) {
      const propValues = () => rowPlan.props.map(({ value }) => copy(value, replacements));
      const singleProp = rowPlan.props.length === 1 ? rowPlan.props[0]!.value : null;
      const directPassthrough = plan.declarations.length === 0
        && params.length === 1
        && singleProp !== null
        && is.Identifier(singleProp)
        && singleProp.name === params[0]
        && !replacements.has(singleProp);
      if (directPassthrough) {
        create = arrow(params, expression('$$factory($$owner, $$arg)', {
          factory: factory.name, owner, arg: params[0]!,
        }));
      } else {
        const row = names.fresh('_row');
        const next = params.map((param) => names.fresh(`_${param}`));
        const mountCall = b.CallExpression({
          callee: expression(factory.name),
          arguments: [expression(owner), ...propValues()],
          optional: false,
        });
        const updateCall = statement('$$row.update();', { row });
        if (is.ExpressionStatement(updateCall) && is.CallExpression(updateCall.expression)) {
          updateCall.expression.arguments = propValues();
        }
        const rowDispose = factory.disposes ? [statement('$$row.dispose();', { row })] : [];
        const body: Statement[] = [
          ...declare,
          statement('const $$row = $$call;', { row, call: mountCall }),
          b.ReturnStatement({ argument: mountOnly && !factory.invalidates
            ? mountOnlyEntry(`${row}.node`, rowDispose)
            : entry(`${row}.node`, next, [
              ...assign(params, next),
              ...recompute(),
              updateCall,
            ], rowDispose) }),
        ];
        create = arrow(params, b.BlockStatement({ body }));
      }
      if (names.server && hole !== null && plan.declarations.length === 0 && plan.routes.length === 0 && factory.printed !== undefined) {
        const { print: printName, capture: captureName, stride } = factory.printed;
        if (directPassthrough) {
          printedArgs = { print: expression(printName), stride, capture: expression(captureName) };
        } else {
          const buf = names.fresh('_buf');
          const offset = names.fresh('_o');
          const call = b.CallExpression({
            callee: expression(captureName),
            arguments: [expression(buf), expression(offset), ...propValues()],
            optional: false,
          });
          printedArgs = {
            print: expression(printName),
            stride,
            capture: arrow([buf, offset, ...params], call),
          };
        }
      }
    } else {
      const props = () => b.ObjectExpression({
        properties: rowPlan.props.map(({ name, value }) => b.Property({
          key: stringLiteral(name), value: copy(value, replacements), kind: 'init',
          method: false, shorthand: false, computed: false,
        }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]),
      });
      const row = names.fresh('_row');
      const next = params.map((param) => names.fresh(`_${param}`));
      const rowDispose = factory.disposes ? [statement('$$row.dispose();', { row })] : [];
      const body: Statement[] = [
        ...declare,
        statement('const $$row = $$factory($$props, $$owner);', { row, owner, props: props(), factory: factory.name }),
        b.ReturnStatement({ argument: mountOnly && !factory.invalidates
          ? mountOnlyEntry(`${row}.node`, rowDispose)
          : entry(`${row}.node`, next, [
            ...assign(params, next),
            ...recompute(),
            statement('$$row.update($$props);', { row, props: props() }),
          ], rowDispose) }),
      ];
      create = arrow(params, b.BlockStatement({ body }));
    }
  }
  const key = plan.key === null ? expression('null') : arrow(params, copy(plan.key, replacements));
  const keyPath: string[] = [];
  let member = plan.key;
  while (member !== null && is.MemberExpression(member) && is.Identifier(member.property)) {
    keyPath.unshift(member.property.name);
    member = member.object;
  }
  const path = plan.routes.length === 0 ? expression('void 0')
    : plan.moved !== undefined ? expression('null') : b.ArrayExpression({ elements: keyPath.map(stringLiteral) });
  const listOwner = ownerRef === undefined ? renderOwner(context) : expression(ownerRef);
  target.push(hole === null
    ? statement(deferInit
      ? '$$list = $$runtime.createRowList($$anchor, $$owner, $$key, $$create, $$path);'
      : 'const $$list = $$runtime.createRowList($$anchor, $$owner, $$key, $$create, $$path);', {
      list, runtime, anchor, owner: listOwner, key, create, path,
    })
    : printedArgs === null
      ? statement('const $$list = $$runtime.viewRowList($$view, $$k, $$owner, $$key, $$create, $$path);', {
        list, runtime, view: hole.view, k: numberLiteral(hole.k), owner: listOwner, key, create, path,
      })
      : statement('const $$list = $$runtime.viewRowList($$view, $$k, $$owner, $$key, $$create, $$path, $$print, $$stride, $$capture);', {
        list, runtime, view: hole.view, k: numberLiteral(hole.k), owner: listOwner, key, create, path,
        print: printedArgs.print, stride: numberLiteral(printedArgs.stride), capture: printedArgs.capture,
      }));
  if (needsWatch) target.push(statement('$$list.watch();', { list }));
  for (const binding of new Set(plan.routes.map((route) => route.binding))) {
    const local = context.versions.get(binding);
    const declared = binding.binding.declarations[0]!;
    const peek = local === undefined
      ? expression(names.of(declared, `_peek_${binding.binding.name}`))
      : expression('() => $$binding', { binding: binding.binding.name });
    const version = local === undefined
      ? expression(names.of(declared, `_version_${binding.binding.name}`))
      : expression('() => $$version', { version: local });
    target.push(statement('$$list.route($$peek, $$version, $$key);', {
      list, peek, version, key: local === undefined ? expression(names.of(declared, '_sharedKey')) : expression('void 0'),
    }));
  }
  return { list, declarations, init };
}

/**
 * Whether evaluating `node` reads a binding these parameters declare. An element's event handler does not
 * count: it reads the binding when the event comes, and finds its value of then. The same function given to
 * a component counts, since the component can call it as it renders.
 */
function readsParams(module: Module, node: Node, params: readonly Node[]): boolean {
  const handles = (attribute: Node): boolean => {
    if (!is.JSXAttribute(attribute) || !is.JSXIdentifier(attribute.name) || eventName(attribute.name.name) === null) return false;
    const opening = module.parentOf(attribute);
    const element = opening === null ? null : module.parentOf(opening);
    return element !== null && is.JSXElement(element) && intrinsicTag(element) !== null
      && is.JSXExpressionContainer(attribute.value) && is.Function(attribute.value.expression);
  };
  let reads = false;
  walk(node, {
    enter: (inside, ctx) => {
      if (handles(inside)) {
        ctx.skip();
        return;
      }
      if (!is.Identifier(inside) && !is.JSXIdentifier(inside)) return;
      const declared = module.referenceOf(inside)?.binding?.declarations ?? [];
      if (declared.some((name) => params.some((param) => name.start >= param.start && name.end <= param.end))) {
        reads = true;
        ctx.stop();
      }
    },
  });
  return reads;
}

/** A compiled leaf row. Its entry has a `dispose` only when there is something to dispose. */
interface RowFactory {
  readonly name: string;
  /** In a server program, the row's text program (`text.ts`): its values are the props, or their object. */
  readonly text: string;
  /** The same for a row that needs no view of its own (`emitFlatProgram`), or `null`. */
  flat: string;
  readonly positional: boolean;
  readonly invalidates: boolean;
  disposes: boolean;
  printed?: { readonly print: string; readonly capture: string; readonly stride: number };
}

/** Leaf component rows and lightweight leaf programs, each compiled once per module. */
export class RowComponents {
  readonly declarations: Statement[] = [];
  readonly #factories = new Map<Node, Map<string, RowFactory>>();
  readonly #programs = new Map<Node, Map<string, { readonly name: string; readonly call: LeafProgramCall; emitted: boolean }>>();

  constructor(
    private readonly plan: ModulePlan,
    private readonly names: Names,
    private readonly runtime: string,
    /** Module-wide rewrites only: the copy reads its props without the component's own tracking. */
    private readonly replacements: ReadonlyMap<Node, Node>,
  ) {}

  get evaluation(): ModulePlan['evaluation'] {
    return this.plan.evaluation;
  }

  sitesOf(fn: Node): readonly Site[] {
    return this.plan.components.get(fn)!.sites;
  }

  /** Whether rendering a leaf component, or one it shows, does more than give its markup. */
  acts(fn: Node, asked = new Set<Node>()): boolean {
    if (asked.has(fn)) return false;
    asked.add(fn);
    if (this.evaluation.acts((fn as Extract<Node, { type: 'FunctionDeclaration' }>).body!)) return true;
    return this.plan.components.get(fn)!.sites.some((site) => site.kind === 'text' && site.leaf !== undefined
      && this.acts(site.leaf.component, asked));
  }

  /**
   * A component's mutations as its copy emits them. A list skips a row whose item and tracked reads are
   * as they were (`reuseRow`). The copy reads its props without tracking, so there no row can tell that a
   * prop has changed: a list whose rows read one evaluates every row, as the authored `map` does.
   */
  #mutationsOf(fn: Node): readonly MutationPlan[] {
    const { mutations } = this.plan.components.get(fn)!;
    if (!mutations.some((mutation) => mutation.method?.reusable === true)) return mutations;
    const { module } = this.plan.module;
    const params = (fn as Extract<Node, { type: 'FunctionDeclaration' }>).params;
    return mutations.map((mutation) => {
      if (mutation.method?.reusable !== true || !is.CallExpression(mutation.operation)) return mutation;
      const callback = mappingCall(module, mutation.operation)?.callback;
      if (callback !== undefined && is.Function(callback) && !readsParams(module, callback, params)) return mutation;
      return { ...mutation, method: { ...mutation.method, reusable: false } };
    });
  }

  /** Reserve a module-level RenderProgram name for a stateless leaf component call. */
  reserveProgram(call: LeafProgramCall): string {
    const { component: fn, attributes, keyIndex } = call;
    const signature = JSON.stringify(attributes.map((attr, index) => index === keyIndex ? '#key' : attr.name));
    let bySig = this.#programs.get(fn);
    if (bySig === undefined) this.#programs.set(fn, bySig = new Map());
    const known = bySig.get(signature);
    if (known !== undefined) return known.name;
    const base = is.FunctionDeclaration(fn) && fn.id !== null ? fn.id.name : 'component';
    const name = this.names.fresh(`_${base}_program`);
    bySig.set(signature, { name, call, emitted: false });
    return name;
  }

  /** Emit all reserved leaf RenderProgram declarations after call replacements are installed. */
  emitPrograms(): void {
    for (const [fn, bySig] of this.#programs) {
      for (const entry of bySig.values()) {
        if (entry.emitted) continue;
        entry.emitted = true;
        this.#emitLeafProgram(fn, entry.name, entry.call);
      }
    }
  }

  #emitLeafProgram(fn: Node, programName: string, call: LeafProgramCall): void {
    const { names, runtime } = this;
    const component = this.plan.components.get(fn)!;
    const param = (fn as Extract<Node, { type: 'FunctionDeclaration' }>).params[0];
    const propSlots = call.attributes
      .map((attr, index) => ({ name: attr.name, index }))
      .filter((slot) => slot.index !== call.keyIndex);
    const propNames = propSlots.map((slot) => slot.name);
    const fields = (param === undefined ? null : destructuredProps(param)) ?? [];
    const memberAccesses = param !== undefined && is.Identifier(param)
      ? memberPropAccesses(this.plan.module.module, param, propNames)
      : null;

    const values = names.fresh('_values');
    const nextValues = names.fresh('_nextValues');
    const owner = names.fresh('_owner');
    const document = names.fresh('_document');
    const id = names.fresh('_leafId');
    const batch = names.fresh('_leafWrites');
    const entity = names.fresh('_leafEntity');
    const namespace = names.fresh('_leafNamespace');
    const rerun = names.fresh('_rerun');

    const replacements = new Map(this.replacements);
    const propDeclarations: Statement[] = [];
    const receive: Statement[] = [];

    if (memberAccesses !== null) {
      for (const { name: propName, index } of propSlots) {
        const accesses = memberAccesses.get(propName);
        if (accesses !== undefined && accesses.length > 0) {
          const local = names.fresh(`_prop_${propName}`);
          propDeclarations.push(statement('let $$local = $$values[$$index];', {
            local, values, index: numberLiteral(index),
          }));
          receive.push(statement('$$local = $$next[$$index];', {
            local, next: nextValues, index: numberLiteral(index),
          }));
          for (const access of accesses) {
            replacements.set(access, b.Identifier({ name: local }));
          }
        }
      }
      for (const [propName, accesses] of memberAccesses) {
        if (propNames.includes(propName)) continue;
        for (const access of accesses) {
          replacements.set(access, expression('void 0'));
        }
      }
    } else if (fields.length > 0) {
      for (const { name: propName, index } of propSlots) {
        for (const field of fields) {
          if (field.key !== propName) continue;
          propDeclarations.push(statement('let $$local = $$values[$$index];', {
            local: field.local.name, values, index: numberLiteral(index),
          }));
          receive.push(statement('$$local = $$next[$$index];', {
            local: field.local.name, next: nextValues, index: numberLiteral(index),
          }));
        }
      }
      for (const field of fields) {
        if (!propNames.includes(field.key)) {
          propDeclarations.push(statement('let $$local;', { local: field.local.name }));
        }
      }
    }

    const handlers = emitMutations(this.#mutationsOf(fn), new Map(), names, runtime, null, replacements);
    const needsLeafComp = !names.server
      && (component.dynamicSites.size > 0
        || component.sites.some((site) => site.kind === 'text' && site.leaf?.needsCollector === true));
    const slots = emitNodes(component.template, component.sites, {
      names, runtime, document, namespace,
    });
    const emitted = emitSites(
      {
        sites: component.sites,
        siteInputs: new Map(),
        dynamicSites: names.server ? new Set() : component.dynamicSites,
      },
      {
        names, runtime, batch, entity, id, document, namespace,
        localListeners: call.localListeners, owner, rowComponents: this,
        versions: new Map(), replacements: handlers.replacements,
        ref: slots.ref, hole: slots.hole, rows: true, once: undefined,
        ...(needsLeafComp ? { leafRerun: rerun } : {}),
      },
    );

    const root = slots.root(component.template.roots[0]!);
    let rerunDecl: Statement[] = [];
    let updateBody: Statement[];
    if (needsLeafComp) {
      const fnDecl = statement(`function ${rerun}() {}`, {});
      if (is.FunctionDeclaration(fnDecl)) fnDecl.body!.body = [...emitted.update];
      rerunDecl = [fnDecl];
      updateBody = [...receive, statement('$$rerun();', { rerun })];
    } else {
      updateBody = [...receive, ...emitted.update];
    }

    const renderEntry = leafRenderEntry(root, nextValues, updateBody, emitted.dispose);
    const mountBody = withoutUnusedLocals([
      statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
      statement('const $$id = $$owner.id;', { id, owner }),
      statement('const $$batch = $$owner.batch;', { batch, owner }),
      statement('const $$entity = $$owner.entity;', { entity, owner }),
      statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
      ...propDeclarations,
      ...handlers.declarations,
      ...component.setup.map((local) => copy(local, handlers.replacements)),
      ...slots.statements,
      ...emitted.mount,
      ...rerunDecl,
      b.ReturnStatement({ argument: renderEntry }),
    ], [document, id, batch, entity, namespace, ...(names.server ? slots.navigation : [])]);

    const decl = statement('const $$program = { mount($$values, $$owner) {} };', {
      program: programName, values, owner,
    });
    if (decl.type === 'VariableDeclaration') {
      const init = decl.declarations[0]?.init;
      if (init?.type === 'ObjectExpression') {
        const prop = init.properties[0];
        if (prop?.type === 'Property' && prop.value.type === 'FunctionExpression') {
          prop.value.body!.body = mountBody;
        }
      }
    }
    if (names.server) {
      addProperty(decl, 'text', emitTextProgram(component.template, { sites: component.sites }, {
        names, runtime, replacements: handlers.replacements, versions: new Map(), rowComponents: this, evaluation: this.evaluation,
      }, {
        row: true,
        values: nextValues,
        before: [
          // Each prop's variable, which `receive` gives its value.
          ...propDeclarations.flatMap((entry) => declaredNames([entry]).map((local) => statement('let $$local;', { local }))),
          ...handlers.declarations.map((entry) => copy(entry)),
          ...component.setup.map((local) => copy(local, handlers.replacements)),
        ],
        receive: receive.map((entry) => copy(entry)),
        unused: declaredNames(component.setup),
      }));
      const flat = emitFlatProgram(component.template, { sites: component.sites }, {
        names, runtime, replacements: handlers.replacements, versions: new Map(), rowComponents: this, evaluation: this.evaluation,
      }, (given, offset) => [
        ...propDeclarations.flatMap((entry) => declaredNames([entry]).map((local) => statement('let $$local;', { local }))),
        // `receive` reads a whole capture: a value shown alone starts at 0.
        statement('const $$next = $$offset === 0 ? $$given : $$given.slice($$offset);', { next: nextValues, given, offset }),
        ...receive.map((entry) => copy(entry)),
      ]);
      if (flat !== null && !readsAny(flat, declaredNames([...component.setup, ...handlers.declarations]))) addProperty(decl, 'flat', flat);
    }
    this.declarations.push(decl);
  }

  factory(
    row: Extract<RowListPlan['row'], { kind: 'component' }>,
    untracked: ReadonlyMap<Node, Node>,
  ): RowFactory {
    const { component: fn, localListeners, scalarText = new Set<Node>() } = row;
    const component = this.plan.components.get(fn)!;
    const param = fn.params[0];
    const propNames = row.props.map((prop) => prop.name);
    const distinctProps = new Set(propNames).size === propNames.length && !propNames.includes('__proto__');
    const canPositional = param !== undefined && distinctProps
      && !row.props.some((prop) => needsPropertyName(prop.value));
    // Unchained opaque/compiled call mutations (`complete(props.task)`) emit `() => props`
    // in `emitMutations`, so they need the `props` object binding in scope. Direct member
    // stores (`props.item.label += '!'`) and known/chained calls operate on `_prop_<key>`
    // directly and stay positional.
    const propNeedsObject = param !== undefined && is.Identifier(param)
      && component.mutations.some((m) => m.kind === 'call' && m.method === undefined && m.chained !== true
        && m.targets.some((t) => t.binding.binding.declarations[0] === param));
    const memberAccesses = canPositional && is.Identifier(param) && !propNeedsObject
      ? memberPropAccesses(this.plan.module.module, param, propNames)
      : null;
    const positional = canPositional && (!is.Identifier(param) || memberAccesses !== null);
    const invalidates = component.mutations.some(
      (mutation) => mutation.targets.length > 0 && mutation.method?.kind !== 'read',
    );
    const routed = [...untracked].filter(([node]) => node.start >= fn.start && node.end <= fn.end);
    const scalars = [...scalarText].map((node) => node.start).join(',');
    const signature = `${routed.map(([node]) => node.start).join(',')}|${positional ? 'p' : 'o'}|${JSON.stringify(propNames)}|${scalars}`;
    let factories = this.#factories.get(fn);
    if (factories === undefined) this.#factories.set(fn, factories = new Map());
    const known = factories.get(signature);
    if (known !== undefined) return known;
    const { names, runtime } = this;
    const name = names.fresh(`_${is.FunctionDeclaration(fn) && fn.id !== null ? fn.id.name : 'component'}_row`);
    // Registered before its sites are compiled, so a row that shows itself ends here.
    // A component with conditionals or nested row lists always requires disposal; pre-seeding
    // `disposes` ensures recursive non-passthrough callers emit `dispose()` before `emitRow` finishes.
    const mayDispose = component.sites.some((site) => site.kind === 'conditional' || (site.kind === 'text' && site.rows !== undefined));
    const factory: RowFactory = { name, text: names.server ? names.fresh(`${name}Text`) : '', flat: 'null', positional, invalidates, disposes: mayDispose };
    factories.set(signature, factory);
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
    const positionalParams: string[] = [];
    const nextParams: string[] = [];
    const propDeclarations: Statement[] = [];
    const receive: Statement[] = [];
    if (positional) {
      if (memberAccesses !== null) {
        for (const propName of propNames) {
          const accesses = memberAccesses.get(propName);
          if (accesses !== undefined && accesses.length > 0) {
            const local = names.fresh(`_prop_${propName}`);
            const next = names.fresh(`_next_${propName}`);
            positionalParams.push(local);
            nextParams.push(next);
            receive.push(statement('$$local = $$next;', { local, next }));
            for (const access of accesses) {
              replacements.set(access, b.Identifier({ name: local }));
            }
          } else {
            positionalParams.push(names.fresh('_unused'));
            nextParams.push(names.fresh('_unused'));
          }
        }
        // Unpassed non-prototype properties (e.g. `props.optional`) are always `undefined`.
        for (const [propName, accesses] of memberAccesses) {
          if (propNames.includes(propName)) continue;
          for (const access of accesses) {
            replacements.set(access, expression('void 0'));
          }
        }
      } else {
        for (const propName of propNames) {
          const matching = fields.filter((field) => field.key === propName);
          if (matching.length === 1) {
            const local = matching[0]!.local.name;
            const next = names.fresh(`_next_${local}`);
            positionalParams.push(local);
            nextParams.push(next);
            receive.push(statement('$$local = $$next;', { local, next }));
          } else if (matching.length > 1) {
            const incoming = names.fresh('_prop');
            const next = names.fresh('_nextProp');
            positionalParams.push(incoming);
            nextParams.push(next);
            for (const field of matching) {
              propDeclarations.push(statement('let $$local = $$incoming;', { local: field.local.name, incoming }));
              receive.push(statement('$$local = $$next;', { local: field.local.name, next }));
            }
          } else {
            positionalParams.push(names.fresh('_unused'));
            nextParams.push(names.fresh('_unused'));
          }
        }
        for (const field of fields) {
          if (!propNames.includes(field.key)) {
            propDeclarations.push(statement('let $$local;', { local: field.local.name }));
          }
        }
      }
    }
    const handlers = emitMutations(this.#mutationsOf(fn), new Map(), names, runtime, null, replacements, {
      notifiers: new Map(component.state.map((binding) => [binding, invalidate])),
    });
    const context: SitesContext = {
      names, runtime, batch, entity, id, document, namespace, localListeners, owner,
      rowComponents: this,
      versions: new Map(), replacements: handlers.replacements, ref: () => '', rows: true,
    };
    const sites = withScalarText(component.sites, scalarText);

    let declaration: Statement;
    if (positional) {
      const rowEmitted = emitRow(component.template, sites, context, (emitted, root) => {
        factory.disposes = emitted.dispose.length > 0;
        return entry(root, nextParams, [...receive, ...emitted.update], emitted.dispose);
      });
      if (names.server && component.setup.length === 0 && component.mutations.length === 0 && rowEmitted.template !== undefined) {
        const printed = emitPrintedFill(component.template, sites, rowEmitted.hole, rowEmitted.cuts ?? null, names, runtime);
        const spec = printed !== null && printed.writer !== null ? buildPrintSpec(rowEmitted.template, printed) : null;
        if (spec !== null) {
          const printName = names.fresh(`${name}_print`);
          const captureName = names.fresh(`${name}_capture`);
          const buf = names.fresh('_buf');
          const offset = names.fresh('_o');
          this.declarations.push(statement('const $$print = $$spec;', { print: printName, spec }));
          const captureDecl = statement(`function ${captureName}() {}`, {});
          if (is.FunctionDeclaration(captureDecl)) {
            captureDecl.params = [
              b.Identifier({ name: buf }),
              b.Identifier({ name: offset }),
              ...positionalParams.map((paramName) => b.Identifier({ name: paramName })),
            ];
            captureDecl.body!.body = [
              ...propDeclarations,
              ...sites.map((site, index) => captureSlot(buf, offset, index, copy(siteValue(site), handlers.replacements))),
            ];
          }
          this.declarations.push(captureDecl);
          factory.printed = { print: printName, capture: captureName, stride: sites.length };
        }
      }
      declaration = statement(`function ${name}($$owner) {}`, { owner });
      if (is.FunctionDeclaration(declaration)) {
        declaration.params = [
          b.Identifier({ name: owner }),
          ...positionalParams.map((paramName) => b.Identifier({ name: paramName })),
        ];
        declaration.body!.body = withoutUnusedLocals([
          statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
          statement('const $$id = $$owner.id;', { id, owner }),
          statement('const $$batch = $$owner.batch;', { batch, owner }),
          statement('const $$entity = $$owner.entity;', { entity, owner }),
          statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
          ...(invalidates ? [statement('const $$invalidate = $$owner.invalidate;', { invalidate, owner })] : []),
          ...propDeclarations,
          ...handlers.declarations,
          // The leaf proof permits only listener declarations here. Copy them
          // once beside the live prop bindings their bodies close over.
          ...component.setup.map((local) => copy(local, handlers.replacements)),
          ...rowEmitted.statements,
        ], [document, id, batch, entity, namespace]);
      }
    } else {
      const rowEmitted = emitRow(component.template, sites, context, (emitted, root) => {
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
      declaration = statement(`function ${name}($$props, $$owner) {}`, { props, owner });
      if (is.FunctionDeclaration(declaration)) {
        declaration.body!.body = withoutUnusedLocals([
          statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
          statement('const $$id = $$owner.id;', { id, owner }),
          statement('const $$batch = $$owner.batch;', { batch, owner }),
          statement('const $$entity = $$owner.entity;', { entity, owner }),
          statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
          ...(invalidates ? [statement('const $$invalidate = $$owner.invalidate;', { invalidate, owner })] : []),
          ...fields.map(({ key, local }) => statement('let $$local = $$props[$$key];', { local: local.name, props, key: stringLiteral(key) })),
          ...handlers.declarations,
          // The leaf proof permits only listener declarations here. Copy them
          // once beside the live prop bindings their bodies close over.
          ...component.setup.map((local) => copy(local, handlers.replacements)),
          ...rowEmitted.statements,
        ], [document, id, batch, entity, namespace]);
      }
    }
    this.declarations.push(declaration);
    if (names.server) {
      const values = names.fresh('_values');
      const program = emitTextProgram(component.template, { sites }, {
        names, runtime, replacements: handlers.replacements, versions: new Map(), rowComponents: this, evaluation: this.evaluation,
      }, {
        row: true,
        values,
        before: [
          ...(invalidates ? [statement('const $$invalidate = () => {};', { invalidate })] : []),
          ...(positional
            ? [...positionalParams.map((local) => statement('let $$local;', { local })), ...propDeclarations.map((entry) => copy(entry))]
            : [statement('let $$props;', { props }), ...fields.map(({ local }) => statement('let $$local;', { local: local.name }))]),
          ...handlers.declarations.map((entry) => copy(entry)),
          ...component.setup.map((local) => copy(local, handlers.replacements)),
        ],
        receive: positional
          ? [
            ...nextParams.map((next, index) => statement('const $$next = $$values[$$index];', { next, values, index: numberLiteral(index) })),
            ...receive.map((entry) => copy(entry)),
          ]
          : [
            statement('$$props = $$values[0];', { props, values }),
            ...fields.map(({ key, local }) => statement('$$local = $$props[$$key];', { local: local.name, props, key: stringLiteral(key) })),
          ],
        unused: declaredNames(component.setup),
      });
      this.declarations.push(statement('const $$name = $$program;', { name: factory.text, program }));
      const flat = !positional ? null : emitFlatProgram(component.template, { sites }, {
        names, runtime, replacements: handlers.replacements, versions: new Map(), rowComponents: this, evaluation: this.evaluation,
      }, (given, offset) => [
        ...positionalParams.map((local, index) => statement('let $$local = $$given[$$offset + $$index];', {
          local, given, offset, index: numberLiteral(index),
        })),
        ...propDeclarations.map((entry) => copy(entry)),
      ]);
      if (flat !== null && !readsAny(flat, declaredNames([...component.setup, ...handlers.declarations]))) {
        factory.flat = names.fresh(`${name}Flat`);
        this.declarations.push(statement('const $$name = $$flat;', { name: factory.flat, flat }));
      }
    }
    return factory;
  }
}

/** The names a leaf's setup declares, its listeners: a page written as text attaches none of them. */
function declaredNames(setup: readonly Statement[]): string[] {
  return setup.flatMap((entry) => is.FunctionDeclaration(entry) && entry.id !== null ? [entry.id.name] : is.VariableDeclaration(entry)
    ? entry.declarations.flatMap(({ id }) => is.Identifier(id) ? [id.name] : []) : []);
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
    return !isCallReceiver(parent, grandparent);
  });
}

function isCallReceiver(member: Node, parent: Node | null): boolean {
  if (parent === null) return false;
  if (is.CallExpression(parent) && parent.callee === member) return true;
  if (is.TaggedTemplateExpression(parent) && parent.tag === member) return true;
  return false;
}

/** `{ nodes: [root], update(nextValues) { ... }, dispose() { ... } }` for a leaf RenderProgram. */
function leafRenderEntry(
  root: string,
  nextValues: string,
  update: readonly Statement[],
  dispose: readonly Statement[],
): Expression {
  const value = expression('({ nodes: [$$root], update($$next) {}, dispose() {} })', {
    root: expression(root),
    next: nextValues,
  });
  if (value.type !== 'ObjectExpression') return value;
  for (const property of value.properties) {
    if (property.type !== 'Property' || property.key.type !== 'Identifier' || property.value.type !== 'FunctionExpression') {
      continue;
    }
    if (property.key.name === 'update') {
      property.value.body!.body = [...update];
    } else if (property.key.name === 'dispose') {
      property.value.body!.body = [...dispose];
    }
  }
  return value;
}

function captureSlot(buf: string, offset: string, index: number, value: Expression): Statement {
  const slot = index === 0
    ? expression('$$buf[$$offset]', { buf, offset })
    : expression('$$buf[$$offset + $$index]', { buf, offset, index: numberLiteral(index) });
  return b.ExpressionStatement({
    expression: b.AssignmentExpression({
      operator: '=',
      left: slot as never,
      right: value as never,
    }),
  }) as Statement;
}

/** Count plain updating sites in a row; returns -1 if any site needs separate mount logic. */
function countPlainRowSites(sites: readonly Site[]): number {
  let count = 0;
  for (const site of sites) {
    if (site.kind === 'key') continue;
    if (site.kind === 'ref' || site.kind === 'conditional') return -1;
    if (site.kind === 'text') {
      if (site.parts !== undefined || site.rows !== undefined || site.leaf !== undefined || site.routeRegion === true) {
        return -1;
      }
    }
    if (site.kind === 'event') continue;
    count++;
  }
  return count;
}

/** A row's nodes and sites, ending with the entry `finish` returns for its root. */
function emitRow(
  shape: Template,
  sites: readonly Site[],
  context: SitesContext,
  finish: (emitted: ReturnType<typeof emitSites>, root: string, unifiedApply?: string) => Expression,
  unify = false,
) {
  const { names, runtime } = context;
  const slots = emitNodes(shape, sites, {
    names, runtime, document: context.document, namespace: context.namespace,
  });
  const unifiedInit = unify ? names.fresh('_init') : undefined;
  const emitted = emitSites({ template: shape, sites, siteInputs: new Map(), dynamicSites: new Set() },
    {
      ...context, ref: slots.ref, hole: slots.hole, rows: true, once: undefined,
      source: undefined, sourceValues: context.source !== undefined || context.sourceValues === true,
      bitmask: undefined, unifiedMask: undefined, unifiedBranchInit: undefined, unifiedInit,
    });
  const body: Statement[] = [...slots.statements];
  let applyName: string | undefined;
  if (unifiedInit !== undefined) {
    applyName = names.fresh('_apply');
    body.push(
      statement('let $$init = true;', { init: unifiedInit }),
      ...emitted.mount,
      b.FunctionDeclaration({
        id: b.Identifier({ name: applyName }),
        params: [],
        body: b.BlockStatement({ body: [...emitted.update, statement('$$init = false;', { init: unifiedInit })] }),
        async: false, generator: false, expression: false,
      }),
      statement('$$apply();', { apply: applyName }),
    );
  } else {
    body.push(...emitted.mount);
  }
  body.push(b.ReturnStatement({ argument: finish(emitted, slots.root(shape.roots[0]!), applyName) }));
  // A server view declares every site's node; a text written into its hole reads none.
  return {
    statements: names.server ? withoutUnusedLocals(body, slots.navigation) : body,
    template: slots.template,
    hole: slots.hole,
    cuts: slots.cuts,
  };
}

function assign(params: readonly string[], next: readonly string[]): Statement[] {
  return params.map((param, index) => statement('$$param = $$next;', { param, next: next[index]! }));
}

/** `{ node }` or `{ node, dispose() { … } }` for a mount-only row list whose rows never update. */
function mountOnlyEntry(node: string, dispose: readonly Statement[]): Expression {
  const value = expression(dispose.length === 0 ? '({ node: $$node })' : '({ node: $$node, dispose() {} })', {
    node: expression(node),
  });
  if (value.type !== 'ObjectExpression') return value;
  for (const property of value.properties) {
    if (property.type === 'Property' && property.key.type === 'Identifier'
      && property.key.name === 'dispose' && property.value.type === 'FunctionExpression') {
      property.value.body!.body = [...dispose];
    }
  }
  return value;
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
