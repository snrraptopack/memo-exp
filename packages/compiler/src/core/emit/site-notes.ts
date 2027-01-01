/** Source snippets for the inspector's DOM binding and listener notes. */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { attributeName, eventName, intrinsicTag, isProperty, jsxAttributeName, RESERVED_ATTRIBUTES, unwrap } from '../plan/jsx';
import { methodFact } from '../../optimize/method-facts';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { authoredLines } from './source-map';
import type { BindingNode } from '../graph';
import { variableDeclaration } from '../graph/inputs';
import type { ModulePlan } from '../plan';

/**
 * What a name a site reads is, for the devtools: `state`, `derived` (and what from), `prop`, `source` (the function it
 * asks, then what it asks with), `row` (an item of a list, and the list).
 */
export interface ReadKind {
  readonly kind: string;
  readonly from: readonly string[];
}

/** What a development build notes with: the module's text, and what each of its names is. */
export interface SiteNotes {
  readonly source: string;
  readonly kinds: ReadonlyMap<string, ReadKind>;
  /** The names that exist only for one item of a list. */
  readonly rowNames: readonly RowName[];
  /** Where the module writes each binding: an assignment, an update, a `delete` or an edit. */
  readonly writes: readonly { readonly start: number; readonly end: number; readonly name: string }[];
  /** Where each named function of the module is: what a listener that names it runs. */
  readonly functions: ReadonlyMap<string, readonly Span[]>;
  /** The names the module imports: a listener calling one may reach the server (`addNote(text)`). */
  readonly imports: ReadonlySet<string>;
  /** The line of an offset, in the file as its author wrote it. */
  readonly lineOf: (offset: number) => number;
  /** The same with the file: `./src/App.tsx:12`. A component can show what another file's markup hands it. */
  readonly placeOf: (offset: number) => string;
}

interface Span { readonly start: number; readonly end: number }

const spanOf = (node: Loose): Span => ({ start: node.start as number, end: node.end as number });
const isFunction = (node: Loose | undefined): node is Loose => node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
const rootsOf = (node: Loose): string[] => [...new Set(readsOf(node as unknown as Node).map((path) => path.split('.')[0]!))];

/** A name that exists only for one item of a list: the item (`row`), or what its markup computes from it (`derived`). */
interface RowName extends ReadKind {
  readonly name: string;
  /** The function that makes the markup of one item. */
  readonly row: Span;
  /** Where the names of `from` are read. */
  readonly at: Span;
}

/** What a list of markup goes through, and the function that makes one item. Null for any other node. */
function listOf(node: Loose): { readonly list: Loose; readonly make: Loose } | null {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee as Loose;
  const [first, second] = node.arguments as (Loose | undefined)[];
  if (callee.type !== 'MemberExpression') return null;

  const method = (callee.property as Loose).name;
  // `items.map((item) => <li />)`
  if (method === 'map' && isFunction(first)) return { list: callee.object as Loose, make: first };
  // `Array.from(items, (item) => <li />)`, which `for (const item of items)` in markup becomes.
  const isArray = (callee.object as Loose).name === 'Array';
  return isArray && method === 'from' && first !== undefined && isFunction(second) ? { list: first, make: second } : null;
}

function rowNamesIn(node: Loose): RowName[] {
  const found = listOf(node);
  const item = found === null ? undefined : (found.make.params as Loose[])[0];
  if (found === null || item === undefined) return [];

  let makesMarkup = false;
  visit(found.make.body, (inner) => { makesMarkup ||= inner.type === 'JSXElement' || inner.type === 'JSXFragment'; });
  if (!makesMarkup) return [];

  const row = spanOf(found.make);
  const names: RowName[] = [];
  const declare = (pattern: unknown, kind: string, value: Loose, at: Span) => {
    const declared = new Set<string>();
    declaredIn(pattern, declared);
    const from = rootsOf(value);
    for (const name of declared) names.push({ name, kind, from, row, at });
  };
  declare(item, 'row', found.list, row);

  const body = found.make.body as Loose;
  for (const statement of body.type === 'BlockStatement' ? body.body as Loose[] : []) {
    if (statement.type !== 'VariableDeclaration') continue;
    for (const { id, init } of statement.declarations as Loose[]) {
      if (isNode(init) && !isFunction(init)) declare(id, 'derived', init, spanOf(init));
    }
  }
  return names;
}

/**
 * What `name` is at `at` when it belongs to an item of a list, with all that it comes from: `todo`, `todos` for the `tag` of
 * `todo.tags.map((tag) => …)` inside `todos.map((todo) => …)`. A list inside a row may use a name again: the inner one counts.
 */
function rowKind(name: string, at: Span, names: readonly RowName[], seen = new Set<RowName>()): ReadKind | undefined {
  let found: RowName | undefined;
  for (const entry of names) {
    if (entry.name !== name || at.start <= entry.row.start || at.end > entry.row.end) continue;
    if (found === undefined || entry.row.start > found.row.start) found = entry;
  }
  if (found === undefined || seen.has(found)) return undefined;

  seen.add(found);
  const where = found.at;
  const from = found.from.flatMap((root) => [root, ...rowKind(root, where, names, seen)?.from ?? []]);
  return { kind: found.kind, from: [...new Set(from)] };
}

/** The notes context for a module built with `hot`. */
export function siteNotes(plan: ModulePlan, source: string): SiteNotes {
  const writes: { start: number; end: number; name: string }[] = [];
  for (const [binding, sites] of plan.module.writes) {
    for (const site of sites) {
      // What surely changes it: not handing it to a function (`remove(note.id)`), nor a method
      // known to only read (`notes.filter(…)`), which the compiler counts as changes in case.
      if (site.kind === 'argument' || (site.kind === 'call' && typeof site.method === 'string' && methodFact(site.method)?.kind !== 'edit' && methodFact(site.method) !== undefined)) continue;
      writes.push({ start: site.node.start, end: site.node.end, name: binding.name });
    }
  }
  // Each function a name holds: a declaration, `const name = () => …`, and `const form = $forms(fn)`,
  // whose `form.submit` runs `fn`.
  const functions = new Map<string, Span[]>();
  const add = (name: string, node: Node) => {
    const spans = functions.get(name) ?? [];
    spans.push({ start: node.start, end: node.end });
    functions.set(name, spans);
  };
  const imports = new Set<string>();
  const rowNames: RowName[] = [];
  visit(plan.module.module.program, (node) => {
    rowNames.push(...rowNamesIn(node));
    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers as Loose[]) if (isNode(specifier.local)) imports.add(specifier.local.name as string);
    }
    if (node.type === 'FunctionDeclaration' && isNode(node.id) && node.id.type === 'Identifier') add(node.id.name as string, node as unknown as Node);
    if (node.type !== 'VariableDeclarator' || !isNode(node.id) || node.id.type !== 'Identifier' || !isNode(node.init)) return;
    const init = unwrap(node.init as unknown as Node);
    if (is.ArrowFunctionExpression(init) || is.FunctionExpression(init)) add(node.id.name as string, init);
    else if (is.CallExpression(init)) for (const argument of init.arguments) {
      if (is.ArrowFunctionExpression(argument) || is.FunctionExpression(argument)) add(node.id.name as string, argument);
    }
  });
  const lineOf = authoredLines(plan.module);
  const placeOf = (offset: number) => `${plan.module.path}:${lineOf(offset)}`;
  return { source, kinds: bindingKinds(plan), rowNames, writes, functions, imports, lineOf, placeOf };
}

/**
 * What a component holds, for the devtools: each state, derived value and data source with its kind, its line and a way to
 * read its value (`runtime.noteStates`). Only what `body`, the component's own output, declares at its top: a name in a
 * block inside it is not in scope here. Null when there is none.
 */
export function statesNoted(
  state: readonly BindingNode[], body: readonly Node[], notes: SiteNotes, id: string, runtime: string,
): Statement | null {
  const declared = new Set<string>();
  for (const node of body) {
    if (!is.VariableDeclaration(node)) continue;
    for (const { id: pattern } of node.declarations) {
      if (is.Identifier(pattern)) declared.add(pattern.name);
    }
  }

  const noted: Expression[] = [];
  for (const { kind, binding } of state) {
    const known = notes.kinds.get(binding.name);
    const word = known?.kind ?? KIND_WORDS[kind];
    const declaration = binding.declarations[0];
    if (word === undefined || word === 'prop' || declaration === undefined || !declared.has(binding.name)) continue;
    noted.push(expression('[$$name, $$kind, $$line, () => $$value, $$from]', {
      name: stringLiteral(binding.name), kind: stringLiteral(word), line: numberLiteral(notes.lineOf(declaration.start)),
      value: b.Identifier({ name: binding.name }),
      from: b.ArrayExpression({ elements: (known?.from ?? []).map(stringLiteral) }),
    }));
  }

  return noted.length === 0 ? null : statement('$$runtime.noteStates($$id, $$states);', {
    runtime, id, states: b.ArrayExpression({ elements: noted }),
  });
}

/**
 * The bindings a listener writes, by name: in its own code and in the functions it names (`save`,
 * `() => remove(id)`, `form.submit`), and the functions those name, so a person can be told which
 * control changes what they selected.
 */
export function writesOf(expression: Node, notes: SiteNotes): string[] {
  const spans = reach(expression, notes);
  const written: string[] = [];
  for (const write of notes.writes) {
    if (!spans.some((span) => write.start >= span.start && write.end <= span.end)) continue;
    // An edit of an item (`todo.done = true`) is one of its list too.
    for (const name of [write.name, ...rowKind(write.name, write, notes.rowNames)?.from ?? []]) {
      if (!written.includes(name)) written.push(name);
    }
  }
  return written;
}

/**
 * The imported functions a listener calls, in its own code and in the functions it names: a
 * server function's call (`removeNote(id)`) changes what a live read shows, which the devtools tie
 * up once they see which keys the call updates.
 */
export function callsOf(expression: Node, notes: SiteNotes): string[] {
  const called: string[] = [];
  for (const span of reach(expression, notes)) {
    const code = notes.source.slice(span.start, span.end);
    for (const name of notes.imports) {
      if (!called.includes(name) && new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(code)) called.push(name);
    }
  }
  return called;
}

/** The code a listener runs: its own, and that of the functions it names, and theirs. */
function reach(expression: Node, notes: SiteNotes): Span[] {
  const spans: Span[] = [{ start: expression.start, end: expression.end }];
  const named = new Set<string>();
  for (let index = 0; index < spans.length && index < 64; index++) {
    const span = spans[index]!;
    const code = notes.source.slice(span.start, span.end);
    for (const [name, found] of notes.functions) {
      if (named.has(name) || !new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(code)) continue;
      named.add(name);
      for (const next of found) if (!(next.start >= span.start && next.end <= span.end)) spans.push(next);
    }
  }
  return spans;
}

const SOURCE_CALLS = new Set(['$fetch', '$read', '$forms']);

const KIND_WORDS: Partial<Record<BindingNode['kind'], string>> = { State: 'state', Derived: 'derived', Prop: 'prop', Source: 'source' };

/**
 * What each name the module's components read is, by name: a binding the graph knows as state, a
 * derived value (with the names it is computed from), a prop or a data source. A name two bindings
 * share with different kinds is left out rather than guessed.
 */
export function bindingKinds(plan: ModulePlan): Map<string, ReadKind> {
  const found = new Map<string, ReadKind | null>();
  const seen = new Set<BindingNode>();
  // A data source (`$forms(…)`, `$fetch(…)`, `$read(…)`) is one whatever the graph computes it as:
  // `const form = $forms(…)` is derived to it, as nothing is read again to make it.
  const sourceOf = (node: BindingNode): string | undefined => {
    const init = variableDeclaration(node.binding)?.init;
    const call = init == null ? null : unwrap(init);
    // A source the graph knows (`const notes = getNotes()`, a server function's read) names its call too.
    return call !== null && is.CallExpression(call) && is.Identifier(call.callee)
      && (SOURCE_CALLS.has(call.callee.name) || node.kind === 'Source') ? call.callee.name : undefined;
  };
  const visit = (node: BindingNode): void => {
    if (seen.has(node)) return;
    seen.add(node);
    const source = sourceOf(node);
    const word = source !== undefined ? 'source' : KIND_WORDS[node.kind];
    const from: string[] = source !== undefined ? [source] : [];
    for (const edge of node.reads) {
      const target = edge.target;
      if (target.binding === null) continue;
      visit(target);
      if (KIND_WORDS[target.kind] !== undefined && !from.includes(target.binding.name)) from.push(target.binding.name);
    }
    if (word === undefined) return;
    const name = node.binding.name;
    // An object that is made once and edited in place (`const filter = { page: 1 }`) is state to its author.
    const isState = word === 'state' || (word === 'derived' && from.length === 0);
    const kind = { kind: isState ? 'state' : word, from: word === 'derived' || word === 'source' ? from : [] };
    const before = found.get(name);
    if (before === undefined) found.set(name, kind);
    else if (before !== null && (before.kind !== kind.kind || before.from.join() !== kind.from.join())) found.set(name, null);
  };
  for (const component of plan.components.values()) {
    for (const node of component.state) visit(node);
    for (const node of component.readonlyBindings) visit(node);
    for (const inputs of component.siteInputs.values()) for (const node of inputs) visit(node);
    for (const read of component.trackedReads) visit(read.binding);
  }
  const kinds = new Map<string, ReadKind>();
  for (const [name, kind] of found) if (kind !== null) kinds.set(name, kind);
  return kinds;
}

/**
 * What an expression reads, as the note carries it: each name with its kind and, for a derived
 * value, what it is computed from: `["double", "derived", "count"]`, `["form.pending", "source"]`.
 */
export function readsNoted(expression: Node, notes: SiteNotes): Expression {
  return b.ArrayExpression({ elements: readsOf(expression).map((path) => {
    const name = path.split('.')[0]!;
    const kind = rowKind(name, expression, notes.rowNames) ?? notes.kinds.get(name);
    return b.ArrayExpression({ elements: [path, kind?.kind ?? '', ...(kind?.from ?? [])].map(stringLiteral) });
  }) });
}

export function siteCode(node: Node, source: string): string | null {
  const { start, end } = node;
  if (typeof start !== 'number' || typeof end !== 'number' || end > source.length || end <= start) {
    return null;
  }

  const code = readableCode(source.slice(start, end));
  return code.length > 120 ? `${code.slice(0, 119)}…` : code;
}

/** Host values carry notes with their props until the runtime has a DOM node. */
export function hostNotes(element: Extract<Node, { type: 'JSXElement' }>, notes: SiteNotes): Expression | null {
  const attributes = new Map<string, Expression>();
  const children: Expression[] = [];

  for (const attribute of element.openingElement.attributes) {
    if (is.JSXSpreadAttribute(attribute)) {
      // The spread can overwrite any earlier value. Its keys are only known at runtime.
      attributes.clear();
      continue;
    }

    const name = jsxAttributeName(attribute);
    if (RESERVED_ATTRIBUTES.has(name) || name === 'key' || name === 'ref' || name === 'leave' || name === 'children') {
      continue;
    }

    const event = /^on[A-Z]/.test(name) ? eventName(name) : null;
    const value = attribute.value;
    const node = is.JSXExpressionContainer(value) ? value.expression : value;
    const kind = event !== null ? 'event' : isProperty(name, intrinsicTag(element)) ? 'property' : 'attribute';
    const label = event ?? attributeName(name);
    const key = `${kind}:${label}`;
    const note = node === null ? null : dynamicNote(node, notes, kind, label);

    if (note === null) {
      attributes.delete(key);
    } else {
      attributes.set(key, note);
    }
  }

  for (const child of element.children) {
    if (!is.JSXExpressionContainer(child)) {
      continue;
    }

    const note = dynamicNote(child.expression, notes, 'text', '');
    if (note !== null) {
      children.push(note);
    }
  }

  const found = [...attributes.values(), ...children];
  return found.length === 0 ? null : b.ArrayExpression({ elements: found });
}

function dynamicNote(node: Node, notes: SiteNotes, kind: string, name: string): Expression | null {
  const value = unwrap(node);
  if (is.Literal(value) || is.JSXEmptyExpression(value) || is.JSXElement(value) || is.JSXFragment(value)
    || (is.TemplateLiteral(value) && value.expressions.length === 0)) {
    return null;
  }

  const code = siteCode(node, notes.source);
  if (code === null) return null;
  const reads = kind === 'event' ? b.ArrayExpression({ elements: [] }) : readsNoted(node, notes);
  const names = (found: readonly string[]) => b.ArrayExpression({ elements: found.map(stringLiteral) });
  const elements: Expression[] = [
    ...[kind, name, code].map(stringLiteral), reads,
    names(kind === 'event' ? writesOf(node, notes) : []),
    names(kind === 'event' ? callsOf(node, notes) : []),
    stringLiteral(notes.placeOf(node.start)),
  ];
  return b.ArrayExpression({ elements });
}

/** Globals a site may call or read that are not the application's state. */
const GLOBALS = new Set([
  'Array', 'BigInt', 'Boolean', 'Date', 'Infinity', 'Intl', 'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object',
  'Promise', 'RegExp', 'Set', 'String', 'Symbol', 'URL', 'console', 'document', 'globalThis', 'undefined', 'window',
]);

/** Expression wrappers TypeScript adds; every other `TS…` node is a type, which reads nothing. */
const TS_EXPRESSIONS = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression']);

type Loose = { readonly type: string; readonly [key: string]: unknown };

/**
 * What an expression reads, as the devtools name it: each name it reads from outside itself, with
 * the properties it reads of it (`form.pending`, `todo.text`), in the order they appear. A function
 * it calls is not a read (`deleteNote(…)`), though what a method is called on is (`items` in
 * `items.filter(…)`); names its own functions declare (`note` in `(note) => …`) and globals are left out.
 */
export function readsOf(expression: Node): string[] {
  const declared = new Set<string>();
  visit(expression, (node) => {
    if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') for (const param of node.params as unknown[]) declaredIn(param, declared);
    else if (node.type === 'VariableDeclarator') declaredIn(node.id, declared);
    else if (node.type === 'CatchClause') declaredIn(node.param, declared);
  });
  const reads: string[] = [];
  visit(expression, (node, parent, key) => {
    if (node.type !== 'Identifier' || !reference(parent, key)) return;
    const name = node.name as string;
    if (declared.has(name) || GLOBALS.has(name)) return;
    const path = [name];
    let chain: Loose = node;
    let above = parentOf.get(node);
    while (above !== undefined && above.type === 'MemberExpression' && above.object === chain && above.computed !== true
      && isNode(above.property) && above.property.type === 'Identifier') {
      path.push(above.property.name as string);
      chain = above;
      above = parentOf.get(above);
    }
    if (above !== undefined && above.type === 'CallExpression' && above.callee === chain) path.pop();
    const read = path.join('.');
    if (read !== '' && !reads.includes(read)) reads.push(read);
  });
  return reads;
}

/** Adds each name that `pattern` declares: `item`, or `id` and `title` of `{ id, title }`. */
function declaredIn(pattern: unknown, names: Set<string>): void {
  if (!isNode(pattern)) return;
  if (pattern.type === 'Identifier') names.add(pattern.name as string);
  else if (pattern.type === 'ObjectPattern') for (const property of pattern.properties as Loose[]) declaredIn(property.type === 'RestElement' ? property.argument : property.value, names);
  else if (pattern.type === 'ArrayPattern') for (const element of pattern.elements as unknown[]) declaredIn(element, names);
  else if (pattern.type === 'AssignmentPattern') declaredIn(pattern.left, names);
  else if (pattern.type === 'RestElement') declaredIn(pattern.argument, names);
}

const parentOf = new WeakMap<object, Loose>();

function isNode(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

/** Every node under `node` with its parent and the key holding it, skipping types. */
function visit(node: unknown, enter: (node: Loose, parent: Loose | null, key: string) => void, parent: Loose | null = null, key = ''): void {
  if (!isNode(node)) return;
  if (node.type.startsWith('TS') && !TS_EXPRESSIONS.has(node.type)) return;
  if (parent !== null) parentOf.set(node, parent);
  enter(node, parent, key);
  for (const [child, value] of Object.entries(node)) {
    if (child === 'typeAnnotation' || child === 'typeArguments' || child === 'typeParameters' || child === 'returnType') continue;
    if (Array.isArray(value)) for (const item of value) visit(item, enter, node, child);
    else visit(value, enter, node, child);
  }
}

/** Whether the identifier under `parent` at `key` reads a name, rather than naming a property or a label. */
function reference(parent: Loose | null, key: string): boolean {
  if (parent === null) return true;
  if (parent.type === 'MemberExpression' && key === 'property') return parent.computed === true;
  if ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key') return parent.computed === true;
  return !(parent.type.startsWith('Label') || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement');
}

/**
 * Code as the devtools print it: on one line, without the scoping attributes a file's own styles
 * add to its markup (`data-aw-s-…=""`, `jsx-plus`), which the author never wrote.
 */
export function readableCode(code: string): string {
  const text = code.replace(/\s+data-aw-s-[\w-]+=""/g, '').replace(/\s+/g, ' ').trim();
  return wrapped(text) ? text.slice(1, -1).trim() : text;
}

/** Whether `(…)` wraps the whole of `text`, as `.auwla` attribute values arrive (`(form.pending)`). */
function wrapped(text: string): boolean {
  if (!text.startsWith('(') || !text.endsWith(')')) return false;
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')' && --depth === 0 && index < text.length - 1) return false;
  }
  return true;
}

