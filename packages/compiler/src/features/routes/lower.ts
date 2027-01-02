/**
 * Routes, lowered to ordinary JSX before analysis (`wiki/compiler/routes.md`). After this, every
 * later stage sees a conditional, a key and an attribute, so a route region gets the same
 * tracking, adoption and delivery as any conditional:
 *
 *     <main>                                    <main>
 *       <Home route="/" />                         {$routeRegion("…/Home:%2F") && <Home key={$routeRegion("…/Home:%2F")} />}
 *       <a route-to="/about">About</a>             <a href="/about">About</a>
 *     </main>                                   </main>
 *
 * - `routeRegion(id)` (`router/src/route-reads.ts`) is the region's identity while its route
 *   matches, and null otherwise. The compiler runs a call it cannot see into inside a tracked
 *   computation, and the router reports the read there, so the region follows navigation with no
 *   special case here. Keying the content by the identity remounts it on a new path, so
 *   `/story/1` → `/story/2` starts `Story` afresh, while a layout above stays mounted.
 * - `route-to` becomes `href`, built by `buildRoutePath` when it has params, a query or a hash.
 *   The router's click handler makes a click on it navigate in place.
 * - The module of each root component (one no other component calls) installs the route table
 *   at its top, before anything in it can render.
 * - A component rendered in several route contexts (`graph.ts`) reads its context from the
 *   hidden prop `route:context`, which callers pass and elements never take as an attribute
 *   (`runtime/src/dom-props.ts`).
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import { pathOf } from '../../core/syntax';
import { CompileError, type Explanation } from '../../core/diagnostics';
import type { Module } from '../../core/resolve';
import type { FunctionNode } from '../../core/resolve/functions';
import { applyEditsWithOrigin, TracedText, type Edit, type TextOrigin } from '../../core/parse/text-edits';

/** A module's lowered text, and where each part of it was in the text analyzed first. */
export interface LoweredText {
  readonly text: string;
  readonly origin: TextOrigin;
}
import { attributeNamed, staticString, type JsxAttribute, type JsxElement, type RouteLink, type RouteTemplate } from './collect';
import { instanceId, type RouteGraph, type RouteInstance } from './graph';
import { checkPattern, parameterNames } from './patterns';
import { isServerOnlyImport, type RoutedPreparation } from './routed';
import type { PrintedRouteSplit, RouteSplit } from './split';
import { relativeModule } from '../../core/resolve/imports';
import type { CompileModulesOptions } from '../../options';
import { mountedPath, routeBase } from './base';

const INTERNAL = '@auwla/router/internal';
const DATA_INTERNAL = '@auwla/data/internal';

/** The hidden prop that carries a route context into a component rendered in several. */
const CONTEXT_PROP = 'route:context';

/** The lowered program: each module's text, and what its printed module must split (`split.ts`). */
export interface LoweredRoutes {
  /** A module with nothing to lower is left out. */
  readonly texts: Map<Module, LoweredText>;
  /** By the importer's path. */
  readonly splits: Map<string, readonly PrintedRouteSplit[]>;
}

export function lowerRouteModules(
  graph: RouteGraph,
  links: readonly RouteLink[],
  modules: readonly Module[],
  splits: readonly RouteSplit[],
  options: CompileModulesOptions,
  scrollScopes: boolean,
): LoweredRoutes {
  const known = new Map(graph.instances.map((instance) => [instance.fullPattern, instance]));
  const texts = new Map<Module, LoweredText>();
  const printed = new Map<string, readonly PrintedRouteSplit[]>();

  for (const module of modules) {
    const lowering = new ModuleLowering(module, graph, known, splits, options, scrollScopes);
    const text = lowering.run(links.filter((link) => link.module === module));
    if (text !== null) texts.set(module, text);
    if (lowering.splits.length > 0) printed.set(pathOf(module), lowering.splits);
  }

  return { texts, splits: printed };
}

class ModuleLowering {
  readonly #edits: Edit[] = [];
  /** Imports this module needs, by `module\0name`: what to import and its local name. */
  readonly #imports = new Map<string, { from: string; name: string; local: string }>();
  /** The local name holding each dynamic component's route context. */
  readonly #contextReads = new Map<FunctionNode, string>();
  /** The imports of this module that load with their routes, as its printed module needs them. */
  readonly splits: PrintedRouteSplit[] = [];

  constructor(
    private readonly module: Module,
    private readonly graph: RouteGraph,
    private readonly known: ReadonlyMap<string, RouteInstance>,
    private readonly routeSplits: readonly RouteSplit[],
    private readonly options: CompileModulesOptions,
    private readonly scrollScopes: boolean,
  ) {}

  run(links: readonly RouteLink[]): LoweredText | null {
    const templates = this.graph.templates.filter((template) => template.module === this.module);
    const calls = this.graph.calls.filter((call) => call.module === this.module && this.graph.dynamic.has(call.callee));
    const preparations = this.graph.preparations.filter((preparation) => preparation.module === this.module);
    const roots = [...this.graph.roots].filter((fn) => templates.some((template) => template.owner === fn)
      || this.graph.calls.some((call) => call.module === this.module && call.owner === fn));

    if (templates.length === 0 && calls.length === 0 && links.length === 0 && roots.length === 0 && preparations.length === 0) {
      return null;
    }

    // Registrations before the table, at the same place: the first route's preparations, which
    // the table may wait for, must exist by then.
    for (const preparation of preparations) this.#preparation(preparation);
    if (roots.length > 0) this.#installTable();
    for (const fn of this.graph.dynamic) {
      if (this.#ownedHere(fn)) this.#readContext(fn);
    }
    // In source order, so an element's closing text lands before a following sibling's opening.
    for (const template of templates) this.#region(template);
    for (const call of calls) this.#passContext(call.element, call.route, call.owner);
    for (const link of links) this.#link(link);
    // The router's reader, which the printed module calls where it used a split import.
    for (const split of this.routeSplits) {
      if (split.importer !== this.module || this.options.routedEnvironment !== 'client') continue;
      this.splits.push({ local: split.local, key: split.key, reader: this.#import('readRouteComponent') });
    }

    // Imports are hoisted, so the end of the module keeps every authored offset in place.
    const end = this.module.source.length;
    for (const from of new Set([...this.#imports.values()].map((entry) => entry.from))) {
      const names = [...this.#imports.values()].filter((entry) => entry.from === from).map((entry) => `${entry.name} as ${entry.local}`);
      this.#edits.push({ start: end, end, text: `\nimport { ${names.join(', ')} } from '${from}';\n` });
    }
    // Last, so it applies first: a dropped import can start where the registrations are
    // inserted, and must go before they are (`applyEdits` applies the latest edit at a place first).
    this.#dropServerImports(preparations);
    return applyEditsWithOrigin(this.module.source, this.#edits);
  }

  /**
   * `const page = $routed(callback)` → `const page = $readRoutedPreparation(id)`, with the callback
   * registered at the top of the module. A client build keeps only a server-backed one's id.
   */
  #preparation(preparation: RoutedPreparation): void {
    // Traced, so the moved callback keeps its authored positions in source maps.
    const fields: (string | TracedText)[] = [`id: ${JSON.stringify(preparation.id)}, server: ${preparation.server}`];
    if (!(this.options.routedEnvironment === 'client' && preparation.server)) {
      const callback = preparation.callback;
      if (preparation.sources.length === 0) {
        fields.push(', prepare: ', TracedText.kept(this.module.source, callback.start, callback.end));
      } else {
        fields.push(`, prepare: ${this.#import('withRoutedSources', DATA_INTERNAL)}(`, this.#settlingCallback(preparation), ')');
        fields.push(`, settle: ${this.#import('settleRoutedValue', DATA_INTERNAL)}`);
      }
    }
    const registration = TracedText.join([`${this.#import('registerRoutedPreparation')}({ `, ...fields, ' });\n']);
    this.#edits.push({ start: 0, end: 0, text: registration.text, traced: registration });
    this.#edits.push({
      start: preparation.call.start, end: preparation.call.end,
      text: `${this.#import('readRoutedPreparation')}(${JSON.stringify(preparation.id)})`,
    });
  }

  /**
   * The callback with each source it makes settled where it is made (`await read(source)`), so
   * what it computes, caches and returns is data: async, and given `read` after its context.
   */
  #settlingCallback(preparation: RoutedPreparation): TracedText {
    const callback = preparation.callback;
    const text = this.#slice(callback);
    let read = '_routedRead';
    while (text.includes(read)) read += '_';

    // Offsets in the module, so the result traces back to it.
    const edits: Edit[] = [];
    if (!callback.async) edits.push({ start: callback.start, end: callback.start, text: 'async ' });
    if (callback.params.length === 0) {
      const open = callback.start + text.indexOf('(');
      edits.push({ start: open + 1, end: open + 1, text: `_routedContext, ${read}` });
    } else {
      edits.push({ start: callback.params[0]!.end, end: callback.params[0]!.end, text: `, ${read}` });
    }
    for (const call of preparation.sources) {
      edits.push({ start: call.start, end: call.start, text: `(await ${read}(` });
      edits.push({ start: call.end, end: call.end, text: '))' });
    }
    return TracedText.edited(this.module.source, edits, callback.start, callback.end);
  }

  /**
   * A client build drops imports that only server-backed `$routed` callbacks read (`#server/*`,
   * `@auwla/server`, and any other helper import used exclusively inside dropped server bodies).
   * A declaration goes whole when every specifier is dropped, or keeps only the remaining specifiers.
   */
  #dropServerImports(preparations: readonly RoutedPreparation[]): void {
    if (this.options.routedEnvironment !== 'client') return;
    const dropped = preparations.filter((preparation) => preparation.server);
    if (dropped.length === 0) return;
    const insideDropped = (node: Node) => dropped.some((preparation) => {
      return node.start >= preparation.callback.start && node.end <= preparation.callback.end;
    });

    for (const declaration of this.module.program.body) {
      if (!is.ImportDeclaration(declaration) || declaration.importKind === 'type' || declaration.specifiers.length === 0) {
        continue;
      }
      const serverOnlyModule = isServerOnlyImport(String(declaration.source.value));
      const kept = declaration.specifiers.filter((specifier) => {
        if ('importKind' in specifier && specifier.importKind === 'type') return true;
        const binding = this.module.bindingOf(specifier.local);
        if (binding === null) return true;
        const valueRefs = binding.references.filter((reference) => !reference.inTypePosition);
        const usedInDropped = valueRefs.some((reference) => insideDropped(reference.node));
        if (!serverOnlyModule && !usedInDropped) return true;
        return !valueRefs.every((reference) => insideDropped(reference.node));
      });

      if (kept.length === declaration.specifiers.length) continue;
      if (kept.length === 0) {
        this.#edits.push({ start: declaration.start, end: declaration.end, text: '' });
        continue;
      }

      const defaultSpec = kept.find((specifier) => is.ImportDefaultSpecifier(specifier));
      const namespaceSpec = kept.find((specifier) => is.ImportNamespaceSpecifier(specifier));
      const namedSpecs = kept.filter((specifier) => is.ImportSpecifier(specifier));
      const clauses: string[] = [];
      if (defaultSpec !== undefined) clauses.push(this.#slice(defaultSpec));
      if (namespaceSpec !== undefined) clauses.push(this.#slice(namespaceSpec));
      if (namedSpecs.length > 0) {
        clauses.push(`{ ${namedSpecs.map((specifier) => this.#slice(specifier)).join(', ')} }`);
      }
      this.#edits.push({
        start: declaration.start,
        end: declaration.end,
        text: `import ${clauses.join(', ')} from ${this.#slice(declaration.source)};`,
      });
    }
  }

  #slice(node: Node): string {
    return this.module.source.slice(node.start, node.end);
  }

  /** `<X route="/p" …>` → `{$routeRegion(id) && <X key={$routeRegion(id)} …>}`. */
  #region(template: RouteTemplate): void {
    const read = `${this.#import('routeRegion')}(${this.#instance(template)})`;
    this.#edits.push({ start: template.attribute.start, end: template.attribute.end, text: `key={${read}}` });
    // Read by the server from the route table (`#metadata`), never an attribute or a prop.
    if (template.status !== null) {
      this.#edits.push({ start: template.status.attribute.start, end: template.status.attribute.end, text: '' });
    }

    const parent = this.module.parentOf(template.element);
    const inJsx = is.JSXElement(parent) || is.JSXFragment(parent);
    const fence = this.scrollScopes ? `${this.#import('scrollRoute')}(${this.#instance(template)}, ` : '';
    this.#edits.push({ start: template.element.start, end: template.element.start, text: `${inJsx ? '{' : '('}${read} && ${fence}` });
    this.#edits.push({ start: template.element.end, end: template.element.end, text: `${fence ? ')' : ''}${inJsx ? '}' : ')'}` });
  }

  /** The expression of a template's instance id inside its component's context. */
  #instance(template: RouteTemplate): string {
    const read = this.#contextReads.get(template.owner);
    if (read !== undefined) {
      return `(${read} === void 0 ? "" : ${read} + ">>") + ${JSON.stringify(template.id)}`;
    }
    const [context] = this.graph.contexts.get(template.owner) ?? [undefined];
    return JSON.stringify(instanceId(context, template.id));
  }

  /** Pass a call of a dynamic component the route around it, last so it wins over a spread. */
  #passContext(element: JsxElement, route: RouteTemplate | null, owner: FunctionNode | null): void {
    let context: string | undefined;
    if (route !== null) {
      context = this.#instance(route);
    } else if (owner !== null && this.#contextReads.has(owner)) {
      context = this.#contextReads.get(owner);
    } else if (owner !== null) {
      const [only] = this.graph.contexts.get(owner) ?? [undefined];
      context = only === undefined ? undefined : JSON.stringify(only);
    }
    if (context === undefined) return;

    const opening = element.openingElement;
    const at = opening.selfClosing ? this.module.source.lastIndexOf('/', opening.end - 1) : opening.end - 1;
    this.#edits.push({ start: at, end: at, text: ` ${CONTEXT_PROP}={${context}} ` });
  }

  /** Give a dynamic component a name for its `route:context` prop. */
  #readContext(fn: FunctionNode): void {
    const param = fn.params[0];
    if (param !== undefined && is.Identifier(param)) {
      this.#contextReads.set(fn, `${param.name}[${JSON.stringify(CONTEXT_PROP)}]`);
      return;
    }

    const local = this.#freshName('$routeContext');
    const entry = `${JSON.stringify(CONTEXT_PROP)}: ${local}`;
    this.#contextReads.set(fn, local);
    const pattern = param === undefined ? null
      : is.ObjectPattern(param) ? param
      : is.AssignmentPattern(param) && is.ObjectPattern(param.left) ? param.left
      : undefined;

    if (pattern === undefined) {
      throw this.#error({
        what: 'This component\'s props parameter is neither a name nor a destructured object',
        why: 'The component is shown under more than one route, so the compiler passes it which route it is under as a prop, '
          + 'and it can add that prop only to a plain name or a destructuring pattern.',
        fix: 'Take the props as a name, or destructure them with `{ … }`.',
        example: { before: 'function Panel([first])', after: 'function Panel(props)' },
        code: 'AW-R009',
      }, param!);
    }
    if (pattern === null) {
      const open = this.module.source.indexOf('(', fn.id?.end ?? fn.start);
      this.#edits.push({ start: open + 1, end: open + 1, text: `{ ${entry} }` });
      return;
    }
    // Before a rest element, which the key then stays out of.
    const rest = pattern.properties.find((property) => is.RestElement(property));
    if (rest !== undefined) {
      this.#edits.push({ start: rest.start, end: rest.start, text: `${entry}, ` });
    } else if (pattern.properties.length > 0) {
      const last = pattern.properties.at(-1)!;
      this.#edits.push({ start: last.end, end: last.end, text: `, ${entry}` });
    } else {
      this.#edits.push({ start: pattern.start + 1, end: pattern.start + 1, text: ` ${entry} ` });
    }
  }

  /** `route-to="/p"` → `href="/p"`; the object form builds the path with its params. */
  #link(link: RouteLink): void {
    const { element, attribute } = link;
    const name = element.openingElement.name;
    const fail = (explanation: Explanation) => this.#error(explanation, attribute);
    const tag = is.JSXIdentifier(name) ? name.name : this.module.source.slice(name.start, name.end);

    if (!is.JSXIdentifier(name) || name.name !== 'a') {
      const component = /^[A-Z]/.test(tag) || !is.JSXIdentifier(name);
      throw fail({
        what: `\`route-to\` is on <${tag}>, not on an <a>`,
        why: component
          ? '`route-to` becomes the link\'s `href`, which the compiler writes on an <a> it can see; a component decides for itself what it renders.'
          : '`route-to` becomes the link\'s `href`, and only an <a> follows an `href`, opens in a new tab and is announced as a link.',
        fix: component
          ? 'Put `route-to` on the <a> inside the component, or pass the path as a prop and write `<a route-to=…>` there.'
          : 'Use an <a>, styled as you like. To go somewhere from a button\'s handler, call `navigate()` there.',
        example: component
          ? { before: `<${tag} route-to="/settings" />`, after: '<a route-to="/settings">Settings</a>' }
          : { before: `<${tag} route-to="/settings">Settings</${tag}>`, after: '<a route-to="/settings">Settings</a>' },
        code: 'AW-R010',
      });
    }
    if (element.openingElement.attributes.some((entry) => is.JSXSpreadAttribute(entry))) {
      throw fail({
        what: 'An <a> with `route-to` also spreads props (`{...props}`)',
        why: 'The compiler writes the link\'s `href` from `route-to`, and a spread could replace it with another `href` while the app runs.',
        fix: 'List the attributes the link needs instead of spreading them.',
        example: { before: '<a route-to="/home" {...props}>Home</a>', after: '<a route-to="/home" class={props.class}>Home</a>' },
        code: 'AW-R010',
      });
    }
    if (attributeNamed(element, 'href') !== undefined) {
      throw fail({
        what: 'An <a> has both `route-to` and `href`',
        why: '`route-to` writes the link\'s `href` itself, so the two would set the same attribute.',
        fix: 'Keep `route-to` for a page of this app, or `href` for anywhere else.',
        example: { before: '<a route-to="/about" href="/about">About</a>', after: '<a route-to="/about">About</a>' },
        code: 'AW-R010',
      });
    }

    const target = this.#target(attribute);
    const instance = this.known.get(target.path);
    if (instance === undefined) {
      throw fail({
        what: `\`route-to\` links to '${target.path}', which no route declares`,
        why: '`route-to` checks each link against the app\'s routes when it is built, so a link to a page that doesn\'t exist is caught here.',
        fix: `Link to a path one of your \`route\` attributes declares, or add a route for '${target.path}'. For a page outside this app, use \`href\`.`,
        code: 'AW-R011',
      });
    }
    const required = parameterNames(instance.fullPattern);
    if (target.options === null && required.length > 0) {
      throw fail({
        what: `\`route-to\` links to '${target.path}' without its ${required.length === 1 ? 'parameter' : 'parameters'} ${required.map((entry) => `'${entry}'`).join(', ')}`,
        why: 'A parameter such as \':id\' stands for a value, and a plain string can\'t say which value to put there.',
        fix: 'Give the path and the values in an object.',
        example: {
          before: `route-to="${target.path}"`,
          after: `route-to={{ path: '${target.path}', params: { ${required.map((entry) => `${entry === '*' ? "'*'" : entry}: …`).join(', ')} } }}`,
        },
        code: 'AW-R012',
      });
    }

    // Below a base, the link carries it (`base.ts`).
    const base = routeBase(this.options.base, pathOf(this.module));
    let href: string;
    if (target.options === null) {
      href = JSON.stringify(mountedPath(base, target.path));
    } else {
      const value = (key: string) => {
        const node = target.options!.get(key);
        return node === undefined ? 'void 0' : this.module.source.slice(node.start, node.end);
      };
      const build = `${this.#import('buildRoutePath')}(${JSON.stringify(target.path)}, ${value('params')}, ${value('query')}, ${value('hash')})`;
      // The built path starts with `/`; the root with a query comes out as `/app/?…`, which the
      // router reads as `/`.
      href = base === null ? build : `${JSON.stringify(base)} + ${build}`;
    }
    // The link to the page being shown is marked `aria-current="page"`, which screen readers
    // announce and CSS can style, unless the author set it themselves (a section that covers
    // several pages).
    const current = attributeNamed(element, 'aria-current') === undefined
      ? ` aria-current={${this.#import('currentPage')}(${href})}`
      : '';
    const written = target.options === null ? `href=${href}` : `href={${href}}`;
    this.#edits.push({ start: attribute.start, end: attribute.end, text: `${written}${current}` });
  }

  /** A link's destination: a static path, and for the object form its `params`, `query` and `hash`. */
  #target(attribute: JsxAttribute): { path: string; options: Map<string, Node> | null } {
    const fail = (explanation: Explanation) => this.#error(explanation, attribute);
    const direct = staticString(attribute);
    if (direct !== null) {
      const checked = checkPattern(direct);
      if ('error' in checked) throw fail(checked.error);
      return { path: checked.pattern, options: null };
    }

    const checkedWhenBuilt = 'Each `route-to` is checked against the app\'s routes when the app is built, so its path and the names of its params have to be written out.';
    const object = is.JSXExpressionContainer(attribute.value) ? attribute.value.expression : null;
    if (object === null || !is.ObjectExpression(object)) {
      throw fail({
        what: '`route-to` is given a value worked out while the app runs',
        why: checkedWhenBuilt,
        fix: 'Write the route as a string, or as an object whose `path` is a string and whose values may vary.',
        example: { before: 'route-to={`/posts/${post.id}`}', after: "route-to={{ path: '/posts/:id', params: { id: post.id } }}" },
        code: 'AW-R012',
      });
    }
    const entries = staticEntries(object, fail, 'the `route-to` object', checkedWhenBuilt);
    for (const key of entries.keys()) {
      if (!['path', 'params', 'query', 'hash'].includes(key)) {
        throw fail({
          what: `The \`route-to\` object has a \`${key}\` field`,
          why: 'A link\'s destination is made of its `path`, `params`, `query` and `hash`, and nothing else would reach the URL.',
          fix: `Remove \`${key}\`, or move it into \`query\` if it belongs in the URL.`,
          example: { before: `{ path: '/search', ${key}: value }`, after: `{ path: '/search', query: { ${key}: value } }` },
          code: 'AW-R012',
        });
      }
    }

    const pathNode = entries.get('path');
    if (pathNode === undefined || !is.Literal(pathNode) || typeof pathNode.value !== 'string') {
      throw fail({
        what: pathNode === undefined ? 'The `route-to` object has no `path`' : 'The `route-to` object\'s `path` isn\'t a plain string',
        why: checkedWhenBuilt,
        fix: 'Give `path` as a string naming one of your routes; put the parts that vary in `params`.',
        example: { before: '{ path: base + id }', after: "{ path: '/posts/:id', params: { id } }" },
        code: 'AW-R012',
      });
    }
    const checked = checkPattern(pathNode.value);
    if ('error' in checked) throw fail(checked.error);

    const expected = parameterNames(checked.pattern);
    const params = entries.get('params');
    const shape = `{ ${expected.map((entry) => `${entry === '*' ? "'*'" : entry}: …`).join(', ')} }`;
    if (expected.length > 0 && params === undefined) {
      throw fail({
        what: `The \`route-to\` object for '${checked.pattern}' has no \`params\``,
        why: `The route has ${expected.map((entry) => `'${entry}'`).join(', ')}, which stand for values the link has to give.`,
        fix: 'Add `params` with a value for each.',
        example: { before: `{ path: '${checked.pattern}' }`, after: `{ path: '${checked.pattern}', params: ${shape} }` },
        code: 'AW-R012',
      });
    }
    if (params !== undefined) {
      if (!is.ObjectExpression(params)) {
        throw fail({
          what: 'The `route-to` object\'s `params` isn\'t written as an object',
          why: checkedWhenBuilt,
          fix: 'Write `params` as an object, naming each parameter; the values may vary.',
          example: { before: 'params: postParams', after: 'params: { id: postParams.id }' },
          code: 'AW-R012',
        });
      }
      const names = [...staticEntries(params, fail, 'the `params` object of this `route-to`', checkedWhenBuilt).keys()];
      const missing = expected.filter((name) => !names.includes(name));
      const extra = names.filter((name) => !expected.includes(name));
      if (missing.length > 0 || extra.length > 0) {
        const parts = [
          ...(missing.length === 0 ? [] : [`are missing ${missing.map((entry) => `'${entry}'`).join(', ')}`]),
          ...(extra.length === 0 ? [] : [`include ${extra.map((entry) => `'${entry}'`).join(', ')}, which the route doesn't have`]),
        ];
        throw fail({
          what: `The \`params\` for '${checked.pattern}' ${parts.join(' and ')}`,
          why: 'Each parameter of the route fills one part of the path, so `params` has to name exactly those.',
          fix: `Give one value for each parameter of '${checked.pattern}'${expected.length === 0 ? ', or remove `params`, since it has none' : ''}.`,
          example: { before: `params: { ${names.map((entry) => `${entry}: …`).join(', ')} }`, after: expected.length === 0 ? '(no params)' : `params: ${shape}` },
          code: 'AW-R012',
        });
      }
    }

    entries.delete('path');
    return { path: checked.pattern, options: entries };
  }

  /** Install the route table at the top of the module, before anything in it renders. */
  #installTable(): void {
    const instances = this.graph.instances;
    const byId = new Map(instances.map((instance) => [instance.id, instance]));
    const chainOf = (instance: RouteInstance): string[] => {
      const chain: string[] = [];
      for (let current: RouteInstance | undefined = instance; current !== undefined; current = current.parentId === undefined ? undefined : byId.get(current.parentId)) {
        chain.unshift(current.id);
      }
      return chain;
    };
    // Shallower first: for equal patterns (`route="/"` inside a parent), the router prefers the
    // deeper entry, which comes later.
    const ordered = instances.map((instance) => ({ instance, chain: chainOf(instance) }))
      .sort((left, right) => left.chain.length - right.chain.length);
    const indexes = new Map(ordered.map(({ instance }, index) => [instance.id, index]));

    // Without what the router tells from the rest (`CompiledRouteEntry` in
    // `router/src/internal.ts`): every visitor's first page holds the table.
    const entries = ordered.map(({ instance, chain }, index) => {
      const fields = [`id: ${JSON.stringify(instance.id)}`, `pattern: ${JSON.stringify(instance.pattern)}`];
      if (instance.fullPattern !== instance.pattern) fields.push(`fullPattern: ${JSON.stringify(instance.fullPattern)}`);
      const indexed = chain.map((id) => indexes.get(id)!);
      if (indexed.length !== 1 || indexed[0] !== index) fields.push(`chain: ${JSON.stringify(indexed)}`);
      const metadata = this.#metadata(instance);
      if (metadata.length > 0) fields.push(`metadata: { ${metadata.join(', ')} }`);
      return `{ ${fields.join(', ')} }`;
    });

    // One statement and no binding: a module-scope table would be state the compiler follows.
    // Below a base, the table mounts the router there before it matches anything (`base.ts`).
    const base = routeBase(this.options.base, pathOf(this.module));
    const mounted = base === null ? '' : `, ${JSON.stringify(base)}`;
    let text = `${this.#import('installRouteTable')}([${entries.join(', ')}]${mounted});\n`;
    // A client build prepares the first route before anything mounts, loading its split
    // components with it; a server prepares each request's route itself, and a page it rendered
    // delivers the values it prepared.
    if (this.options.routedEnvironment === 'client' && this.graph.prepares.size > 0) {
      text += `await ${this.#import('prepareInitialRoute')}();\n`;
    } else if (this.options.routedEnvironment === 'client' && this.routeSplits.length > 0) {
      text += `await ${this.#import('prepareInitialRouteModules')}();\n`;
    }
    this.#edits.push({ start: 0, end: 0, text });
  }

  /**
   * What the router does for a route before it commits: the preparations it runs
   * (`router/src/preparation.ts`), and the split components it loads (`split.ts`,
   * `router/src/route-modules.ts`).
   */
  #metadata(instance: RouteInstance): string[] {
    const fields: string[] = [];
    const prepares = this.graph.prepares.get(instance.id);
    if (prepares !== undefined) fields.push(`preparations: ${JSON.stringify(prepares)}`);
    // `route-status={404}`: the server answers a page this route shows with it (`server/src/session.ts`).
    if (instance.template.status !== null) fields.push(`status: ${instance.template.status.value}`);

    const loads = new Map(this.routeSplits
      .filter((split) => split.templates.includes(instance.template))
      .map((split) => [split.key, this.#loads(split)]));
    const [first, ...others] = loads.values();
    if (first !== undefined) fields.push(first);
    // A route that shows one of several pages loads each, all at once.
    if (others.length > 0) fields.push(`also: [${others.map((load) => `{ ${load} }`).join(', ')}]`);
    return fields;
  }

  /** How the table names a split component, and loads it. */
  #loads(split: RouteSplit): string {
    const key = `componentKey: ${JSON.stringify(split.key)}`;
    // The server imports it as written; the key only names it, so the page it renders can link
    // the styles the browser's chunk for it would load late (`server/src/route-styles.ts`).
    if (this.options.routedEnvironment === 'server') return key;

    // From this module, which holds the table, with the extension, so it names one module.
    // A module of several route pages loads its page's own copy (`route-modules.ts`).
    const specifier = JSON.stringify(relativeModule(pathOf(this.module), split.loadPath ?? pathOf(split.target), true));
    // The loader resolves to the component, which the router registers under the key
    // (`router/src/route-modules.ts`). It reads the export by name, so the bundler leaves the
    // chunk's other exports out, and returns it in an array, so a component with a callable
    // `then` isn't taken for a promise.
    return `${key}, moduleLoader: () => import(${specifier}).then((m) => [m[${JSON.stringify(split.exportName)}]])`;
  }

  /** Whether `fn` is declared in this module. */
  #ownedHere(fn: FunctionNode): boolean {
    return this.graph.templates.some((template) => template.owner === fn && template.module === this.module)
      || this.graph.calls.some((call) => call.owner === fn && call.module === this.module);
  }

  /** The local name of a runtime export (the router's, by default), imported once per module. */
  #import(name: string, from = INTERNAL): string {
    const key = `${from}\0${name}`;
    let entry = this.#imports.get(key);
    if (entry === undefined) {
      entry = { from, name, local: this.#freshName(`$${name}`) };
      this.#imports.set(key, entry);
    }
    return entry.local;
  }

  #freshName(base: string): string {
    const taken = new Set([...[...this.#imports.values()].map((entry) => entry.local), ...this.#contextReads.values()]);
    let name = base;
    for (let suffix = 2; this.module.source.includes(name) || taken.has(name); suffix++) name = `${base}${suffix}`;
    return name;
  }

  #error(explanation: Explanation, node: Node): CompileError {
    return CompileError.at(explanation, pathOf(this.module), this.module.source, node.start);
  }
}

/**
 * An object literal's entries by static key; spreads, computed keys and duplicates are errors.
 * `label` names the object in a message (`the \`route-to\` object`), and `why` says why its keys
 * must be written out.
 */
function staticEntries(
  object: Extract<Node, { type: 'ObjectExpression' }>,
  fail: (explanation: Explanation) => CompileError,
  label: string,
  why: string,
): Map<string, Node> {
  const capitalized = label[0]!.toUpperCase() + label.slice(1);
  const entries = new Map<string, Node>();
  for (const property of object.properties) {
    if (is.SpreadElement(property)) {
      throw fail({
        what: `${capitalized} spreads another object (\`...\`)`,
        why,
        fix: 'Name each field instead of spreading them.',
        example: { before: '{ ...destination }', after: '{ path: destination.path, params: destination.params }' },
        code: 'AW-R012',
      });
    }
    const key = is.Property(property) && !property.computed && is.Identifier(property.key) ? property.key.name
      : is.Property(property) && is.Literal(property.key) && typeof property.key.value === 'string' ? property.key.value
      : null;
    if (key === null || !is.Property(property)) {
      throw fail({
        what: `${capitalized} has a field whose name is worked out while the app runs (\`[…]\`)`,
        why,
        fix: 'Write each field name out.',
        example: { before: '{ [name]: value }', after: '{ id: value }' },
        code: 'AW-R012',
      });
    }
    if (entries.has(key)) {
      throw fail({
        what: `${capitalized} has \`${key}\` twice`,
        why: 'The second would replace the first, so one of them does nothing.',
        fix: `Keep one \`${key}\`.`,
        code: 'AW-R012',
      });
    }
    entries.set(key, property.value);
  }
  return entries;
}
