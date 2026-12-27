/**
 * Creating a template's nodes. Each template is one module-level description
 * (`runtime/src/markup.ts`, `TemplateNode`); the runtime builds it once per
 * document and namespace and clones it, and sites reach their nodes through
 * `firstChild` and `nextSibling`.
 */
import { b, type Expression, type Statement } from 'yuku';
import type { Site, Template } from '../plan';
import type { Names } from './names';
import { NO_NODE } from './locals';
import { expression, numberLiteral, statement, stringLiteral } from './quote';

export interface TemplateNames {
  readonly names: Names;
  readonly runtime: string;
  readonly document: string;
  /** A component inherits the namespace where its returned roots are consumed. */
  readonly namespace?: string | Expression;
  /**
   * The caller takes every root at once (`whole`), as a component returns them. Then the clone
   * of a template with several roots is already the fragment to return: a root text's value
   * expands beside its text inside it, and the caller reads the fragment's children.
   */
  readonly whole?: boolean;
}

export interface NodesEmit {
  readonly statements: Statement[];
  /** The node a site writes: a text site's text node, otherwise the template node. */
  ref(index: number): string;
  /** A top-level node, or the fragment that carries a root text or region. */
  root(index: number): string;
  /** With `whole`, the one node that carries every root. */
  whole(): string;
  /** Whether node `next` is the sibling right after node `previous`. */
  follows(previous: number, next: number): boolean;
  /**
   * The variables that only navigate (`const _text2 = _text.nextSibling`). Reading a node's
   * sibling has no effect, so the caller may drop those no code reads (`locals.ts`).
   */
  readonly navigation: readonly string[];
  /**
   * In a server program, where node `index` is in its view: the view's variable and the hole's
   * number, for a site that writes the hole without a node (`sites.ts`). `null` in a browser's.
   */
  hole(index: number): ViewHole | null;
  /** In a server program, the view template's module-level name (`createViewTemplate`). */
  readonly template?: string;
  /**
   * In a server program, the holes a written row puts its values in (`ViewCut`), in document order;
   * null when its HTML needs the view's interpreter: several roots, a root that is not an element,
   * a region, or an element written with its own rules (`option`, `select`, `script`, `style`).
   */
  readonly cuts?: readonly ViewCut[] | null;
}

/** A template node's place in a server view (`runtime/src/view.ts`). */
export interface ViewHole {
  readonly view: string;
  readonly k: number;
}

/**
 * A hole where a server's written row puts something between its constant HTML
 * (`server/src/view.ts`, `printPlan`): a record's start tag, or a text (`node`, the template node).
 */
export interface ViewCut {
  readonly k: number;
  readonly text: boolean;
  readonly node: number;
}

/**
 * Elements a server view writes through its interpreter whatever their sites: an option's
 * selection, a select's value, the raw text of a script or style (`server/src/view.ts`, `needsOps`).
 * A row holding one is printed through its view; the server checks the cuts it is given.
 */
const INTERPRETED_TAGS: ReadonlySet<string> = new Set(['option', 'select', 'script', 'style']);

/**
 * A template's nodes and its sites' text nodes. Text slots are text nodes in
 * the description, so a text site writes its node directly. A root that is a
 * text or region site is moved into its own fragment: its value can expand
 * into several nodes, and the caller inserts that whole range. A component
 * returning several roots (`whole`) returns the clone instead, which already
 * holds every root and what their values expand into.
 */
export function emitNodes(template: Template, sites: readonly Site[], context: TemplateNames): NodesEmit {
  const { names, runtime } = context;
  const used = new Set(template.roots);
  for (const site of sites) used.add(site.node);
  const texts = new Set(sites.filter((site) => site.kind === 'text').map((site) => site.node));
  const slotted = new Set(sites.filter((site) => site.kind === 'text' || site.kind === 'conditional').map((site) => site.node));
  if (template.roots.length === 0) {
    return { statements: [], ref: missing, root: missing, whole: () => missing(0), follows: () => false, navigation: [], hole: () => null };
  }
  if (names.server) return emitViewNodes(template, sites, texts, context);

  const description = b.ArrayExpression({ elements: template.roots.map((root) => describe(template, root, texts)) });
  const shape = JSON.stringify(description);
  let cache = names.templates.get(shape);
  if (cache === undefined) {
    cache = names.fresh('_template');
    names.templates.set(shape, cache);
    names.hoisted.push(statement('const $$cache = $$runtime.createTemplateCache($$roots);', { cache, runtime, roots: description }));
  }
  // Elements planned in HTML follow the destination where one is given. A
  // template planned in SVG starts there; otherwise HTML is the default.
  const inherits = context.namespace !== undefined && inheritedNodes(template).size > 0;
  const clone = names.fresh('_clone');
  const namespace = inherits ? context.namespace! : template.namespace === 'svg' ? stringLiteral('svg') : null;
  const output = [namespace === null
    ? statement('const $$clone = $$runtime.cloneTemplate($$cache);', { clone, runtime, cache })
    : statement('const $$clone = $$runtime.cloneTemplate($$cache, $$namespace);', { clone, runtime, cache, namespace })];

  const parents = new Map<number, number>();
  template.nodes.forEach((node, index) => {
    if (node.kind === 'element') for (const child of node.children) parents.set(child, index);
  });
  const siblingsOf = (index: number): readonly number[] => {
    const parent = parents.get(index);
    return parent === undefined ? template.roots : (template.nodes[parent] as { children: readonly number[] }).children;
  };
  const navigation: string[] = [];
  const reached = new Map<number, string>();
  const reach = (index: number): string => {
    const known = reached.get(index);
    if (known !== undefined) return known;
    const parent = parents.get(index);
    const siblings = siblingsOf(index);
    const position = siblings.indexOf(index);
    let path: string;
    if (parent === undefined && template.roots.length === 1) path = clone;
    else if (position === 0) path = `${parent === undefined ? clone : reach(parent)}.firstChild`;
    else path = `${reach(siblings[position - 1]!)}.nextSibling`;
    if (path === clone) {
      reached.set(index, clone);
      return clone;
    }
    const name = names.fresh(used.has(index) ? nodeName(template, index, texts) : '_node');
    output.push(statement(`const ${name} = ${path};`));
    navigation.push(name);
    reached.set(index, name);
    return name;
  };
  for (const index of [...used].sort((left, right) => left - right)) reach(index);

  // Navigation is complete before any root leaves the cloned fragment. A caller taking the
  // whole clone of several roots moves none of them.
  const together = context.whole === true && template.roots.length > 1;
  const roots = new Map<number, string>();
  for (const index of together ? [] : template.roots) {
    if (!slotted.has(index)) continue;
    const fragment = names.fresh(texts.has(index) ? '_valueRoot' : '_regionRoot');
    roots.set(index, fragment);
    output.push(statement('const $$fragment = $$document.createDocumentFragment();', { fragment, document: context.document }));
    output.push(statement('$$fragment.appendChild($$node);', { fragment, node: reached.get(index)! }));
  }
  return {
    statements: output,
    ref: (index) => reached.get(index)!,
    root: (index) => roots.get(index) ?? reached.get(index)!,
    whole: () => {
      const root = template.roots[0]!;
      return together ? clone : roots.get(root) ?? reached.get(root)!;
    },
    follows: (previous, next) => follows(template, previous, next),
    navigation,
    hole: () => null,
    template: cache,
  };
}

/** Whether node `next` is the sibling right after node `previous`. */
function follows(template: Template, previous: number, next: number): boolean {
  let siblings: readonly number[] = template.roots;
  for (const node of template.nodes) {
    if (node.kind === 'element' && node.children.includes(previous)) siblings = node.children;
  }
  const position = siblings.indexOf(previous);
  return position !== -1 && siblings[position + 1] === next;
}

/**
 * A server program's template: a view (`runtime/src/view.ts`), one record with a hole per node, in
 * document order. Nothing walks to a node. An element's site node is its record (`e(k)`), written
 * by the browser's setters. A text or region has no node: its site writes its hole (`hole`,
 * `sites.ts`), and its declaration stands for nothing (`NO_NODE`, `locals.ts`). Each declaration is
 * navigation, dropped when nothing reads it; reading one that stands for nothing fails the compile.
 * Until 2026-12-12 a text or region had an anchor (`a(k)`), which only a dev build's site notes read.
 *
 * The view is the one node a caller inserts: roots that are texts or regions stay in it, so no
 * fragment is made for them.
 */
function emitViewNodes(template: Template, sites: readonly Site[], texts: ReadonlySet<number>, context: TemplateNames): NodesEmit {
  const { names, runtime } = context;

  // Holes in document order: the roots first to last, each node before its children.
  const holes = new Map<number, number>();
  const number = (index: number): void => {
    holes.set(index, holes.size);
    const node = template.nodes[index]!;
    if (node.kind === 'element') for (const child of node.children) number(child);
  };
  for (const root of template.roots) number(root);

  const siteNodes = [...new Set(sites.map((site) => site.node))].sort((left, right) => left - right);
  const records = siteNodes.filter((index) => template.nodes[index]!.kind === 'element').map((index) => holes.get(index)!);

  // The browser's program makes a fragment for each root that is a text or a region, unless its
  // caller takes the whole clone of several roots (`emitNodes`). Each is numbered, so the view
  // takes their numbers too.
  const together = context.whole === true && template.roots.length > 1;
  const slotted = new Set(sites.filter((site) => site.kind === 'text' || site.kind === 'conditional').map((site) => site.node));
  const fragments = together ? 0 : template.roots.filter((root) => slotted.has(root)).length;

  const description = b.ArrayExpression({ elements: template.roots.map((root) => describe(template, root, texts)) });
  const recordList = b.ArrayExpression({ elements: records.map((k) => numberLiteral(k)) });
  // A view template is shared by programs with the same description, records and fragments.
  const shape = `view:${JSON.stringify(description)}:${records.join(',')}:${fragments}`;
  let cache = names.templates.get(shape);
  if (cache === undefined) {
    cache = names.fresh('_template');
    names.templates.set(shape, cache);
    names.hoisted.push(fragments > 0
      ? statement('const $$cache = $$runtime.createViewTemplate($$roots, $$records, $$fragments);', {
        cache, runtime, roots: description, records: recordList, fragments: numberLiteral(fragments),
      })
      : records.length > 0
        ? statement('const $$cache = $$runtime.createViewTemplate($$roots, $$records);', { cache, runtime, roots: description, records: recordList })
        : statement('const $$cache = $$runtime.createViewTemplate($$roots);', { cache, runtime, roots: description }));
  }

  const inherits = context.namespace !== undefined && inheritedNodes(template).size > 0;
  const namespace = inherits ? context.namespace! : template.namespace === 'svg' ? stringLiteral('svg') : null;
  const view = names.fresh('_view');
  const output = [namespace === null
    ? statement('const $$view = $$runtime.cloneView($$cache);', { view, runtime, cache })
    : statement('const $$view = $$runtime.cloneView($$cache, $$namespace);', { view, runtime, cache, namespace })];

  const navigation: string[] = [];
  const declared = new Map<number, string>();
  for (const index of siteNodes) {
    const node = template.nodes[index]!;
    const name = names.fresh(nodeName(template, index, texts));
    const k = numberLiteral(holes.get(index)!);
    output.push(node.kind === 'element'
      ? statement('const $$name = $$view.e($$k);', { name, view, k })
      : statement('const $$name = $$none;', { name, none: NO_NODE }));
    navigation.push(name);
    declared.set(index, name);
  }

  return {
    statements: output,
    ref: (index) => declared.get(index) ?? view,
    root: () => view,
    whole: () => view,
    follows: (previous, next) => follows(template, previous, next),
    navigation,
    hole: (index) => ({ view, k: holes.get(index)! }),
    template: cache,
    cuts: viewCuts(template, holes, new Set(records), texts),
  };
}

/** The holes a written row fills (`NodesEmit.cuts`), from the holes in document order. */
function viewCuts(template: Template, holes: ReadonlyMap<number, number>, records: ReadonlySet<number>, texts: ReadonlySet<number>): ViewCut[] | null {
  if (template.roots.length !== 1 || template.nodes[template.roots[0]!]!.kind !== 'element') return null;
  const cuts: ViewCut[] = [];
  for (const [node, k] of holes) {
    const shape = template.nodes[node]!;
    if (shape.kind === 'element') {
      if (INTERPRETED_TAGS.has(shape.tag)) return null;
      if (records.has(k)) cuts.push({ k, text: false, node });
    } else if (shape.kind === 'placeholder') {
      // A placeholder that is no text is a region's comment.
      if (!texts.has(node)) return null;
      cuts.push({ k, text: true, node });
    } else if (shape.text === '') {
      // An empty constant text is a hole too (`describe`), written empty.
      cuts.push({ k, text: true, node });
    }
  }
  return cuts;
}

function missing(index: number): never {
  throw new Error(`auwla: template node ${index} does not exist`);
}

/** A text site's placeholder is an empty text node; a region's is a comment. */
export function describe(template: Template, index: number, texts: ReadonlySet<number>): Expression {
  const node = template.nodes[index]!;
  if (node.kind === 'text') return stringLiteral(node.text);
  if (node.kind === 'placeholder') return texts.has(index) ? stringLiteral('') : b.Literal({ value: null, raw: 'null' });
  const attributes = node.attributes.length === 0
    ? expression('0')
    : b.ArrayExpression({ elements: node.attributes.flatMap((attribute) => [stringLiteral(attribute.name), stringLiteral(attribute.value)]) });
  return b.ArrayExpression({
    elements: [stringLiteral(node.tag), attributes, ...node.children.map((child) => describe(template, child, texts))],
  });
}

/**
 * The HTML-planned elements that become SVG when the consuming slot is SVG:
 * every element reached from a root without crossing a foreignObject, which
 * restarts HTML below it. The runtime's builder applies the same rule
 * (`buildNode`).
 */
export function inheritedNodes(template: Template): ReadonlySet<number> {
  const inherited = new Set<number>();
  function visit(index: number, inherits: boolean): void {
    const node = template.nodes[index]!;
    if (node.kind !== 'element') {
      return;
    }
    if (inherits && node.namespace === 'html') {
      // Namespace follows the destination, including custom tags. A tag-name
      // table cannot prove that an authored value will only be consumed in HTML.
      inherited.add(index);
    }
    for (const child of node.children) {
      visit(child, inherits && node.tag !== 'foreignObject');
    }
  }
  for (const root of template.roots) {
    visit(root, true);
  }
  return inherited;
}

/** `_button`, `_text`: readable names for generated node variables. */
function nodeName(template: Template, index: number, texts: ReadonlySet<number>): string {
  const node = template.nodes[index]!;
  if (node.kind === 'element') return `_${node.tag.replace(/[^A-Za-z0-9_$]/g, '_')}`;
  if (node.kind === 'placeholder') return texts.has(index) ? '_text' : '_slot';
  return '_static';
}
