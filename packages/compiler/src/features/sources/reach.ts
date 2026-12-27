/**
 * Which values can hold a source handle or a pending-input marker
 * (`WaitingSourceInputs` in the data runtime). Every readiness helper is the
 * identity for any other value, so readiness is emitted only where this proof
 * cannot exclude one (`sources.md`, "Where readiness is emitted").
 *
 * The proof is one fixpoint over the whole graph. Its facts only grow:
 * - bindings that may hold one;
 * - functions that may return one;
 * - functions whose run may wait (a guard inside it may report waiting to the
 *   computation that called it);
 * - whether values from unknown code may hold one, and whether unknown code
 *   may run a function that waits.
 *
 * Values from unknown code (a host call, a callback parameter, a property of
 * a payload) can hold one only after a raw handle or marker reached unknown
 * code, or when the graph imports code outside it. An identifier read in an
 * ordinary position is unwrapped by `readSourceValue`, so it hands unknown
 * code the payload, never the handle.
 */
import { walk, type Expression, type Node, type Binding } from 'yuku';
import { is } from 'yuku/utils';
import { enclosingFunction, findAll, type Module } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import { dataExport, formAction, importedValue } from '../../core/graph/data-calls';
import { variableDeclaration } from '../../core/graph/inputs';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { hasComputedImport, importedDefinition, namespaceModule } from '../../core/resolve';
import { isStylesheet } from '../../core/resolve/imports';
import { frameworkPackage, importOf, isFrameworkMount, registeredFormAction } from '../../core/resolve/exports';
import { functionValue, type FunctionNode } from '../../core/resolve/functions';
import { isRouteModuleLoad, tableLoader } from '../../core/resolve/route-loads';
import { lifecycleKind } from '../../core/resolve/ambient';
import { methodFact, redefinedNames } from '../../optimize/method-facts';
import { internalSourceCall, sendsAction } from './classify';

type JsxElement = Extract<Node, { type: 'JSXElement' }>;
type CallExpression = Extract<Node, { type: 'CallExpression' }>;
type CallNode = Extract<Node, { type: 'CallExpression' | 'NewExpression' }>;

const FUNCTION_TYPES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'] as const;

/**
 * Unshadowed ECMAScript and Web platform globals that are never Auwla `FetchResource` handles or
 * `WaitingSourceInputs` markers. Excluding them keeps `Date.now()`, `Math.max(...)`, `JSON.*`,
 * `console.*`, etc. from emitting redundant `readSourceValue(Date)` wrappers when `#unknown` is true.
 */
const BUILTIN_GLOBALS = new Set([
  'undefined', 'NaN', 'Infinity',
  'Date', 'Math', 'JSON', 'Object', 'Array', 'Number', 'String', 'Boolean', 'BigInt', 'Symbol',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Intl', 'Reflect', 'Proxy',
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'URIError', 'ReferenceError', 'EvalError',
  'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView',
  'URL', 'URLSearchParams', 'Headers', 'Request', 'Response', 'FormData', 'Blob', 'File', 'FileReader',
  'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'ReadableStream', 'WritableStream', 'TransformStream',
  'console', 'crypto', 'performance', 'navigator', 'location', 'history', 'document', 'window', 'globalThis',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
  'fetch', 'structuredClone', 'atob', 'btoa', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite',
]);

/** Unshadowed global calls that never return a source handle or run a callback synchronously. */
const QUIET_GLOBAL_CALLS = new Set([
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
  'atob', 'btoa',
]);

/** Unshadowed static method namespaces whose calls never return a source handle. */
const QUIET_STATIC_NAMESPACES = new Set(['Math', 'Date', 'console']);

/** Unshadowed constructors whose zero-argument `new C()` neither returns a source handle nor invokes user hooks. */
const QUIET_CONSTRUCTORS = new Set([
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'FormData', 'AbortController',
  'Headers', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'Error', 'TypeError', 'RangeError',
]);

/** Zero-argument static calls that neither return a source handle nor coerce any argument. */
const QUIET_ZERO_ARG_STATIC: Readonly<Record<string, ReadonlySet<string>>> = {
  Date: new Set(['now']),
  Math: new Set(['random']),
  performance: new Set(['now']),
  crypto: new Set(['randomUUID']),
};

function isPrimitiveOrFunction(node: Node): boolean {
  const inner = unwrap(node as Expression);
  return is.Literal(inner) || is.Function(inner) || (is.Identifier(inner) && inner.name === 'undefined');
}

/** Whether `call` can never return a source handle or `WaitingSourceInputs` marker. */
function isNonSourceBuiltinCall(module: Module, call: CallNode): boolean {
  const callee = unwrap(call.callee as Expression);
  if (is.NewExpression(call)) {
    return is.Identifier(callee) && module.referenceOf(callee)?.binding == null && QUIET_CONSTRUCTORS.has(callee.name);
  }
  if (is.Identifier(callee)) {
    return module.referenceOf(callee)?.binding == null && QUIET_GLOBAL_CALLS.has(callee.name);
  }
  if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object)) {
    if (module.referenceOf(callee.object)?.binding != null) return false;
    if (QUIET_STATIC_NAMESPACES.has(callee.object.name)) return true;
    const methods = QUIET_ZERO_ARG_STATIC[callee.object.name];
    return methods !== undefined && is.Identifier(callee.property) && methods.has(callee.property.name);
  }
  return false;
}

/**
 * Whether `call` can never synchronously invoke an escaped waiting function (via callbacks,
 * iterators, getters, or `valueOf`/`toString` coercion) when `#unknownWaits` is true.
 */
function isQuietBuiltinCall(module: Module, call: CallNode): boolean {
  const callee = unwrap(call.callee as Expression);
  if (is.NewExpression(call)) {
    return is.Identifier(callee) && module.referenceOf(callee)?.binding == null
      && QUIET_CONSTRUCTORS.has(callee.name) && call.arguments.length === 0;
  }
  if (is.Identifier(callee)) {
    if (module.referenceOf(callee)?.binding != null || !QUIET_GLOBAL_CALLS.has(callee.name)) {
      return false;
    }
    return call.arguments.every((argument) => !is.SpreadElement(argument) && isPrimitiveOrFunction(argument));
  }
  if (is.MemberExpression(callee) && !callee.computed && is.Identifier(callee.object) && is.Identifier(callee.property)) {
    if (module.referenceOf(callee.object)?.binding != null) return false;
    const zeroArg = QUIET_ZERO_ARG_STATIC[callee.object.name];
    if (zeroArg !== undefined && zeroArg.has(callee.property.name) && call.arguments.length === 0) {
      return true;
    }
    if (QUIET_STATIC_NAMESPACES.has(callee.object.name)) {
      return call.arguments.every((argument) => !is.SpreadElement(argument) && isPrimitiveOrFunction(argument));
    }
  }
  return false;
}

/** Static property read on an unshadowed built-in namespace (`Date.now`, `Math.PI`, `import.meta.env`) or pure `@auwla/router` `route` field. */
function isQuietStaticMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  if (fromImportMeta(member) || fromPureRouteMember(module, member)) {
    return true;
  }
  if (member.computed || !is.Identifier(member.object) || module.referenceOf(member.object)?.binding != null) {
    return false;
  }
  return QUIET_STATIC_NAMESPACES.has(member.object.name) || member.object.name in QUIET_ZERO_ARG_STATIC;
}

/** `import.meta.…`: a property chain read from the module's own `import.meta`. */
function fromImportMeta(member: Node): boolean {
  let object: Node = member;
  while (is.MemberExpression(object)) object = unwrap(object.object as Expression);
  return is.MetaProperty(object) && object.meta.name === 'import';
}

/**
 * Pure URL/location properties of `route` imported from `@auwla/router`: strings, booleans,
 * `AbortSignal`, and plain string maps (`params`, `query`). None can ever hold a `FetchResource`
 * handle or `WaitingSourceInputs` marker, or invoke a user getter.
 */
const PURE_ROUTE_FIELDS = new Set([
  'href', 'pathname', 'search', 'hash', 'navigationType', 'matched', 'pending', 'signal', 'params', 'query',
]);
const PURE_ROUTE_MAPS = new Set(['params', 'query']);

function isRouterRouteBinding(module: Module, node: Node): boolean {
  const inner = unwrap(node as Expression);
  if (!is.Identifier(inner)) return false;
  const binding = module.referenceOf(inner)?.binding ?? null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly
    && (imported.specifier === '@auwla/router' || imported.specifier === '@auwla/router/internal')
    && imported.name === 'route';
}

function fromPureRouteMember(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
  const object = unwrap(member.object as Expression);
  if (!member.computed && is.Identifier(member.property) && isRouterRouteBinding(module, object)) {
    return PURE_ROUTE_FIELDS.has(member.property.name);
  }
  if (is.MemberExpression(object) && !object.computed && is.Identifier(object.property)
    && PURE_ROUTE_MAPS.has(object.property.name) && isRouterRouteBinding(module, object.object)) {
    return true;
  }
  return false;
}

/** How a function value can be invoked. */
interface Invocations {
  readonly module: Module;
  /** Calls whose callee is this function. Their arguments reach its parameters. */
  readonly calls: { readonly module: Module; readonly call: CallNode }[];
  /** Array methods it is the callback of (`arrayCallback`), which run it while their call runs. */
  readonly methods: ArrayCallback[];
  /** JSX elements naming this component. Their attributes reach its props. */
  readonly elements: { readonly module: Module; readonly element: JsxElement }[];
  /** Unknown code can call it with any arguments, and receives its result. */
  unknown: boolean;
  /** Unknown code may call it synchronously during a render computation. */
  syncUnknown: boolean;
  /** Code outside this graph can call it with any arguments. */
  exported: boolean;
}

/** A position where a value is handed to unknown code. */
interface Escape {
  readonly module: Module;
  readonly value: Node;
  /** Forwarded as is: an identifier here is not unwrapped to its payload. */
  readonly raw: boolean;
}

/** `rows.map(row => …)`: a call of a native array method, with the function it runs. */
interface ArrayCallback {
  readonly module: Module;
  readonly call: CallNode;
  /** What the function returns becomes part of the result: `map`, not `filter`. */
  readonly keepsResult: boolean;
}

const reaches = new WeakMap<SemanticGraph, SourceReach>();

/** One proof per graph, shared by every module's readiness plan. */
export function sourceReach(graph: SemanticGraph, components: ReadonlySet<Node>): SourceReach {
  let reach = reaches.get(graph);

  if (reach === undefined) {
    reach = new SourceReach(graph, components);
    reaches.set(graph, reach);
  }

  return reach;
}

export class SourceReach {
  readonly #components: ReadonlySet<Node>;
  readonly #usedOutside: SemanticGraph['resolved']['usedOutside'];
  readonly #makesNoSources: SemanticGraph['resolved']['makesNoSources'];
  /** The import bindings naming each binding, through any re-exports. */
  readonly #importers = new Map<Binding, Binding[]>();
  readonly #free = new Map<Module, boolean>();
  readonly #modules = new Map<FunctionNode, Module>();
  readonly #invocations = new Map<FunctionNode, Invocations>();
  readonly #exported: Binding[] = [];
  readonly #escapes: Escape[] = [];
  readonly #bindings: Binding[] = [];
  /** Statements that make a value wait while they wait (`BodyBuilder.waits`). */
  readonly #builders = new Map<Binding, readonly Node[]>();

  readonly #held = new Set<Binding>();
  readonly #returning = new Set<FunctionNode>();
  readonly #waiting = new Set<FunctionNode>();
  /** Non-component functions proven never to execute synchronously inside a render computation. */
  readonly #outsideRender = new Set<FunctionNode>();
  /** Values from unknown code may hold a handle or a marker. */
  #unknown = false;
  /** Unknown code may run one of this graph's functions that waits. */
  #unknownWaits = false;
  /** `eval` or `with`: no binding can be excluded. */
  #everything = false;
  /**
   * The route loaders of the compiler's table in each module (`tableLoader`). One resolves to a
   * page's component, which only the router reads: nothing in it holds a source or waits, so it
   * needs no readiness (review 2026-12-03: where unknown code may hold a source, every route's
   * loader in every first page carried guards).
   */
  readonly #tableLoaders = new Map<Module, readonly Node[]>();
  /**
   * The bindings the `#container` walk in progress has visited. A literal's entry is checked
   * with `#value`, which can reach `#member` and ask about the same binding again
   * (`o = { a: o.a }`): that inner question continues the walk instead of starting over.
   */
  #visiting: Set<Binding> | null = null;

  constructor(graph: SemanticGraph, components: ReadonlySet<Node>) {
    this.#components = components;
    this.#usedOutside = graph.resolved.usedOutside;
    this.#makesNoSources = graph.resolved.makesNoSources;

    for (const binding of graph.bindings.values()) {
      const statements = binding.initial?.builders.filter((builder) => builder.waits).map((builder) => builder.statement) ?? [];

      if (statements.length > 0) {
        this.#builders.set(binding.binding, statements);
      }
    }

    const backend = backendModules(graph);
    for (const { module } of graph.resolved.modules) {
      this.#bindings.push(...module.bindings);
      this.#everything ||= findAll(module.program, 'WithStatement').length > 0
        || findAll(module.program, 'CallExpression').some((call) => is.Identifier(call.callee) && call.callee.name === 'eval');
      // Backend code no render imports runs outside every render (`backendModules`): what it
      // imports from outside the graph (a server's `hono`, the tool's delivery) reaches no render.
      if (backend.has(module)) continue;

      // Code outside the graph may create its own sources, and a dynamically
      // imported namespace is read without this proof's member resolution.
      // A route's lazy page (`routes/split.ts`) is the exception: its namespace goes straight to the
      // router, never to authored code, so it brings in nothing unknown. So is a stylesheet
      // (`import './App.auwla.css'`, which every `.auwla` file with a <style> has): it runs no code,
      // and a CSS module's exports are class names. Before 2026-11-20 one stylesheet anywhere put
      // readiness code into every component of the app.
      const loads = findAll(module.program, 'ImportExpression');
      const loaders = loads.flatMap((load) => tableLoader(module, load) ?? []);
      if (loaders.length > 0) this.#tableLoaders.set(module, loaders);
      const readsUnknown = hasComputedImport(module)
        || loads.some((load) => !isRouteModuleLoad(module, load))
        || module.imports.some((imported) => {
          return !imported.typeOnly && imported.kind !== 'dynamic'
            && imported.resolvedFile === null && !isFramework(imported.specifier)
            && !isStylesheet(imported.specifier) && !graph.resolved.makesNoSources(module, imported.specifier);
        }) || handsOutRequests(module);

      if (readsUnknown) {
        this.#unknown = true;
        this.#unknownWaits = true;
      }
    }

    for (const { module } of graph.resolved.modules) {
      for (const fn of findAll(module.program, FUNCTION_TYPES)) {
        this.#modules.set(fn, module);
      }

      for (const binding of module.bindings) {
        const definition = importedDefinition(binding);
        if (definition === null) continue;
        const importers = this.#importers.get(definition) ?? [];
        importers.push(binding);
        this.#importers.set(definition, importers);
      }
    }

    for (const { module } of graph.resolved.modules) {
      // Nor does what backend code hands to unknown code, or a function of it the server runs:
      // `export default app`, a route handler. Neither runs inside a render.
      if (backend.has(module)) continue;

      for (const fn of findAll(module.program, FUNCTION_TYPES)) {
        this.#invocations.set(fn, this.#invocationsOf(module, fn));
      }

      this.#findEscapes(module);
      this.#exported.push(...module.bindings.filter((binding) => exported(module, binding) && this.#usedOutside(module, binding)));
    }

    this.#computeOutsideRender();
    this.#solve();
  }

  /** Whether `fn` is proven to run only outside render/source computations (e.g. DOM listeners, effects, forms, timers). */
  outsideRender(fn: Node): boolean {
    return !this.#everything && this.#outsideRender.has(fn as FunctionNode);
  }

  /**
   * What the proof settled that `module`'s output follows from, as text to compare between builds
   * (`project/incremental.ts`): a request handed to a library in one file can give every other file
   * readiness, whether or not one imports the other.
   */
  factsOf(module: Module): string {
    const at = (nodes: Iterable<{ readonly start: number }>) => [...nodes].map((node) => node.start).sort((a, b) => a - b).join();
    const own = (functions: ReadonlySet<FunctionNode>) => at([...functions].filter((fn) => this.#modules.get(fn) === module));
    return [
      Number(this.#everything), Number(this.#unknown), Number(this.#unknownWaits),
      at(module.bindings.filter((binding) => this.#held.has(binding)).flatMap((binding) => binding.declarations.slice(0, 1))),
      own(this.#returning), own(this.#waiting), own(this.#outsideRender),
    ].join(' ');
  }

  /** Whether `binding` may hold a source handle or a pending-input marker. */
  holds(binding: Binding): boolean {
    return this.#everything || this.#held.has(binding);
  }

  /** Whether reading `binding` or a path of it may reach one (component props). */
  reaches(binding: Binding): boolean {
    return this.holds(binding) || this.contains(binding);
  }

  /** Whether a path of `binding` may reach one: props, its aliases and helpers given it. */
  contains(binding: Binding): boolean {
    return this.#everything || this.#container(binding, null, new Set());
  }

  /**
   * Whether a readiness guard around `root` can change what it evaluates to:
   * the value may be a handle or marker, an input may wait, or a function it
   * runs may report waiting to it.
   */
  guards(module: Module, root: Node): boolean {
    return this.#everything || this.#flows(module, root);
  }

  /** Whether the value of `expression` may itself be a handle or marker. */
  value(module: Module, expression: Node): boolean {
    return this.#everything || this.#value(module, expression);
  }

  /** Whether evaluating `root` reads such a value or runs a function that waits. */
  waits(module: Module, root: Node): boolean {
    return this.#everything || (!this.#inTableLoader(module, root) && (this.#readsHeld(module, root) || this.#mayWait(module, root)));
  }

  /** Whether evaluating `root` may run a function that waits by itself. */
  runsWaiting(module: Module, root: Node): boolean {
    return this.#everything || this.#mayWait(module, root);
  }

  /** Whether `node` lies in a route loader of the compiler's table (`#tableLoaders`). */
  #inTableLoader(module: Module, node: Node): boolean {
    return this.#tableLoaders.get(module)?.some((loader) => loader.start <= node.start && node.end <= loader.end) ?? false;
  }

  /**
   * Whether readiness can never matter in this module, so it needs none of it, in a graph
   * where other modules do. It does not use the data package, nothing in it can hold a
   * source or wait, and every component it shows is the same. A `Group` policy passes
   * down through the components between it and a source, so one that shows a component
   * the proof cannot name, or one that needs readiness, keeps it. A source created by a
   * callback run here belongs to the nearest frame above that owns sources.
   */
  freeOfSources(module: Module): boolean {
    const known = this.#free.get(module);
    if (known !== undefined) return known;

    // A cycle of components is judged by the rest of what it shows.
    this.#free.set(module, true);
    // Once values from unknown code may hold a source, a module stays free only if it evaluates
    // none: an app builds `{ label, detail }` from its data somewhere, and before 2026-11-20 that
    // alone put readiness into its static components.
    const free = !this.#everything && (!this.#unknown || evaluatesNothingUnknown(module)) && this.#moduleIsFree(module);
    this.#free.set(module, free);
    return free;
  }

  #moduleIsFree(module: Module): boolean {
    const usesData = module.imports.some((imported) => !imported.typeOnly && isDataPackage(imported.specifier));
    if (usesData || module.bindings.some((binding) => this.#held.has(binding))) return false;

    const roots = [module.program, ...findAll(module.program, FUNCTION_TYPES)];
    if (roots.some((root) => this.#readsHeld(module, root) || this.#mayWait(module, root))) return false;

    return findAll(module.program, 'JSXElement').every((element) => {
      if (intrinsicTag(element) !== null) return true;
      const shown = this.#moduleOfTag(module, element);
      return shown !== null && this.freeOfSources(shown);
    });
  }

  /** The module declaring the component an element names, when the name says. */
  #moduleOfTag(module: Module, element: JsxElement): Module | null {
    const name = element.openingElement.name;
    if (!is.JSXIdentifier(name)) return null;
    const binding = module.referenceOf(name)?.binding ?? null;
    if (binding === null) return null;
    if (importOf(binding) === undefined) return binding.file;
    return importedDefinition(binding)?.file ?? null;
  }

  #solve(): void {
    if (this.#everything) {
      return;
    }

    for (let changed = true; changed;) {
      const before = this.#held.size + this.#returning.size + this.#waiting.size
        + Number(this.#unknown) + Number(this.#unknownWaits);

      for (const binding of this.#bindings) {
        if (!this.#held.has(binding) && this.#bindingHolds(binding)) {
          this.#held.add(binding);
        }
      }

      for (const [fn, invocations] of this.#invocations) {
        if (!this.#returning.has(fn) && this.#returns(invocations.module, fn)) {
          this.#returning.add(fn);
        }

        if (!this.#waiting.has(fn) && this.#waits(invocations.module, fn)) {
          this.#waiting.add(fn);
        }
      }

      this.#unknown ||= this.#escaped();
      this.#unknownWaits ||= [...this.#invocations].some(([fn, invocations]) => {
        return invocations.unknown && this.#waiting.has(fn);
      });

      const after = this.#held.size + this.#returning.size + this.#waiting.size
        + Number(this.#unknown) + Number(this.#unknownWaits);
      changed = after !== before;
    }
  }

  // ---- Bindings ----

  #bindingHolds(binding: Binding): boolean {
    const imported = importOf(binding);

    if (imported !== undefined) {
      if (imported.typeOnly || namespaceModule(binding) !== null) {
        return false;
      }

      if (imported.resolvedFile === null) {
        return !isFramework(imported.specifier) && !this.#makesNoSources(binding.file, imported.specifier);
      }

      // A captured default expression has no binding of its own to inspect.
      const definition = importedDefinition(binding);
      return definition === null || this.#held.has(definition);
    }

    // A value waits while a statement building it waits: it carries a readiness cell.
    if (this.#builders.get(binding)?.some((statement) => {
      const owner = enclosingFunction(binding.file, statement);
      return (owner === null || !this.#outsideRender.has(owner)) && this.waits(binding.file, statement);
    })) {
      return true;
    }

    const declaration = binding.declarations[0];

    if (declaration === undefined) {
      return this.#unknown;
    }

    const module = binding.file;
    const parent = module.parentOf(declaration);

    if ((is.Function(parent) || is.Class(parent)) && parent.id === declaration) {
      return false;
    }

    for (const ancestor of module.ancestors(declaration)) {
      if (is.CatchClause(ancestor)) {
        return this.#unknown;
      }

      if (is.Function(ancestor) && ancestor.params.some((param) => contains(param, declaration))) {
        return this.#parameter(module, ancestor as FunctionNode, declaration);
      }

      if (is.Function(ancestor) || is.Program(ancestor)) {
        break;
      }
    }

    let holds = false;
    const declarator = variableDeclaration(binding);

    if (declarator !== null) {
      const direct = is.Identifier(declarator.id);

      if (declarator.init === null) {
        holds = this.#iterated(module, declarator);
      } else {
        // In a handler no guard runs, so nothing there is ever a marker: only a source itself.
        const owner = enclosingFunction(module, declarator);
        holds = owner !== null && this.#outsideRender.has(owner)
          ? this.#value(module, declarator.init)
          : this.#flows(module, declarator.init);

        if (!direct) {
          holds ||= this.#unknown || this.#containerOf(module, declarator.init, new Set());
        }
      }
    }

    return holds || binding.references.some((reference) => {
      return reference.isWrite && this.#written(module, reference.node);
    });
  }

  /** `for (const x of value)`: an identifier there is read as its payload. */
  #iterated(module: Module, declarator: Node): boolean {
    const declaration = module.parentOf(declarator);
    const loop = declaration === null ? null : module.parentOf(declaration);

    if (!is.ForOfStatement(loop) && !is.ForInStatement(loop)) {
      return false;
    }

    return this.#unknown || this.#raw(module, loop.right);
  }

  #written(module: Module, target: Node): boolean {
    const parent = module.parentOf(target);

    if (is.AssignmentExpression(parent) && parent.left === target) {
      if (parent.operator === '=' || parent.operator === '||=' || parent.operator === '&&=' || parent.operator === '??=') {
        return this.#value(module, parent.right);
      }

      return false;
    }

    if (is.UpdateExpression(parent)) {
      return false;
    }

    // A destructuring or loop target receives a part of some value.
    for (const ancestor of module.ancestors(target)) {
      if (is.AssignmentExpression(ancestor)) {
        return this.#unknown || this.#raw(module, ancestor.right) || this.#containerOf(module, ancestor.right, new Set());
      }

      if (is.ForOfStatement(ancestor) || is.ForInStatement(ancestor)) {
        return this.#unknown || this.#raw(module, ancestor.right);
      }
    }

    return this.#unknown;
  }

  #parameter(module: Module, fn: FunctionNode, declaration: Node): boolean {
    // The namespace a route loader's callback is given (`(m) => [m["Page"]]`).
    if (this.#inTableLoader(module, fn)) {
      return false;
    }

    const invocations = this.#invocations.get(fn);
    const index = fn.params.findIndex((param) => contains(param, declaration));
    const top = fn.params[index]!;

    if (invocations === undefined || invocations.exported) {
      return true;
    }

    const direct = top === declaration || (is.AssignmentPattern(top) && top.left === declaration);
    const rest = is.RestElement(top);
    let holds = (invocations.unknown || invocations.methods.length > 0) && this.#unknown;

    // `rows.map(…).filter((row) => …)`: while `map`'s callback waits, `row` is its marker.
    holds ||= invocations.methods.some(({ module: caller, call }) => this.#mapsWaiting(caller, call.callee));

    // A default applies when the argument is undefined, at any depth.
    for (const ancestor of module.ancestors(declaration)) {
      if (ancestor === fn) {
        break;
      }

      if (is.AssignmentPattern(ancestor) && contains(ancestor.left, declaration)) {
        holds ||= this.#value(module, ancestor.right);
      }
    }

    for (const { module: caller, call } of invocations.calls) {
      const spread = call.arguments.findIndex(is.SpreadElement);

      if (rest || (spread !== -1 && spread <= index)) {
        holds ||= this.#unknown || call.arguments.slice(rest ? index : spread).some((argument) => {
          return this.#value(caller, is.SpreadElement(argument) ? argument.argument : argument);
        });
        continue;
      }

      const argument = call.arguments[index];

      if (argument !== undefined) {
        holds ||= direct
          ? this.#value(caller, argument)
          : this.#unknown || this.#value(caller, argument) || this.#containerOf(caller, argument, new Set());
      }
    }

    // JSX supplies one props object as the first parameter.
    if (index === 0) {
      const key = is.ObjectPattern(top) ? propertyKey(top, declaration) : null;

      for (const { module: owner, element } of invocations.elements) {
        if (direct) {
          continue;
        }

        holds ||= key === null ? this.#unknown || this.#attributes(owner, element, null) : this.#attributes(owner, element, key);
      }
    }

    return holds;
  }

  /** `#container` for the binding an expression names. */
  #containerOf(module: Module, value: Node, visiting: Set<Binding>): boolean {
    const inner = unwrap(value as Expression);

    if (is.ConditionalExpression(inner)) {
      return this.#containerOf(module, inner.consequent, visiting) || this.#containerOf(module, inner.alternate, visiting);
    }

    if (is.LogicalExpression(inner)) {
      return this.#containerOf(module, inner.left, visiting) || this.#containerOf(module, inner.right, visiting);
    }

    // `{ user: $read(…) }`, `[user]`: a literal holds what its entries hold.
    // A name there is unwrapped to its payload (`{ user }` waits as a whole, then holds what
    // `user` gave), except the requests handed whole to `optimistic({ source: notes })`.
    const entry = (node: Node | null): boolean => {
      if (node === null) return false;
      if (is.SpreadElement(node)) return this.#unknown || this.#containerOf(module, node.argument, visiting);
      return (handedAsSource(module, node) ? this.#value(module, node) : this.#raw(module, node))
        || this.#containerOf(module, node, visiting);
    };
    if (is.ObjectExpression(inner)) {
      return inner.properties.some((property) => is.SpreadElement(property) ? entry(property) : property.kind === 'init' && entry(property.value));
    }
    if (is.ArrayExpression(inner)) {
      return inner.elements.some(entry);
    }

    const binding = is.Identifier(inner) ? module.referenceOf(inner)?.binding ?? null : null;
    return binding !== null && this.#container(binding, null, visiting);
  }

  /**
   * Whether a property of `binding` (property `key`, or any when null) may
   * hold one. A component's props object receives attribute values as they
   * are, without unwrapping; helpers and aliases can pass that object on.
   */
  #container(binding: Binding, key: string | null, visiting: Set<Binding>): boolean {
    const outer = this.#visiting;
    this.#visiting = visiting;
    try {
      return this.#walkContainer(binding, key, visiting);
    } finally {
      this.#visiting = outer;
    }
  }

  #walkContainer(binding: Binding, key: string | null, visiting: Set<Binding>): boolean {
    const declaration = binding.declarations[0];

    if (declaration === undefined || visiting.has(binding) || importOf(binding) !== undefined) {
      return false;
    }

    visiting.add(binding);
    const module = binding.file;
    const fn = module.parentOf(declaration);

    if (is.Function(fn)) {
      const index = fn.params.findIndex((param) => {
        return param === declaration || (is.AssignmentPattern(param) && param.left === declaration);
      });
      const invocations = index === -1 ? undefined : this.#invocations.get(fn as FunctionNode);

      if (invocations === undefined) {
        return false;
      }

      if (invocations.exported || ((invocations.unknown || invocations.methods.length > 0) && this.#unknown)) {
        return true;
      }

      const passed = invocations.calls.some(({ module: caller, call }) => {
        const spread = call.arguments.findIndex(is.SpreadElement);
        const argument = call.arguments[index];

        if (spread !== -1 && spread <= index) {
          return this.#unknown;
        }

        return argument !== undefined && this.#containerOf(caller, argument, visiting);
      });

      return passed || (index === 0 && invocations.elements.some(({ module: owner, element }) => {
        return this.#attributes(owner, element, key);
      }));
    }

    const declarator = variableDeclaration(binding);

    if (declarator !== null && is.Identifier(declarator.id) && declarator.init !== null
      && this.#containerOf(module, declarator.init, visiting)) {
      return true;
    }

    return binding.references.some((reference) => {
      const assignment = reference.isWrite ? module.parentOf(reference.node) : null;
      return is.AssignmentExpression(assignment) && assignment.left === reference.node
        && this.#containerOf(module, assignment.right, visiting);
    });
  }

  /** Whether the attribute `key` (any attribute when null) may hold one. */
  #attributes(module: Module, element: JsxElement, key: string | null): boolean {
    for (const attribute of element.openingElement.attributes) {
      if (is.JSXSpreadAttribute(attribute)) {
        if (this.#unknown || this.#value(module, attribute.argument)
          || this.#containerOf(module, attribute.argument, new Set())) {
          return true;
        }
        continue;
      }

      const name = is.JSXIdentifier(attribute.name) ? attribute.name.name : null;

      if (key !== null && name !== key) {
        continue;
      }

      // A guarded attribute passes its marker on while it waits.
      if (is.JSXExpressionContainer(attribute.value) && !is.JSXEmptyExpression(attribute.value.expression)
        && this.#flows(module, attribute.value.expression)) {
        return true;
      }
    }

    if (key !== null && key !== 'children') {
      return false;
    }

    return element.children.some((child) => {
      return is.JSXExpressionContainer(child) && !is.JSXEmptyExpression(child.expression)
        && this.#flows(module, child.expression);
    });
  }

  // ---- Functions ----

  #returns(module: Module, fn: FunctionNode): boolean {
    if (fn.async || fn.generator || fn.body === null) {
      return false;
    }

    if (this.#outsideRender.has(fn)) {
      return this.#returnsHeld(module, fn);
    }

    if (!is.BlockStatement(fn.body)) {
      return this.#flows(module, fn.body);
    }

    let returns = false;

    walk(fn.body, { enter: (node, context) => {
      if (is.Function(node)) {
        context.skip();
      } else if (is.ReturnStatement(node) && node.argument !== null && this.#flows(module, node.argument)) {
        returns = true;
        context.stop();
      }
    } });

    return returns;
  }

  #waits(module: Module, fn: FunctionNode): boolean {
    return fn.body !== null && !this.#outsideRender.has(fn) && (this.#readsHeld(module, fn.body) || this.#mayWait(module, fn.body));
  }

  /** Whether `fn` may return a source itself, not only a marker while something it reads waits. */
  #returnsHeld(module: Module, fn: FunctionNode): boolean {
    if (fn.async || fn.generator || fn.body === null) return false;
    if (!is.BlockStatement(fn.body)) return this.#value(module, fn.body);
    return findAll(fn.body, 'ReturnStatement').some((returned) => {
      return enclosingFunction(module, returned) === fn && returned.argument !== null && this.#value(module, returned.argument);
    });
  }

  /**
   * Whether what the callback of an array method returns can leave the computation it runs in.
   * A callback that waits returns a marker and blocks the guard around it, so nobody sees the
   * array `map` made. That holds where the call's result goes straight to a guarded place
   * (`guardedRoot`); a source it returns is an element like any other.
   */
  #leaves(fn: FunctionNode, { module, call, keepsResult }: ArrayCallback): boolean {
    if (!keepsResult) return false;
    const owner = this.#modules.get(fn)!;
    return this.#returnsHeld(owner, fn) || (this.#returning.has(fn) && guardedRoot(module, call) === null);
  }

  /** Whether `root` calls `map` or `flatMap` with a function that may wait, not in a function. */
  #mapsWaiting(module: Module, root: Node): boolean {
    let found = false;

    walk(root, { enter: (node, context) => {
      if (is.Function(node)) {
        context.skip();
      } else if (is.CallExpression(node)) {
        const run = this.#arrayRun(module, node);
        if (run !== null && run.keepsResult && this.#returning.has(run.fn)) {
          found = true;
          context.stop();
        }
      }
    } });

    return found;
  }

  /** The graph function a native array method's call runs, or null. */
  #arrayRun(module: Module, call: CallNode): { readonly fn: FunctionNode; readonly keepsResult: boolean } | null {
    const position = call.arguments[0];
    const known = position === undefined ? null : arrayCallback(module, call, position);
    if (known === null) return null;
    const fn = is.Function(unwrap(position as Expression)) ? unwrap(position as Expression) as FunctionNode : functionValue(module, position!);
    return fn !== null && this.#modules.has(fn) ? { fn, keepsResult: known.keepsResult } : null;
  }

  // ---- Expressions ----

  /**
   * A guarded root: its value, a waiting input, or a waiting function it runs
   * can make the guard produce a marker.
   */
  #flows(module: Module, root: Node): boolean {
    // A view or a function is never guarded; its own sites are (`flow-plan.ts`).
    const inner = unwrap(root as Expression);

    if (is.JSXElement(inner) || is.JSXFragment(inner) || is.Function(inner) || this.#inTableLoader(module, root)) {
      return false;
    }

    return this.#value(module, root) || this.#readsHeld(module, root) || this.#mayWait(module, root);
  }

  /**
   * An identifier read here is unwrapped to its payload. Anything else passes
   * as is, including a member: only its object is unwrapped.
   */
  #raw(module: Module, value: Node): boolean {
    const inner = unwrap(value as Expression);
    return !is.Identifier(inner) && this.#value(module, inner);
  }

  #value(module: Module, expression: Node): boolean {
    const value = unwrap(expression as Expression);

    if (this.#inTableLoader(module, value)) {
      return false;
    }

    if (is.Identifier(value)) {
      const binding = module.referenceOf(value)?.binding ?? null;

      if (binding === null) {
        return !BUILTIN_GLOBALS.has(value.name) && this.#unknown;
      }

      return this.#held.has(binding);
    }

    if (is.ConditionalExpression(value)) {
      return this.#value(module, value.consequent) || this.#value(module, value.alternate);
    }

    if (is.LogicalExpression(value)) {
      return this.#value(module, value.left) || this.#value(module, value.right);
    }

    if (is.SequenceExpression(value)) {
      return this.#value(module, value.expressions.at(-1)!);
    }

    if (is.AssignmentExpression(value)) {
      return ['=', '||=', '&&=', '??='].includes(value.operator) && this.#value(module, value.right);
    }

    if (is.ChainExpression(value)) {
      return this.#value(module, value.expression);
    }

    if (is.AwaitExpression(value)) {
      const called = is.CallExpression(unwrap(value.argument)) ? this.#callee(module, unwrap(value.argument) as CallNode) : null;
      return called !== null && called.async ? this.#returning.has(called) : this.#unknown || this.#value(module, value.argument);
    }

    if (is.CallExpression(value) || is.NewExpression(value)) {
      return this.#call(module, value);
    }

    if (is.MemberExpression(value)) {
      return this.#member(module, value);
    }

    if (is.Literal(value) || is.TemplateLiteral(value) || is.BinaryExpression(value) || is.UnaryExpression(value)
      || is.UpdateExpression(value) || is.Function(value) || is.Class(value) || is.ObjectExpression(value)
      || is.ArrayExpression(value) || is.JSXElement(value) || is.JSXFragment(value) || is.MetaProperty(value)) {
      return false;
    }

    // `this`, tagged templates, `yield`, `import()` and anything else: unknown code.
    return this.#unknown;
  }

  #call(module: Module, call: CallNode): boolean {
    const api = is.CallExpression(call) ? dataExport(module, call.callee) : null;

    if (api !== null) {
      // A request that sends something gives a promise of its answer. Before 2026-12-26 it counted as
      // a source, so in an app with one server function that writes, `JSON.stringify(await add(…))`
      // or a generated facade made every value from unknown code a possible source, and every
      // component of the app carried readiness.
      return api !== '$track' && !(api === '$fetch' && sendsAction(module, call as CallExpression));
    }

    if (is.CallExpression(call) && internalSourceCall(module, call.callee)) {
      return true;
    }

    if (is.CallExpression(call) && lifecycleKind(module, call) !== null) {
      return false;
    }

    if (frameworkImport(module, call.callee) || isNonSourceBuiltinCall(module, call)) {
      return false;
    }

    const fn = this.#callee(module, call);

    if (fn === null) {
      return this.#unknown;
    }

    return !fn.async && !fn.generator && this.#returning.has(fn);
  }

  #member(module: Module, member: Extract<Node, { type: 'MemberExpression' }>): boolean {
    // What the bundler gives a module (`import.meta.env.DEV`, `import.meta.hot`) holds no source.
    // Counted as unknown code, `if (import.meta.env.DEV) startDevtools()` became
    // `readSourceValue(import.meta.env).DEV`, which a production build cannot fold away, and the
    // devtools stayed in the website's bundle (2026-12-07).
    if (fromImportMeta(member) || fromPureRouteMember(module, member)) {
      return false;
    }

    const object = unwrap(member.object as Expression);
    const binding = is.Identifier(object) ? module.referenceOf(object)?.binding ?? null : null;
    const key = !member.computed && is.Identifier(member.property) ? member.property.name : null;

    if (binding === null && is.Identifier(object) && QUIET_STATIC_NAMESPACES.has(object.name)) {
      return false;
    }

    if (binding !== null) {
      const namespace = namespaceModule(binding);

      if (namespace !== null) {
        const names = key === null ? namespace.exportedNames() : [key];
        return names.some((name) => {
          const target = namespace.resolveExport(name)?.binding;
          return target == null || this.#held.has(target);
        });
      }

      if (this.#container(binding, key, this.#visiting ?? new Set())) {
        return true;
      }
    }

    return this.#unknown;
  }

  #callee(module: Module, call: CallNode): FunctionNode | null {
    const fn = functionValue(module, call.callee);
    return fn !== null && this.#modules.has(fn) ? fn : null;
  }

  /** Reads of bindings that may hold one: a guard lists them as inputs. */
  #readsHeld(module: Module, root: Node): boolean {
    let found = false;

    walk(root, { enter: (node, context) => {
      if (node !== root && is.Function(node)) {
        context.skip();
        return;
      }

      if (!is.Identifier(node)) {
        return;
      }

      const reference = module.referenceOf(node);
      const binding = reference?.binding ?? null;

      if (binding === null || reference!.isWrite || reference!.inTypePosition) {
        return;
      }

      // `$track(source)` reads status only, which never waits.
      const parent = module.parentOf(node);

      if (is.CallExpression(parent) && parent.arguments[0] === node && dataExport(module, parent.callee) === '$track') {
        return;
      }

      // A props object itself never waits; a path through it can.
      const path = is.MemberExpression(parent) && parent.object === node;

      if (this.#held.has(binding) || (path && this.#container(binding, null, new Set()))) {
        found = true;
        context.stop();
      }
    } });

    return found;
  }

  /** Whether evaluating `root` may run a function that reports waiting. */
  #mayWait(module: Module, root: Node): boolean {
    let found = false;

    walk(root, { enter: (node, context) => {
      if (node !== root && is.Function(node)) {
        context.skip();
        return;
      }

      if (is.CallExpression(node) || is.NewExpression(node)) {
        const known = this.#callee(module, node);
        const run = known === null ? this.#arrayRun(module, node) : null;

        if ((run !== null && this.#waiting.has(run.fn))
          || (known !== null ? this.#waiting.has(known) : this.#unknownWaits && !this.#quiet(module, node))) {
          found = true;
          context.stop();
        }

        return;
      }

      // Getters, coercion and iteration can also run an escaped function.
      if (this.#unknownWaits && ((is.MemberExpression(node) && !isQuietStaticMember(module, node))
        || is.TaggedTemplateExpression(node)
        || is.SpreadElement(node) || is.ForOfStatement(node) || is.ForInStatement(node)
        || (is.BinaryExpression(node) && !['===', '!==', 'in', 'instanceof'].includes(node.operator))
        || (is.TemplateLiteral(node) && node.expressions.length > 0))) {
        found = true;
        context.stop();
      }
    } });

    return found;
  }

  /** Framework and quiet built-in calls never run an escaped function synchronously. */
  #quiet(module: Module, call: CallNode): boolean {
    return (is.CallExpression(call) && (dataExport(module, call.callee) !== null || lifecycleKind(module, call) !== null))
      || frameworkImport(module, call.callee) || frameworkValueCall(module, call) || internalSourceCall(module, call.callee)
      || isQuietBuiltinCall(module, call);
  }

  // ---- Unknown code ----

  #escaped(): boolean {
    if (this.#unknown) {
      return true;
    }

    // A props object handed on passes its attribute values as they are.
    for (const { module, value, raw } of this.#escapes) {
      if (raw ? this.#flows(module, value) : this.#raw(module, value) || this.#containerOf(module, value, new Set())) {
        return true;
      }
    }

    for (const [fn, invocations] of this.#invocations) {
      if (invocations.methods.some((method) => this.#leaves(fn, method))) {
        return true;
      }

      if ((invocations.unknown || invocations.exported) && this.#returning.has(fn)) {
        return true;
      }
    }

    // Code outside the graph can hand an exported handle back to any callback.
    return this.#exported.some((binding) => this.#held.has(binding));
  }

  /**
   * Greatest fixed point of non-component functions that can never execute synchronously inside a
   * source computation (`isSourceComputation() === false` at every call site). Readiness guards
   * (`whenSourceInputs`, `sourceBuilderWaiting`) inside these functions are runtime no-ops.
   */
  #computeOutsideRender(): void {
    if (this.#everything) {
      return;
    }

    for (const [fn, invocations] of this.#invocations) {
      if (!this.#components.has(fn) && !invocations.exported && !invocations.syncUnknown
        && invocations.elements.length === 0) {
        this.#outsideRender.add(fn);
      }
    }

    for (let changed = true; changed;) {
      changed = false;
      for (const fn of [...this.#outsideRender]) {
        const invocations = this.#invocations.get(fn)!;
        const calledDuringRender = [...invocations.calls, ...invocations.methods].some(({ module, call }) => {
          const caller = enclosingFunction(module, call);
          return caller === null || !this.#outsideRender.has(caller);
        });
        if (calledDuringRender) {
          this.#outsideRender.delete(fn);
          changed = true;
        }
      }
    }
  }

  /** Positions that hand a value to code this proof does not follow. */
  #findEscapes(module: Module): void {
    const add = (value: Node | null | undefined, raw = false): void => {
      if (value !== null && value !== undefined) {
        this.#escapes.push({ module, value: is.SpreadElement(value) ? value.argument : value, raw });
      }
    };

    walk(module.program, { enter: (node) => {
      if (is.CallExpression(node) || is.NewExpression(node)) {
        if (this.#callee(module, node) === null && !this.#quiet(module, node)) {
          node.arguments.forEach((argument) => add(argument));
        }
      } else if (is.ArrayExpression(node)) {
        node.elements.forEach((element) => add(element));
      } else if (is.ObjectExpression(node)) {
        for (const property of node.properties) {
          add(is.SpreadElement(property) ? property.argument : property.value);
        }
      } else if (is.AssignmentExpression(node) && !is.Identifier(node.left)) {
        add(node.right);
      } else if (is.ThrowStatement(node) || is.YieldExpression(node)) {
        add(node.argument);
      } else if (is.TaggedTemplateExpression(node)) {
        node.quasi.expressions.forEach((expression) => add(expression));
      } else if (is.ExportDefaultDeclaration(node)) {
        add(node.declaration, true);
      } else if (is.PropertyDefinition(node)) {
        add(node.value);
      } else if (is.JSXElement(node) && intrinsicTag(node) === null && this.#component(module, node) === null
        && dataExport(module, node.openingElement.name) === null) {
        // An unknown component receives attribute values as they are.
        for (const attribute of node.openingElement.attributes) {
          if (is.JSXSpreadAttribute(attribute)) {
            add(attribute.argument);
          } else if (is.JSXExpressionContainer(attribute.value)) {
            add(attribute.value.expression, true);
          }
        }

        for (const child of node.children) {
          if (is.JSXExpressionContainer(child)) {
            add(child.expression, true);
          }
        }
      }
    } });
  }

  // ---- Invocations ----

  #invocationsOf(module: Module, fn: FunctionNode): Invocations {
    const invocations: Invocations = { module, calls: [], methods: [], elements: [], unknown: false, syncUnknown: false, exported: false };
    const visited = new Set<Binding>();
    let position: Node = fn;
    let parent = module.parentOf(fn);

    // `serverFormAction(fn, …)` returns `fn` itself, for whoever the declaration names.
    while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent)
      || is.TSSatisfiesExpression(parent) || is.TSNonNullExpression(parent)
      || registeredFormAction(module, parent) === position)) {
      position = parent;
      parent = module.parentOf(parent);
    }

    let binding: Binding | null = null;

    if (is.FunctionDeclaration(fn)) {
      binding = fn.id === null ? null : module.bindingOf(fn.id);
      invocations.exported ||= (is.ExportNamedDeclaration(parent) || is.ExportDefaultDeclaration(parent))
        && this.#usedOutside(module, binding);
    } else if (is.VariableDeclarator(parent) && parent.init === position && is.Identifier(parent.id)) {
      binding = module.bindingOf(parent.id);
      const declaration = module.parentOf(parent);
      invocations.exported ||= declaration !== null && is.ExportNamedDeclaration(module.parentOf(declaration))
        && this.#usedOutside(module, binding);
    } else {
      this.#use(module, position, invocations, visited);
    }

    if (binding !== null) {
      this.#bindingUses(binding, invocations, visited);
      // Each file that imports it has a binding of its own, with its own references.
      for (const imported of this.#importers.get(binding) ?? []) {
        this.#bindingUses(imported, invocations, visited);
      }
    } else if (is.FunctionDeclaration(fn)) {
      invocations.exported = true;
    }

    return invocations;
  }

  #bindingUses(binding: Binding, invocations: Invocations, visited: Set<Binding>): void {
    if (visited.has(binding)) {
      return;
    }

    visited.add(binding);

    for (const reference of binding.references) {
      if (!reference.isWrite && !reference.inTypePosition) {
        this.#use(reference.file, reference.node, invocations, visited);
      }
    }
  }

  /** Record what one occurrence of a function value lets happen to it. */
  #use(module: Module, node: Node, invocations: Invocations, visited: Set<Binding>): void {
    let position = node;
    let parent = module.parentOf(node);

    while (parent !== null && (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent)
      || is.TSSatisfiesExpression(parent) || is.TSNonNullExpression(parent))) {
      position = parent;
      parent = module.parentOf(parent);
    }

    if ((is.CallExpression(parent) || is.NewExpression(parent)) && parent.callee === position) {
      invocations.calls.push({ module, call: parent });
      return;
    }

    // `rows.map(render)` runs it now, for each row, and hands it nothing but rows.
    const method = is.CallExpression(parent) ? arrayCallback(module, parent, position) : null;
    if (method !== null) {
      invocations.methods.push(method);
      return;
    }

    // The runtime runs lifecycle callbacks itself, outside readiness guards.
    // The router asks a blocker, and tells a listener, as a navigation starts or ends.
    if (is.CallExpression(parent) && parent.arguments[0] === position && runsOnNavigation(module, parent.callee)) {
      return;
    }

    if (is.CallExpression(parent) && lifecycleKind(module, parent) !== null) {
      return;
    }

    // So does a form with its action: on submit, as a handler would (`data/src/forms.ts`). What the
    // action returns reaches the page through the form, which already counts as a source. Before
    // 2026-11-20 an action awaiting a server function made every call to unknown code a possible
    // wait, and readiness spread to every component.
    if (formAction(module, position, parent)) {
      return;
    }

    // `mount('root', App)` starts a root of its own, with nothing from this caller. So does a
    // server's `app.ssr(App)`, and `app.get(path, handler)` runs per request (`frameworkValueCall`).
    if (is.CallExpression(parent) && parent.callee !== position
      && (isFrameworkMount(module, parent) || frameworkValueCall(module, parent))) {
      return;
    }

    if (is.JSXOpeningElement(parent) && parent.name === position) {
      invocations.elements.push({ module, element: module.parentOf(parent) as JsxElement });
      return;
    }

    // `</Panel>` names the component its opening tag already invokes. Before 2026-11-20 it fell
    // through to unknown code, so a component given children that read a source made every call
    // to unknown code in the app a possible wait, and readiness spread to every component.
    if (is.JSXClosingElement(parent) && parent.name === position) {
      return;
    }

    // `export default f` captures a value, and importers of it do not name `f`.
    if (is.ExportDefaultDeclaration(parent)) {
      invocations.exported = true;
      return;
    }

    if (is.ExportSpecifier(parent)) {
      const named = is.Identifier(node) ? module.referenceOf(node)?.binding ?? null : null;
      invocations.exported ||= named === null || this.#usedOutside(module, named);
      return;
    }

    if (is.JSXExpressionContainer(parent)) {
      const attribute = module.parentOf(parent);
      const opening = attribute === null ? null : module.parentOf(attribute);
      const element = opening === null ? null : module.parentOf(opening);

      if (is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && is.JSXElement(element)) {
        const name = attribute.name.name;

        // A native element's listener or ref callback runs from the runtime,
        // with an event or the element, outside readiness computations.
        if (intrinsicTag(element) !== null && (/^on[A-Z]/.test(name) || name === 'ref')) {
          return;
        }

        const component = this.#component(module, element);

        if (component !== null) {
          this.#forward(component, name, invocations, visited);
          return;
        }
      }
    }

    // Unshadowed timer/microtask callbacks (`setTimeout`, `setInterval`, `requestAnimationFrame`,
    // `queueMicrotask`) and `$effect` cleanup returns always run asynchronously outside any render
    // build frame. Keep `unknown = true` so `#parameter` stays conservative, without marking `syncUnknown`.
    if ((is.CallExpression(parent) && parent.arguments[0] === position && isDeferredTimerCall(module, parent))
      || (is.ReturnStatement(parent) && parent.argument === position && isEffectCleanupReturn(module, parent))) {
      invocations.unknown = true;
      return;
    }

    invocations.unknown = true;
    invocations.syncUnknown = true;
  }

  /** A function passed as a prop is invoked wherever the component uses that prop. */
  #forward(component: FunctionNode, key: string, invocations: Invocations, visited: Set<Binding>): void {
    const module = this.#modules.get(component);
    const props = component.params[0];

    if (props === undefined) {
      return;
    }

    if (is.ObjectPattern(props)) {
      for (const property of props.properties) {
        if (is.RestElement(property)) {
          invocations.unknown = true;
          invocations.syncUnknown = true;
          return;
        }

        if (property.computed || !is.Identifier(property.key) || property.key.name !== key) {
          continue;
        }

        const target = is.AssignmentPattern(property.value) ? property.value.left : property.value;

        if (!is.Identifier(target)) {
          invocations.unknown = true;
          invocations.syncUnknown = true;
          return;
        }

        const binding = module?.bindingOf(target) ?? null;

        if (binding === null) {
          invocations.unknown = true;
          invocations.syncUnknown = true;
          return;
        }

        this.#bindingUses(binding, invocations, visited);
      }

      return;
    }

    const binding = is.Identifier(props) ? module?.bindingOf(props) ?? null : null;

    if (binding === null || visited.has(binding)) {
      if (binding === null) {
        invocations.unknown = true;
        invocations.syncUnknown = true;
      }
      return;
    }

    for (const reference of binding.references) {
      const member = reference.file.parentOf(reference.node);

      if (is.MemberExpression(member) && member.object === reference.node) {
        if (!member.computed && is.Identifier(member.property) && member.property.name !== key) {
          continue;
        }

        if (!member.computed) {
          this.#use(reference.file, member, invocations, visited);
          continue;
        }
      }

      if (!reference.inTypePosition) {
        invocations.unknown = true;
        invocations.syncUnknown = true;
      }
    }
  }

  #component(module: Module, element: JsxElement): FunctionNode | null {
    const fn = functionValue(module, element.openingElement.name);
    return fn !== null && this.#components.has(fn) ? fn : null;
  }
}

/**
 * Declared server-only modules (the `serverOnly` option) that only other such modules import: the
 * server entry, its generated `serve()` wrapper and route registry. They run once per request or
 * at start, outside every render, and hand a render nothing but components (`app.ssr(App)`,
 * `frameworkValueCall`). Before 2026-11-22 the wrapper's import of the tool's delivery module, or
 * an entry's `import { Hono } from 'hono'`, made every value from unknown code a possible source
 * in the server's program only, so its components compiled with readiness, the browser's without,
 * and the server's HTML did not fit the browser's templates. A server-only module a component
 * imports keeps its imports counted.
 */
function backendModules(graph: SemanticGraph): Set<Module> {
  const backend = new Set(graph.resolved.modules.map(({ module }) => module).filter((module) => graph.resolved.serverOnly(module)));
  for (let changed = true; changed;) {
    changed = false;
    for (const { module } of graph.resolved.modules) {
      if (backend.has(module)) continue;
      for (const imported of module.imports) {
        const target = imported.resolvedFile;
        if (target !== null && backend.delete(target)) changed = true;
      }
    }
  }
  return backend;
}

function importOfName(module: Module, name: Node): ReturnType<typeof importOf> {
  const value = unwrap(name as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  return binding === null ? undefined : importOf(binding);
}

/**
 * Whether the module hands `$fetch` or `$read` itself to other code (`useQuery(key, $fetch)`),
 * which can then make requests this graph does not see.
 */
function handsOutRequests(module: Module): boolean {
  return module.imports.some((imported) => {
    if (imported.typeOnly || !isDataPackage(imported.specifier) || (imported.name !== '$fetch' && imported.name !== '$read')) return false;
    return imported.local?.references.some((reference) => {
      const parent = reference.file.parentOf(reference.node);
      // A server function's facade gives it to the framework's own helper (`serverFormAction`).
      const framework = is.CallExpression(parent) && importOfName(reference.file, parent.callee)?.specifier.startsWith('@auwla/') === true;
      return !reference.inTypePosition && !framework;
    }) ?? false;
  });
}

/** Visible to code outside the graph under an exported name. */
function exported(module: Module, binding: Binding): boolean {
  const declarator = variableDeclaration(binding);
  const declaration = declarator === null ? null : module.parentOf(declarator);

  if (declaration !== null && is.ExportNamedDeclaration(module.parentOf(declaration))) {
    return true;
  }

  return binding.references.some((reference) => {
    const parent = reference.file.parentOf(reference.node);
    return is.ExportSpecifier(parent) || is.ExportDefaultDeclaration(parent);
  });
}

/** Methods whose result is made of what their callback returned. */
const KEEPS_RESULT = new Set(['map', 'flatMap']);

/**
 * `node` as the callback of a native array method called by name, by the rule the compiler reads
 * method names with everywhere (`optimize/method-facts.ts`). `reduce` is not one of them here: it
 * hands its callback what the callback returned before, which is a marker while it waits.
 */
function arrayCallback(module: Module, call: CallNode, node: Node): ArrayCallback | null {
  const callee = unwrap(call.callee as Expression);
  if (!is.CallExpression(call) || call.arguments[0] !== node || !is.MemberExpression(callee) || callee.computed
    || !is.Identifier(callee.property)) {
    return null;
  }

  const name = callee.property.name;
  const fact = methodFact(name);
  if (fact?.array !== true || fact.callback !== 0 || name.startsWith('reduce') || foreignReceiver(module, callee.object, name)) return null;
  return { module, call, keepsResult: KEEPS_RESULT.has(name) };
}

/** A receiver whose methods need not be an array's: a library's object, or a class of the app's. */
function foreignReceiver(module: Module, object: Node, method: string): boolean {
  if (redefinedNames(module).has(method)) return true;
  let root = unwrap(object as Expression);
  while (is.MemberExpression(root)) root = unwrap(root.object as Expression);
  if (!is.Identifier(root)) return false;

  const binding = module.referenceOf(root)?.binding ?? null;
  if (binding === null) return true;
  if (importOf(binding) === undefined) return false;
  const definition = importedDefinition(binding);
  return definition === null || redefinedNames(definition.file).has(method);
}

/**
 * The guarded expression around the call that runs `fn` for each element of an array, where it
 * stays inside one (`guardedRoot`).
 */
export function arrayCallbackRoot(module: Module, fn: Node): Node | null {
  const call = module.parentOf(fn);
  return is.CallExpression(call) && arrayCallback(module, call, fn) !== null ? guardedRoot(module, call) : null;
}

/**
 * The expression with a guard of its own that the array a call made goes to, as it is or through
 * other array methods: a declaration's value, a JSX child or attribute, what a function returns.
 * Null where it is an argument, an entry or a member of something else, which code outside the
 * graph could keep.
 */
function guardedRoot(module: Module, call: Node): Node | null {
  let node = call;

  for (;;) {
    const parent = module.parentOf(node);
    if (parent === null) return null;

    if (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent)
      || is.TSNonNullExpression(parent) || is.ChainExpression(parent) || is.LogicalExpression(parent)
      || (is.ConditionalExpression(parent) && parent.test !== node)) {
      node = parent;
      continue;
    }

    if (is.MemberExpression(parent) && parent.object === node && !parent.computed && is.Identifier(parent.property)) {
      if (parent.property.name === 'length') {
        node = parent;
        continue;
      }
      const outer = module.parentOf(parent);
      const fact = methodFact(parent.property.name);
      if (!is.CallExpression(outer) || outer.callee !== parent || fact?.array !== true || redefinedNames(module).has(parent.property.name)
        || (!fact.primitive && fact.kind !== 'copy')) return null;
      node = outer;
      continue;
    }

    return (is.VariableDeclarator(parent) && parent.init === node && is.Identifier(parent.id))
      || is.JSXExpressionContainer(parent) || is.ReturnStatement(parent)
      || (is.ArrowFunctionExpression(parent) && parent.body === node) ? node : null;
  }
}

/** `{ source: notes }`, `{ source: [notes, summary] }`: requests handed on whole (`classify.ts`). */
function handedAsSource(module: Module, node: Node): boolean {
  const parent = module.parentOf(node);
  const property = is.ArrayExpression(parent) ? module.parentOf(parent) : parent;
  return is.Property(property) && !property.computed && is.Identifier(property.key) && property.key.name === 'source';
}

function contains(outer: Node, inner: Node): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

/** The property key `declaration` receives directly in a props pattern. */
function propertyKey(pattern: Extract<Node, { type: 'ObjectPattern' }>, declaration: Node): string | null {
  for (const property of pattern.properties) {
    if (is.RestElement(property) || property.computed || !is.Identifier(property.key)) {
      continue;
    }

    const value = is.AssignmentPattern(property.value) ? property.value.left : property.value;

    if (value === declaration) {
      return property.key.name;
    }
  }

  return null;
}

/**
 * Whether nothing in `module`, in its functions too, can evaluate a value from unknown code: no
 * call, member read, global, `this`, `await`, `yield` or `import()`. Markup with literal text and
 * attributes, and components it names, is all such a module shows. Its own bindings and the
 * components it shows are judged by the proof's other facts.
 */
function evaluatesNothingUnknown(module: Module): boolean {
  let nothing = true;

  walk(module.program, { enter: (node, context) => {
    if (is.CallExpression(node) || is.NewExpression(node) || is.MemberExpression(node)
      || is.TaggedTemplateExpression(node) || is.ThisExpression(node) || is.AwaitExpression(node)
      || is.YieldExpression(node) || is.ImportExpression(node)) {
      nothing = false;
      context.stop();
      return;
    }

    if (is.Identifier(node)) {
      const reference = module.referenceOf(node);
      // A declaration's own name is no reference; an unresolved reference reads a global.
      const global = reference != null && reference.binding == null && !reference.inTypePosition
        && node.name !== 'undefined' && node.name !== 'NaN' && node.name !== 'Infinity';

      if (global) {
        nothing = false;
        context.stop();
      }
    }
  } });

  return nothing;
}

/** Framework packages: their exports are known and create sources only through `@auwla/data`. */
function isFramework(specifier: string): boolean {
  return specifier.startsWith('@auwla/');
}

/**
 * A method call on what a framework call returned, other than the data package's:
 * `app.ssr(App)` and `app.get(path, handler)` on `const app = serve(…)`, also chained
 * (`serve(…).get(…)`). The server renders a component as a root of its own, as `mount` does, and
 * runs a handler per request, outside any render. Before 2026-11-22 `app.ssr(App)` handed `App`
 * to unknown code, so a server build took any call or member read anywhere for a possible wait
 * and put readiness into components the browser build compiled without it: their server HTML
 * did not fit the browser's templates, and hydration mounted the page again.
 */
function frameworkValueCall(module: Module, call: Node): boolean {
  if (!is.CallExpression(call)) return false;
  const callee = unwrap(call.callee as Expression);
  if (!is.MemberExpression(callee)) return false;
  const object = unwrap(callee.object as Expression);
  if (is.CallExpression(object)) return namesFramework(module, object.callee) || frameworkValueCall(module, object);
  const binding = is.Identifier(object) ? module.referenceOf(object)?.binding ?? null : null;
  const declarator = binding === null ? null : variableDeclaration(binding);
  if (declarator === null || !is.Identifier(declarator.id) || declarator.init === null) return false;
  const declaration = module.parentOf(declarator);
  if (!is.VariableDeclaration(declaration) || declaration.kind !== 'const') return false;
  const init = unwrap(declarator.init as Expression);
  return is.CallExpression(init) && (namesFramework(module, init.callee) || frameworkValueCall(module, init));
}

/**
 * A callee imported from a framework package other than the data package, by its specifier. A
 * server build compiles the entry's `@auwla/server` as a generated module wrapping the
 * package's `serve()` (`server/application.ts`), which `frameworkImport` no longer counts.
 */
function namesFramework(module: Module, callee: Node): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const imported = binding === null ? undefined : importOf(binding);
  return imported !== undefined && !imported.typeOnly && isFramework(imported.specifier) && !isDataPackage(imported.specifier);
}

function isDataPackage(specifier: string): boolean {
  return specifier === '@auwla/data' || specifier.startsWith('@auwla/data/');
}

/** A call to a framework export other than the data package's. */
function frameworkImport(module: Module, callee: Node): boolean {
  const value = unwrap(callee as Expression);
  const binding = is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;
  const specifier = binding === null ? null : frameworkPackage(binding);
  return specifier !== null && !specifier.startsWith('@auwla/data');
}

/** `blockNavigation(() => …)` and `subscribeNavigation(…)` of the router. */
function runsOnNavigation(module: Module, callee: Node): boolean {
  const imported = importedValue(module, callee);
  return imported?.specifier === '@auwla/router' && (imported.name === 'blockNavigation' || imported.name === 'subscribeNavigation');
}

const DEFERRED_TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask']);

function isDeferredTimerCall(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
  const callee = unwrap(call.callee as Expression);
  return is.Identifier(callee) && module.referenceOf(callee)?.binding == null && DEFERRED_TIMERS.has(callee.name);
}

/** Whether `returned` is a `return cleanup` directly inside a `$effect` callback. */
function isEffectCleanupReturn(module: Module, returned: Extract<Node, { type: 'ReturnStatement' }>): boolean {
  const fn = enclosingFunction(module, returned);
  if (fn === null) {
    return false;
  }
  const parent = module.parentOf(fn);
  return is.CallExpression(parent) && parent.arguments[0] === fn && lifecycleKind(module, parent) === '$effect';
}
