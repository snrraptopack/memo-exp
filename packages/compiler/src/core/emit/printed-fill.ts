/**
 * Server-only printable list and row fill/writer emission (`wiki/compiler/server-html.md`).
 *
 * Stateless stored JSX values whose sites need only primitive values compile to a `print`
 * spec (`fill` + direct string `write`), and `map`/`Array.from` over them flattens into
 * `_MD.createPrintedList(...)`.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll, type Module } from '../syntax';
import type { Site, Template } from '../plan';
import { mappingCall } from '../../optimize/mapping-calls';
import { copy, finishCopy, originOf } from './copy';
import type { Names } from './names';
import { expression as buildExpression, numberLiteral, statement } from './quote';
import type { ViewCut, ViewHole } from './template';
import { siteKey, writeValue, type SitesContext, type SitesPlan } from './sites';

/** Metadata passed from `emitRenderValue` so `emitSites` can flatten printable `map`/`Array.from` calls on the server. */
export interface PrintedListInfo {
  readonly program: string;
  readonly stride: number;
  readonly keyIndex: number | null;
  readonly captured: readonly Expression[];
  readonly replacement: Node;
}

export interface PrintedFill {
  /** The sites, by index in the program's values, that must hold a primitive. */
  readonly checked: readonly number[];
  /** The fill's parameters: the row's values and the view it writes. */
  readonly values: string;
  readonly view: string;
  readonly body: Statement[];
  /** The row written as a string from its values, where its sites and template allow. */
  readonly writer: PrintedWriter | null;
}

/**
 * `write(values, statics, text, element, markers, classTag?)`: a printed row's HTML in one
 * expression (`wiki/compiler/server-html.md`), without its view or the view's interpreter. The server
 * gives it the template's constant HTML between the cuts (`statics`, from its own view of the
 * template, which checks the cuts: `server/src/view.ts`, `printPlan`), how a text site's value
 * prints (`text`: the `textValue` the fill gives its hole, escaped), a record for an element
 * (`element`), and optionally `classTag(k, value, nextStatic)` for elements whose only dynamic site
 * is `class` and that carry no static template attributes.
 */
export interface PrintedWriter {
  readonly cuts: readonly number[];
  readonly params: readonly [values: string, statics: string, text: string, element: string, markers: string, classTag: string, offset: string];
  readonly body: Statement[];
}

/**
 * Emits `_MD.createPrintedList(...)` for a server text site whose expression is `items.map(...)` or
 * `Array.from(items, ...)` with an arrow expression body returning printable static-template JSX.
 */
export function emitPrintedListExpression(
  site: Site,
  plan: SitesPlan,
  context: Pick<SitesContext, 'names' | 'runtime' | 'replacements' | 'source' | 'sourceValues' | 'printedLists'> & { readonly module?: Module },
  hasRowList: boolean,
  hole: ViewHole | null,
): Expression | null {
  const { names, runtime, replacements } = context;
  if (
    !names.server
    || hole === null
    || site.kind !== 'text'
    || site.primitive
    || site.spread === true
    || hasRowList
    || site.parts !== undefined
    || context.source !== undefined
    || context.sourceValues === true
    || context.module === undefined
    || context.printedLists === undefined
  ) {
    return null;
  }
  if (replacements.has(site.expression) || plan.convertingSites?.has(site.expression) === true) return null;
  return printedListCall(site.expression, context.module, context.printedLists, replacements, names, runtime);
}

/**
 * The same list in a component that reads a source, where the call stands inside the guard that waits
 * for its items (`features/sources/flow-dom.ts`): the guard, with the call in it compiled as above.
 */
export function printGuardedList(
  call: Expression,
  module: Module,
  printedLists: ReadonlyMap<Node, PrintedListInfo>,
  replacements: Map<Node, Node>,
  names: Names,
  runtime: string,
  data?: string,
  preSourceReplacements?: ReadonlyMap<Node, Node>,
): void {
  const guarded = replacements.get(call);
  // `presentSourceValue(whenSourceInputs(…), policy)`. A guard that also keeps the choices made in
  // it (`withChoices`) has another form, and the row could read one of them.
  const waits = guarded !== undefined && isRuntimeCall(guarded, 'presentSourceValue') ? guarded.arguments[0] : undefined;
  if (guarded === undefined || waits === undefined || !isRuntimeCall(waits, 'whenSourceInputs')) return;
  const own = findAll(waits, 'CallExpression').filter((node) => originOf(node) === call).at(-1);
  if (own === undefined || own === waits) return;
  const printed = printedListCall(call, module, printedLists, replacements, names, runtime, own, data, preSourceReplacements);
  if (printed !== null) replacements.set(call, copy(guarded, new Map<Node, Node>([[own, printed]])));
}

function isRuntimeCall(node: Node, name: string): node is Extract<Node, { type: 'CallExpression' }> {
  return is.CallExpression(node) && is.MemberExpression(node.callee) && !node.callee.computed
    && is.Identifier(node.callee.property) && node.callee.property.name === name;
}

/**
 * Whether `expr` contains only pure reads of `paramBindings`, literals, and
 * side-effect-free operators (no calls, constructors, JSX, awaits, or outer bindings).
 */
function isPureParamExpression(
  expr: Expression,
  module: Module,
  paramBindings: ReadonlySet<unknown>,
): boolean {
  let pure = true;
  const disallowed = findAll(expr, [
    'CallExpression',
    'NewExpression',
    'AwaitExpression',
    'YieldExpression',
    'JSXElement',
    'JSXFragment',
    'AssignmentExpression',
    'UpdateExpression',
    'TaggedTemplateExpression',
    'FunctionExpression',
    'ArrowFunctionExpression',
    'ThisExpression',
    'Super',
    'MetaProperty',
  ]);
  if (disallowed.length > 0) return false;
  for (const ident of findAll(expr, 'Identifier')) {
    const parent = module.parentOf(ident);
    if (is.MemberExpression(parent) && !parent.computed && parent.property === ident) continue;
    if (is.Property(parent) && !parent.computed && parent.key === ident && !parent.shorthand) continue;
    if (ident.name === 'undefined') continue;
    const binding = module.referenceOf(ident)?.binding;
    if (binding == null || !paramBindings.has(binding)) {
      pure = false;
      break;
    }
  }
  return pure;
}

function printedListCall(
  call: Expression,
  module: Module,
  printedLists: ReadonlyMap<Node, PrintedListInfo>,
  replacements: ReadonlyMap<Node, Node>,
  names: Names,
  runtime: string,
  /** The call as a guard holds it, whose items are read there. */
  guarded?: Extract<Node, { type: 'CallExpression' }>,
  data?: string,
  preSourceReplacements?: ReadonlyMap<Node, Node>,
): Expression | null {
  if (!is.CallExpression(call)) return null;

  const mapped = mappingCall(module, call);
  if (mapped === null || replacements.has(mapped.callback)) return null;
  const callback = mapped.callback;
  if (!is.ArrowFunctionExpression(callback) || callback.async || callback.params.length > 2) return null;
  if (!callback.params.every((param) => is.Identifier(param))) return null;
  if (is.BlockStatement(callback.body)) return null;

  let jsxBody: Node = callback.body;
  while (is.ParenthesizedExpression(jsxBody)) jsxBody = jsxBody.expression;
  const info = printedLists.get(jsxBody);
  if (info === undefined) return null;

  const isGuardedRow = replacements.get(jsxBody) !== info.replacement;
  if (isGuardedRow) {
    // When `sourceFlow` wrapped the row markup (e.g. an unresolved external import
    // marked `#unknown = true`), emit a runtime fast path gated on `plainSourceArray`:
    // when zero sources exist and `items` is a plain Array, capture rows directly into
    // `createPrintedList` without per-row `whenSourceInputs` wrappers; otherwise run `guarded`.
    if (guarded === undefined || data === undefined || mapped.form !== 'map' || !is.Identifier(mapped.items)) {
      return null;
    }
    if (preSourceReplacements?.has(mapped.items)) return null;
    const paramBindings = new Set(
      callback.params.map((param) => module.bindings.find((b) => b.declarations[0] === param)).filter(Boolean),
    );
    if (paramBindings.size !== callback.params.length) return null;
    if (!info.captured.every((expr) => isPureParamExpression(expr, module, paramBindings))) return null;

    const buf = names.fresh('_buf');
    const offset = names.fresh('_o');
    const bodyStatements = info.captured.map((expr, index) => {
      const slot = index === 0
        ? buildExpression('$$buf[$$offset]', { buf, offset })
        : buildExpression('$$buf[$$offset + $$index]', { buf, offset, index: numberLiteral(index) });
      return b.ExpressionStatement({
        expression: b.AssignmentExpression({
          operator: '=',
          left: slot as never,
          right: copy(expr) as never,
        }),
      }) as Statement;
    });
    const captureArrow = b.ArrowFunctionExpression({
      params: [b.Identifier({ name: buf }), b.Identifier({ name: offset }), ...callback.params.map((param) => copy(param) as never)],
      body: b.BlockStatement({ body: bodyStatements }),
      async: false,
      expression: false,
      generator: false,
    });
    const printed = buildExpression('$$runtime.createPrintedList($$items, false, $$program, $$stride, $$keyIndex, $$capture)', {
      runtime,
      items: copy(mapped.items),
      program: info.program,
      stride: numberLiteral(info.stride),
      keyIndex: info.keyIndex === null ? b.Literal({ value: null, raw: 'null' }) : numberLiteral(info.keyIndex),
      capture: finishCopy(captureArrow) as Expression,
    });
    return buildExpression('($$data.plainSourceArray($$items) ? $$printed : $$fallback)', {
      data,
      items: copy(mapped.items),
      printed,
      fallback: copy(guarded),
    });
  }

  const buf = names.fresh('_buf');
  const offset = names.fresh('_o');
  const bodyStatements = info.captured.map((expr, index) => {
    const slot = index === 0
      ? buildExpression('$$buf[$$offset]', { buf, offset })
      : buildExpression('$$buf[$$offset + $$index]', { buf, offset, index: numberLiteral(index) });
    return b.ExpressionStatement({
      expression: b.AssignmentExpression({
        operator: '=',
        left: slot as never,
        right: copy(expr, replacements) as never,
      }),
    }) as Statement;
  });
  const captureArrow = b.ArrowFunctionExpression({
    params: [b.Identifier({ name: buf }), b.Identifier({ name: offset }), ...callback.params.map((param) => copy(param, replacements) as never)],
    body: b.BlockStatement({ body: bodyStatements }),
    async: false,
    expression: false,
    generator: false,
  });

  return buildExpression('$$runtime.createPrintedList($$items, $$isFrom, $$program, $$stride, $$keyIndex, $$capture)', {
    runtime,
    items: guarded === undefined ? copy(mapped.items, replacements)
      : copy(mapped.form === 'from' ? guarded.arguments[0]! : (guarded.callee as Extract<Node, { type: 'MemberExpression' }>).object),
    isFrom: b.Literal({ value: mapped.form === 'from', raw: mapped.form === 'from' ? 'true' : 'false' }),
    program: info.program,
    stride: numberLiteral(info.stride),
    keyIndex: info.keyIndex === null ? b.Literal({ value: null, raw: 'null' }) : numberLiteral(info.keyIndex),
    capture: captureArrow as Expression,
  });
}

/**
 * A server program's row as its values (`wiki/compiler/server-html.md`): the writes a stateless stored
 * JSX value makes, into a view the server fills again for each row it prints
 * (`runtime/src/view-region.ts`, `server/src/view.ts`), instead of a mounted instance per row.
 * They are the mount's own writes (`writeValue`), in its order, the last of duplicate attributes
 * only, each text written as text, as a slot writes a value that is not an object.
 *
 * Null when a site needs more than its value: a listener, a ref, a conditional, a fused or spread
 * text, a route region, a form action, `leave`. `values` are the sites the region checks before
 * it prints: each must hold a primitive, so a setter run at print time runs no code of the
 * program's, and an object (a stored JSX value, a list, a page) mounts the row as before.
 */
export function emitPrintedFill(
  template: Template,
  sites: readonly Site[],
  hole: (index: number) => ViewHole | null,
  cuts: readonly ViewCut[] | null,
  names: Names,
  runtime: string,
): PrintedFill | null {
  const lastSiteByKey = new Map<string, Site>();
  for (const site of sites) lastSiteByKey.set(siteKey(site), site);

  const written: { site: Site; index: number; k: number }[] = [];
  for (const [index, site] of sites.entries()) {
    if (site.kind === 'key') continue;
    if (!printable(site)) return null;
    if (lastSiteByKey.get(siteKey(site)) !== site) continue;
    const place = hole(site.node);
    if (place === null) return null;
    written.push({ site, index, k: place.k });
  }

  const values = names.fresh('_values');
  const view = names.fresh('_view');
  const body: Statement[] = [];
  const records = new Map<number, string>();
  for (const { site, index, k } of written) {
    const value = names.fresh('_value');
    body.push(statement('const $$value = $$values[$$index];', { value, values, index: numberLiteral(index) }));
    let node = view;
    if (site.kind !== 'text') {
      node = records.get(k) ?? names.fresh('_record');
      if (!records.has(k)) {
        records.set(k, node);
        body.push(statement('const $$node = $$view.e($$k);', { node, view, k: numberLiteral(k) }));
      }
    }
    body.push(...writeValue(site, value, node, runtime, b.Literal({ value: null, raw: 'null' }), null, null, { view, k }));
  }
  const writer = cuts === null ? null : emitPrintedWriter(template, written, cuts, names, runtime);
  return { checked: written.map(({ index }) => index), values, view, body, writer };
}

const INVALID_ATTR_NAME = /[\0-\x20\x7F"'`/<> =]/u;

/** Elements whose sole dynamic site is `class` or a single plain attribute skip ViewElement creation. */
function directTagAttribute(
  node: Extract<Template['nodes'][number], { kind: 'element' }>,
  only: Site,
): { readonly kind: 'class' } | { readonly kind: 'attr'; readonly name: string } | null {
  if (node.tag === 'form' || node.tag === 'option' || only.kind !== 'attribute') return null;
  if (only.name === 'class') {
    return node.attributes.length === 0 ? { kind: 'class' } : null;
  }
  if (only.name === 'style' || only.name === 'action' || only.name.length === 0 || INVALID_ATTR_NAME.test(only.name)) {
    return null;
  }
  const lower = only.name.toLowerCase();
  for (const attr of node.attributes) {
    if (attr.name.toLowerCase() === lower) return null;
  }
  return { kind: 'attr', name: only.name };
}

/**
 * The writer for `written` sites, or null when a site's write could change more than a start tag
 * or a text: a property (`value`, `innerHTML`, `textContent`) can set an element's children.
 */
function emitPrintedWriter(
  template: Template,
  written: readonly { site: Site; index: number; k: number }[],
  cuts: readonly ViewCut[],
  names: Names,
  runtime: string,
): PrintedWriter | null {
  if (written.some(({ site }) => site.kind === 'property')) return null;

  const sitesByHole = new Map<number, { site: Site; index: number }[]>();
  for (const entry of written) {
    const list = sitesByHole.get(entry.k);
    if (list === undefined) sitesByHole.set(entry.k, [entry]);
    else list.push(entry);
  }

  // Elements whose sole dynamic site is `class` (with no static attrs) or a single plain attribute
  // skip ViewElement record reset/Map/openTag and merge their open tag with the following static.
  // Unwritten non-form element cuts (e.g. `key` or `onClick` only) fold their static start tag
  // directly into `statics` instead of resetting and printing a reusable ViewElement per row.
  const activeCuts: ViewCut[] = [];
  const directCuts = new Map<number, { readonly index: number; readonly attrName?: string }>();
  for (const cut of cuts) {
    if (cut.text) {
      activeCuts.push(cut);
      continue;
    }
    const node = template.nodes[cut.node];
    const entries = sitesByHole.get(cut.k);
    if (entries === undefined || entries.length === 0) {
      if (node !== undefined && node.kind === 'element' && node.tag === 'form') {
        activeCuts.push(cut);
      }
      continue;
    }
    activeCuts.push(cut);
    if (node === undefined || node.kind !== 'element') continue;
    if (entries.length !== 1) continue;
    const only = entries[0]!;
    const direct = directTagAttribute(node, only.site);
    if (direct !== null) {
      directCuts.set(cut.k, direct.kind === 'class' ? { index: only.index } : { index: only.index, attrName: direct.name });
    }
  }

  const values = names.fresh('_values');
  const statics = names.fresh('_statics');
  const text = names.fresh('_text');
  const element = names.fresh('_element');
  const markers = names.fresh('_markers');
  const classTag = names.fresh('_classTag');
  const offset = names.fresh('_o');
  const slotRef = (index: number): string => index === 0 ? `${values}[${offset}]` : `${values}[${offset} + ${index}]`;
  const body: Statement[] = [];
  const records = new Map<number, string>();
  const texts = new Map<number, string>();
  for (const { site, index, k } of written) {
    if (site.kind === 'text') {
      // The server prints the value as the fill's hole would hold it (`viewText`), escaped.
      texts.set(k, slotRef(index));
      continue;
    }
    if (directCuts.has(k)) {
      continue;
    }
    const value = names.fresh('_value');
    body.push(statement('const $$value = $$slot;', { value, slot: buildExpression(slotRef(index)) }));
    let node = records.get(k);
    if (node === undefined) {
      node = names.fresh('_record');
      records.set(k, node);
      body.push(statement('const $$node = $$element($$k);', { node, element, k: numberLiteral(k) }));
    }
    body.push(...writeValue(site, value, node, runtime, b.Literal({ value: null, raw: 'null' }), null, null, null));
  }

  // Cut 0 at the root element always starts with an empty `statics[0]`, so omit it.
  const parts: string[] = activeCuts.length > 0 && activeCuts[0]!.k === 0 && !activeCuts[0]!.text ? [] : [`${statics}[0]`];
  activeCuts.forEach((cut, at) => {
    if (cut.text) {
      // A text no site writes is an empty constant one.
      parts.push(`${text}(${texts.get(cut.k) ?? "''"})`, `${statics}[${at + 1}]`);
    } else if (directCuts.has(cut.k)) {
      const entry = directCuts.get(cut.k)!;
      parts.push(
        entry.attrName === undefined
          ? `${classTag}(${cut.k}, ${slotRef(entry.index)}, ${at + 1})`
          : `${classTag}(${cut.k}, ${slotRef(entry.index)}, ${at + 1}, ${JSON.stringify(entry.attrName)})`,
      );
    } else {
      // A form element without dynamic sites still needs openTag(markers) for submit guarding.
      parts.push(`${records.get(cut.k) ?? `${element}(${cut.k})`}.openTag(${markers})`, `${statics}[${at + 1}]`);
    }
  });
  const expressions = parts.map((part) => buildExpression(part));
  const argument = expressions.length === 1
    ? expressions[0]!
    : b.TemplateLiteral({
      quasis: Array.from({ length: expressions.length + 1 }, (_, index) => b.TemplateElement({
        value: { raw: '', cooked: '' },
        tail: index === expressions.length,
      })),
      expressions,
    });
  body.push(b.ReturnStatement({ argument }) as Statement);
  return {
    cuts: activeCuts.map((cut) => cut.k),
    params: [values, statics, text, element, markers, classTag, offset],
    body,
  };
}

/** Whether a site's write needs nothing but its value (`emitPrintedFill`). */
function printable(site: Site): boolean {
  if (site.kind === 'text') {
    return site.parts === undefined && site.spread !== true && site.listStrategy !== 'rows'
      && site.routeRegion !== true && site.leaf === undefined;
  }
  if (site.kind === 'attribute') return site.name !== 'action';
  if (site.kind === 'property') return site.name !== 'leave';
  return false;
}
