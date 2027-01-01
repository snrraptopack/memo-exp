/**
 * A server program's second half: what writes a page as text (`wiki/compiler/server-html.md`).
 *
 * `emitSites` gives each site a write now and a guarded write later. A page sent once it is
 * complete needs neither: `emitText` evaluates each site once, in the same order, and joins the
 * values with the template's constant HTML:
 *
 *     const _plan = _view.plan(_text), _html = _plan.statics;
 *     return () => {
 *       const _value = name;
 *       const _shown = _view.show(3, items.map(…), false);
 *       return `${_view.mark(0)}${_html[1]}${_view.text(_value)}${_html[2]}${_shown}${_html[3]}`;
 *     };
 *
 * A page whose data came late, or whose rendering writes state, is evaluated again. A site that
 * calls something is then guarded as the ordinary program guards it, by its own inputs (`guarded`).
 *
 * What a child site or a branch keeps between two evaluations is the view's (`runtime/src/
 * text-view.ts`). The server cuts the constant HTML where the program says (`cuts`,
 * `server/src/text-plan.ts`), so tags, escaping and numbering stay in one place.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { isComponentCall } from '../../features/components/plan';
import { findAll, unwrap } from '../syntax';
import { emitSelection, isIndexOnlySelection, usedBranchIndices, type EmitOnce } from '../../features/conditionals/dom';
import type { Site, Template } from '../plan';
import type { BindingNode } from '../graph';
import type { SiteEvaluation } from '../plan/evaluation';
import type { ComponentPlan, ConditionalSelection, ConditionalSite, RowListPlan, TextSite } from '../plan/model';
import { copy } from './copy';
import { bitmaskTest, type ComponentBitmask } from './names';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { conversionOf, siteValue } from './render-value';
import { emitPrintedListExpression } from './printed-fill';
import { seenEdits } from '../../features/handlers/mutations';
import { withoutUnusedLocals } from './locals';
import { untrackedRoutes, type RowComponents } from './row-list';
import { siteKey, sourceOf, writeValue, type SitesContext } from './sites';
import { describe, inheritedNodes } from './template';

/** The sites a program shows, and those whose value converts itself with the program's code (`SitesPlan`). */
export interface TextSites {
  readonly sites: readonly Site[];
  readonly convertingSites?: ReadonlySet<Node>;
}

export interface TextContext extends Pick<SitesContext, 'names' | 'runtime' | 'replacements' | 'versions' | 'source' | 'sourceValues' | 'module' | 'printedLists'> {
  /** The variable holding the text view the program prints for. */
  readonly view: string;
  /** The captured values of a stored JSX value, evaluated where it was written. */
  readonly values?: string;
  readonly once?: EmitOnce;
  readonly select?: SitesContext['select'];
  readonly rowComponents?: RowComponents;
  /** The caller takes every root at once (`TemplateNames.whole`). */
  readonly whole?: boolean;
  /**
   * The program keeps no instance (`emitFlatProgram`): a value that turns out to be an object, which
   * could be markup or a list, makes it give up (`null`) before it writes anything.
   */
  readonly flat?: boolean;
  /** In `values`, where this program's own begin. */
  readonly offset?: string;
  /** The sites that may wait for a source (`sourceOf`). */
  readonly sourceSites?: ComponentPlan['sourceSites'];
  /** What evaluating an expression again would do. */
  readonly evaluation: SiteEvaluation;
  /** Which of a component's bindings changed (`ComponentBitmask`), and each site's own inputs. */
  readonly bitmask?: ComponentBitmask | undefined;
  readonly siteInputs?: ReadonlyMap<Expression, readonly BindingNode[]>;
  /**
   * In a row or a leaf component: the view it is given values in. As in the ordinary program, each
   * time it is given some every site is evaluated.
   */
  readonly given?: string;
  /** Counts the guarded sites of one view (`guarded`). Absent in a flat program, which has none. */
  readonly guards?: { count: number };
  /**
   * In a flat program: counts its calls, those `inside` a branch by the conditional's hole. The view
   * keeps what each gave, which an instance made later takes in place of its guarded sites' first
   * values (`flat-component.ts`).
   */
  readonly acted?: { count: number };
  readonly inside?: number;
  /**
   * In a flat program that writes numbers: the one its next site takes in the region of the numbered
   * element around it, as a view gives them out (`TextNumbers.region`). `inner`: that element is a
   * branch's own, where they start again.
   */
  readonly numbering?: { next: number; readonly inner?: true };
}

export interface TextEmit {
  /** What the program makes once: its constant HTML, its branches, its lists. */
  readonly prepare: readonly Statement[];
  /** Evaluates the sites. */
  readonly print: readonly Statement[];
  readonly html: Expression;
}

/** An element whose children its record can replace is written around them (`TextTemplate.cuts`). */
type Cut = '.' | 't' | 'c' | 'o' | 'h';

export function emitText(template: Template, plan: TextSites, context: TextContext): TextEmit {
  const { names, runtime, view } = context;
  if (template.roots.length === 0) {
    return { prepare: [statement('$$view.none();', { view })], print: evaluated(plan, { ...context, guards: { count: 0 } }), html: stringLiteral('') };
  }

  const last = lastSites(plan.sites);
  const routeRuns = findTextRouteRuns(template, plan, last, context);
  const nodes = new TemplateNodes(template, plan.sites, routeRuns.skippedNodes);
  if (context.flat !== true && context.values === undefined) context = { ...context, guards: { count: 0 } };
  const prepare: Statement[] = [];
  const print: Statement[] = [];
  const planName = names.fresh('_plan');
  const statics = names.fresh('_html');
  prepare.push(
    planStatement(planName, nodes.name(context), template, context),
    statement('const $$statics = $$plan.statics;', { statics, plan: planName }),
  );

  /** What each placeholder shows, and each element's writes, in order. */
  const shown = new Map<number, string>();
  const writes = new Map<number, { readonly site: Site; readonly value: string }[]>();
  /** In a flat program, the values that are only known not to be objects once they are there. */
  const objects: string[] = [];

  for (let index = 0; index < plan.sites.length; index++) {
    const run = routeRuns.byStart.get(index);
    if (run !== undefined) {
      const html = names.fresh('_shown');
      shown.set(run.sites[0]!.site.node, html);
      print.push(...emitTextRouteRun(run, html, nodes, context, prepare));
      index += run.sites.length - 1;
      continue;
    }
    const site = plan.sites[index]!;
    if (site.kind === 'ref') continue;
    if (site.kind === 'key' || site.kind === 'event' || last.get(siteKey(site)) !== site) {
      // Nothing shows it. It is evaluated for what evaluating it does, as the ordinary program does.
      if (context.values === undefined && !isInert(site.expression)) {
        print.push(b.ExpressionStatement({ expression: guarded(site.expression, copy(site.expression, context.replacements), context) }) as Statement);
      }
      continue;
    }
    if (site.kind === 'attribute' || site.kind === 'property') {
      const value = names.fresh('_value');
      print.push(statement('const $$value = $$source;', { value, source: evaluate(site, index, plan, context) }));
      const list = writes.get(site.node);
      if (list === undefined) writes.set(site.node, [{ site, value }]);
      else list.push({ site, value });
      continue;
    }
    if (context.numbering !== undefined && (site.kind === 'conditional' || (site.kind === 'text' && (site.leaf !== undefined || isChildCall(site))))) {
      const html = names.fresh('_shown');
      shown.set(site.node, html);
      print.push(...(site.kind === 'conditional' ? emitUnmadeConditional(site, html, planName, nodes, context)
        : emitUnmadeChild(site, html, planName, nodes, context)));
      continue;
    }
    if (context.flat === true && site.kind === 'text') {
      if (context.numbering !== undefined && site.parts === undefined && !site.primitive) context.numbering.next++;
      shown.set(site.node, emitFlatText(site, index, nodes, plan, context, print, objects));
      continue;
    }
    const html = names.fresh('_shown');
    shown.set(site.node, html);
    print.push(...(site.kind === 'conditional'
      ? emitConditional(site, html, nodes, context, prepare)
      : emitTextSite(site, index, html, nodes, plan, context, prepare)));
  }

  if (objects.length > 0) {
    // Every value was evaluated: whoever renders the row next starts from them.
    print.push(b.IfStatement({
      test: objects.map((value) => expression('typeof $$value === "object" && $$value !== null', { value }))
        .reduce((left, right) => b.LogicalExpression({ operator: '||', left, right })),
      consequent: b.ReturnStatement({ argument: expression('null') }),
      alternate: null,
    }));
  }

  const parts = new Parts(statics);
  const records = new Map<number, string>();
  const write = (index: number): void => {
    const node = template.nodes[index]!;
    const cut = nodes.cutOf(index);
    const root = template.roots.indexOf(index);
    if (node.kind !== 'element') {
      if (cut !== '.') {
        parts.cut(shown.get(index) ?? (root < 0 ? "''" : `${view}.end('', ${root})`));
      } else if (root >= 0) {
        parts.cut(`${view}.mark(${root})`);
      }
      return;
    }
    if (root >= 0) parts.cut(`${view}.mark(${root})`);
    if (cut === '.') {
      for (const child of node.children) write(child);
      return;
    }
    const own = writes.get(index) ?? [];
    const only = own.length === 1 ? own[0]! : null;
    if (cut === 'o' && node.tag !== 'form' && node.tag !== 'option' && only !== null && only.site.kind === 'attribute') {
      if (only.site.name === 'class' && node.attributes.length === 0) {
        parts.merged((next) => `${planName}.classTag(${nodes.hole(index)}, ${only.value}, ${next})`);
        for (const child of node.children) write(child);
        return;
      }
      const attrName = only.site.name;
      const lowerAttr = attrName.toLowerCase();
      if (
        attrName !== 'class'
        && attrName !== 'style'
        && attrName !== 'action'
        && attrName.length > 0
        && !/[\0-\x20\x7F"'`/<> =]/u.test(attrName)
        && !node.attributes.some((attr) => attr.name.toLowerCase() === lowerAttr)
      ) {
        const attrLiteral = JSON.stringify(attrName);
        parts.merged((next) => `${planName}.classTag(${nodes.hole(index)}, ${only.value}, ${next}, ${attrLiteral})`);
        for (const child of node.children) write(child);
        return;
      }
    }
    const record = names.fresh('_record');
    records.set(index, record);
    print.push(statement('const $$record = $$plan.element($$k);', { record, plan: planName, k: numberLiteral(nodes.hole(index)) }));
    if (nodes.submits(index)) print.push(statement('$$record.addEventListener("submit");', { record }));
    for (const { site, value } of own) {
      print.push(...writeValue(site, value, record, runtime, b.Literal({ value: null, raw: 'null' }), null, null, null));
    }
    const open = `${record}.openTag(${view}.markers)`;
    if (cut === 'o') {
      parts.cut(open);
      for (const child of node.children) write(child);
      return;
    }
    // Its record can hold what replaces its children, or what follows them.
    parts.open(open);
    const inner = parts.nested(() => { for (const child of node.children) write(child); });
    const raw = isRawText(node.tag) ? expression('$$view.raw($$tag, $$inner)', { view, tag: stringLiteral(node.tag), inner }) : inner;
    parts.cut(expression(`$$view.${node.tag === 'select' ? 'select' : 'content'}($$record, $$inner)`, { view, record, inner: raw }));
  };
  for (const root of template.roots) write(root);
  return { prepare, print, html: parts.html() };
}

/**
 * A program printing `template` for captured values: `(view) => { …; return (values) => html; }`
 * (`TextProgram`). `before` runs once, first, less the declarations of `unused` nothing reads;
 * `receive` before each evaluation.
 */
export function emitTextProgram(
  template: Template,
  plan: TextSites,
  context: Omit<TextContext, 'view'>,
  given: {
    readonly values: string;
    readonly before?: readonly Statement[];
    readonly receive?: readonly Statement[];
    readonly unused?: readonly string[];
    /** Whether it reads an item or props, not what a stored JSX value captured (`TextContext.given`). */
    readonly row?: true;
  },
): Expression {
  const view = context.names.fresh('_view');
  const inner = given.row === true ? { ...context, given: view } : context;
  const { prepare, print, html } = emitText(template, plan, { ...inner, view });
  return arrow([view], withoutUnusedLocals([
    ...given.before ?? [],
    ...prepare,
    b.ReturnStatement({ argument: arrow([given.values], [
      ...given.receive ?? [], ...print, b.ReturnStatement({ argument: html }),
    ]) }) as Statement,
  ], given.unused ?? []));
}

// -------------------------------------------------------------------------------------------------
// Sites
// -------------------------------------------------------------------------------------------------

/** What a site shows: its expression, or what the stored JSX value captured of it. */
function evaluate(site: Site, index: number, plan: Pick<TextSites, 'convertingSites'>, context: TextContext): Expression {
  if (context.values !== undefined) {
    const { values, offset } = context;
    return offset === undefined || index === 0
      ? expression('$$values[$$index]', { values, index: offset === undefined ? numberLiteral(index) : offset })
      : expression('$$values[$$offset + $$index]', { values, offset, index: numberLiteral(index) });
  }
  const value = copy(siteValue(site), context.replacements);
  const converts = plan.convertingSites?.has(site.expression) === true;
  // A row list's call only gives the view its items (`emitTextRows`).
  if (site.kind === 'text' && site.listStrategy === 'rows') return value;
  return guarded(site.expression, converts
    ? expression(`$$runtime.${conversionOf(site)}($$value)`, { runtime: context.runtime, value }) : value, context, converts);
}

/**
 * `value`, evaluated again only when one of its inputs changed: a binding of the component, by the
 * bits its update sets, or state it was found to read (`TextView.same`). These are the conditions the
 * ordinary program puts around the site's update (`emitSites`). They matter here only for a site that
 * can do more than give its value (`SiteEvaluation.acts`), such as `{nextId()}`: any other is evaluated
 * with the view.
 */
function guarded(
  authored: Expression, value: Expression, context: TextContext, always = false, acts = always || context.evaluation.acts(authored),
): Expression {
  const { guards, view, acted, inside } = context;
  if ((guards === undefined && acted === undefined) || !acts) return value;
  if (guards === undefined) {
    acted!.count++;
    return gave(view, value, inside);
  }
  const n = numberLiteral(guards.count++);
  return expression('$$view.same($$n, $$changed) ? $$view.was : $$view.keep($$n, $$value)', {
    view, n, changed: inputsChanged([authored], context), value,
  });
}

/** Whether an input of `authored` that the program can name changed since its view was evaluated. */
function inputsChanged(authored: readonly Expression[], context: TextContext): Expression {
  const { bitmask, given, evaluation, siteInputs } = context;
  if (given !== undefined) return expression('$$given.fresh', { given });
  const bits = bitmask === undefined ? null
    : bitmaskTest(bitmask, authored.flatMap((node) => siteInputs?.get(node) ?? evaluation.inputs(node)));
  return expression(bits ?? 'false');
}

/** A component that renders nothing still evaluates what its markup would have. */
function evaluated(plan: Pick<TextSites, 'sites'>, context: TextContext): Statement[] {
  if (context.values !== undefined) return [];
  return plan.sites.filter((site) => site.kind !== 'ref' && !isInert(site.expression))
    .map((site) => b.ExpressionStatement({ expression: guarded(site.expression, copy(site.expression, context.replacements), context) }) as Statement);
}

function emitTextSite(
  site: TextSite, index: number, html: string, nodes: TemplateNodes,
  plan: TextSites, context: TextContext, prepare: Statement[],
): Statement[] {
  const { view, rowComponents } = context;
  const k = numberLiteral(nodes.hole(site.node));
  const root = nodes.rootOf(site.node);
  const at = numberLiteral(root);
  const raw = nodes.raw(site.node);
  const shows = (value: Expression) => statement('const $$html = $$value;', { html, value });

  if (site.leaf !== undefined && rowComponents !== undefined && context.values === undefined
    && sourceOf(site, context.sourceSites, context.source) === undefined) {
    const { component, localListeners, props } = site.leaf;
    const factory = rowComponents.factory({ kind: 'component', component, localListeners, props }, new Map());
    const shown = expression('$$view.leaf($$k, $$program, $$flat, $$values)', {
      view, k, program: factory.text, flat: expression(factory.flat), values: leafValues(factory.positional, props, context.replacements),
    });
    const given = props.map(({ value }) => value);
    const { guards, evaluation } = context;
    if (guards === undefined || !(given.some((node) => evaluation.acts(node)) || rowComponents.acts(component))) return [shows(shown)];
    // The component runs in its caller's guard, which collects what its body reads.
    return [shows(expression('$$view.same($$n, $$changed) ? $$view.leafAgain($$k) : $$view.keep($$n, $$shown)', {
      view, k, n: numberLiteral(guards.count++), changed: inputsChanged(given, context), shown,
    }))];
  }

  if (site.listStrategy === 'rows' && site.rows !== undefined) {
    const list = emitTextRows(site.rows, nodes.hole(site.node), context, prepare);
    const end = root < 0 ? '$$list.html' : "$$list.html + $$view.end('', $$at)";
    const map = b.ExpressionStatement({ expression: evaluate(site, index, plan, context) }) as Statement;
    const html = shows(expression(end, root < 0 ? { list } : { list, view, at }));
    if (context.guards === undefined) return [map, html];
    // Its rows are most of what a page prints: they are printed again only for other items.
    return [b.IfStatement({
      test: expression('$$view.same($$n, $$changed)', {
        view, n: numberLiteral(context.guards.count), changed: listChanged(site, site.rows, context),
      }),
      consequent: b.BlockStatement({ body: [statement('$$list.again();', { list })] }),
      alternate: b.BlockStatement({ body: [map, statement('$$view.keep($$n, $$list);', {
        view, n: numberLiteral(context.guards.count++), list,
      })] }),
    }), html];
  }

  if (site.parts !== undefined) {
    const parts = site.parts.map((part) => {
      if (typeof part === 'string') return stringLiteral(part);
      const value = copy(part, context.replacements);
      const converts = plan.convertingSites?.has(part) === true;
      return guarded(part, converts
        ? expression('$$runtime.convertShown($$value)', { runtime: context.runtime, value }) : value, context, converts);
    });
    if (raw || !site.primitive) {
      const fused = expression('$$view.fuse($$k, $$parts, $$at)', { view, k, parts: b.ArrayExpression({ elements: parts }), at });
      return [shows(raw ? expression('$$view.plain($$fused)', { view, fused }) : fused)];
    }
    // Every part is a primitive: each is written as text, in the order it is evaluated.
    const joined = parts.map((value) => expression('$$view.text($$value)', { view, value }))
      .reduce((left, right) => b.BinaryExpression({ operator: '+', left, right }) as Expression);
    return [shows(root < 0 ? joined : expression('$$view.end($$joined, $$at)', { view, joined, at }))];
  }

  const list = context.values === undefined && !raw && plan.convertingSites?.has(site.expression) !== true ? printedList(site, plan, context, nodes.hole(site.node)) : null;
  const value = list === null ? evaluate(site, index, plan, context) : guarded(site.expression, list, context, true);
  if (site.primitive) {
    if (raw) return [shows(expression('$$runtime.textValue($$value)', { runtime: context.runtime, value }))];
    return [shows(root < 0 ? expression('$$view.text($$value)', { view, value })
      : expression('$$view.end($$view.text($$value), $$at)', { view, value, at }))];
  }
  const indexed = expression(site.listStrategy === 'retained-index' ? 'true' : 'false');
  if (raw) return [shows(expression('$$view.rawShow($$k, $$value, $$indexed)', { view, k, value, indexed }))];
  return [shows(root < 0 ? expression('$$view.show($$k, $$value, $$indexed)', { view, k, value, indexed })
    : expression('$$view.root($$k, $$value, $$indexed, $$at)', { view, k, value, indexed, at }))];
}

/** A flat program's text: each value named, so the program can look at all of them before it writes. */
function emitFlatText(
  site: TextSite, index: number, nodes: TemplateNodes,
  plan: TextSites, context: TextContext, print: Statement[], objects: string[],
): string {
  const { names, runtime, view } = context;
  const raw = nodes.raw(site.node);
  const sources = site.parts === undefined ? [evaluate(site, index, plan, context)] : site.parts.map((part) => {
    if (typeof part === 'string') return part;
    const value = copy(part, context.replacements);
    const converts = plan.convertingSites?.has(part) === true;
    return guarded(part, converts ? expression('$$runtime.convertShown($$value)', { runtime, value }) : value, context, converts);
  });
  return sources.map((source) => {
    if (typeof source === 'string') return raw ? JSON.stringify(source) : `${view}.text(${JSON.stringify(source)})`;
    const value = names.fresh('_value');
    print.push(statement('const $$value = $$source;', { value, source }));
    if (!site.primitive) objects.push(value);
    return raw ? `${runtime}.textValue(${value})` : `${view}.text(${value})`;
  }).join(' + ');
}

// A component with no instance ----------------------------------------------------------------

/** `value`, kept by the view with what it read (`UnmadeEntry.gave`): for its branch at hole `inside`, if it is in one. */
export function gave(view: string, value: Expression, inside?: number): Expression {
  return inside === undefined ? expression('$$view.gave($$view.calls(), $$value)', { view, value })
    : expression('$$view.gaveIn($$k, $$view.calls(), $$value)', { view, value, k: numberLiteral(inside) });
}

/** Leaves what it shows to an instance, which is made then. */
function giveUp(): Statement[] {
  return [b.ReturnStatement({ argument: expression('null') }) as Statement];
}

/** Whether a site is written as one component call. */
export function isChildCall(site: TextSite): boolean {
  const value = unwrap(site.expression);
  return site.parts === undefined && is.JSXElement(value) && isComponentCall(value);
}

/**
 * How many numbers a leaf component's sites take of the view it is in: one for each that may show
 * markup, three for a conditional (the browser's two comments, and its region), and another leaf's.
 */
function numbersOf(sites: readonly Site[], rowComponents: RowComponents | undefined): number {
  return sites.reduce((count, site) => {
    if (site.kind === 'conditional') return count + 3;
    if (site.kind !== 'text' || site.parts !== undefined || site.primitive) return count;
    return count + 1 + (site.leaf === undefined ? 0 : numbersOf(rowComponents!.sitesOf(site.leaf.component), rowComponents));
  }, 0);
}

/** A leaf component written where it is, or another component, which the view keeps (`UnmadeEntry`). */
function emitUnmadeChild(site: TextSite, html: string, plan: string, nodes: TemplateNodes, context: TextContext): Statement[] {
  const { view, numbering, rowComponents, evaluation } = context;
  const k = numberLiteral(nodes.hole(site.node));
  const at = numbering!.next;
  let shown: Expression;
  if (site.leaf !== undefined) {
    const { component, localListeners, props } = site.leaf;
    const factory = rowComponents!.factory({ kind: 'component', component, localListeners, props }, new Map());
    numbering!.next += 1 + numbersOf(rowComponents!.sitesOf(component), rowComponents);
    shown = expression(`$$view.${numbering!.inner === true ? 'innerLeaf' : 'leafIn'}($$plan, $$k, $$at, $$flat, $$values)`, {
      view, plan, k, at: numberLiteral(at), flat: expression(factory.flat),
      values: leafValues(factory.positional, props, context.replacements),
    });
  } else {
    numbering!.next++;
    const value = copy(siteValue(site), context.replacements);
    shown = expression('$$view.child($$k, $$at, $$value)', {
      view, k, at: numberLiteral(at),
      value: evaluation.acts(site.expression) ? guarded(site.expression, value, context) : value,
    });
  }
  return [
    statement('const $$html = $$shown;', { html, shown }),
    b.IfStatement({
      test: expression('$$html === null', { html }), consequent: b.BlockStatement({ body: giveUp() }), alternate: null,
    }),
  ];
}

/**
 * Whether a flat program can write a branch: one element, which shows no component that is kept. What
 * a branch in a branch calls could not be handed to it.
 */
function writesInPlace(template: Template, sites: readonly Site[], context: TextContext): boolean {
  const { evaluation } = context;
  return printsFlat(template, sites, context.rowComponents) && (context.inside === undefined || !sites.some((site) => {
    if (site.kind === 'event' || site.kind === 'ref') return false;
    return site.kind === 'conditional' ? choosingActs(site, evaluation)
      : (site.kind === 'text' ? partsOf(site) : [site.expression]).some((part) => evaluation.acts(part));
  }));
}

/** Whether choosing a branch does more than choose: what the branches show is evaluated by their own programs. */
function choosingActs(site: ConditionalSite, evaluation: SiteEvaluation): boolean {
  const acts = (selection: ConditionalSelection): boolean => {
    switch (selection.kind) {
      case 'branch': return selection.value !== null && evaluation.acts(selection.value);
      case 'test': return evaluation.acts(selection.test) || acts(selection.consequent) || acts(selection.alternate);
      case 'logical': return evaluation.acts(selection.left) || acts(selection.right);
      // The statements between a component's returns are part of it.
      case 'program': return evaluation.acts(site.expression) || site.selectorInputs.some((input) => evaluation.acts(input));
    }
  };
  return acts(site.selection);
}

/** A conditional: the branch it shows is written where it is. */
function emitUnmadeConditional(site: ConditionalSite, html: string, plan: string, nodes: TemplateNodes, context: TextContext): Statement[] {
  const { names, runtime, view, replacements, versions, numbering } = context;
  const source = sourceOf(site, context.sourceSites, context.source);
  // The browser's two comments, then the region.
  const region = numbering!.next + 2;
  numbering!.next += 3;
  const chosen = names.fresh('_chosen');
  const used = usedBranchIndices(site.selection);
  const indexOnly = source === undefined && isIndexOnlySelection(site.selection)
    && site.branches.every((branch, index) => branch.template !== null || !used.has(index));
  const selection = emitSelection(site.selection, {
    names, runtime, replacements, versions, once: undefined, indexOnly,
    source: source === undefined ? undefined : { ...source, fallback: site.branches.length },
  });
  const choice = guarded(site.expression, selection.expression, context, false, choosingActs(site, context.evaluation));

  const hole = nodes.hole(site.node);
  const written = (branch: ConditionalSite['branches'][number], index: number): Statement[] => {
    if (branch.template === null) {
      // The selector's own value: what a site prints for `false` and `null` is nothing.
      return [b.IfStatement({
        test: expression(`typeof $$chosen.value !== "boolean" && $$chosen.value != null && $$chosen.value !== ''`, { chosen }),
        consequent: b.BlockStatement({ body: giveUp() }), alternate: null,
      })];
    }
    if (!writesInPlace(branch.template, branch.sites, context)) return giveUp();
    const own = emitText(branch.template, { sites: branch.sites }, {
      ...context, whole: false, numbering: { next: 1, inner: true }, inside: hole,
    });
    const { described, name, joined } = ownPlan(own);
    const [template, svg] = described.arguments as Expression[];
    return [
      statement('const $$name = $$view.planOf($$plan, $$k, $$template, $$svg);', {
        name, view, plan, k: numberLiteral(hole), template: template!, svg: svg ?? expression('false'),
      }),
      ...own.prepare.slice(1),
      ...own.print,
      statement(`$$html = $$view.${numbering!.inner === true ? 'innerPart' : 'part'}($$region, $$key, $$name) + $$joined;`, {
        html, view, region: numberLiteral(region), key: stringLiteral(`b${index}`), name, joined,
      }),
    ];
  };
  const index = indexOnly ? chosen : `${chosen}.index`;
  // A test that waits for data shows its pending UI.
  let branches: Statement | null = source === undefined ? null : b.IfStatement({
    test: expression('$$chosen.index === $$fallback', { chosen, fallback: numberLiteral(site.branches.length) }),
    consequent: b.BlockStatement({ body: giveUp() }), alternate: null,
  });
  for (let at = site.branches.length - 1; at >= 0; at--) {
    const branch = site.branches[at]!;
    if (indexOnly && !used.has(at)) continue;
    branches = b.IfStatement({
      test: expression(`${index} === ${at}`), consequent: b.BlockStatement({ body: written(branch, at) }), alternate: branches,
    });
  }
  return [
    ...selection.declarations,
    statement('const $$chosen = $$choice;', { chosen, choice }),
    statement("let $$html = '';", { html }),
    ...(branches === null ? [] : [branches]),
  ];
}

/** A program's own plan, and its HTML without the root's number, which whoever shows it writes. */
function ownPlan({ prepare, html }: TextEmit) {
  const declared = (prepare[0] as Extract<Statement, { type: 'VariableDeclaration' }>).declarations[0]!;
  const joined = html as Extract<Expression, { type: 'TemplateLiteral' }>;
  joined.expressions.shift();
  joined.quasis.shift();
  return {
    name: (declared.id as { name: string }).name, joined,
    described: declared.init as Extract<Expression, { type: 'CallExpression' }>,
  };
}

/** `items.map(…)` whose rows print from their values: captured into one buffer (`createPrintedList`). */
function printedList(site: TextSite, plan: Pick<TextSites, 'sites'>, context: TextContext, k: number): Expression | null {
  return emitPrintedListExpression(site, { sites: plan.sites, siteInputs: new Map(), dynamicSites: new Set() }, context, false, { view: context.view, k });
}

/**
 * A row list (`emitRowList`). Its `map` call was given to `_rowList` by the edits' emission
 * (`features/handlers/mutations.ts`), which here is the view's list: it prints each row's HTML.
 */
function emitTextRows(plan: RowListPlan, k: number, context: TextContext, prepare: Statement[]): string {
  const { names, view, evaluation } = context;
  const list = names.of(plan.call, '_rowList');
  if (plan.moved?.edited === true) prepare.push(statement('let $$seen = 0;', { seen: seenEdits(plan.call, names) }));

  const params = plan.entries !== undefined
    ? [plan.entries.item, plan.entries.index]
    : plan.callback.params.map((param) => (param as { name: string }).name);
  const declarations = plan.declarations.map(({ name, init }) => ({ name, init: () => copy(init, context.replacements) }));
  // An authored key is evaluated for every row, as its callback would, whether or not it finds a row.
  const key = plan.key === null ? expression('null') : arrow(params, copy(plan.key, context.replacements));
  // A row that writes state is its own instance: another item of the list must not run it again.
  const writes = evaluation.writes(plan.callback.body as Expression);

  if (plan.row.kind === 'element') {
    const value = plan.row.value;
    const sites = value.keyIndex === null ? value.sites : value.sites.filter((_, index) => index !== value.keyIndex);
    // The context's own setup steps are the component's; a row has none.
    const { once: _once, select: _select, guards: _guards, siteInputs: _inputs, ...rows } = context;
    const rowPlan = { sites, convertingSites: value.convertingSites };
    const flat = writes || !printsFlat(value.template, sites, context.rowComponents) ? expression('null')
      : emitFlatRow(value.template, rowPlan, rows, params, declarations);
    if (!is.Literal(flat) && sites.every((site) => site.kind !== 'conditional' && (site.kind !== 'text' || site.primitive))) {
      prepare.push(statement('const $$list = $$view.flatList($$k, $$key, $$flat);', { list, view, k: numberLiteral(k), key: plan.key === null || isInert(plan.key) ? expression('null') : key, flat }));
      return list;
    }
    const values = names.fresh('_values');
    const program = emitTextProgram(value.template, rowPlan, rows, {
      values,
      row: true,
      before: [
        ...params.map((name) => statement('let $$name;', { name })),
        ...declarations.map(({ name }) => statement('let $$name;', { name })),
      ],
      receive: [
        ...params.map((name, index) => statement('$$name = $$values[$$index];', { name, values, index: numberLiteral(index) })),
        ...declarations.map(({ name, init }) => statement('$$name = $$init;', { name, init: init() })),
      ],
    });
    prepare.push(statement('const $$list = $$view.list($$k, $$key, $$program, null, $$flat);', { list, view, k: numberLiteral(k), key, program, flat }));
    return list;
  }

  const factory = context.rowComponents!.factory(plan.row, untrackedRoutes(plan, context));
  const capture = arrow(params, [
    ...declarations.map(({ name, init }) => statement('const $$name = $$init;', { name, init: init() })),
    b.ReturnStatement({ argument: leafValues(factory.positional, plan.row.props, context.replacements) }),
  ]);
  prepare.push(statement('const $$list = $$view.list($$k, $$key, $$program, $$capture, $$flat);', {
    list, view, k: numberLiteral(k), key, program: factory.text, capture, flat: expression(factory.flat),
  }));
  return list;
}

/** A leaf component's props as its text program takes them (`RowComponents`): one by one, or as an object. */
function leafValues(
  positional: boolean, props: readonly { readonly name: string; readonly value: Expression }[], replacements: ReadonlyMap<Node, Node>,
): Expression {
  if (positional) return b.ArrayExpression({ elements: props.map(({ value }) => copy(value, replacements)) });
  const object = b.ObjectExpression({
    properties: props.map(({ name, value }) => b.Property({
      key: stringLiteral(name), value: copy(value, replacements), kind: 'init', method: false, shorthand: false, computed: false,
    }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]),
  });
  return b.ArrayExpression({ elements: [object] });
}

/**
 * Whether markup is one element whose sites show a text or write an attribute: unless a value turns
 * out to be an object, it needs no view of its own. A handler or a ref is nothing on a server.
 */
function printsInPlace(template: Template, sites: readonly Site[]): boolean {
  const root = template.roots.length === 1 ? template.nodes[template.roots[0]!]! : null;
  return root?.kind === 'element' && sites.every((site) => {
    if (site.kind !== 'text') return site.kind !== 'conditional';
    return site.leaf === undefined && site.listStrategy !== 'rows' && site.spread !== true && site.routeRegion !== true;
  });
}

/**
 * The same for a program that evaluates its sites itself: a row's, a leaf component's or a component's
 * with no instance (`flat-component.ts`). It can also write a conditional and a leaf component, and
 * the last can keep other components (`keeps`). A site written to show anything else is an instance's.
 */
export function printsFlat(template: Template, sites: readonly Site[], rowComponents: RowComponents | undefined, keeps = false): boolean {
  const root = template.roots.length === 1 ? template.nodes[template.roots[0]!]! : null;
  return root?.kind === 'element' && sites.every((site) => {
    if (site.kind !== 'text') return true;
    if (site.leaf !== undefined) {
      const { component, localListeners, props } = site.leaf;
      return rowComponents !== undefined && !rowComponents.acts(component)
        && rowComponents.factory({ kind: 'component', component, localListeners, props }, new Map()).flat !== 'null';
    }
    return site.listStrategy !== 'rows' && site.spread !== true && site.routeRegion !== true
      && (isChildCall(site) ? keeps : !givesMarkup(site));
  });
}

/** What a text site evaluates: its expression, or each of several shown in one text. */
export function partsOf(site: TextSite): readonly Expression[] {
  return site.parts === undefined ? [site.expression] : site.parts.filter((part) => typeof part !== 'string');
}

/** Whether a site is written to show markup or a list. */
function givesMarkup(site: TextSite): boolean {
  if (site.primitive) return false;
  return partsOf(site).some((part) => findAll(part, ['JSXElement', 'JSXFragment', 'ArrayExpression']).length > 0
    || findAll(part, 'CallExpression').some(({ callee }) => is.MemberExpression(callee) && !callee.computed
      && is.Identifier(callee.property) && (callee.property.name === 'map' || callee.property.name === 'flatMap')));
}

/** `{ template, svg, print(plan, item, index) }`: a row with no instance, whose number the list writes (`flatList`). */
function emitFlatRow(
  template: Template, plan: TextSites, context: TextContext,
  params: readonly string[], declarations: readonly { readonly name: string; init(): Expression }[],
): Expression {
  return flatProgram(template, plan, { ...context, acted: { count: 0 }, numbering: { next: 1 } }, params,
    declarations.map(({ name, init }) => statement('const $$name = $$init;', { name, init: init() })));
}

/**
 * A stored JSX value's flat program (`RenderProgram.flat`), or null when it can hold an instance: it
 * writes the value's HTML from what the value captured, at `offset` in `values`.
 */
export function emitFlatProgram(
  template: Template, plan: TextSites, context: Omit<TextContext, 'view' | 'values'>,
  /** A leaf component's: its props from what the call captured. Its sites read those, not the values. */
  before?: (values: string, offset: string) => readonly Statement[],
): Expression | null {
  if (before === undefined ? !printsInPlace(template, plan.sites) : !printsFlat(template, plan.sites, context.rowComponents)
    || plan.sites.some((site) => site.kind !== 'ref' && context.evaluation.writes(site.expression))) return null;
  const { names } = context;
  const view = names.fresh('_view');
  const values = names.fresh('_values');
  const offset = names.fresh('_offset');
  return before === undefined
    ? flatProgram(template, plan, { ...context, view, values, offset }, [view, values, offset], [])
    : flatProgram(template, plan, { ...context, view, acted: { count: 0 }, numbering: { next: 1 } }, [view, values, offset], before(values, offset));
}

/**
 * A component's, as `flat-component.ts` gives its setup: `before`, which holds `calls` calls.
 */
export function emitFlatMarkup(
  template: Template, plan: TextSites, context: TextContext & { readonly acted: { count: number } }, params: readonly string[],
  before: readonly Statement[], calls: number,
): { readonly object: Expression; readonly print: Extract<Node, { type: 'BlockStatement' }> } {
  const program = (holdsOneValue(template, plan.sites) ? holderProgram(plan, context, params, before)
    : flatProgram(template, plan, context, params, before)) as Extract<Expression, { type: 'ObjectExpression' }>;
  program.properties = program.properties.map((entry) => (
    is.Property(entry) && is.Identifier(entry.key) && entry.key.name === 'sites'
      ? property('calls', numberLiteral(context.acted.count === 0 ? -1 : calls)) : entry));
  const { value } = program.properties.at(-1) as Extract<typeof program.properties[number], { type: 'Property' }>;
  const print = (value as Extract<Expression, { type: 'ArrowFunctionExpression' }>).body as Extract<Node, { type: 'BlockStatement' }>;
  return { object: program, print };
}

/** Whether a component's markup is one value: another component's call, or an element that waits for its data. */
export function holdsOneValue(template: Template, sites: readonly Site[]): boolean {
  if (template.roots.length !== 1 || template.nodes[template.roots[0]!]!.kind !== 'placeholder' || sites.length !== 1) return false;
  const site = sites[0]!;
  return site.kind === 'text' && site.leaf === undefined && site.parts === undefined && site.spread !== true && site.routeRegion !== true
    && is.JSXElement(unwrap(site.expression));
}

/** That component's program: it writes nothing itself. */
function holderProgram(plan: TextSites, context: TextContext, params: readonly string[], before: readonly Statement[]): Expression {
  const { names, view } = context;
  // The browser's fragment, the number of its empty view, and then the value's region.
  const value = expression('$$view.child(0, 2, $$value)', { view, value: evaluate(plan.sites[0]!, 0, plan, context) });
  return b.ObjectExpression({
    properties: [
      property('template', expression('null')), property('svg', expression('false')), property('sites', numberLiteral(1)),
      property('print', arrow([names.fresh('_plan'), ...params], [
        ...before, b.ReturnStatement({ argument: value }) as Statement,
      ])),
    ],
  });
}

/** `print(plan, …params)` gives the HTML; the plan is the one the list or the value takes. */
function flatProgram(
  template: Template, plan: TextSites, context: TextContext, params: readonly string[], before: readonly Statement[],
): Expression {
  const emitted = emitText(template, plan, { ...context, flat: true });
  const { print, prepare: [, ...rest] } = emitted;
  const { name, joined, described: { arguments: [described, svg] } } = ownPlan(emitted);
  return b.ObjectExpression({
    properties: [
      property('template', described as Expression),
      property('svg', (svg ?? expression('false')) as Expression),
      property('sites', numberLiteral(numbersOf(plan.sites, context.rowComponents))),
      property('print', arrow([name, ...params], [...rest, ...before, ...print, b.ReturnStatement({ argument: joined })])),
    ],
  });
}

function property(name: string, value: Expression) {
  return b.Property({
    key: b.Identifier({ name }), value, kind: 'init', method: false, shorthand: false, computed: false,
  }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number];
}

/** A conditional (`emitSites`): its branches are programs made once, which read the last choice. */
function emitConditional(
  site: ConditionalSite, html: string, nodes: TemplateNodes, context: TextContext, prepare: Statement[],
): Statement[] {
  const { names, runtime, view, replacements, versions } = context;
  const source = sourceOf(site, context.sourceSites, context.source);
  const chosen = names.fresh('_chosen');
  const used = usedBranchIndices(site.selection);
  const indexOnly = source === undefined && isIndexOnlySelection(site.selection)
    && site.branches.every((branch, index) => branch.template !== null || !used.has(index));
  const selection = emitSelection(site.selection, {
    names, runtime, replacements, versions, once: context.once,
    source: source === undefined ? undefined : { ...source, fallback: site.branches.length },
    indexOnly,
  });
  const { once: _once, select: _select, view: _view, whole: _whole, guards: _guards, ...branchContext } = context;
  const shownValue = () => expression('$$runtime.textBranch(() => $$chosen.value)', { runtime, chosen });
  const programs = site.branches.map((branch, index): Expression => {
    if (branch.template === null) return indexOnly && !used.has(index) ? expression('null') : shownValue();
    return emitTextProgram(branch.template, { sites: branch.sites }, branchContext, { values: names.fresh('_values') });
  });
  if (source !== undefined) programs.push(shownValue());

  const branches = names.fresh('_branches');
  prepare.push(
    ...selection.declarations,
    statement('let $$chosen;', { chosen }),
    statement('const $$branches = $$programs;', { branches, programs: b.ArrayExpression({ elements: programs }) }),
  );
  const selected = context.select === undefined ? selection.expression : context.select(site, selection.expression);
  // Only what selects the branch: each branch guards its own sites.
  const choice = guarded(site.expression, source === undefined ? selected : expression('$$view.choice($$selected)', { view, selected }),
    context, false, choosingActs(site, context.evaluation));
  const shown = expression(`$$view.cond($$k, ${indexOnly ? '$$chosen' : '$$chosen.index'}, $$branches)`, {
    view, k: numberLiteral(nodes.hole(site.node)), chosen, branches,
  });
  return [
    statement('$$chosen = $$choice;', { chosen, choice }),
    statement('const $$html = $$shown;', { html, shown: nodes.raw(site.node) ? expression('$$view.plain($$shown)', { view, shown }) : shown }),
  ];
}

/** A list's inputs, and the state its rows compare with their key (`RowListPlan.routes`). */
function listChanged(site: TextSite, rows: RowListPlan, context: TextContext): Expression {
  const routed = rows.routes.map(({ binding }) => binding);
  // A row's copy reads a routed binding of another owner untracked, so nothing says when it changed.
  const seen = context.bitmask === undefined ? [] : routed.filter((binding) => bitmaskTest(context.bitmask!, [binding]) !== null);
  if (seen.length < routed.length || context.given !== undefined) return expression(context.given === undefined ? 'true' : `${context.given}.fresh`);
  const own = inputsChanged([site.expression], context);
  if (seen.length === 0) return own;
  return expression('$$own || $$routes', { own, routes: expression(bitmaskTest(context.bitmask!, seen)!) });
}

/** Whether evaluating a handler, a key or an overwritten attribute can do nothing but give its value. */
export function isInert(node: Node): boolean {
  const value = unwrap(node);
  if (is.ArrowFunctionExpression(value) || is.FunctionExpression(value) || is.Identifier(value) || is.Literal(value)) return true;
  return is.ConditionalExpression(value) && isInert(value.test) && isInert(value.consequent) && isInert(value.alternate);
}

/** A run of consecutive sibling route regions inside one element, dispatched in O(1) via `routeSwitch`. */
interface TextRouteRun {
  readonly sites: readonly { readonly site: TextSite; readonly id: string }[];
}

function staticRouteRegionId(expr: Expression): string | null {
  const unwrapped = unwrap(expr);
  if (!is.LogicalExpression(unwrapped) || unwrapped.operator !== '&&') return null;
  const left = unwrap(unwrapped.left);
  if (!is.CallExpression(left) || left.arguments.length !== 1) return null;
  const arg = left.arguments[0]!;
  return is.Literal(arg) && typeof arg.value === 'string' ? arg.value : null;
}

function findTextRouteRuns(
  template: Template,
  plan: TextSites,
  last: ReadonlyMap<string, Site>,
  context: TextContext,
): { readonly byStart: ReadonlyMap<number, TextRouteRun>; readonly skippedNodes: ReadonlySet<number> } {
  const byStart = new Map<number, TextRouteRun>();
  const skippedNodes = new Set<number>();
  if (context.flat === true || context.values !== undefined) return { byStart, skippedNodes };

  const roots = new Set(template.roots);
  const parentOf = new Map<number, { readonly parent: number; readonly childIndex: number }>();
  const rawParents = new Set<number>();
  const markRaw = (index: number, raw: boolean): void => {
    const node = template.nodes[index]!;
    if (node.kind !== 'element') return;
    const isRaw = raw || isRawText(node.tag);
    if (isRaw) rawParents.add(index);
    for (let childIndex = 0; childIndex < node.children.length; childIndex++) {
      const child = node.children[childIndex]!;
      parentOf.set(child, { parent: index, childIndex });
      markRaw(child, isRaw);
    }
  };
  for (const root of template.roots) markRaw(root, false);

  let start = -1;
  let parent = -1;
  let lastChildIndex = -1;
  let entries: { readonly site: TextSite; readonly id: string }[] = [];
  let seenIds = new Set<string>();

  const flush = (): void => {
    if (entries.length >= 2) {
      byStart.set(start, { sites: entries });
      for (let i = 1; i < entries.length; i++) skippedNodes.add(entries[i]!.site.node);
    }
    start = -1;
    parent = -1;
    lastChildIndex = -1;
    entries = [];
    seenIds = new Set();
  };

  for (let index = 0; index < plan.sites.length; index++) {
    const site = plan.sites[index]!;
    const eligible = site.kind === 'text'
      && site.routeRegion === true
      && site.parts === undefined
      && site.leaf === undefined
      && site.listStrategy !== 'rows'
      && !site.primitive
      && last.get(siteKey(site)) === site
      && !roots.has(site.node)
      && plan.convertingSites?.has(site.expression) !== true;
    const info = eligible ? parentOf.get(site.node) : undefined;
    const id = eligible && info !== undefined && !rawParents.has(info.parent)
      ? staticRouteRegionId(site.expression)
      : null;

    if (id === null || info === undefined) {
      flush();
      continue;
    }
    if (entries.length > 0 && info.parent === parent && info.childIndex === lastChildIndex + 1 && !seenIds.has(id)) {
      entries.push({ site: site as TextSite, id });
      seenIds.add(id);
      lastChildIndex = info.childIndex;
    } else {
      flush();
      start = index;
      parent = info.parent;
      lastChildIndex = info.childIndex;
      entries = [{ site: site as TextSite, id }];
      seenIds = new Set([id]);
    }
  }
  flush();
  return { byStart, skippedNodes };
}

function emitTextRouteRun(
  run: TextRouteRun,
  html: string,
  nodes: TemplateNodes,
  context: TextContext,
  prepare: Statement[],
): Statement[] {
  const { names, view } = context;
  const routeSwitchName = names.importFrom('@auwla/router/internal', 'routeSwitch', '_routeSwitch');
  const mapName = names.fresh('_routeMap');
  const pairs = run.sites.map(({ id }, index) => b.ArrayExpression({
    elements: [stringLiteral(id), numberLiteral(index)],
  }));
  names.hoisted.push(statement('const $$map = new Map($$pairs);', {
    map: mapName,
    pairs: b.ArrayExpression({ elements: pairs }),
  }));

  const indexParam = names.fresh('_i');
  const renderName = names.fresh('_route');
  const renderCases = run.sites.map(({ site }, index) => b.SwitchCase({
    test: numberLiteral(index),
    consequent: [b.ReturnStatement({ argument: copy(siteValue(site), context.replacements) }) as Statement],
  }));
  prepare.push(statement('const $$render = $$fn;', {
    render: renderName,
    fn: arrow([indexParam], [b.SwitchStatement({
      discriminant: b.Identifier({ name: indexParam }),
      cases: renderCases,
    }) as Statement]),
  }));

  const changedCases: Extract<Node, { type: 'SwitchCase' }>[] = [];
  for (let index = 0; index < run.sites.length; index++) {
    const test = inputsChanged([run.sites[index]!.site.expression], context);
    if (is.Literal(test) && test.value === false) continue;
    changedCases.push(b.SwitchCase({
      test: numberLiteral(index),
      consequent: [b.ReturnStatement({ argument: test }) as Statement],
    }));
  }
  let changedName: string | null = null;
  if (changedCases.length > 0) {
    const changedParam = names.fresh('_i');
    changedName = names.fresh('_routeChanged');
    changedCases.push(b.SwitchCase({
      test: null,
      consequent: [b.ReturnStatement({ argument: expression('false') }) as Statement],
    }));
    prepare.push(statement('const $$changed = $$fn;', {
      changed: changedName,
      fn: arrow([changedParam], [b.SwitchStatement({
        discriminant: b.Identifier({ name: changedParam }),
        cases: changedCases,
      }) as Statement]),
    }));
  }

  const switchCall = expression('$$fn($$map)', { fn: routeSwitchName, map: mapName });
  const matched = context.guards === undefined
    ? switchCall
    : expression('$$view.same($$n, false) ? $$view.was : $$view.keep($$n, $$call)', {
      view, n: numberLiteral(context.guards.count++), call: switchCall,
    });
  const k = numberLiteral(nodes.hole(run.sites[0]!.site.node));
  const count = numberLiteral(run.sites.length);
  const shown = changedName === null
    ? expression('$$view.routeRun($$k, $$count, $$matched, $$render)', {
      view, k, count, matched, render: renderName,
    })
    : expression('$$view.routeRun($$k, $$count, $$matched, $$render, $$changed)', {
      view, k, count, matched, render: renderName, changed: changedName,
    });
  return [statement('const $$html = $$shown;', { html, shown })];
}

/** Duplicate attributes are all evaluated, but only the last reaches the page. */
function lastSites(sites: readonly Site[]): ReadonlyMap<string, Site> {
  return new Map(sites.map((site) => [siteKey(site), site]));
}

// -------------------------------------------------------------------------------------------------
// The template
// -------------------------------------------------------------------------------------------------

function isRawText(tag: string): boolean {
  return tag === 'script' || tag === 'style';
}

/** A template's nodes as its text program and the server number and cut them. */
class TemplateNodes {
  /** Document order: the roots first to last, each node before its children (`emitViewNodes`). */
  readonly #holes = new Map<number, number>();
  readonly #cuts = new Map<number, Cut>();
  readonly #raw = new Set<number>();
  readonly #texts: ReadonlySet<number>;
  readonly #submits: ReadonlySet<number>;

  constructor(
    private readonly template: Template,
    private readonly sites: readonly Site[],
    skippedNodes: ReadonlySet<number> = new Set(),
  ) {
    this.#texts = new Set(sites.filter((site) => site.kind === 'text').map((site) => site.node));
    this.#submits = new Set(sites.filter((site) => site.kind === 'event' && site.event === 'submit').map((site) => site.node));
    const written = new Map<number, Site[]>();
    for (const site of sites) {
      if (site.kind !== 'attribute' && site.kind !== 'property') continue;
      const list = written.get(site.node);
      if (list === undefined) written.set(site.node, [site]);
      else list.push(site);
    }
    const visit = (index: number, raw: boolean): void => {
      this.#holes.set(index, this.#holes.size);
      const node = template.nodes[index]!;
      if (raw) this.#raw.add(index);
      if (node.kind === 'placeholder') {
        this.#cuts.set(index, skippedNodes.has(index) ? '.' : this.#texts.has(index) ? 't' : 'c');
        return;
      }
      if (node.kind === 'text') {
        // An empty root text is a creation of its own, which only its number shows.
        this.#cuts.set(index, node.text === '' && template.roots.includes(index) ? 't' : '.');
        return;
      }
      this.#cuts.set(index, elementCut(node.tag, written.get(index) ?? [], this.submits(index),
        isRawText(node.tag) && node.children.some((child) => template.nodes[child]!.kind === 'placeholder')));
      for (const child of node.children) visit(child, isRawText(node.tag));
    };
    for (const root of template.roots) visit(root, false);
  }

  hole(index: number): number {
    return this.#holes.get(index)!;
  }

  cutOf(index: number): Cut {
    return this.#cuts.get(index)!;
  }

  rootOf(index: number): number {
    return this.template.roots.indexOf(index);
  }

  /** Whether a node is the text of a `<script>` or `<style>`, written without escaping. */
  raw(index: number): boolean {
    return this.#raw.has(index);
  }

  /** Whether a form's submit is handled, which keeps it from submitting before then (`submit-guard.ts`). */
  submits(index: number): boolean {
    const node = this.template.nodes[index]!;
    return node.kind === 'element' && node.tag === 'form' && this.#submits.has(index);
  }

  /** The module's template, shared by programs that describe and cut theirs alike. */
  name(context: Pick<TextContext, 'names' | 'runtime' | 'whole'>): string {
    const { names, runtime } = context;
    const { template } = this;
    const roots = b.ArrayExpression({ elements: template.roots.map((root) => describe(template, root, this.#texts)) });
    const cuts = [...this.#holes.keys()].map((index) => this.#cuts.get(index)!).join('');
    const together = context.whole === true && template.roots.length > 1;
    const slotted = new Set(this.sites.filter((site) => site.kind === 'text' || site.kind === 'conditional').map((site) => site.node));
    const fragments = together ? 0 : template.roots.filter((root) => slotted.has(root)).length;
    const shape = `text:${JSON.stringify(roots)}:${cuts}:${fragments}`;
    let name = names.templates.get(shape);
    if (name === undefined) {
      name = names.fresh('_text');
      names.templates.set(shape, name);
      names.hoisted.push(statement('const $$name = $$runtime.createTextTemplate($$roots, $$cuts, $$fragments);', {
        name, runtime, roots, cuts: stringLiteral(cuts), fragments: numberLiteral(fragments),
      }));
    }
    return name;
  }
}

function elementCut(tag: string, written: readonly Site[], submits: boolean, rawChildren: boolean): Cut {
  if (rawChildren) return 'h';
  for (const site of written) {
    if (site.kind === 'property') {
      if (site.name === 'innerHTML' || (site.name === 'value' && (tag === 'textarea' || tag === 'select'))) return 'h';
    }
    // A server function as a form's action adds hidden fields to it (`server-form-action.ts`).
    if (site.kind === 'attribute' && site.name === 'action') return 'h';
  }
  return written.length > 0 || submits ? 'o' : '.';
}

/** `const _plan = _view.plan(_text);`, in SVG when the template is and nothing around it decides. */
function planStatement(plan: string, name: string, template: Template, context: TextContext): Statement {
  return template.namespace === 'svg' && inheritedNodes(template).size === 0
    ? statement('const $$plan = $$view.plan($$name, true);', { plan, view: context.view, name })
    : statement('const $$plan = $$view.plan($$name);', { plan, view: context.view, name });
}

// -------------------------------------------------------------------------------------------------
// Joining
// -------------------------------------------------------------------------------------------------

/** The page's HTML in document order: constants, and what is written between them. */
class Parts {
  #expressions: Expression[] = [];
  /** The next constant, which follows the last cut. */
  #static = 0;

  constructor(private readonly statics: string) {}

  /** Something written, then the constant after it. */
  cut(value: string | Expression): void {
    this.#expressions.push(typeof value === 'string' ? expression(value) : value);
    this.#next();
  }

  /** Something written with the constant after it (`TextPlan.classTag`). */
  merged(value: (nextStatic: number) => string): void {
    this.#static++;
    this.#expressions.push(expression(value(this.#static)));
  }

  #next(): void {
    this.#static++;
    this.#expressions.push(expression('$$statics[$$index]', { statics: this.statics, index: numberLiteral(this.#static) }));
  }

  /** A start tag whose children, with the constant after it, are written apart (`nested`). */
  open(value: string): void {
    this.#expressions.push(expression(value));
  }

  /** What `write` writes, apart, starting with the constant after the last cut. */
  nested(write: () => void): Expression {
    const outer = this.#expressions;
    this.#expressions = [];
    this.#next();
    write();
    const inner = this.html();
    this.#expressions = outer;
    return inner;
  }

  html(): Expression {
    const expressions = this.#expressions;
    return b.TemplateLiteral({
      quasis: Array.from({ length: expressions.length + 1 }, (_, index) => b.TemplateElement({
        value: { raw: '', cooked: '' }, tail: index === expressions.length,
      })),
      expressions,
    });
  }
}

function arrow(params: readonly string[], body: Expression | readonly Statement[]): Expression {
  const block = Array.isArray(body);
  return b.ArrowFunctionExpression({
    id: null,
    params: params.map((name) => b.Identifier({ name })),
    body: block ? b.BlockStatement({ body: [...body as readonly Statement[]] }) : body as Expression,
    async: false,
    generator: false,
    expression: !block,
  });
}
