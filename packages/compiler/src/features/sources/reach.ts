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
 * An object can hold one in a part of it: a component's props, whose attributes
 * arrive as they are, a literal, a list. That is no fact but a question
 * (`#holdsAt`), which goes from the code that reads a part back to where the
 * part was put (`places.ts`).
 *
 * Values from unknown code (a host call, a callback parameter, a property of
 * a payload) can hold one only after a raw handle or marker reached unknown
 * code, or when the graph imports code outside it. A name or a path
 * (`props.user`) read in an ordinary position is unwrapped by
 * `readSourceValue`, so it hands unknown code the payload, never the handle.
 * So does an argument of a call to a function of the graph (`#given`).
 */
import { walk, type Expression, type Node, type Binding } from 'yuku';
import { is } from 'yuku/utils';
import { enclosingFunction, findAll, type Module } from '../../core/syntax';
import type { SemanticGraph } from '../../core/graph';
import { dataExport, formAction, importedValue, internalSourceCall } from '../../core/graph/data-calls';
import { variableDeclaration } from '../../core/graph/inputs';
import { intrinsicTag, unwrap } from '../../core/plan/jsx';
import { hasComputedImport, importedDefinition, namespaceModule } from '../../core/resolve';
import { isStylesheet } from '../../core/resolve/imports';
import { importOf, isFrameworkMount, registeredFormAction } from '../../core/resolve/exports';
import { functionValue, type FunctionNode } from '../../core/resolve/functions';
import { isRouteModuleLoad, tableLoader } from '../../core/resolve/route-loads';
import { lifecycleKind } from '../../core/resolve/ambient';
import { methodFact, redefinedNames, type MethodFact } from '../../optimize/method-facts';
import { SourceQueries, fetchesExplicitly, sendsAction } from './classify';
import { originsOf, type Origin, type ParameterOrigin } from './origins';
import {
  ANYWHERE, ITSELF, Visited, amongArguments, inElements, inProperty, inside, isItself, memberKey, partOf, propertyName, textOf, under,
  type Place, type Wanted,
} from './places';
import {
  BUILTIN_GLOBALS, QUIET_STATIC_NAMESPACES, backendModules, evaluatesNothingUnknown,
  exported, frameworkImport, frameworkValueCall, fromImportMeta, fromPureRouteMember, isArrayFrom,
  isDataInternalCall, isDataPackage, isDeferredTimerCall, isEffectCleanupReturn, isFramework,
  isNonSourceBuiltinCall, isQuietBuiltinCall, isQuietStaticMember, modulesOfRenders, type CallNode,
} from './reach-helpers';

type JsxElement = Extract<Node, { type: 'JSXElement' }>;
type CallExpression = Extract<Node, { type: 'CallExpression' }>;
type MemberExpression = Extract<Node, { type: 'MemberExpression' }>;

const FUNCTION_TYPES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'] as const;

/** How a function value can be invoked. */
interface Invocations {
  readonly module: Module;
  /** Calls whose callee is this function. Their arguments reach its parameters. */
  readonly calls: { readonly module: Module; readonly call: CallNode }[];
  /** Array methods it is the callback of (`arrayCallback`), which run it while their call runs. */
  readonly methods: ArrayCallback[];
  /** What the native methods of lists that it is given to hand it (`listCallback`): those, `reduce` and `sort`. */
  readonly rows: Rows[];
  /** JSX elements naming this component. Their attributes reach its props. */
  readonly elements: { readonly module: Module; readonly element: JsxElement }[];
  /** Unknown code can call it with any arguments, and receives its result. */
  unknown: boolean;
  /** Unknown code may call it synchronously during a render computation. */
  syncUnknown: boolean;
  /** Code outside this graph can call it with any arguments. */
  exported: boolean;
  /** A `ref` or `$effect` runs it, so a function that it returns is a cleanup. */
  cleanupOwner: boolean;
}

/** A position where a value is handed to unknown code. */
interface Escape {
  readonly module: Module;
  readonly value: Node;
  /** Forwarded as is: an identifier here is not unwrapped to its payload. */
  readonly raw: boolean;
  /** An entry of a literal, which someone gets only once all of its entries are there (`#entry`). */
  readonly entry: boolean;
}

/** `rows.map(row => …)`: a call that runs a function given to it, now, and keeps no hold of it. */
interface ArrayCallback {
  readonly module: Module;
  readonly call: CallNode;
  /** What the function returns becomes part of the result: `map`, not `filter`. */
  readonly keepsResult: boolean;
}

/** What a native method of a list gives its callback: elements of it, and the list itself. */
interface Rows {
  readonly module: Module;
  readonly list: Node;
  /** The callback's parameters that are an element: the first of `map`, the second of `reduce`, both of `sort`. */
  readonly elements: readonly number[];
  /** Its parameter that is the list, or -1. */
  readonly whole: number;
}

/** What evaluating a piece of code does, without the functions written in it. */
interface Evaluated {
  /** The names it reads the value of, and the members of objects. */
  readonly names: ReadonlySet<Binding>;
  readonly members: readonly MemberExpression[];
  readonly calls: readonly CallNode[];
  /** A getter, a coercion or an iteration, any of which can run a function that unknown code was given. */
  readonly runsUnseen: boolean;
}

/** For a name and for a function that may hold or give one: either kind, and a request itself (`Wanted`), which is one of the two. */
type Found<Value> = Readonly<Record<Wanted, Set<Value>>>;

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
  readonly #givenOutside: SemanticGraph['resolved']['givenOutside'];
  readonly #makesNoSources: SemanticGraph['resolved']['makesNoSources'];
  readonly #runtimePath: string;
  /** The modules a render can get a value from (`modulesOfRenders`). */
  readonly #rendered: ReadonlySet<Module>;
  /** The import bindings naming each binding, through any re-exports. */
  readonly #importers = new Map<Binding, Binding[]>();
  readonly #free = new Map<Module, boolean>();
  readonly #modules = new Map<FunctionNode, Module>();
  readonly #invocations = new Map<FunctionNode, Invocations>();
  /**
   * The functions that a call runs, or that a list's method runs for it, as `#invocationsOf` found them. That names some
   * which the call itself does not: `props.text()`, where `<Card text={() => user.name} />`.
   */
  readonly #called = new Map<CallNode, FunctionNode[]>();
  readonly #runs = new Map<CallNode, { readonly fn: FunctionNode; readonly keepsResult: boolean }[]>();
  /**
   * What the code says and no round changes: where a name gets its value, what a function returns, the function that a call
   * names, and what evaluating a piece of code reads and runs.
   */
  readonly #origins = new Map<Binding, readonly Origin[]>();
  readonly #returned = new Map<FunctionNode, readonly Node[]>();
  readonly #callees = new Map<CallNode, FunctionNode | null>();
  readonly #evaluated = new Map<Node, Evaluated>();
  readonly #inHandlers = new Map<Node, boolean>();
  readonly #exported: Binding[] = [];
  readonly #escapes: Escape[] = [];
  readonly #bindings: Binding[] = [];
  /** Statements that make a value wait while they wait (`BodyBuilder.waits`). */
  readonly #builders = new Map<Binding, readonly Node[]>();

  readonly #held: Found<Binding> = { either: new Set(), request: new Set() };
  readonly #returning: Found<FunctionNode> = { either: new Set(), request: new Set() };
  readonly #waiting = new Set<FunctionNode>();
  /**
   * Names and paths that may hold a handle whose data is the handle itself: a form (`$forms`), or a request
   * of a runtime the author holds (`data.$fetch(url)`). Reading one gives it whole (`#given`).
   */
  #opaque: ReadonlySet<Binding | Node> = new Set();
  /** While `#findOpaque` runs: only those count, and nothing waits for one. */
  #opaqueOnly = false;
  /** Says where a call takes the request itself, by the rule that writes its arguments. */
  readonly #sources: SourceQueries;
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
   * What the question in progress about a part of a value has looked at (`#ask`). One leads to others, and back to itself
   * where a component shows itself (`<Tree node={props.node.next} />`): those continue it. Every step on the way asks whether
   * any of several is true, so what was looked at before has nothing to add.
   */
  #visited: Visited | null = null;
  /** What the questions looked at, and found nothing in, with as many facts as `#deniedWith` says. */
  #denied = new Visited();
  #deniedWith = -1;
  /** Where one was found. More facts change nothing about that. */
  #found = new Map<Binding | FunctionNode, Set<string>>();
  readonly #requestPaths = new Map<Module, ReadonlySet<Node>>();

  constructor(graph: SemanticGraph, components: ReadonlySet<Node>) {
    this.#components = components;
    this.#givenOutside = graph.resolved.givenOutside;
    this.#makesNoSources = graph.resolved.makesNoSources;
    this.#runtimePath = graph.resolved.runtimePath;
    this.#sources = new SourceQueries(new Map(graph.functions.map((summary) => [summary.fn, summary])));

    for (const binding of graph.bindings.values()) {
      const statements = binding.initial?.builders.filter((builder) => builder.waits).map((builder) => builder.statement) ?? [];

      if (statements.length > 0) {
        this.#builders.set(binding.binding, statements);
      }
    }

    const backend = backendModules(graph);
    this.#rendered = modulesOfRenders(graph);
    for (const { module } of graph.resolved.modules) {
      // Nobody asks about a name of the others.
      if (this.#rendered.has(module)) this.#bindings.push(...module.bindings);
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
            && imported.resolvedFile === null && !isFramework(imported.specifier, this.#runtimePath)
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
      this.#exported.push(...module.bindings.filter((binding) => exported(module, binding) && this.#givenOutside(module, binding)));
    }

    for (const [fn, { calls, methods }] of this.#invocations) {
      for (const { call } of calls) add(this.#called, call, fn);
      for (const { call, keepsResult } of methods) add(this.#runs, call, { fn, keepsResult });
    }

    this.#computeOutsideRender();
    this.#opaque = this.#findOpaque(graph);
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
    if (!this.#rendered.has(module)) return '';

    const at = (nodes: Iterable<{ readonly start: number }>) => [...nodes].map((node) => node.start).sort((a, b) => a - b).join();
    const own = (functions: ReadonlySet<FunctionNode>) => at([...functions].filter((fn) => this.#modules.get(fn) === module));
    return [
      Number(this.#everything), Number(this.#unknown), Number(this.#unknownWaits),
      at(module.bindings.filter((binding) => this.#held.either.has(binding)).flatMap((binding) => binding.declarations.slice(0, 1))),
      own(this.#returning.either), own(this.#waiting), own(this.#outsideRender),
      // What an attribute holds is written in another file: `props.user` waits because of `<Card user={user} />` there.
      at(this.#everything ? [] : findAll(module.program, 'MemberExpression').filter((member) => this.#value(module, member))),
      at(this.requestPaths(module)),
    ].join(' ');
  }

  /** Whether `binding` may hold a source handle or a pending-input marker. */
  holds(binding: Binding): boolean {
    return this.#everything || this.#held.either.has(binding);
  }

  /**
   * How far a read along `path` of `binding` has to be looked at: up to the last part that may be one. `['user']` for
   * `props.user.name`, where `<Card user={user} />`. Empty where no part of `binding` may, which can still be one itself.
   */
  pathToSource(binding: Binding, path: readonly string[]): readonly string[] {
    if (this.#everything) return path;

    const last = path.findLastIndex((_, index) => {
      return this.#nameHoldsAt(binding, { keys: path.slice(0, index + 1), within: false }, 'either');
    });
    return path.slice(0, last + 1);
  }

  /**
   * The paths of `module` that are read where they stand (`SourceQueries.readsPath`), and at which a request may be:
   * `props.count`, where `<Card count={count} />`. They are unwrapped as names are. Not one that only a marker can be at: the
   * guard there waits for it. Nor one that only unknown code may have put a request at, which can be any path of an app.
   */
  requestPaths(module: Module): ReadonlySet<Node> {
    let paths = this.#requestPaths.get(module);

    if (paths === undefined) {
      const read = findAll(module.program, 'MemberExpression').filter((member) => {
        return !is.Super(member.object) && this.#sources.readsPath(module, member);
      });
      paths = new Set(this.#everything ? read : this.#knownOnly(() => read.filter((path) => this.#value(module, path, 'request'))));
      this.#requestPaths.set(module, paths);
    }

    return paths;
  }

  /** What `ask` finds where nothing counts only because unknown code may give anything. */
  #knownOnly<Value>(ask: () => Value): Value {
    if (!this.#unknown) return ask();

    const found = this.#found;
    this.#unknown = false;
    this.#found = new Map();
    this.#deniedWith = -1;
    try {
      return ask();
    } finally {
      this.#unknown = true;
      this.#found = found;
      this.#deniedWith = -1;
    }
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
    if (usesData || module.bindings.some((binding) => this.#held.either.has(binding))) return false;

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

    for (let before = -1; before !== this.#settled();) {
      before = this.#settled();
      this.#follow();
      this.#unknown ||= this.#escaped();
      this.#unknownWaits ||= [...this.#invocations].some(([fn, invocations]) => {
        return invocations.unknown && this.#waiting.has(fn);
      });
    }
  }

  /** How many facts there are. They are only ever added, so the proof is done once a round adds none. */
  #settled(): number {
    return this.#held.either.size + this.#held.request.size + this.#returning.either.size + this.#returning.request.size
      + this.#waiting.size + Number(this.#unknown) + Number(this.#unknownWaits);
  }

  /** One round: the names and functions that the facts so far say more about. */
  #follow(): void {
    for (const binding of this.#bindings) {
      find(this.#held, binding, (wanted) => this.#bindingHolds(binding, wanted));
    }

    for (const [fn, { module }] of this.#invocations) {
      find(this.#returning, fn, (wanted) => this.#returns(module, fn, wanted));

      if (!this.#waiting.has(fn) && this.#waits(module, fn)) {
        this.#waiting.add(fn);
      }
    }
  }

  /**
   * The names for `#opaque`, by the rules of the proof itself, from the calls alone that make such a
   * handle. The proof asks for them (`#given`), so they come first. Once unknown code may hold a
   * source it no longer asks: any data may be one then.
   */
  #findOpaque(graph: SemanticGraph): ReadonlySet<Binding | Node> {
    if (this.#everything || this.#unknown || !graph.resolved.modules.some(({ module }) => {
      return findAll(module.program, 'CallExpression').some((call) => this.#makesOpaque(module, call));
    })) {
      return new Set();
    }

    this.#opaqueOnly = true;
    for (let before = -1; before !== this.#settled();) {
      before = this.#settled();
      this.#follow();
    }

    const found = new Set<Binding | Node>(this.#held.either);
    for (const module of this.#rendered) {
      for (const path of findAll(module.program, 'MemberExpression')) {
        if (this.#value(module, path)) found.add(path);
      }
    }

    this.#opaqueOnly = false;
    for (const facts of [this.#held, this.#returning]) {
      facts.either.clear();
      facts.request.clear();
    }
    this.#found.clear();
    this.#deniedWith = -1;
    return found;
  }

  /** Whether `call` may give a handle whose data is itself: any call of the data package that is no request. */
  #makesOpaque(module: Module, call: CallNode): boolean {
    const api = is.CallExpression(call) ? dataExport(module, call.callee) : null;
    return fetchesExplicitly(call) || (api !== null && api !== '$fetch' && api !== '$read' && api !== '$track');
  }

  // ---- Bindings ----

  #bindingHolds(binding: Binding, wanted: Wanted): boolean {
    const imported = importOf(binding);

    if (imported !== undefined) {
      if (imported.typeOnly || namespaceModule(binding) !== null) {
        return false;
      }

      if (imported.resolvedFile === null) {
        return !isFramework(imported.specifier, this.#runtimePath) && !this.#makesNoSources(binding.file, imported.specifier);
      }

      // A captured default expression has no binding of its own to inspect.
      const definition = importedDefinition(binding);
      return definition === null || this.#held[wanted].has(definition);
    }

    // A value waits while a statement building it waits: it carries a readiness cell.
    if (wanted === 'either' && this.#builders.get(binding)?.some((statement) => {
      const owner = enclosingFunction(binding.file, statement);
      return (owner === null || !this.#outsideRender.has(owner)) && this.waits(binding.file, statement);
    })) {
      return true;
    }

    if (binding.declarations.length === 0) {
      return this.#unknown;
    }

    return this.#originsOf(binding).some((origin) => this.#gives(origin, wanted));
  }

  #originsOf(binding: Binding): readonly Origin[] {
    let origins = this.#origins.get(binding);
    if (origins === undefined) this.#origins.set(binding, origins = originsOf(binding));
    return origins;
  }

  /** Whether the name that gets its value at `origin` may be one itself. */
  #gives(origin: Origin, wanted: Wanted): boolean {
    if (origin.kind === 'caught') {
      return this.#unknown;
    }

    if (origin.kind === 'parameter') {
      return this.#parameterHolds(origin, wanted);
    }

    const { kind, module, value, taken: { place, rest } } = origin;

    // `board = result` hands the request on (`handsOn`, `classify.ts`).
    if (kind === 'written' && isItself(place)) {
      return this.#whole(module, value, wanted);
    }

    if (kind === 'declared') {
      // In a handler no guard runs, so nothing there is ever a marker: only a source itself.
      const requestOnly = wanted === 'request' || this.#inHandler(module, value);
      if (isItself(place)) return requestOnly ? this.#value(module, value, 'request') : this.#flows(module, value);

      // The names of a pattern all wait for what it takes apart, and none is that request itself.
      if (wanted === 'either' && (requestOnly ? this.#value(module, value, 'request') : this.#flows(module, value))) return true;
    } else if (this.#raw(module, value, wanted)) {
      return true;
    }

    // `...others` is an object of its own.
    return rest === null && (this.#defaults(origin, wanted) || this.#unknown
      || this.#holdsAt(module, value, kind === 'each' ? under([null], place) : place, wanted));
  }

  /** Whether what stands in for a missing value may be one, for the name that gets its value at `origin`. */
  #defaults({ module, taken }: Origin, wanted: Wanted): boolean {
    return taken.defaults.some(({ value, place }) => {
      return this.#standsAt(module, value, place, wanted, (one) => this.#value(module, one, wanted));
    });
  }

  #parameterHolds(origin: ParameterOrigin, wanted: Wanted): boolean {
    const { module, fn, index, taken: { place, rest } } = origin;

    const list = is.RestElement(fn.params[index]);

    // The namespace a route loader's callback is given (`(m) => [m["Page"]]`). A rest is an object or a list of its own.
    if (this.#inTableLoader(module, fn) || rest !== null || (list && isItself(place))) {
      return false;
    }

    if (wanted === 'either') {
      // `rows.map(…).filter((row) => …)`: while `map`'s callback waits, `row` is its marker.
      const mapped = this.#invocations.get(fn)?.methods.some(({ call }) => this.#mapsWaiting(call.callee));
      // A pattern takes apart what the function is given, which may be one.
      if (mapped === true || (!list && !isItself(place) && this.#passedAt(fn, index, ITSELF, wanted))) return true;
    }

    return this.#defaults(origin, wanted) || this.#passedAt(fn, index, place, wanted);
  }

  // ---- Parts of values ----

  /** Whether `place` of what `fn` gets for its parameter `index` may be one. A rest parameter gets the list of its arguments. */
  #passedAt(fn: FunctionNode, index: number, place: Place, wanted: Wanted): boolean {
    const invocations = this.#invocations.get(fn);

    if (invocations === undefined || invocations.exported
      || (this.#unknown && (invocations.unknown || invocations.rows.length > 0))) {
      return true;
    }

    const rest = is.RestElement(fn.params[index]);
    const inArguments = rest ? amongArguments(place, index) : under([String(index)], place);
    if (inArguments === null) {
      return false;
    }

    // `cn(...names)`, which gives them to a library's `clsx(names)`: a marker among them gets that far only while a guard
    // waits that drops what `clsx` gives. A request does more: the library may keep it.
    const kind = rest && this.#visited?.escaping === true ? 'request' : wanted;
    if (invocations.calls.some(({ module, call }) => {
      return this.#listHoldsAt(module, call.arguments, inArguments, kind, (argument) => this.#given(module, argument, kind));
    })) {
      return true;
    }

    if (invocations.rows.some(({ module, list, elements, whole }) => {
      const inList = inProperty(inArguments, String(whole));
      return (inList !== null && !isItself(inList) && this.#holdsAt(module, list, inList, wanted)) || elements.some((element) => {
        const inElement = inProperty(inArguments, String(element));
        return inElement !== null && this.#holdsAt(module, list, under([null], inElement), wanted);
      });
    })) {
      return true;
    }

    // JSX supplies one props object as the first parameter.
    const inProps = inProperty(inArguments, '0');
    return inProps !== null && !isItself(inProps) && invocations.elements.some(({ module, element }) => {
      return this.#attributesHoldAt(module, element, inProps, wanted);
    });
  }

  /** Whether `place` of the props that `element` makes may be one. A guarded attribute passes its marker on while it waits. */
  #attributesHoldAt(module: Module, element: JsxElement, place: Place, wanted: Wanted): boolean {
    const attributes = element.openingElement.attributes.some((attribute) => {
      if (is.JSXSpreadAttribute(attribute)) {
        return this.#unknown || this.#value(module, attribute.argument, wanted) || this.#holdsAt(module, attribute.argument, place, wanted);
      }

      const inValue = inProperty(place, is.JSXIdentifier(attribute.name) ? attribute.name.name : null);
      if (inValue === null || !is.JSXExpressionContainer(attribute.value) || is.JSXEmptyExpression(attribute.value.expression)) {
        return false;
      }

      return this.#standsAt(module, attribute.value.expression, inValue, wanted, (value) => {
        return wanted === 'request' ? this.#whole(module, value, wanted) : this.#flows(module, value);
      });
    });

    // One child is given as it is, and several as a list.
    return attributes || (inProperty(place, 'children') !== null && element.children.some((child) => {
      return is.JSXExpressionContainer(child) && !is.JSXEmptyExpression(child.expression)
        && this.#standsAt(module, child.expression, ANYWHERE, wanted, (value) => {
          return wanted === 'request' ? this.#value(module, value, wanted) : this.#flows(module, value);
        });
    }));
  }

  /** Whether `place` of what stands as `value` in a literal, an attribute or an argument may be one. `itself` says it of all of `value`. */
  #standsAt(module: Module, value: Node, place: Place, wanted: Wanted, itself: (value: Node) => boolean): boolean {
    return (place.keys.length === 0 && itself(value))
      || (!isItself(place) && (this.#unknown || this.#holdsAt(module, value, place, wanted)));
  }

  /**
   * Whether a part of what `value` gives may be one: the part at `asked`, which is not all of it. Whoever asks looked at
   * `value` itself. A name there may be one and still give its data, as in `style={{ color }}`, where it is read. What
   * unknown code gives is no concern here either: whoever asks knows whether that may hold one (`#unknown`).
   */
  #holdsAt(module: Module, value: Node, asked: Place, wanted: Wanted): boolean {
    const place = inside(asked);
    const inner = unwrap(value as Expression);
    const within = (one: Node): boolean => this.#holdsAt(module, one, place, wanted);

    if (is.Identifier(inner)) {
      const binding = module.referenceOf(inner)?.binding ?? null;
      return binding !== null && this.#nameHoldsAt(binding, place, wanted);
    }

    if (is.MemberExpression(inner)) {
      return !is.Super(inner.object) && this.#holdsAt(module, inner.object, under([memberKey(inner)], place), wanted);
    }

    if (is.ConditionalExpression(inner)) {
      return within(inner.consequent) || within(inner.alternate);
    }

    if (is.LogicalExpression(inner)) {
      return within(inner.left) || within(inner.right);
    }

    if (is.SequenceExpression(inner)) {
      return within(inner.expressions.at(-1)!);
    }

    if (is.ChainExpression(inner)) {
      return within(inner.expression);
    }

    if (is.AwaitExpression(inner)) {
      return within(inner.argument);
    }

    if (is.AssignmentExpression(inner)) {
      return within(inner.right);
    }

    // `{ user: $read(…) }`, `[user]`: a literal holds what its entries hold.
    if (is.ObjectExpression(inner)) {
      return inner.properties.some((property) => {
        if (is.SpreadElement(property)) return this.#unknown || within(property.argument);

        const inEntry = property.kind === 'init' ? inProperty(place, propertyName(property)) : null;
        return inEntry !== null
          && this.#standsAt(module, property.value, inEntry, wanted, (entry) => this.#entry(module, entry, wanted));
      });
    }

    if (is.ArrayExpression(inner)) {
      return this.#listHoldsAt(module, inner.elements, place, wanted, (entry) => this.#entry(module, entry, wanted));
    }

    if (is.CallExpression(inner) || is.NewExpression(inner)) {
      const list = listMethod(module, inner);
      return (this.#functionsOf(module, inner).some((fn) => this.#returnsAt(fn, place, wanted)))
        || (list !== null && this.#holdsAt(module, list.object, list.gives === 'element' ? under([null], place) : inElements(place), wanted));
    }

    return false;
  }

  /** `#holdsAt` for a list written out, or the arguments of a call. After a spread nobody can tell the index of an entry. */
  #listHoldsAt(
    module: Module, entries: readonly (Node | null)[], place: Place, wanted: Wanted, itself: (entry: Node) => boolean,
  ): boolean {
    const [first] = place.keys;
    // `length`, a method of the list.
    if (typeof first === 'string' && !/^\d+$/.test(first)) return false;

    const spread = entries.findIndex(is.SpreadElement);

    return entries.some((entry, index) => {
      if (entry === null) return false;

      if (is.SpreadElement(entry)) {
        // A name or a path is read there (`[...loaded.rows, ...added]`): what comes into the list is what its data holds. Such
        // a name may wait as a whole, as `added` does where the statement that takes the list could edit it. The guard around
        // the list then waits with it, and nobody gets a list with a marker in it.
        const inElement = inProperty(place, null);
        return this.#unknown || this.#raw(module, entry.argument, wanted)
          || (inElement !== null && this.#holdsAt(module, entry.argument, under([null], inElement), wanted));
      }

      const inEntry = inProperty(place, spread !== -1 && spread < index ? null : String(index));
      return inEntry !== null && this.#standsAt(module, entry, inEntry, wanted, itself);
    });
  }

  /**
   * Whether the part of `binding` at `asked` may be one. A component's props object receives attribute values as they are,
   * without unwrapping, and helpers and aliases can pass that object on, or a part of it.
   */
  #nameHoldsAt(binding: Binding, asked: Place, wanted: Wanted): boolean {
    return this.#ask(binding, asked, wanted, (place) => this.#partOfNameHolds(binding, place, wanted));
  }

  /** The answer for a name, or for what a function returns, as `look` finds it, unless it is known. */
  #ask(subject: Binding | FunctionNode, asked: Place, wanted: Wanted, look: (place: Place) => boolean): boolean {
    const outer = this.#visited;
    // What only the list of a rest parameter holds counts elsewhere, and not there (`#passedAt`).
    const escaping = outer?.escaping === true;
    const question = escaping ? '' : `${wanted}${textOf(asked)}`;
    if (!escaping && this.#found.get(subject)?.has(question)) return true;

    if (outer === null) {
      if (this.#deniedWith !== this.#settled()) this.#denied = new Visited();
      this.#deniedWith = this.#settled();
      this.#denied.begin();
      this.#visited = this.#denied;
    }

    try {
      const place = this.#visited!.enter(subject, asked, wanted);
      if (place === null || !look(place)) return false;
    } finally {
      this.#visited = outer;
    }

    if (!escaping) {
      const found = this.#found.get(subject);
      if (found === undefined) this.#found.set(subject, new Set([question]));
      else found.add(question);
      // The others that led here may be one too.
      this.#deniedWith = -1;
    }
    return true;
  }

  #partOfNameHolds(binding: Binding, place: Place, wanted: Wanted): boolean {
    const namespace = namespaceModule(binding);

    if (namespace !== null) {
      return namespace.exportedNames().some((name) => {
        const inExport = inProperty(place, name);
        if (inExport === null) return false;

        const target = namespace.resolveExport(name)?.binding;
        return target == null || (inExport.keys.length === 0 && this.#held[wanted].has(target))
          || (!isItself(inExport) && this.#nameHoldsAt(target, inExport, wanted));
      });
    }

    if (importOf(binding) !== undefined) {
      const definition = importedDefinition(binding);
      return definition !== null && this.#nameHoldsAt(definition, place, wanted);
    }

    return this.#originsOf(binding).some((origin) => {
      const { module, taken: { place: own, rest, defaults } } = origin;

      if (defaults.some((entry) => {
        const inDefault = partOf(entry.place, rest, place);
        return inDefault !== null && this.#holdsAt(module, entry.value, inDefault, wanted);
      })) {
        return true;
      }

      const inValue = partOf(own, rest, place);
      if (inValue === null || origin.kind === 'caught') return false;

      if (origin.kind === 'parameter') return this.#passedAt(origin.fn, origin.index, inValue, wanted);
      return this.#holdsAt(module, origin.value, origin.kind === 'each' ? under([null], inValue) : inValue, wanted);
    });
  }

  /** Whether the part at `asked` of what `fn` returns may be one. */
  #returnsAt(fn: FunctionNode, asked: Place, wanted: Wanted): boolean {
    const module = this.#modules.get(fn)!;
    return this.#ask(fn, asked, wanted, (place) => this.#returnedBy(fn).some((value) => this.#holdsAt(module, value, place, wanted)));
  }

  /**
   * Whether whoever gets a literal may find one at `node`, an entry of it. A name there is unwrapped to its payload
   * (`{ user }` waits as a whole, then holds what `user` gave), except the requests handed whole to
   * `optimistic({ source: notes })`.
   *
   * A call there that has to wait gives a marker, and the guard around the literal waits with it and drops the literal
   * (`{ day: dayLabel(time) }`). So a marker counts only where something can look into the literal before that guard is
   * done, and a request that the call returns counts anywhere.
   */
  #entry(module: Module, node: Node, wanted: Wanted): boolean {
    if (handedAsSource(module, node)) return this.#whole(module, node, wanted);

    return this.#raw(module, node, 'request')
      || (wanted === 'either' && !this.#inHandler(module, node) && guardedRoot(module, node, true) === null && this.#raw(module, node));
  }

  /** Whether `node` runs in a function that no guard is ever around, where a call gives its value or throws, and never a marker. */
  #inHandler(module: Module, node: Node): boolean {
    let inside = this.#inHandlers.get(node);

    if (inside === undefined) {
      const owner = enclosingFunction(module, node);
      this.#inHandlers.set(node, inside = owner !== null && this.#outsideRender.has(owner));
    }

    return inside;
  }

  // ---- Functions ----

  /** What `fn` returns, wherever it does. */
  #returnedBy(fn: FunctionNode): readonly Node[] {
    let returned = this.#returned.get(fn);

    if (returned === undefined) {
      const { body } = fn;
      const module = this.#modules.get(fn)!;

      returned = body === null ? [] : !is.BlockStatement(body) ? [body] : findAll(body, 'ReturnStatement').flatMap((statement) => {
        return statement.argument !== null && enclosingFunction(module, statement) === fn ? [statement.argument] : [];
      });
      this.#returned.set(fn, returned);
    }

    return returned;
  }

  /** Whether `fn` may return one: a source itself, or, as `wanted` says, a marker while something it reads waits. */
  #returns(module: Module, fn: FunctionNode, wanted: Wanted): boolean {
    if (fn.async || fn.generator) {
      return false;
    }

    const requestOnly = wanted === 'request' || this.#outsideRender.has(fn);
    return this.#returnedBy(fn).some((value) => {
      return requestOnly ? this.#value(module, value, 'request') : this.#flows(module, value);
    });
  }

  /** A default of a parameter runs as the function does. */
  #waits(module: Module, fn: FunctionNode): boolean {
    return !this.#outsideRender.has(fn) && [fn.body, ...fn.params].some((part) => {
      return part !== null && (this.#readsHeld(module, part) || this.#mayWait(module, part));
    });
  }

  /**
   * Whether what the callback of an array method returns can leave the computation it runs in.
   * A callback that waits returns a marker and blocks the guard around it, so nobody sees the
   * array `map` made. That holds where the call's result goes straight to a guarded place
   * (`guardedRoot`); a source it returns is an element like any other, and so is an object with one in it.
   */
  #leaves(fn: FunctionNode, { module, call, keepsResult }: ArrayCallback): boolean {
    return keepsResult && (this.#returning.request.has(fn) || this.#returnsAt(fn, ANYWHERE, 'either')
      || (this.#returning.either.has(fn) && guardedRoot(module, call) === null));
  }

  /** Whether `root` calls `map` or `flatMap` with a function that may wait, not in a function. */
  #mapsWaiting(root: Node): boolean {
    let found = false;

    walk(root, { enter: (node, context) => {
      if (is.Function(node)) {
        context.skip();
      } else if (is.CallExpression(node)
        && this.#runs.get(node)?.some(({ fn, keepsResult }) => keepsResult && this.#returning.either.has(fn))) {
        found = true;
        context.stop();
      }
    } });

    return found;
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
   * A name or a path read here is unwrapped to its payload, behind a condition
   * too. Anything else passes as is. A path that only unknown code may have put
   * a request at is not unwrapped (`requestPaths`).
   */
  #raw(module: Module, value: Node, wanted: Wanted = 'either'): boolean {
    const inner = unwrap(value as Expression);

    if (is.ConditionalExpression(inner)) {
      return this.#raw(module, inner.consequent, wanted) || this.#raw(module, inner.alternate, wanted);
    }

    if (is.LogicalExpression(inner)) {
      return this.#raw(module, inner.left, wanted) || this.#raw(module, inner.right, wanted);
    }

    if (is.ChainExpression(inner)) {
      return this.#raw(module, inner.expression, wanted);
    }

    if (is.Identifier(inner) || (is.MemberExpression(inner) && !this.#unknown)) {
      return false;
    }

    return this.#value(module, inner, wanted);
  }

  /**
   * Whether the argument of a call may hand its function one. A name or a path
   * there is read first, so a request hands over its data, and one still loading
   * hands over nothing: the guard around the call waits, and the call does not
   * run. That leaves a function that takes the request itself
   * (`$track(request)`, `readUse`), a handle whose data is itself (`#opaque`),
   * and any data once unknown code may hold a source.
   */
  #given(module: Module, argument: Node, wanted: Wanted): boolean {
    const value = unwrap(argument as Expression);

    if (is.ConditionalExpression(value)) {
      return this.#given(module, value.consequent, wanted) || this.#given(module, value.alternate, wanted);
    }

    if (is.LogicalExpression(value)) {
      return this.#given(module, value.left, wanted) || this.#given(module, value.right, wanted);
    }

    if (is.ChainExpression(value)) {
      return this.#given(module, value.expression, wanted);
    }

    if (!this.#whole(module, value, wanted)) {
      return false;
    }

    const named = is.MemberExpression(value) ? value : is.Identifier(value) ? module.referenceOf(value)?.binding ?? null : null;

    return named === null || this.#unknown || this.#opaqueOnly || this.#opaque.has(named)
      || this.#sources.pathUse(module, value).handle;
  }

  /** `#value` where a name is handed on as it is, and not read: by an attribute of a component, or to a function that takes requests. */
  #whole(module: Module, value: Node, wanted: Wanted): boolean {
    const name = unwrap(value as Expression);
    const binding = is.Identifier(name) ? module.referenceOf(name)?.binding ?? null : null;
    return binding === null ? this.#value(module, name, wanted) : this.#held[wanted].has(binding);
  }

  /** Whether the value of `expression` may be a handle or a marker, or, as `wanted` says, a request itself. */
  #value(module: Module, expression: Node, wanted: Wanted = 'either'): boolean {
    const value = unwrap(expression as Expression);

    if (this.#inTableLoader(module, value)) {
      return false;
    }

    if (is.Identifier(value)) {
      const binding = module.referenceOf(value)?.binding ?? null;

      if (binding === null) {
        return !BUILTIN_GLOBALS.has(value.name) && this.#unknown;
      }

      return this.#held[wanted].has(binding) && (wanted === 'either' || this.#handsOn(module, value, binding));
    }

    if (is.ConditionalExpression(value)) {
      return this.#value(module, value.consequent, wanted) || this.#value(module, value.alternate, wanted);
    }

    if (is.LogicalExpression(value)) {
      return this.#value(module, value.left, wanted) || this.#value(module, value.right, wanted);
    }

    if (is.SequenceExpression(value)) {
      return this.#value(module, value.expressions.at(-1)!, wanted);
    }

    if (is.AssignmentExpression(value)) {
      return ['=', '||=', '&&=', '??='].includes(value.operator) && this.#value(module, value.right, wanted);
    }

    if (is.ChainExpression(value)) {
      return this.#value(module, value.expression, wanted);
    }

    if (is.AwaitExpression(value)) {
      const called = is.CallExpression(unwrap(value.argument)) ? this.#callee(module, unwrap(value.argument) as CallNode) : null;
      return called !== null && called.async ? this.#returning[wanted].has(called) : this.#unknown || this.#value(module, value.argument, wanted);
    }

    if (is.CallExpression(value) || is.NewExpression(value)) {
      return this.#call(module, value, wanted);
    }

    if (is.MemberExpression(value)) {
      return this.#member(module, value, wanted);
    }

    if (is.Literal(value) || is.TemplateLiteral(value) || is.BinaryExpression(value) || is.UnaryExpression(value)
      || is.UpdateExpression(value) || is.Function(value) || is.Class(value) || is.ObjectExpression(value)
      || is.ArrayExpression(value) || is.JSXElement(value) || is.JSXFragment(value) || is.MetaProperty(value)) {
      return false;
    }

    // `this`, tagged templates, `yield`, `import()` and anything else: unknown code.
    return this.#unknown;
  }

  /**
   * Whether a held name that a function returns, or that another name is given, hands on the request itself, by the rule
   * that writes it (`forwardsValue`, `flow-plan.ts`). Any other name is read there, which gives its data.
   */
  #handsOn(module: Module, name: Node, binding: Binding): boolean {
    return this.#unknown || this.#opaqueOnly || this.#opaque.has(binding) || this.#sources.sourceValue(module, name) !== null;
  }

  #call(module: Module, call: CallNode, wanted: Wanted): boolean {
    if (this.#makesOpaque(module, call)) {
      return true;
    }

    const api = is.CallExpression(call) ? dataExport(module, call.callee) : null;

    if (this.#opaqueOnly && (api !== null || (is.CallExpression(call) && internalSourceCall(module, call.callee)))) {
      return false;
    }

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

    if (frameworkImport(module, call.callee, this.#runtimePath) || isNonSourceBuiltinCall(module, call)) {
      return false;
    }

    if (this.#functionsOf(module, call).some((fn) => this.#returning[wanted].has(fn))) {
      return true;
    }

    // `rows.at(0)`, `rows.find(…)`: an element of the list. Several of them are a list of its own (`slice`).
    const list = listMethod(module, call);
    return this.#callee(module, call) === null && (this.#unknown
      || (list?.gives === 'element' && this.#holdsAt(module, list.object, { keys: [null], within: false }, wanted)));
  }

  #member(module: Module, member: MemberExpression, wanted: Wanted): boolean {
    // What the bundler gives a module (`import.meta.env.DEV`, `import.meta.hot`) holds no source.
    // Counted as unknown code, `if (import.meta.env.DEV) startDevtools()` became
    // `readSourceValue(import.meta.env).DEV`, which a production build cannot fold away, and the
    // devtools stayed in the website's bundle (2026-12-07).
    if (fromImportMeta(member) || fromPureRouteMember(module, member)) {
      return false;
    }

    const object = unwrap(member.object as Expression);
    const binding = is.Identifier(object) ? module.referenceOf(object)?.binding ?? null : null;

    if (binding === null && is.Identifier(object) && QUIET_STATIC_NAMESPACES.has(object.name)) {
      return false;
    }

    // Only assignments from code of the graph change a part of a value (`#findEscapes`), but for `import * as names`.
    const mayBeAny = this.#unknown && (binding === null || namespaceModule(binding) === null);
    return mayBeAny || (!is.Super(object) && this.#holdsAt(module, object, { keys: [memberKey(member)], within: false }, wanted));
  }

  #callee(module: Module, call: CallNode): FunctionNode | null {
    let fn = this.#callees.get(call);

    if (fn === undefined) {
      fn = functionValue(module, call.callee);
      if (fn !== null && !this.#modules.has(fn)) fn = null;
      this.#callees.set(call, fn);
    }

    return fn;
  }

  /** The functions of the graph that `call` may run: the one it names, or what is given to it to call (`props.text()`). */
  #functionsOf(module: Module, call: CallNode): readonly FunctionNode[] {
    const known = this.#callee(module, call);
    return known === null ? this.#called.get(call) ?? [] : [known];
  }

  /**
   * Reads of bindings that may hold one: a guard lists them as inputs. And reads through any other value that may be
   * one (`sources.get('user').name`), which `flow-plan.ts` unwraps too (`memberObjects`): the guard cannot list it, and
   * waits as it meets it.
   */
  #readsHeld(module: Module, root: Node): boolean {
    if (this.#opaqueOnly) {
      return false;
    }

    const { names, members } = this.#evaluates(module, root);

    for (const name of names) {
      if (this.#held.either.has(name)) return true;
    }

    // A props object itself never waits; a path through it can.
    return members.some((member) => {
      return this.#value(module, member.object) || this.#holdsAt(module, member.object, { keys: [memberKey(member)], within: false }, 'either');
    });
  }

  /** Whether evaluating `root` may run a function that reports waiting. */
  #mayWait(module: Module, root: Node): boolean {
    if (this.#opaqueOnly) {
      return false;
    }

    const { calls, runsUnseen } = this.#evaluates(module, root);

    return (this.#unknownWaits && runsUnseen) || calls.some((call) => {
      return this.#functionsOf(module, call).some((fn) => this.#waiting.has(fn))
        || this.#runs.get(call)?.some(({ fn }) => this.#waiting.has(fn)) === true
        || (this.#unknownWaits && this.#callee(module, call) === null && !this.#quiet(module, call));
    });
  }

  #evaluates(module: Module, root: Node): Evaluated {
    const known = this.#evaluated.get(root);
    if (known !== undefined) return known;

    const names = new Set<Binding>();
    const members: MemberExpression[] = [];
    const calls: CallNode[] = [];
    let runsUnseen = false;

    walk(root, { enter: (node, context) => {
      if (node !== root && is.Function(node)) {
        context.skip();
      } else if (is.Identifier(node)) {
        const reference = module.referenceOf(node);
        const parent = module.parentOf(node);

        // `$track(source)` reads status only, which never waits.
        if (reference?.binding != null && !reference.isWrite && !reference.inTypePosition
          && !(is.CallExpression(parent) && parent.arguments[0] === node && dataExport(module, parent.callee) === '$track')) {
          names.add(reference.binding);
        }
      } else if (is.CallExpression(node) || is.NewExpression(node)) {
        calls.push(node);
      } else if (is.MemberExpression(node)) {
        if (!is.Super(node.object)) members.push(node);
        runsUnseen ||= !isQuietStaticMember(module, node);
      } else {
        runsUnseen ||= is.TaggedTemplateExpression(node) || is.SpreadElement(node) || is.ForOfStatement(node) || is.ForInStatement(node)
          || (is.BinaryExpression(node) && !['===', '!==', 'in', 'instanceof'].includes(node.operator))
          || (is.TemplateLiteral(node) && node.expressions.length > 0);
      }
    } });

    const evaluated = { names, members, calls, runsUnseen };
    this.#evaluated.set(root, evaluated);
    return evaluated;
  }

  /** Framework and quiet built-in calls never run an escaped function synchronously. */
  #quiet(module: Module, call: CallNode): boolean {
    return (is.CallExpression(call) && (dataExport(module, call.callee) !== null || lifecycleKind(module, call) !== null
      || isDataInternalCall(module, call.callee)))
      || frameworkImport(module, call.callee, this.#runtimePath) || frameworkValueCall(module, call, this.#runtimePath) || internalSourceCall(module, call.callee)
      || isQuietBuiltinCall(module, call);
  }

  // ---- Unknown code ----

  #escaped(): boolean {
    if (this.#unknown) {
      return true;
    }

    // An object handed on passes what is in it: a props object its attributes, as they are. The first that holds one ends this.
    const visited = new Visited(true);
    const holds = (ask: () => boolean): boolean => {
      visited.begin();
      this.#visited = visited;
      try {
        return ask();
      } finally {
        this.#visited = null;
      }
    };

    for (const { module, value, raw, entry } of this.#escapes) {
      if ((raw ? this.#flows(module, value) : entry ? this.#entry(module, value, 'either') : this.#raw(module, value))
        || holds(() => this.#holdsAt(module, value, ANYWHERE, 'either'))) {
        return true;
      }
    }

    for (const [fn, invocations] of this.#invocations) {
      if (invocations.methods.some((method) => this.#leaves(fn, method))) {
        return true;
      }

      // What an async function gives goes through a promise, whose `then` this proof does not follow.
      if ((invocations.unknown || invocations.exported || fn.async)
        && (this.#returning.either.has(fn) || holds(() => this.#returnsAt(fn, ANYWHERE, 'either')))) {
        return true;
      }
    }

    // Code outside the graph can hand an exported handle back to any callback.
    return this.#exported.some((binding) => {
      return this.#held.either.has(binding) || holds(() => this.#nameHoldsAt(binding, ANYWHERE, 'either'));
    });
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
    const add = (value: Node | null | undefined, raw = false, entry = false): void => {
      if (value !== null && value !== undefined) {
        this.#escapes.push({ module, value: is.SpreadElement(value) ? value.argument : value, raw, entry });
      }
    };

    walk(module.program, { enter: (node) => {
      if (is.CallExpression(node) || is.NewExpression(node)) {
        if (this.#callee(module, node) === null && !this.#quiet(module, node)
          && !keepsNoArgument(module, node) && !isNonSourceBuiltinCall(module, node)) {
          node.arguments.forEach((argument) => add(argument));
        }
      } else if (is.ArrayExpression(node)) {
        node.elements.forEach((element) => add(element, false, true));
      } else if (is.ObjectExpression(node)) {
        for (const property of node.properties) {
          add(is.SpreadElement(property) ? property.argument : property.value, false, true);
        }
      } else if ((is.AssignmentExpression(node) || is.ForOfStatement(node)) && !is.VariableDeclaration(node.left)
        && findAll(node.left, 'MemberExpression').length > 0) {
        // `box.user = value`, also in a pattern. A name gets it as `originsOf` says.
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
    const invocations: Invocations = {
      module, calls: [], methods: [], rows: [], elements: [], unknown: false, syncUnknown: false, exported: false, cleanupOwner: false,
    };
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
        && this.#givenOutside(module, binding);
    } else if (is.VariableDeclarator(parent) && parent.init === position && is.Identifier(parent.id)) {
      binding = module.bindingOf(parent.id);
      const declaration = module.parentOf(parent);
      invocations.exported ||= declaration !== null && is.ExportNamedDeclaration(module.parentOf(declaration))
        && this.#givenOutside(module, binding);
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

    // `const Kept = Card`: whoever uses the other name uses this one.
    if (is.VariableDeclarator(parent) && parent.init === position && is.Identifier(parent.id)) {
      const alias = module.bindingOf(parent.id);

      if (alias !== null && !alias.references.some((reference) => reference.isWrite)) {
        invocations.exported ||= exported(module, alias) && this.#givenOutside(module, alias);
        this.#bindingUses(alias, invocations, visited);
        for (const imported of this.#importers.get(alias) ?? []) {
          this.#bindingUses(imported, invocations, visited);
        }
        return;
      }
    }

    // `rows.map(render)` runs it now, for each row, and hands it nothing but rows.
    if (is.CallExpression(parent) || is.NewExpression(parent)) {
      const rows = listCallback(module, parent, position);
      if (rows !== null) invocations.rows.push(rows);

      const method = arrayCallback(module, parent, position);
      if (method !== null) {
        invocations.methods.push(method);
        return;
      }
    }

    // The router asks a blocker, and tells a listener, as a navigation starts or ends.
    if (is.CallExpression(parent) && parent.arguments[0] === position && runsOnNavigation(module, parent.callee)) {
      return;
    }

    // The runtime runs lifecycle callbacks itself, outside readiness guards.
    if (is.CallExpression(parent) && lifecycleKind(module, parent) !== null) {
      invocations.cleanupOwner ||= lifecycleKind(module, parent) === '$effect' && parent.arguments[0] === position;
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
      && (isFrameworkMount(module, parent, this.#runtimePath) || frameworkValueCall(module, parent, this.#runtimePath))) {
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
      invocations.exported ||= named === null || this.#givenOutside(module, named);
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
          invocations.cleanupOwner ||= name === 'ref';
          return;
        }

        const component = this.#component(module, element);

        if (component !== null) {
          this.#forward(component, name, invocations, visited);
          return;
        }
      }
    }

    // A callback passed as a property of an object literal to a known function (`swipe({ onMove, onEnd })`)
    // is invoked wherever that function uses `param.key`, mirroring `#forward` for component props.
    if (is.Property(parent) && parent.kind === 'init' && !parent.computed && parent.value === position
      && is.Identifier(parent.key)) {
      const obj = module.parentOf(parent);
      const call = obj === null ? null : module.parentOf(obj);
      if (is.ObjectExpression(obj) && is.CallExpression(call)) {
        const callee = this.#callee(module, call);
        const argIndex = call.arguments.indexOf(obj as Expression);
        if (callee !== null && argIndex !== -1 && !call.arguments.slice(0, argIndex).some(is.SpreadElement)) {
          this.#forwardPropParam(callee, argIndex, parent.key.name, invocations, visited);
          return;
        }
      }
    }

    // A callback passed directly to a known function in the graph is invoked wherever that
    // function uses its parameter (`attempt(() => ...)`), mirroring `#forward` for component props.
    if (is.CallExpression(parent) && parent.callee !== position) {
      const callee = this.#callee(module, parent);
      const argIndex = parent.arguments.indexOf(position as Expression);
      if (callee !== null && argIndex !== -1 && !parent.arguments.slice(0, argIndex).some(is.SpreadElement)) {
        this.#forwardParam(callee, argIndex, invocations, visited);
        return;
      }
    }

    // A function returned from a `$effect` or intrinsic `ref` callback (inline or named) is a
    // cleanup invoked on disposal, outside render.
    if (is.ReturnStatement(parent) && parent.argument === position && this.#isCleanupReturn(module, parent)) {
      invocations.unknown = true;
      return;
    }

    // Unshadowed timer/microtask callbacks (`setTimeout`, `setInterval`, `requestAnimationFrame`,
    // `queueMicrotask`), non-redefined DOM `addEventListener`/`removeEventListener`, and Auwla
    // socket event subscriptions (`room.onMessage(...)`) run asynchronously outside render.
    if (is.CallExpression(parent) && ((parent.arguments[0] === position && isDeferredTimerCall(module, parent))
      || (parent.arguments[1] === position && is.MemberExpression(parent.callee) && !parent.callee.computed
        && is.Identifier(parent.callee.property)
        && (parent.callee.property.name === 'addEventListener' || parent.callee.property.name === 'removeEventListener')
        && !redefinedNames(module).has(parent.callee.property.name))
      || (parent.arguments[0] === position && this.#isSocketEventCall(module, parent)))) {
      invocations.unknown = true;
      return;
    }

    invocations.unknown = true;
    invocations.syncUnknown = true;
  }

  /** A function passed as an argument to a known function is invoked wherever that parameter is used. */
  #forwardParam(callee: FunctionNode, index: number, invocations: Invocations, visited: Set<Binding>): void {
    const module = this.#modules.get(callee);
    const param = callee.params[index];
    if (param === undefined) {
      // Unused argument: check if the callee reads `arguments` or has an earlier rest parameter.
      if (callee.params.some(is.RestElement)) {
        invocations.unknown = true;
        invocations.syncUnknown = true;
      }
      return;
    }
    const target = is.AssignmentPattern(param) ? param.left : param;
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

  /** A function passed as a prop is invoked wherever the component uses that prop. */
  #forward(component: FunctionNode, key: string, invocations: Invocations, visited: Set<Binding>): void {
    this.#forwardPropParam(component, 0, key, invocations, visited);
  }

  /** Forward property `key` of parameter `index` in `targetFn` (component props or options object). */
  #forwardPropParam(targetFn: FunctionNode, index: number, key: string, invocations: Invocations, visited: Set<Binding>): void {
    const module = this.#modules.get(targetFn);
    const props = targetFn.params[index];

    if (props === undefined) {
      if (targetFn.params.some(is.RestElement)) {
        invocations.unknown = true;
        invocations.syncUnknown = true;
      }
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
      if (reference.inTypePosition) {
        continue;
      }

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

      // `const { a, b } = props;`: forward only if `key` is destructured (or caught by `...rest`).
      if (is.VariableDeclarator(member) && member.init === reference.node && is.ObjectPattern(member.id)) {
        for (const property of member.id.properties) {
          if (is.RestElement(property)) {
            invocations.unknown = true;
            invocations.syncUnknown = true;
            break;
          }
          if (property.computed || !is.Identifier(property.key) || property.key.name !== key) {
            continue;
          }
          const target = is.AssignmentPattern(property.value) ? property.value.left : property.value;
          const local = is.Identifier(target) ? reference.file.bindingOf(target) : null;
          if (local === null) {
            invocations.unknown = true;
            invocations.syncUnknown = true;
          } else {
            this.#bindingUses(local, invocations, visited);
          }
        }
        continue;
      }

      invocations.unknown = true;
      invocations.syncUnknown = true;
    }
  }

  #isCleanupReturn(module: Module, returned: Extract<Node, { type: 'ReturnStatement' }>): boolean {
    if (isEffectCleanupReturn(module, returned)) return true;
    const fn = enclosingFunction(module, returned);
    if (fn === null) return false;
    // Check if the enclosing function (even if named, e.g. `ref={watchColumn}`) is a cleanup owner.
    const existing = this.#invocations.get(fn);
    if (existing !== undefined) return existing.cleanupOwner;
    // Enclosing function hasn't been visited yet: inspect its direct binding references for `ref=fn` / `$effect(fn)`.
    let binding: Binding | null = null;
    if (is.FunctionDeclaration(fn) && fn.id !== null) binding = module.bindingOf(fn.id);
    else {
      const parent = module.parentOf(fn);
      if (is.VariableDeclarator(parent) && parent.init === fn && is.Identifier(parent.id)) {
        binding = module.bindingOf(parent.id);
      }
    }
    if (binding === null) return false;
    return binding.references.some((ref) => {
      if (ref.isWrite || ref.inTypePosition) return false;
      const p = ref.file.parentOf(ref.node);
      if (is.CallExpression(p) && p.arguments[0] === ref.node && lifecycleKind(ref.file, p) === '$effect') return true;
      if (is.JSXExpressionContainer(p)) {
        const attr = ref.file.parentOf(p);
        const open = attr === null ? null : ref.file.parentOf(attr);
        const el = open === null ? null : ref.file.parentOf(open);
        return is.JSXAttribute(attr) && is.JSXIdentifier(attr.name) && attr.name.name === 'ref'
          && is.JSXElement(el) && intrinsicTag(el) !== null;
      }
      return false;
    });
  }

  /** Whether `call` is `room.onMessage(cb)` / `onOpen` / `onClose` / `onError` on an Auwla socket connection. */
  #isSocketEventCall(module: Module, call: Extract<Node, { type: 'CallExpression' }>): boolean {
    if (!is.MemberExpression(call.callee) || call.callee.computed || !is.Identifier(call.callee.property)) {
      return false;
    }
    const method = call.callee.property.name;
    if (method !== 'onMessage' && method !== 'onOpen' && method !== 'onClose' && method !== 'onError') {
      return false;
    }
    const obj = unwrap(call.callee.object as Expression);
    if (!is.Identifier(obj)) return false;
    const binding = module.referenceOf(obj)?.binding ?? null;
    if (binding === null) return false;
    const decl = variableDeclaration(binding);
    const init = decl?.init == null ? null : unwrap(decl.init as Expression);
    if (init === null || !is.CallExpression(init)) return false;
    return this.#returnsSocket(module, init, new Set());
  }

  #returnsSocket(module: Module, call: Extract<Node, { type: 'CallExpression' }>, seen: Set<FunctionNode>): boolean {
    const callee = unwrap(call.callee as Expression);
    const binding = is.Identifier(callee) ? module.referenceOf(callee)?.binding ?? null : null;
    const imported = binding === null ? undefined : importOf(binding);
    if (imported !== undefined && !imported.typeOnly && imported.specifier === '@auwla/data/internal'
      && (imported.name === 'createSocketConnection' || imported.name === 'createServerSocketConnection')) {
      return true;
    }
    const fn = this.#callee(module, call);
    if (fn === null || seen.has(fn) || fn.body === null) return false;
    seen.add(fn);
    const fnMod = this.#modules.get(fn)!;
    const check = (expr: Node): boolean => {
      const inner = unwrap(expr as Expression);
      return is.CallExpression(inner) && this.#returnsSocket(fnMod, inner, seen);
    };
    if (!is.BlockStatement(fn.body)) return check(fn.body);
    let found = false;
    walk(fn.body, { enter: (node, ctx) => {
      if (is.Function(node)) ctx.skip();
      else if (is.ReturnStatement(node) && node.argument !== null && check(node.argument)) {
        found = true;
        ctx.stop();
      }
    } });
    return found;
  }

  #component(module: Module, element: JsxElement): FunctionNode | null {
    const fn = functionValue(module, element.openingElement.name);
    return fn !== null && this.#components.has(fn) ? fn : null;
  }
}

/** Adds what `asks` finds for `value` and was not known yet. Only what may be either kind may be a request itself. */
function find<Value>(facts: Found<Value>, value: Value, asks: (wanted: Wanted) => boolean): void {
  if (!facts.either.has(value) && asks('either')) facts.either.add(value);
  if (facts.either.has(value) && !facts.request.has(value) && asks('request')) facts.request.add(value);
}

function add<Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value): void {
  const values = map.get(key);
  if (values === undefined) map.set(key, [value]);
  else values.push(value);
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

/** Methods whose result is made of what their callback returned. */
const KEEPS_RESULT = new Set(['map', 'flatMap']);

/**
 * `node` as the callback of `Array.from(rows, node)`, of `new Promise(node)`, or of a native array method called by name, by the rule the compiler reads
 * method names with everywhere (`optimize/method-facts.ts`). `reduce` is not one of them here: it
 * hands its callback what the callback returned before, which is a marker while it waits.
 */
function arrayCallback(module: Module, call: CallNode, node: Node): ArrayCallback | null {
  const callee = unwrap(call.callee as Expression);
  if (is.NewExpression(call)) {
    const isPromise = is.Identifier(callee) && callee.name === 'Promise' && module.referenceOf(callee)?.binding == null;
    return isPromise && call.arguments[0] === node ? { module, call, keepsResult: false } : null;
  }
  if (call.arguments[1] === node && isArrayFrom(module, call) && !is.SpreadElement(call.arguments[0]!)) {
    return { module, call, keepsResult: true };
  }

  const method = nativeListMethod(module, call);
  if (method === null || method.fact.callback !== 0 || call.arguments[0] !== node || method.name.startsWith('reduce')) return null;
  return { module, call, keepsResult: KEEPS_RESULT.has(method.name) };
}

/** What `node` is given as the callback of `Array.from(rows, node)` or of a native method of a list, `reduce` and `sort` too. */
function listCallback(module: Module, call: CallNode, node: Node): Rows | null {
  if (is.CallExpression(call) && isArrayFrom(module, call)) {
    const [list, callback] = call.arguments;
    return callback === node && !is.SpreadElement(list) ? { module, list: list!, elements: [0], whole: -1 } : null;
  }

  const method = nativeListMethod(module, call);
  if (method === null || method.fact.callback !== 0 || call.arguments[0] !== node) return null;

  const { object, fact } = method;
  // `reduce` without a value to start from begins with the first element.
  const elements = fact.compares === true || fact.elementParam === 1 ? [0, 1] : [0];
  return { module, list: object, elements, whole: fact.maxSafeParams ?? -1 };
}

/** The native methods of lists that give one element. The others that hand elements out give a list of them. */
const GIVES_ELEMENT = new Set(['at', 'find', 'findLast', 'pop', 'shift']);
const GIVES_LIST = new Set(['fill', 'reverse', 'sort', 'splice']);

/** The list that `call` gives an element of (`rows.at(0)`), or a list of its elements (`rows.slice(1)`). */
function listMethod(module: Module, call: CallNode): { readonly object: Node; readonly gives: 'element' | 'list' } | null {
  const method = nativeListMethod(module, call);
  if (method === null) return null;

  const { object, name, fact } = method;
  if (GIVES_ELEMENT.has(name)) return { object, gives: 'element' };
  return fact.exposesElement === true || GIVES_LIST.has(name) ? { object, gives: 'list' } : null;
}

/** `rows.map(…)`: a method of a list called by its name, by the rule for method names (`optimize/method-facts.ts`). */
function nativeListMethod(module: Module, call: CallNode): { readonly object: Node; readonly name: string; readonly fact: MethodFact } | null {
  const callee = unwrap(call.callee as Expression);
  if (!is.CallExpression(call) || !is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)) return null;

  const { name } = callee.property;
  const fact = methodFact(name);
  return fact?.array === true && !foreignReceiver(module, callee.object, name) ? { object: callee.object, name, fact } : null;
}

/** `names.includes(name)`: a native method that neither keeps what it is given nor hands it to other code. */
function keepsNoArgument(module: Module, call: CallNode): boolean {
  const callee = unwrap(call.callee as Expression);
  if (!is.CallExpression(call) || !is.MemberExpression(callee) || callee.computed || !is.Identifier(callee.property)) {
    return false;
  }
  const { name } = callee.property;
  const fact = methodFact(name);
  return fact !== undefined && fact.kind !== 'edit' && fact.elementsFrom === undefined && !foreignReceiver(module, callee.object, name);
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

/** Methods that put an array in order and give back that same array. */
const ORDERS = new Set(['reverse', 'sort']);

/**
 * The expression with a guard of its own that the array a call made goes to, as it is, through
 * other array methods, or in a literal: a declaration's value, a JSX child or attribute, what a
 * function returns. Null where it is an argument or a member of something else, which code outside
 * the graph could keep. `unseen`: and where nothing on the way gets to see it, as the callback of
 * `[first(), second()].map((one) => …)` would.
 */
function guardedRoot(module: Module, call: Node, unseen = false): Node | null {
  let node = call;

  for (;;) {
    const parent = module.parentOf(node);
    if (parent === null) return null;

    // `{ rows: list.map(…) }`, `[first, ...list.map(…)]`: nobody has the literal before the guard
    // around it is done. An expression with an `await` in it has none (`flow-plan.ts`).
    if (is.ObjectExpression(parent) || is.ArrayExpression(parent) || is.SpreadElement(parent)
      || (is.Property(parent) && parent.kind === 'init' && parent.value === node)) {
      const owner = enclosingFunction(module, parent);
      if (owner !== null && (owner.async || owner.generator)) return null;
      node = parent;
      continue;
    }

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
        || (!fact.primitive && fact.kind !== 'copy' && !ORDERS.has(parent.property.name))
        || (unseen && fact.callback !== -1)) return null;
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

/** `blockNavigation(() => …)` and `subscribeNavigation(…)` of the router. */
function runsOnNavigation(module: Module, callee: Node): boolean {
  const imported = importedValue(module, callee);
  return imported?.specifier === '@auwla/router' && (imported.name === 'blockNavigation' || imported.name === 'subscribeNavigation');
}
