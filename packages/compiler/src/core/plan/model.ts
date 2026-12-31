/**
 * The render plan (`wiki/compiler/core.md`, "plan"): what each component builds
 * and which spots in it change. Emit reads only this and the graph.
 */
import type { SiteEvaluation } from './evaluation';
import type { Expression, Node, Statement, VariableDeclaration, VariableDeclarator, Binding, Export } from 'yuku';
import type { Module } from '../syntax';
import type { ResolvedModule } from '../resolve';
import type { FunctionNode } from '../resolve/functions';
import type { GlobalAccess } from '../resolve/globals';
import type { BindingNode } from '../graph';

/** Stable outer nodes, optionally a leading key and a receiver reading only named fields. */
export type BoundedCallShape = 'bounded' | 'keyed' | 'fields';

/** One node of a template, in post-order creation order. */
export type TemplateNode =
  | {
    readonly kind: 'element';
    readonly tag: string;
    readonly namespace: 'html' | 'svg';
    readonly attributes: readonly StaticAttribute[];
    readonly children: readonly number[];
  }
  | { readonly kind: 'text'; readonly text: string }
  /** Where a dynamic text goes; replaced by a text node at mount. */
  | { readonly kind: 'placeholder' };

export interface StaticAttribute {
  readonly name: string;
  /** `''` for a valueless attribute. */
  readonly value: string;
}

export interface Template {
  /** Indexed by creation order; children before their parent. */
  readonly nodes: readonly TemplateNode[];
  /** Top-level nodes, in document order. */
  readonly roots: readonly number[];
  /**
   * The namespace the roots were planned in: `svg` for a branch inside
   * `<svg>`. A component or stored value planned in HTML can still follow its
   * destination (`emit/template.ts`, `inheritedNodes`).
   */
  readonly namespace: 'html' | 'svg';
  /**
   * The template's HTML, or null when the HTML parser would build a different
   * tree (`jsx.ts`, `parsesAsWritten`): then emit creates the nodes.
   */
  readonly markup: string | null;
}

/** A spot that shows a value. `reactive` sites are written again by `_update`. */
interface SiteBase {
  /** The template node it writes. */
  readonly node: number;
  /** The authored expression; emit copies it, never edits it. */
  readonly expression: Expression;
  readonly reactive: boolean;
}

export interface TextSite extends SiteBase {
  readonly kind: 'text';
  /**
   * Optional row bookkeeping: `retained-index` keeps evaluation general; `rows`
   * shows the site's `map` call through compiled rows (`rows`, `optimize/row-lists.ts`).
   */
  readonly listStrategy?: 'retained-index' | 'rows';
  readonly rows?: RowListPlan;
  /**
   * Optional (`optimize/text-fusion.ts`): this one text node shows these adjacent
   * children: static text, or expressions in the order they evaluate.
   */
  readonly parts?: readonly (string | Expression)[];
  /**
   * The expression can only produce a primitive, so the site writes its text
   * node directly. Otherwise a value slot also accepts stored JSX and arrays.
   */
  readonly primitive: boolean;
  /** The expression is proven to evaluate to string | number | bigint (never null/undefined/boolean). */
  readonly directText?: boolean;
  /**
   * In a module with sources, the value is never a pending marker or markup that waits
   * (`SourceFlowPlan.shownWaits`), so the site is compiled as in any other module. Every other site
   * there keeps a slot from its first value.
   */
  readonly ready?: boolean;
  /** An optimized former value slot must still ignore writes after its disposal. */
  readonly guardDisposal?: boolean;
  /** `{...items}`: each item is a child, so the site shows `[...items]`. */
  readonly spread?: boolean;
  /**
   * Optional (`optimize/route-regions.ts`): inputs that matter only while the site's value is
   * truthy. In `left && <X a={a} />`, a change of `a` cannot change a falsy value, so the site skips
   * it then; the left side's own inputs are not here and always count.
   */
  readonly whileShown?: readonly BindingNode[];
  /**
   * Optional (`optimize/route-regions.ts`): a route region showing a component. When what it
   * shows reads nothing but the router, through its collector, it is one runtime call
   * (`routeSlot`) instead of a computation, a slot and an update block per route.
   */
  readonly routeRegion?: boolean;
  /**
   * Optional (`optimize/row-lists.ts`): a static unkeyed call to a local leaf
   * component (`<TableCell text={'#' + data.id} />`) mounted directly via its
   * compiled row factory instead of a ValueSlot and full component entity.
   */
  readonly leaf?: LeafComponentCall;
}

/** A static unkeyed child call to a local leaf component (`optimize/row-lists.ts`). */
export interface LeafComponentCall {
  readonly component: FunctionNode;
  readonly localListeners: ReadonlySet<Node>;
  readonly props: readonly { readonly name: string; readonly value: Expression }[];
  /** True when the leaf's template sits under an `<svg>` element in its caller. */
  readonly inSvg: boolean;
  /** True when the leaf reads external/dynamic state that the caller's site computation must capture. */
  readonly needsCollector: boolean;
}

/**
 * `items.map((item, index) => <element key={…} …>)` as a text site's whole
 * value. A row list evaluates the row's sites directly per item instead of
 * calling the callback (`runtime/src/row-list.ts`).
 */
export interface RowListPlan {
  readonly call: Extract<Node, { type: 'CallExpression' }>;
  readonly callback: Extract<Node, { type: 'ArrowFunctionExpression' }>;
  /** Set when `Array.from(provenArray.entries(), ([index, item]) => ...)` is unwrapped to `(item, index)`. */
  readonly entries?: {
    readonly item: string;
    readonly index: string;
    readonly itemNode: Node;
    readonly indexNode: Node;
  };
  /** The root's `key`, its first attribute; null without one. */
  readonly key: Expression | null;
  /**
   * `selected === row.id` in the row, where `selected` is tracked and the right
   * side is the key expression itself: the row depends on `selected` only
   * through its own key. The list refreshes the rows keyed by the old and the
   * new value instead of every row (`runtime/src/row-list.ts`, `route`).
   */
  readonly routes: readonly { readonly node: Extract<Node, { type: 'BinaryExpression' }>; readonly binding: BindingNode }[];
  /**
   * Optional (`optimize/closed-lists.ts`): a row with the same item cannot show
   * anything new unless the list's items were edited, so the list skips it.
   */
  readonly moved?: {
    readonly binding: BindingNode;
    /** Whether anything edits its items; otherwise no pass can see an edit. */
    readonly edited: boolean;
    /**
     * Whether a row also reads state outside the list. The site then keeps what it read
     * across passes, and skips rows only in a pass where nothing but items changed
     * (`whenQuiet` in `runtime/src/row-list.ts`).
     */
    readonly outside: boolean;
  };
  /**
   * `(item) => { const total = item.price * item.qty; return <li …>; }`: the row's
   * own `const` names, in authored order (`.auwla`'s `const` in a `for` block lowers
   * to this). The row declares them when it is made and works each out again,
   * after taking its new item, before its sites, as the callback would.
   */
  readonly declarations: readonly { readonly name: string; readonly init: Expression }[];
  readonly row:
    /** An element, planned as stored JSX. */
    | { readonly kind: 'element'; readonly value: RenderValuePlan }
    /**
     * `<Row key={…} a={…} />` for a leaf component (`optimize/row-lists.ts`):
     * its template is compiled once more as a row taking the props object.
     */
    | {
      readonly kind: 'component';
      readonly component: FunctionNode;
      /** Exact event expressions that read an immutable listener declared by this leaf. */
      readonly localListeners: ReadonlySet<Node>;
      /** The props after `key`, in authored order. */
      readonly props: readonly { readonly name: string; readonly value: Expression }[];
      /**
       * Optional (`optimize/closed-lists.ts`): text the leaf shows that only gives a
       * primitive in this list. The fact belongs to the list, so the component's own
       * sites, which other callers use, stay as planned.
       */
      readonly scalarText?: ReadonlySet<Node>;
    };
}

export interface AttributeSite extends SiteBase {
  readonly kind: 'attribute';
  readonly name: string;
  /** True when an HTML `class` expression syntactically yields a pre-trimmed string and the template has no static `class`. */
  readonly directClass?: boolean;
}

export interface PropertySite extends SiteBase {
  readonly kind: 'property';
  readonly name: string;
  /** True for `<select value={...}>`, which syncs after children and accepts `string[]` for `multiple`. */
  readonly select?: true;
  /** True when `<select value={...}>` has dynamic child sites so selection re-syncs after option updates. */
  readonly selectSyncChildren?: true;
  /** True for the `value` of `<input type="number">`, where writing back what the user is typing would undo it. */
  readonly number?: true;
}

export interface EventSite extends SiteBase {
  readonly kind: 'event';
  readonly event: string;
}

export interface RefSite extends SiteBase {
  readonly kind: 'ref';
}

export interface RefPlan {
  readonly expression: Extract<Node, { type: 'Identifier' | 'MemberExpression' }>;
  readonly binding: BindingNode;
  readonly value: Extract<Node, { type: 'Identifier' }>;
  readonly assignment: Extract<Node, { type: 'AssignmentExpression' }>;
}

export interface LifecycleCallPlan {
  readonly call: Extract<Node, { type: 'CallExpression' }>;
  readonly kind: '$effect' | '$cleanup';
  readonly owner: FunctionNode | null;
  readonly inputs: readonly Expression[];
  /** Of `inputs`, those that an effect which may give a cleanup only hands on (`features/effects/handed.ts`). */
  readonly handed?: ReadonlySet<Expression>;
}

export interface EffectGroupPlan {
  readonly owner: FunctionNode | null;
  readonly root: Node;
  readonly reads: readonly { readonly node: Extract<Node, { type: 'Identifier' | 'JSXIdentifier' }>; readonly binding: BindingNode }[];
}

/** A JSX identity input: evaluated with the attributes, never written to DOM. */
export interface KeySite extends SiteBase {
  readonly kind: 'key';
}

export interface ConditionalSite extends SiteBase {
  readonly kind: 'conditional';
  readonly namespace: 'html' | 'svg';
  readonly selection: ConditionalSelection;
  readonly branches: readonly ConditionalBranch[];
  readonly selectorInputs: readonly Expression[];
}

export type ConditionalSelection =
  | {
    readonly kind: 'branch';
    readonly index: number;
    readonly value: Expression | null;
  }
  | {
    readonly kind: 'test';
    readonly test: Expression;
    readonly consequent: ConditionalSelection;
    readonly alternate: ConditionalSelection;
  }
  | {
    readonly kind: 'logical';
    readonly operator: '&&' | '||' | '??';
    readonly left: Expression;
    readonly right: ConditionalSelection;
    readonly fallback: number;
  }
  | {
    /**
     * A component tail whose returns interleave with setup statements, or sit
     * in a `switch` or a loop. It runs as a native function that returns a
     * branch choice (`conditionals-and-lists.md`, "Early returns").
     */
    readonly kind: 'program';
    readonly steps: readonly ProgramStep[];
    /** Each authored `return` of the component, and what its argument selects. */
    readonly returns: ReadonlyMap<Node, ConditionalSelection>;
    /** Chosen when control reaches the end of the component; null when it cannot. */
    readonly fallthrough: number | null;
    /**
     * `var` declarations inside the native statements. They belong to the
     * component's scope, not the selector's, so later returns and handlers see them.
     */
    readonly functionScoped: readonly FunctionScoped[];
  };

/** A `var` declaration inside a selector program, and where it sits. */
export interface FunctionScoped {
  readonly declaration: Extract<Node, { type: 'VariableDeclaration' }>;
  /** A statement, a `for` loop's init, or a `for…in`/`for…of` left side. */
  readonly position: 'statement' | 'for-init' | 'for-left';
}

export type ProgramStep =
  /** Top-level statements that run once, the first time control reaches them. */
  | { readonly kind: 'once'; readonly statements: readonly Statement[] }
  /**
   * A statement containing a return. It runs again on every selection, except
   * its `guards` (`wiki/decisions.md`, 2026-10-24).
   */
  | { readonly kind: 'native'; readonly statement: Statement; readonly guards: readonly ReturningGuard[] };

/**
 * A plain statement inside a block that returns. It runs when reached and its
 * inputs changed since it last ran, or when it was not reached on the previous
 * run. Opaque inputs cannot be compared, so such a statement always runs.
 */
export interface ReturningGuard {
  readonly statement: Statement;
  readonly inputs: readonly BindingNode[];
  readonly opaque: boolean;
}

export interface ConditionalBranch {
  /** Null for a selected primitive; its value comes from the selector. */
  readonly template: Template | null;
  readonly sites: readonly Site[];
}

export type Site = TextSite | AttributeSite | PropertySite | EventSite | RefSite | KeySite | ConditionalSite;

/** Distribute over the union so each site's own fields are retained. */
export type UnplacedSite = Site extends infer S ? S extends Site ? Omit<S, 'node'> : never : never;

export interface ComponentPlan {
  readonly sources?: ComponentSourcesPlan;
  readonly fn: FunctionNode;
  /**
   * The authored statements that run once as setup: those before the first
   * return, then the top-level ones between returns. Those in `deferred` run
   * when control first reaches them, inside the selector.
   */
  readonly setup: readonly Statement[];
  /** Setup statements after the first return, each with its segment's index. */
  readonly deferred: ReadonlyMap<Statement, number>;
  readonly template: Template;
  readonly sites: readonly Site[];
  readonly state: readonly BindingNode[];
  readonly writes: readonly WritePlan[];
  readonly replayWrites: readonly WritePlan[];
  readonly mutations: readonly MutationPlan[];
  readonly replayMutations: readonly MutationPlan[];
  readonly readonlyBindings: readonly BindingNode[];
  readonly takeovers: readonly BindingNode[];
  /** Directly visible inputs, keyed by the original expression's identity. */
  readonly siteInputs: ReadonlyMap<Expression, readonly BindingNode[]>;
  readonly memos: readonly MemoGroupPlan[];
  /** Body statements that build nothing, run again when what they read changes (`features/derived/watched.ts`). */
  readonly watched?: readonly WatchedStatement[];
  readonly trackedReads: readonly { readonly node: Node; readonly binding: BindingNode }[];
  /**
   * Optional (`optimize/keyed-comparisons.ts`): `x === e` / `x !== e` whose left
   * operand is one of `trackedReads`, emitted with `trackEquals` so a row
   * depends only on the comparison. Keyed by the BinaryExpression.
   */
  readonly keyedComparisons?: ReadonlyMap<Node, BindingNode>;
  readonly dynamicSites: ReadonlySet<Expression>;
  /** Optional (`features/sources/flow-plan.ts`): sites in a `sourceFlow` component that may read or present a source. */
  readonly sourceSites?: ReadonlySet<Expression>;
  /**
   * Optional: sites, of `dynamicSites`, whose value may be an object converting itself with the
   * program's code (`core/resolve/conversions.ts`). The value is converted inside the site's
   * computation (`conversionOf`, `core/emit/render-value.ts`), so what its `toString` reads is
   * collected.
   */
  readonly convertingSites?: ReadonlySet<Expression>;
  /** Proven primitive local bindings (`optimize/primitive-values.ts`). */
  readonly primitive?: ReadonlySet<BindingNode>;
  /** True when setup, memos, and sites run no authored code and need no `BuildScope`. */
  readonly quietScope?: boolean;
  readonly mutationRoots: readonly BindingNode[];
  /** Optional (`optimize/unread-roots.ts`): the roots that only a callback reads, through the key they are published under. */
  readonly publishedRoots?: ReadonlySet<BindingNode>;
  /** Optional (`optimize/read-fields.ts`): the props of which only these fields are read, and what takes such a prop as it is. */
  readonly readFields?: ReadonlyMap<BindingNode, ReadFields>;
}

/** The fields that are read of an object, each with those that are read of what it holds, or 1 for all of that. */
export interface ReadFields {
  readonly [name: string]: ReadFields | 1;
}

/** Component-local sources still use native bindings and the shared memo engine. */
export interface ComponentSourcesPlan {
  readonly bindings: readonly {
    readonly binding: BindingNode;
    readonly call: Extract<Node, { type: 'CallExpression' }>;
  }[];
}

/** Statements shared by computations run once; their outputs reset together. */
export interface MemoGroupPlan {
  readonly dynamic: boolean;
  readonly computations: readonly MemoPlan[];
  readonly inputs: readonly BindingNode[];
  readonly upstream: readonly { readonly group: number; readonly binding: BindingNode }[];
  readonly steps: readonly (Statement | VariableDeclarator)[];
  readonly outputs: ReadonlyMap<Node, readonly BindingNode[]>;
  readonly possibleOutputs: ReadonlyMap<Node, readonly BindingNode[]>;
  /**
   * Optional (`optimize/methods.ts`): possible builders proven to build nothing, so they
   * are not observed. Everything else about them, including their flags, stays planned.
   */
  readonly idleBuilders?: ReadonlySet<Node>;
  /**
   * Optional (`optimize/methods.ts`): possible builders in which only compiled code can edit
   * anything. It reports its edits, so the edit clock is asked instead of a snapshot.
   */
  readonly reportingBuilders?: ReadonlySet<Node>;
  /**
   * Per step, the group's own values it reads, and those of them of which an edit makes it run again, unless it turns out
   * to change the value itself (`features/derived/plan.ts`, `planMutual`). Given where the runtime has to work out which
   * values an edit makes anew (`runtime/src/build-group.ts`).
   */
  readonly mutual?: ReadonlyMap<Node, { readonly reads: readonly BindingNode[]; readonly edits: readonly BindingNode[] }>;
  /**
   * A library's objects from outside the group that its steps only make other such objects with (`planHeld`). They are
   * inputs by which object they are, not by what is edited inside them. `inputs` are those of the group's inputs that no
   * step reads in another way, and `reads` the names in the source.
   */
  readonly held?: { readonly inputs: ReadonlySet<BindingNode>; readonly reads: ReadonlySet<Node> };
}

/** A body statement that builds no value, run again when what it read changes (`features/derived/watched.ts`). */
export interface WatchedStatement {
  readonly statement: Statement;
  /** The values it reads that can change, checked by their versions. */
  readonly inputs: readonly BindingNode[];
  /** It reads through calls the compiler cannot see: its computation collects those reads. */
  readonly opaque: boolean;
  /** It may build a value, so it is also a step of that value's group, replayed there once seen to build. */
  readonly possible: boolean;
}

/** One native declaration/pattern and the statements that build its values. */
export interface MemoPlan {
  readonly intrinsic: boolean;
  readonly declaration: VariableDeclaration;
  readonly declarator: VariableDeclarator;
  /**
   * A `var` declared inside one of its builders (`for (var i = 0; …)`). The
   * builder declares it again on every replay, so the declarator is no step.
   */
  readonly nested: boolean;
  readonly targets: readonly BindingNode[];
  readonly inputs: readonly BindingNode[];
  /**
   * What the initializer itself reads, with the statements that definitely build the value: not what only a call that may
   * build it reads. For a source, its request's inputs alone: those of its payload's builders start no new request.
   */
  readonly initializerInputs?: readonly BindingNode[];
  readonly builders: readonly (Statement | VariableDeclarator)[];
  readonly builderTargets: ReadonlyMap<Node, readonly BindingNode[]>;
  readonly possibleBuilders: ReadonlyMap<Node, readonly BindingNode[]>;
  /** A plain object literal nothing else builds, which updates field by field. */
  readonly fields?: readonly FieldPlan[];
}

export interface FieldPlan {
  readonly key: string;
  readonly value: Node;
  /** What its value reads. With none and not `unseen`, it never changes. */
  readonly inputs: readonly BindingNode[];
  /** It reads what the compiler cannot see, or a source: computed each time. */
  readonly unseen: boolean;
}

export interface WritePlan {
  readonly operation: Node;
  readonly targets: readonly BindingNode[];
}

export interface MutationPlan {
  readonly operation: Node;
  readonly targets: readonly { readonly binding: BindingNode; readonly member: Node }[];
  readonly kind: 'store' | 'delete' | 'call';
  /**
   * Optional (`optimize/methods.ts`, `optimize/helpers.ts`): what the compiler
   * knows this call does. Without it the call keeps the general observation.
   *
   * - `read`: edits nothing it was given, so it stays a plain call;
   * - `edit`: edits only its receiver, which is reported after the native call.
   */
  readonly method?: {
    readonly kind: 'read' | 'edit';
    /**
     * The callback's result can be reused per item (`optimize/row-reuse.ts`), for
     * `items.map(row)` or `Array.from(items, row)` (`optimize/mapping-calls.ts`).
     */
    readonly rowReuse?: { readonly usesIndex: boolean; readonly form: 'map' | 'from'; readonly entries?: true };
    /** The call is a text site's whole value, shown by a row list (`optimize/row-lists.ts`). */
    readonly rowList?: boolean;
    /** Pure non-closed row list whose unchanged rows can skip updates via `mutationTime()`. */
    readonly reusable?: boolean;
    /** The row list may skip rows whose item is the same (`RowListPlan.moved`). */
    readonly moved?: NonNullable<RowListPlan['moved']>;
  };
  /**
   * Optional (`optimize/closed-lists.ts`): a store or edit of a closed list, or of
   * one of its items. No other root can hold what it changes, so it needs no alias
   * lookup: a native store and a report to `binding`.
   *
   * - `move`: changes which items the list holds;
   * - `edit`: changes a field of an item, which rows must then evaluate.
   */
  readonly closed?: { readonly kind: 'move' | 'edit'; readonly binding: BindingNode };
  /**
   * `first().tags.push(1)`: the receiver is itself a call, which must run once, so
   * the observation holds its result rather than reading a binding.
   */
  readonly chained?: boolean;
  /**
   * The callee is a program function compiled for the browser, which reports its own edits
   * (`features/handlers/compiled-calls.ts`). The call takes no snapshot: the edit clock
   * tells whether one of its edits reached the caller's reads (`observeCompiled`).
   */
  readonly compiled?: boolean;
  /**
   * Optional (`optimize/owned-objects.ts`): a store directly into an object only its own name
   * can reach. No other root can hold it, so the edit walks no root to look (`ownedTarget`).
   */
  readonly owned?: boolean;
}

export interface LeafProgramCall {
  readonly component: FunctionNode;
  readonly localListeners: ReadonlySet<Node>;
  /** Attributes in exact authored order, including `key` if present. */
  readonly attributes: readonly { readonly name: string; readonly value: Expression }[];
  /** Index of `key` in `attributes`, or `null` when unkeyed. */
  readonly keyIndex: number | null;
}

export interface ModulePlan {
  /** Declared server-only code (the `serverOnly` option): plain code unless it renders something. */
  readonly serverOnly?: boolean;
  /**
   * The module bindings, across the whole program, a server render owns
   * (`features/state/request-owned.ts`): each render of a server build gets its own copy. Absent
   * when there are none.
   */
  readonly requestOwned?: ReadonlySet<Binding>;
  /**
   * A server render owns this module's default, which has no binding of its own (`export default
   * { … }`, `export default class { … }`). A server build captures it (`link/captured-plan.ts`), and
   * the record holds the captured value.
   */
  readonly requestOwnedDefault?: boolean;
  readonly importedMutations?: readonly MutationPlan[];
  readonly capturedExports?: readonly CapturedValuePlan[];
  readonly capturedImports?: ReadonlyMap<Binding, CapturedValuePlan>;
  readonly capturedNamespaces?: ReadonlyMap<Module, readonly CapturedValuePlan[]>;
  /** Source readiness is planned from the same graph, including helper scopes. */
  readonly sourceFlow?: SourceFlowPlan;
  readonly effects: {
    readonly calls: readonly LifecycleCallPlan[];
    readonly groups: readonly EffectGroupPlan[];
    /** A `$cleanup` in the graph sits in a helper, which has to find the component running it. */
    readonly helperCleanups: boolean;
  };
  readonly refs: readonly RefPlan[];
  readonly module: ResolvedModule;
  /**
   * Where this module touches a global the program writes, and whether it runs code from text
   * (`core/resolve/globals.ts`): each read is tracked and each write announced, so a reader in any
   * component updates.
   */
  readonly globals: { readonly accesses: readonly GlobalAccess[]; readonly codeFromText: boolean };
  readonly components: ReadonlyMap<Node, ComponentPlan>;
  readonly sharedOwners: readonly SharedOwnerPlan[];
  readonly sharedReads: ReadonlyMap<BindingNode, SharedReadPlan>;
  readonly receiverTargets: readonly Node[];
  readonly storeTargets?: ReadonlyMap<Node, BindingNode>;
  readonly values: readonly RenderValuePlan[];
  readonly calls: readonly Extract<Node, { type: 'JSXElement' }>[];
  readonly componentReferences: ReadonlySet<Node>;
  /** What evaluating one of this module's expressions again would do (`evaluation.ts`). */
  readonly evaluation: SiteEvaluation;
  /** Calls with one stable host root or the two anchors of one conditional. */
  readonly boundedCalls?: ReadonlyMap<Node, BoundedCallShape>;
  /**
   * Optional (`optimize/keyed-comparisons.ts`): `x === e` / `x !== e` where `x`
   * is a shared binding of this module, read first, and `e` has no explicit
   * effect. Emitted with `trackEquals`, so a reader wakes only when the
   * comparison can flip. Keyed by the BinaryExpression.
   */
  readonly keyedComparisons?: ReadonlyMap<Node, BindingNode>;
  /** Comparisons whose compiled row copies read untracked; authored callbacks retain tracking. */
  readonly routedComparisons?: ReadonlyMap<Node, BindingNode>;
  /**
   * Optional (`optimize/row-lists.ts`): leaf components whose only uses are rows or leaf programs.
   * Their plans stay, since each row/program is compiled from one, but the components are not emitted.
   */
  readonly rowOnly?: ReadonlySet<FunctionNode>;
  /**
   * Optional (`optimize/row-lists.ts`): general-position calls to stateless local leaf components
   * (e.g. inside conditionals or branch loops) lowered to lightweight bounded RenderPrograms.
   */
  readonly leafCalls?: ReadonlyMap<Node, LeafProgramCall>;
  /** Optional (`optimize/handler-reads.ts`): reads that run in an event handler, so they stay plain. */
  readonly handlerReads?: ReadonlySet<Node>;
}

export interface SourceFlowPlan {
  readonly elements: ReadonlyMap<Extract<Node, { type: 'JSXElement' }>, SourceInputPlan>;
  readonly callbackStatements: ReadonlyMap<Statement, SourceInputPlan>;
  readonly builders: ReadonlyMap<Node, SourceBuilderPlan>;
  readonly bindingBuilders: ReadonlyMap<BindingNode, readonly Node[]>;
  readonly suspends: ReadonlyMap<Extract<Node, { type: 'JSXElement' }>, readonly Node[]>;
  readonly retained: ReadonlyMap<Expression, SourceInputPlan>;
  /** The names and the paths (`props.user`) read where they stand, which give the data of a request. */
  readonly payloadReads: readonly Node[];
  readonly pathReads: ReadonlySet<Node>;
  readonly memberObjects: readonly Expression[];
  /**
   * What the page shows and may be a pending marker, presented through its boundary: JSX children, what a component returns,
   * and the values that a condition in one of these shows by itself.
   */
  readonly presented: ReadonlySet<Expression>;
  readonly guards: ReadonlyMap<Expression, SourceInputPlan>;
  /** Of those, what a callback of an array method returns inside the guard around the call. */
  readonly rows: ReadonlySet<Expression>;
  readonly patterns: ReadonlyMap<VariableDeclarator, SourceInputPlan>;
  readonly groups: readonly Extract<Node, { type: 'JSXElement' }>[];
  /** The calls that make a request. */
  readonly calls: readonly {
    readonly call: Extract<Node, { type: 'CallExpression' }>;
    readonly read: boolean;
    /** Made where a render uses it, or by a function for its caller, and not as a declaration's own (`askSource`). */
    readonly asks: boolean;
  }[];
  readonly moduleSources: readonly {
    readonly declaration: VariableDeclarator;
    readonly call: Expression;
    /** What making the request may have to wait for (`$fetch('/teams/' + me.teamId)`). Null when nothing can. */
    readonly inputs: SourceInputPlan | null;
  }[];
  /**
   * Whether a shown expression may be a pending marker, or holds an element whose attributes wait.
   * Any other child, unless it shows a component, which waits itself, is an ordinary value.
   */
  readonly shownWaits: (expression: Node) => boolean;
  /** Whether an element is a value of its own, which waits as a whole for what its attributes read. */
  readonly elementWaits: (element: Extract<Node, { type: 'JSXElement' }>) => boolean;
  /**
   * The HTML elements of `elements` whose attributes are all named: each is compiled as stored markup
   * (`RenderValuePlan`), captured once what its attributes read is ready. The value is what they
   * read together, and which of them the shared guard covers, so that they need none of their own.
   */
  readonly markup: ReadonlyMap<Extract<Node, { type: 'JSXElement' }>, { readonly inputs: SourceInputPlan; readonly covered: readonly Expression[] }>;
}

export interface SourceBuilderPlan {
  readonly inputs: SourceInputPlan;
  readonly targets: readonly BindingNode[];
  /**
   * The targets it definitely builds. Once later writes take all of them over,
   * the statement is skipped (decisions, 2026-10-19), so it no longer makes the
   * values it only may change wait.
   */
  readonly definite: readonly BindingNode[];
  /** The targets it may give another value, though not for sure (`BodyBuilder.reassigns`). */
  readonly reassigned: readonly BindingNode[];
  readonly owner: Node | null;
}

/** Native branches choose their own readiness inputs; inactive branches add none. */
export interface SourceInputPlan {
  readonly reads: readonly {
    readonly value: Node;
    readonly status: boolean;
    /** Handed on whole (`classify.ts`, `handsOn`): waits for a waiting marker only, never a request. */
    readonly handed?: boolean;
    readonly path: readonly string[];
  }[];
  readonly branches: readonly SourceBranchInputs[];
}

export type SourceBranchInputs =
  | {
    readonly kind: 'branch';
    readonly operator: '?' | '&&' | '||' | '??';
    readonly test: Expression;
    readonly testInputs: SourceInputPlan;
    readonly consequent: SourceInputPlan;
    readonly alternate: SourceInputPlan;
  }
  | {
    readonly kind: 'switch';
    readonly test: Expression;
    readonly testInputs: SourceInputPlan;
    readonly cases: readonly {
      readonly test: Expression | null;
      readonly testInputs: SourceInputPlan;
      readonly body: SourceInputPlan;
      readonly ends: boolean;
    }[];
  };

export interface RenderValuePlan {
  /** Identity of the JSX creation expression, shared across its consumers. */
  readonly node: Extract<Node, { type: 'JSXElement' | 'JSXFragment' }>;
  readonly template: Template;
  /** Source order is also the capture-array order used by the emitted program. */
  readonly sites: readonly Site[];
  /** Capture index of the root's final `key` attribute, or null without one. */
  readonly keyIndex: number | null;
  /**
   * Optional: sites whose captured value may be an object converting itself with the program's
   * code (`core/resolve/conversions.ts`), converted when captured, where it is evaluated.
   */
  readonly convertingSites?: ReadonlySet<Node>;
}

export interface SharedReadPlan {
  readonly binding: BindingNode;
  readonly name: string;
  readonly path: string;
  /** Observe a namespace without reading any of its possibly uninitialized exports. */
  readonly observer?: string;
}

/** One native default-expression value, with its own mutation/version identity. */
export interface CapturedValuePlan {
  readonly exported: Export;
  readonly path: string;
  readonly reader: string;
  readonly observer: string;
  /**
   * In a server build, each render owns the value (`ModulePlan.requestOwnedDefault`): a namespace
   * holds the process's copy, so `store.default` reads through `reader` (`state/shared-dom.ts`).
   */
  readonly requestOwned?: boolean;
}

export interface SharedOwnerPlan {
  readonly fn: FunctionNode | null;
  /** A nested lexical activation; null for a whole function/module. */
  readonly block: Extract<Node, { type: 'BlockStatement' }> | null;
  readonly state: readonly BindingNode[];
  readonly setup: readonly Statement[];
  readonly memos: readonly MemoGroupPlan[];
  readonly writes: readonly WritePlan[];
  readonly mutations: readonly MutationPlan[];
  readonly replayWrites: readonly WritePlan[];
  readonly replayMutations: readonly MutationPlan[];
  readonly readonlyBindings: readonly BindingNode[];
  readonly takeovers: readonly BindingNode[];
  /** Optional (`optimize/primitive-values.ts`): bindings that can never hold an object. */
  readonly primitive?: ReadonlySet<BindingNode>;
}
