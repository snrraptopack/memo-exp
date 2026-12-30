/** A stored JSX expression captures native values for a compiled binding program. */
import { b, type Expression, type Node, type Statement } from 'yuku';
import type { SiteEvaluation } from '../plan/evaluation';
import type { RenderValuePlan, Site } from '../plan/model';
import { withoutUnusedLocals } from './locals';
import type { Names } from './names';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import type { SiteNotes } from './site-notes';
import { emitNodes, inheritedNodes } from './template';
import { emitPrintedFill, type PrintedFill, type PrintedListInfo } from './printed-fill';
import { emitSites } from './sites';
import { emitFlatProgram, emitTextProgram } from './text';

export function emitRenderValue(plan: RenderValuePlan, names: Names, runtime: string, sourceValues: boolean, evaluation: SiteEvaluation, notes?: SiteNotes) {
  const program = names.fresh('_renderProgram');
  const values = names.fresh('_values');
  const next = names.fresh('_values');
  const owner = names.fresh('_owner');
  const id = names.fresh('_valueId');
  const entity = names.fresh('_valueEntity');
  const batch = names.fresh('_valueWrites');
  const document = names.fresh('_document');
  const namespace = names.fresh('_namespace');

  // The consuming slot chooses the namespace. The shared template emitter
  // already handles inherited SVG, foreignObject, and per-namespace cloning;
  // only node creation differs, not the site's updates or disposal program.
  const shape = plan.template;
  const slots = emitNodes(shape, plan.sites, { names, runtime, document, namespace });

  // A zero-site single-root browser template only clones itself: delegate to `staticProgram`.
  if (!names.server && notes === undefined && plan.sites.length === 0
    && shape.roots.length === 1 && slots.template !== undefined) {
    const inherits = inheritedNodes(shape).size > 0;
    const declaration = !inherits && shape.namespace === 'svg'
      ? statement('const $$program = $$runtime.staticProgram($$template, $$ns);', {
        program, runtime, template: slots.template, ns: stringLiteral('svg'),
      })
      : statement('const $$program = $$runtime.staticProgram($$template);', {
        program, runtime, template: slots.template,
      });
    const captured = b.ArrayExpression({ elements: [] });
    const value = expression('$$runtime.createRenderValue($$program, $$values)', { runtime, program, values: captured });
    return { declaration, replacement: value as Node, printedList: null };
  }

  // Plain multi-site browser programs share one `update` function for both mount and update so
  // every site's DOM write is emitted once instead of twice.
  const unified = !names.server && notes === undefined && canUnifyRenderValue(plan.sites);
  const unifiedInit = unified ? names.fresh('_init') : undefined;
  const sites = emitSites(
    { sites: plan.sites, siteInputs: new Map(), dynamicSites: new Set() },
    {
      names,
      runtime,
      document,
      id,
      entity,
      batch,
      values,
      sourceValues,
      namespace,
      notes,
      unifiedInit,
      // What the sites would rebuild field by field is the object it was given.
      owner,
      versions: new Map(),
      replacements: new Map(),
      ref: slots.ref,
      hole: slots.hole,
    },
  );
  // A server view is the one node that carries every root.
  const roots = [...new Set(shape.roots.map(slots.root))];
  const mountBody = unified
    ? (() => {
      const updateFn = names.fresh('_update');
      const updateBody: Statement[] = [
        statement('$$values = $$next;', { values, next }),
        ...sites.update,
        statement('$$init = false;', { init: unifiedInit! }),
      ];
      const entry = unifiedEntry(roots, updateFn, sites.dispose);
      return withoutUnusedLocals([
        statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
        statement('const $$id = $$owner.id;', { id, owner }),
        statement('const $$entity = $$owner.entity;', { entity, owner }),
        statement('const $$batch = $$owner.batch;', { batch, owner }),
        statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
        ...slots.statements,
        statement('let $$init = true;', { init: unifiedInit! }),
        ...sites.mount,
        b.FunctionDeclaration({
          id: b.Identifier({ name: updateFn }),
          params: [b.Identifier({ name: next })],
          body: b.BlockStatement({ body: updateBody }),
          async: false, generator: false, expression: false,
        }),
        statement('$$updateFn($$values);', { updateFn, values }),
        b.ReturnStatement({ argument: entry }),
      ], [document, id, entity, batch, namespace]);
    })()
    : (() => {
      const entry = renderEntry(roots, next, [
        statement('$$values = $$next;', { values, next }),
        ...sites.update,
      ], sites.dispose);
      return withoutUnusedLocals([
        statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
        statement('const $$id = $$owner.id;', { id, owner }),
        statement('const $$entity = $$owner.entity;', { entity, owner }),
        statement('const $$batch = $$owner.batch;', { batch, owner }),
        statement('const $$namespace = $$owner.namespace;', { namespace, owner }),
        ...slots.statements,
        ...sites.mount,
        b.ReturnStatement({ argument: entry }),
      ], [document, id, entity, batch, namespace, ...(names.server ? slots.navigation : [])]);
    })();
  const declaration = programDeclaration(program, values, owner, mountBody);
  // A single-element browser program mounts one fixed element node that supplies its own boundaries,
  // enabling direct row slots and automatic native list windowing (`FarRows`) without per-row wrappers.
  if (!names.server && notes === undefined && shape.roots.length === 1 && shape.nodes[shape.roots[0]!]!.kind === 'element') {
    addProperty(declaration, 'bounded', expression('true'));
  }
  // A server program prints a stateless row from its values (`emitPrintedFill`).
  // Both `createPrintedList` and `printsFromValues` verify every checked site holds a
  // primitive before printing, so any waiting/presentation object falls back to `text`/`mount`.
  const printed = names.server && slots.template !== undefined
    ? emitPrintedFill(shape, plan.sites, slots.hole, slots.cuts ?? null, names, runtime)
    : null;
  if (printed !== null) addPrint(declaration, slots.template!, printed);
  if (names.server) {
    addProperty(declaration, 'text', emitTextProgram(shape, { sites: plan.sites }, {
      names, runtime, values, versions: new Map(), replacements: new Map(), evaluation,
    }, { values }));
    const flat = emitFlatProgram(shape, { sites: plan.sites }, {
      names, runtime, versions: new Map(), replacements: new Map(), evaluation,
    });
    if (flat !== null) addProperty(declaration, 'flat', flat);
  }

  // Captures stay at the authored expression, outside the hoisted program.
  // Moving them into mount would change lexical access and evaluation order.
  // An object converting itself with the program's code is converted as it is captured, so the
  // computation evaluating this markup collects what its `toString` reads (`conversions.ts`).
  const capturedExpressions = plan.sites.map((site) => {
    return plan.convertingSites?.has(site.expression) === true
      ? expression(`$$runtime.${conversionOf(site)}($$value)`, { runtime, value: siteValue(site) })
      : siteValue(site);
  });
  const captured = b.ArrayExpression({ elements: capturedExpressions });
  const value = plan.keyIndex === null
    ? expression('$$runtime.createRenderValue($$program, $$values)', { runtime, program, values: captured })
    : expression('$$runtime.createKeyedRenderValue($$program, $$values, $$index)', {
      runtime,
      program,
      values: captured,
      index: b.Literal({ value: plan.keyIndex, raw: String(plan.keyIndex) }),
    });
  const printedList: PrintedListInfo | null = printed !== null && printed.writer !== null
    ? {
      program,
      stride: capturedExpressions.length,
      keyIndex: plan.keyIndex,
      captured: capturedExpressions,
      replacement: value as Node,
    }
    : null;
  return { declaration: declaration as Statement, replacement: value as Node, printedList };
}

/** What a site captures: its expression, or `[...items]` for spread children. */
export function siteValue(site: Site): Expression {
  if (site.kind === 'text' && site.spread === true) {
    return expression('[...$$items]', { items: site.expression });
  }
  return site.expression;
}

/**
 * The runtime conversion for a site whose value may convert itself with the program's code
 * (`core/resolve/conversions.ts`): a text site shows arrays and markup too, and converts what
 * its slot would turn into text; an attribute or property always writes the value's text.
 */
export function conversionOf(site: Site): 'convertShown' | 'convertToText' {
  return site.kind === 'text' ? 'convertShown' : 'convertToText';
}

/** Plain multi-site programs with no special mount-only regions unify mount and update. */
function canUnifyRenderValue(sites: readonly Site[]): boolean {
  let updating = 0;
  for (const site of sites) {
    if (site.kind === 'key') continue;
    if (site.kind === 'ref' || site.kind === 'conditional') return false;
    if (site.kind === 'text') {
      if (site.parts !== undefined || site.rows !== undefined || site.leaf !== undefined
        || site.routeRegion === true) {
        return false;
      }
    }
    updating++;
  }
  return updating >= 2;
}

function unifiedEntry(
  roots: readonly string[],
  updateFn: string,
  dispose: readonly Statement[],
): Expression {
  const entry = expression('({ nodes: $$nodes, update: $$updateFn, dispose() {} })', {
    nodes: b.ArrayExpression({ elements: roots.map((root) => b.Identifier({ name: root })) }),
    updateFn,
  });
  if (entry.type !== 'ObjectExpression') return entry;
  for (const property of entry.properties) {
    if (property.type === 'Property' && property.key.type === 'Identifier'
      && property.key.name === 'dispose' && property.value.type === 'FunctionExpression') {
      property.value.body!.body = [...dispose];
    }
  }
  return entry;
}

function renderEntry(
  roots: readonly string[],
  next: string,
  update: readonly Statement[],
  dispose: readonly Statement[],
): Expression {
  const entry = expression('({ nodes: $$nodes, update($$next) {}, dispose() {} })', {
    nodes: b.ArrayExpression({ elements: roots.map((root) => b.Identifier({ name: root })) }),
    next,
  });
  if (entry.type !== 'ObjectExpression') {
    return entry;
  }

  for (const property of entry.properties) {
    if (property.type !== 'Property'
      || property.key.type !== 'Identifier'
      || property.value.type !== 'FunctionExpression') {
      continue;
    }
    property.value.body!.body = [...(property.key.name === 'update' ? update : dispose)];
  }
  return entry;
}

/**
 * `print: { template, values, fill(values, view) {} }` on a server program's object: the view
 * template, the sites that must hold primitives, and the writes (`runtime/src/render-value.ts`,
 * `PrintedProgram`). The region fills it in its own namespace: a template that does not take the
 * slot's has no element whose namespace the slot decides, so either compiles the same.
 */
/** Build `{ template, values, fill(values, view) {}, cuts?, write?(...) }` for a printable server template. */
export function buildPrintSpec(template: string, printed: PrintedFill): Expression | null {
  const holder = statement('const _ = { template: $$template, values: $$checked, fill($$values, $$view) {} };', {
    template,
    checked: b.ArrayExpression({ elements: printed.checked.map((index) => numberLiteral(index)) }),
    values: printed.values,
    view: printed.view,
  });
  if (holder.type !== 'VariableDeclaration') return null;
  const spec = holder.declarations[0]!.init;
  if (spec?.type !== 'ObjectExpression') return null;
  const fill = spec.properties[2]!;
  if (fill.type === 'Property' && fill.value.type === 'FunctionExpression') fill.value.body!.body = printed.body;
  const writer = printed.writer;
  if (writer !== null) {
    // `cuts` and `write(values, statics, text, element, markers, classTag, offset = 0)` (`PrintedWriter`).
    const [values, statics, text, element, markers, classTag, offset] = writer.params;
    const extra = statement('const _ = { cuts: $$cuts, write($$values, $$statics, $$text, $$element, $$markers, $$classTag, $$offset = 0) {} };', {
      cuts: b.ArrayExpression({ elements: writer.cuts.map((k) => numberLiteral(k)) }),
      values, statics, text, element, markers, classTag, offset,
    });
    if (extra.type !== 'VariableDeclaration') return null;
    const added = (extra.declarations[0]!.init as Extract<Node, { type: 'ObjectExpression' }>).properties;
    const write = added[1]!;
    if (write.type === 'Property' && write.value.type === 'FunctionExpression') write.value.body!.body = writer.body;
    spec.properties.push(...added);
  }
  return spec;
}

function addPrint(declaration: Statement, template: string, printed: PrintedFill): void {
  const spec = buildPrintSpec(template, printed);
  if (spec !== null) addProperty(declaration, 'print', spec);
}

/** `name: value` on a program's object: its printed row's (`print`) or its text program (`text`). */
export function addProperty(declaration: Statement, name: string, value: Expression): void {
  if (declaration.type !== 'VariableDeclaration') return;
  const object = declaration.declarations[0]!.init;
  if (object?.type !== 'ObjectExpression') return;
  object.properties.push(b.Property({
    key: b.Identifier({ name }),
    value,
    kind: 'init',
    method: false,
    shorthand: false,
    computed: false,
  }) as (typeof object.properties)[number]);
}

function programDeclaration(program: string, values: string, owner: string, body: Statement[]): Statement {
  const declaration = statement('const $$program = { mount($$values, $$owner) {} };', {
    program,
    values,
    owner,
  });
  if (declaration.type !== 'VariableDeclaration') {
    return declaration;
  }

  const object = declaration.declarations[0]!.init;
  if (object?.type !== 'ObjectExpression') {
    return declaration;
  }

  const mount = object.properties[0]!;
  if (mount.type === 'Property' && mount.value.type === 'FunctionExpression') {
    mount.value.body!.body = body;
  }
  return declaration;
}
