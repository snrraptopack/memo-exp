# Compiler phase boundaries

The current five-area execution checklist is maintained in
[Rearchitecture plan](./rearchitecture-plan.md). Its completion gates include
moving DOM-specific proofs and output into `packages/compiler/src/dom/` and
enforcing the shared-analysis import boundary.
The [package capability audit](./package-capability-audit.md) records current
unused-feature costs. The boundary table below reflects the later migrations;
historical validation sections retain evidence for their recorded revisions.

Separate compilation of reusable libraries is explored in
[Package compilation and reactive linking research](./package-compilation-research.md).
The experimental helper artifact and its package-author workflow are documented
in [Packaging compiler-aware helpers](./package-compilation.md). Component and
exported-state package linking remain research work.

## Captured application handles — 2026-10-06

Application entry discovery recognizes a top-level `mount()` call in a variable
initializer as well as a bare expression statement. Capturing its return value
in `const`, `let`, or an exported declaration must preserve the imported root's
compiler metadata. Type assertions and awaiting the call do not change that
boundary. Deferred calls inside functions do not become extra module entries;
multiple top-level mounts remain ambiguous.

The handle contains native DOM references. `JSON.stringify(handle)` showing
`host: {}` and `nodes: [{}, ...]` is normal browser serialization, not a missing
node list. Nodes can be inspected directly through `handle.nodes`, their
`nodeName`, and `isConnected`. An active mount owns its host until `unmount()`.
The new self-contained regressions reproduce the missing-metadata error before
the fix; DOM and production Chrome tests verify capture, actual node ownership,
duplicate-host rejection, disposal and fresh remounting. Examples are untouched.

The browser payload measurements and proposed interaction/lifetime contracts
are documented in [Browser JavaScript architecture](./browser-bundle-architecture.md).

## Direction

### DOM directory and source context

DOM program preparation/finalization, node and region emission, component ABI
builders, refs, attributes, SVG handling and initial HTML/address proofs now
live under `packages/compiler/src/dom/`. Their former root/emission files are
removed; callers import their actual owner rather than compatibility re-exports.

`context/model.ts` constructs source facts without an emission allocator or
initial host plans. `dom/context.ts` extends those facts with DOM output state
and host plans. Shared initial-content structure and source identities remain
in `planning/initial-content.ts`; native HTML extent and delivery proofs belong
to the backend. Stable-source derivations carry authored replay contracts;
the DOM backend chooses the data runtime calls.

The boundary regression follows direct and transitive imports, including type
imports, from shared analysis, planning and context. Authored routing graphs
and destination validation live in `analysis/routes.ts`; DOM link creation,
route manifests and module loading live in `dom/router.ts`.

Source replay causes are symbolic; the DOM backend allocates numeric reasons.
Backend callback publication is passed explicitly to pull-plan finalization.
Native event and component callbacks share captured source/helper contracts.
Current status, minor configuration cleanup and optional proof extensions are
tracked in the execution checklist. These source/backend contracts are implemented;
further migrations require a concrete gap rather than a generic ownership rewrite.

Presentation ownership is a shared contract describing local policy/source
requirements or inherited propagation. DOM-only parameter allocation consumes
that contract without changing it. Source row eligibility and export metadata
use ownership facts, not the existence of generated names. Policy rendering,
source-subscription emission and automatic DOM data sites live in `dom/`;
their former feature modules and exports are removed.

Source import discovery and destructuring validation/projection plans are now
shared. A complete plan is validated before the DOM backend allocates holders
or default-value caches. Direct component source declarations use the same
projection lowering as aliases; nested/default callback placement is retained.
The former mixed discovery implementation and both data-source facade modules
are removed. Component export publication accepts backend row eligibility
explicitly; the source publisher and its dependency graph are backend-free.

Separate authored-language meaning from the code a rendering target needs.
Normalized JSX, lexical reads/writes, opaque and async provenance, component
composition and control-flow plans belong to shared analysis/planning. Node
creation, factory ABI, registration, templates, hydration operations and target
runtime imports belong to backend lowering/emission.

The current compiler remains the implementation being migrated. The DOM and
existing SSR paths remain functional. Native/mobile/desktop backends are not
implemented by this change.

## Implemented boundary

```mermaid
flowchart LR
  A[Parse and normalize authored code] --> B[Analyze bindings and component facts]
  B --> C[Prepare reads and callbacks]
  C --> D[Plan returns, sources, placement, replay and region shapes]
  D --> E[DOM creation and handler lowering]
  E --> P[Finalize callback publication facts]
  P --> U[Emit updater gates and component factory]
  U --> F[Finalize module and print]
```

`planning/component-render.ts` takes normalized component paths and exact
expression-source contracts from semantic planning. Its
`ModuleRenderPlan` contains component names/source paths and the existing return
contract: direct JSX or a branch selector, branch content and replaced source
statements, plus `ComponentExpressionSources`, an optional `ComponentPullPlan`,
`ComponentPlacement`, `ComponentRegionReplay`, `ComponentRegionShapes` and
`ComponentListSites`. `ComponentRenderInputs`
names the separate fact producers at the module planning boundary.
Contracts are read-only. No generated identifiers, DOM node operations,
registration policy or runtime
namespace is allocated by this pass.

`dom/program.ts` consumes the complete module plan. Component emission receives
one `PlannedComponent`, and no longer discovers return control flow. All return
plans are validated before any factory is replaced. This removes dependence on
which earlier component has already been emitted.

`planning/expression-sources.ts` captures owner state/props, resolved derivation
roots, opaque/transparent/module sources and callee proof inputs before factory
mutation. The source-query implementation in `analysis/expression-sources.ts`
has no `Ctx` dependency. Its queries return sorted root names, `[]` for no exact
reactive sources, or `null` for unknown attribution. The DOM emitter translates
those roots to numeric and structural runtime reasons; it no longer rebuilds
derivation maps for each slot or reads mutable analysis maps for that proof.

Queries still walk their expression: text normalization combines and clones
expressions during emission. No expression cache assumes a mutable AST is
unchanged. Summarized helpers retain their existing proof; an unindexed cloned
global call remains conservative. This boundary preserves current behavior;
it does not broaden which calls or getters the compiler regards as safe.

Exact sources and opaque pull independence are separate facts.
`planning/primitive-pull.ts` snapshots primitive initializer/write dependencies,
lexical eligibility and authored callback completion before backend mutation.
`analysis/primitive-pull.ts` resolves those dependencies after the emitter
supplies the finalized callback-publication decisions. Finalized queries do not
read mutable `Ctx` or re-inspect authored initializers/writes. Escaped callbacks,
throws, hidden reads, shadowing, dynamic scope and unsupported values remain
conservative. This is an explicit two-phase contract: finalizing before handler
lowering finishes would miss publication; capturing completion after lowering
would mistake generated calls for authored effects.

The shared primitive grammar in `analysis/plain-scalar.ts` also serves list
allocation proofs through the existing context adapter. Both consumers retain
their own lexical eligibility rules. Async provenance, effects and ownership
retain their current collectors.

`planning/component-placement.ts` captures listed-component status, row item
bindings and paths, common key paths, collection ownership, external reactive
inputs, local-effect presence and route ownership before factory mutation.
Local and linked callers feed the same contract. Unknown or incompatible key
paths retain the conservative fallback; the planner does not broaden key proofs.
The backend attaches runtime IDs and chooses factory ABI and ownership cleanup.

`analysis/route-selectors.ts` collects imported route reads in one traversal per
component, including multiple aliases. Dynamic or indirect reads fall back to
whole-route subscriptions for that source only. Captured selectors contain
semantic paths and literal query arguments; emission constructs their runtime
expressions without re-analyzing bindings. Other async/effect facts still use
their existing collectors.

`planning/region-replay.ts` snapshots the inputs that decide how structural
content replays: component-owned roots and volatility, module index eligibility,
canonical source keys and binding-checked fixed-position list sources.
`analysis/region-replay.ts` queries those facts without `Ctx`. Fixed-position
proofs stay tied to the indexed map call and source name; cloned calls remain
unproven. Prelude-bearing lists keep general replay. Queries still accept the
current source expression so transparent lowering and cloned content do not
inherit a proof from a matching name alone.

Nested row, branch, route, render-callback and content-slot emission scopes
inherit the lexical owner's replay contract. The DOM backend supplies reason
availability and enclosing-owner forwarding, then constructs reconciliation,
index refresh or conditional updates. Conditional queries retain the existing
root-name and volatility rules; this change does not broaden getter/callback
proofs. Region identities, targeted mutation journals and DOM-only cleanup/ABI
still have their existing mixed ownership.

Canonical key resolution is shared by live context consumers and captured
replay facts through `context/state-keys.ts`; there is one implementation.
The former context-based conditional owner-read helper is removed now that
its consumer uses the captured contract.

`lists/callback-plan.ts` owns callback parameter validation, row derivation
substitution and ordered expression preludes. It returns a `ListCallbackPlan`
without mutating source. The shared list-analysis adapter applies an explicit
normalized-body replacement for the existing const-only normalization case;
expression-bearing blocks remain available to read collection and transparent
source lowering. List source/target/key queries consume captured semantic inputs
through the shared site planner.

`handlers/analyze.ts` captures callback writes as a `HandlerWritePlan` over an
exact parser-neutral clone. It leaves the authored callback and emission header
untouched. The coordinator in `dom/handlers.ts` passes that plan to
`dom/handler.ts`, which lowers guarded list operations and scheduling
commits after analysis completes. `handlers/plan.ts` owns the shared contract;
write routing no longer imports its execution-site type from instrumentation.
The plan carries captured operation facts rather than rediscovering them after
AST changes. General handler routing still uses `Ctx` and existing mutation
services; this is one boundary extracted from the current compiler, not a
complete target-independent handler IR.

`jsx/conditional-plan.ts` owns branch flattening, source-order selection,
renderable text wrapping and branch key validation. `ConditionalBranchPlan`
contains neither a region suffix nor DOM operations. Read analysis combines
this shape with its source occurrence counter; DOM emission supplies its own
counter and runtime owner.

`planning/region-shapes.ts` prepares JSX-bearing shapes after shared read/callback
lowering, before factory emission. It walks normalized row and branch content,
including the cloned JSX produced by row substitutions and text wrappers.
Emission consumes the resulting shapes through `ComponentRegionShapes`. Newly
cloned attribute/slot content and delegated non-JSX callback syntax use the same
pure normalizers on demand; they do not inherit lexical optimization proofs.
These lookups use no mutable `Ctx`, generated IDs or backend statement buffers.
Shape plans reference AST nodes owned by this compilation, rather than frozen
trees reusable across backends.

`lists/site-plan.ts` owns source classification, row component/delegated-callback
recognition and ordered key extraction. `planning/list-sites.ts` captures local
and opaque roots, module state kinds, frozen initializers, known component names
and prop reference contracts once per component before any factory is replaced.
`ComponentListSites` queries those facts without `Ctx`; DOM list emission no
longer calls the context-based `analyzeMapSite` adapter. Shared read collection
uses the same semantic planner through that adapter. Map matching is shared
with delegated-callback discovery through `lists/source-shapes.ts`.

Analyzed source identities are copied by exact map-call identity. Queries use
the current source expression, preserving later transparent async expansion.
Clones acquire no cached identity; nested member lists require explicit parent
row ownership. Key/spread ordering, deferred getter evaluation, optional sources
and callback item/index validation retain their existing rules. Occurrence
suffix allocation and the explicit normalized-body replacement stay in a
separate adapter. No DOM instructions or generated names are allocated by the
site planner.

Semantic async-read metadata now replaces the former runtime-helper recognizers.
List planning consumes captured source/availability facts without a generated
runtime namespace. The later async-source batch moves generated read operations
into `dom/`. These contracts do not constitute a reusable multi-backend IR or
broaden optimization proofs.

`lists/item-write.ts` supplies one indexed-item write parser for journal
discovery and handler key construction. `analysis/list-mutation-journals.ts`
collects candidate paths once per component, rather than walking its complete
body for each eligible list. Candidate eligibility describes owned state and a
direct key path without allocating generated names or DOM operations. It is
only a candidate: handler routing still checks lexical origins, plain-data
assignments, accessors and key-changing writes before publishing a targeted
reason. Unknown receiver effects keep content-safe reconciliation.

The final unique-source journals are copied and frozen before backend use.
`ComponentListSites.mutationFor` indexes them by the original map call; cloned
maps acquire no journal. Nested factories inherit this lookup with other list
facts. Handler routing consumes captured source lookups. The redundant mutable
per-call journal map is removed from `Ctx`; one source registry remains for
shared discovery and closed-record analysis. Two independent list consumers
of one source still disable the journal.

Journal plans now carry symbolic source/write contracts. Runtime journal binding
names and numeric reasons are allocated by the DOM backend; native-event and
module-callback snapshots are captured before instrumentation. The historical
allocation-coupling item is complete. Broader normalization/ownership contracts
remain tracked in the canonical checklist.

`analysis/owner-list-structure.ts` proves closed array/record ownership and
which writes preserve retained contents. Each inline row render reads only
own primitive item fields, its index, or a separately published owner selection
value in strict equality with an item field. Dense literal allocation, explicit
indexed reorders/replacements and literal truncation are supported. Minimum
extents bound every indexed access, preventing inherited indexed getters after
truncation. Bounded direct scalar-field assignments in inline owner host-event
callbacks retain the record proof and publish ordinary content causes. Other
content callbacks, including custom-element constructors, cannot promise that
publication and disable the proof. Content-only sources allocate no extra cause.
Aliases, other field writes (including
loop/destructuring targets and row-handler mutations), opaque
methods/factories, spreads, getters, other external row reads and component rows retain
ordinary replay. Dynamic scope and HMR disable the proof.

`analysis/plain-list-return.ts` derives return provenance independently of effect
summaries. The linker carries fresh-record fields, input projections and argument
requirements through named imports and closed helper chains. Every input index
is checked against the owner's minimum extent, including discarded reads.
Closed helper copy/concat calls carry the central method table's native operation
requirements to the owner assignment guard. Variable-length retained projections
and fresh-result extents stay distinct from fixed input indices, including through
identity wrappers. Discarded native results still contribute guard requirements.
Unproven methods, captured storage, escaping allocations and opaque producers do
not acquire a return fact. Authored calls and their execution order are preserved.
`analysis/published-owner-dependency.ts` checks that selection writes belong to
closed host-event call paths; escaped callbacks cannot justify skipping content.

The analysis records original list-call/source identity and ensures the owner
has numeric reasons for that source. Wholly structural bindings use the existing
source cause. Bindings permitting scalar content writes allocate one separate
structural cause; source-reader gates recognize both numeric causes. Original
structural assignment facts transfer only through the handler's exact deep clone.
Ordinary writes dominate safe ones within each function scope and dirty batch.
Guarded root sites use the whole completed scope when another site could already
have changed content before publication. Proven indexed replacements also bypass
the journal's generic unknown-setter fallback. `planRegionReplays` captures source
and reason before emission. Clones, changed source expressions and callback
preludes cannot acquire the proof. The DOM emitter uses the existing
`reasonsOnly` protocol with a hoisted reason array: any unrelated, opaque or
full-update cause retains content replay. Runtime key/order validation,
replacement-item updates and index sensitivity remain unchanged. Supporting
broader producers and write shapes remains open; component rows need a
props/hidden-read proof. No new runtime API is introduced.

`RegionSourcePlans` carries replay, shape and list-site contracts to nested emission
scopes. `newEmitScope` inherits only those source contracts from its caller;
creation statements, node IDs, updater slots and disposal lists stay fresh for
each factory. Ownership counters keep their existing explicit sharing rules.

AST references are owned by one compilation and consumed by its emitter. The
read-only contract does not imply that referenced AST nodes are frozen or that
one consumed plan can be reused by a second backend. A multi-backend build must
give each lowering its own owned tree or immutable semantic representation.

## Remaining coupling

Runtime keyed reconciliation can exploit observed ordering without inferring
authored method behavior. A displaced first row seeds an old-position cursor;
subsequent keys must match its predicted ordered record before reuse. A mismatch
falls back to position/cache lookup, and interrupted frames retain membership
checks. This is distinct from compiler structural-write proof: it does not waive
key evaluation, retained content replay or index refresh, and works with any
producer whose evaluated order satisfies the checks.

Removal-only frames reuse the general path's consumed-record marker. The marker
is installed before retained props/content callbacks and stays active through
removed-row cleanup, so key refresh cannot read the old snapshot using a new
survivor position. Unconsumed rows still expose their previous bindings. A
completed frame publishes the new snapshot before releasing the marker;
interrupted frames retain ownership for general recovery or unmount. Ordered
subsequence and suffix-range removal still avoid map transfer and LIS.

| Concern | Current ownership | Next boundary |
| --- | --- | --- |
| Exact slot-source inputs | Semantic snapshot consumed through `ComponentExpressionSources` | Extend shared facts to other consumers while preserving lexical identity |
| Primitive pull safety | Authored fact plan and explicit callback-publication input; native events, component and module callbacks have captured source plans | Preserve completion, exceptions and deferred writes in further normalization proofs |
| Async provenance and effects | Explicit source/availability/direct-read facts and lifetime owner requirements | Finish authored normalization before target lowering; extend callback lifetime reachability |
| Component placement and route selectors | Semantic snapshot consumed by component emission | Extend to structural regions and composition without moving host ABI into shared plans |
| Structural replay eligibility | Shared callback/branch/list contracts inherited by lexical emission scopes | Broaden producer/hidden-read proofs only where correctness and measurements support them |
| List syntax, sources, targets and keys | Pure normalizers and captured list/mutation/async contracts, including clone lookups | Preserve lexical identities across further normalization |
| Mutation journals | Shared source/write plans; DOM allocates bindings and numeric reasons | Allocation separation complete; broader mutation targeting remains conservative |
| Retained row replay for owner writes | Closed structural-only sources capture original-call/source/reason facts; other numeric/journal causes keep full replay | Extend to per-write content/opaque publication and component-row props while preserving mixed-cause fallback |
| Props and region identities | Shared analysis plus backend lowering; authored slots carry caller ownership, mount sites and future-creation guards | Extend publication contracts to structural slots, JSX render props and escaping render values |
| DOM-only row proof and ABI | Shared authored write facts; DOM eligibility and generated row context live in `dom/` | Row ABI move complete; broader composition ownership remains open |
| Normalization and transparent read/callback lowering | Group/read/module sources, destructuring, calculated lists, async and finite JSX have source plans before DOM lowering | Remaining coordinator normalization and broader composition/lifetime contracts need review |
| Generated IDs, headers, imports and output buffers | DOM context owns emission, runtime reasons, route/subscription ABI and presentation parameters; shared context retains source contracts | Replace remaining runtime-producing normalization with explicit target lowering |
| Generated-header coverage | Deferred header insertion after some rewrites | Passes explicitly cover authored, generated or complete module trees |

These boundaries are not implemented merely by moving files or renaming `Ctx`.
Move one fact's producer and consumers together; then remove the former answer
from emission. Preserve parser origins and binding identity across AST rewrites.
Facts requiring callback analysis must be finalized after that analysis, before
their backend consumer runs.

### Direct async reads and generated call ownership — 2026-10-06

Alias analysis no longer recognizes generated read helper names. Direct payload
reads carry their lexical source binding alongside canonical source identity;
alias resolution still checks that binding in the current scope. Projected values
and multi-source expressions do not acquire a direct origin. This preserves
shadowing and allows module-source render reads to retain honest provenance.

Data lowering identifies compiler-owned call targets through clone-preserved
ownership metadata rather than a generated namespace. That marker only prevents
rewriting an owned call twice; it grants no dependency or write proof. Authored
lookalike calls remain ordinary code. Seven new regressions cover helper
lookalikes, cloned/renamed backends, projection, multiple sources and shadowing.
The compiler build and eight focused suites pass 102 tests.

### Presentation policies before target lowering — 2026-10-06

Program preparation now plans every authored Group pending/error policy before
calling its lowering pass. The source planner accepts only the owned tree,
lexical scope analysis, the Group binding catalog and diagnostics. It validates
attributes and callback signatures, records named references or owned callback
bodies, preserves error/retry aliases and source locations, and captures owner
bindings by identity. It allocates no runtime identifiers, props or component
factories. A later invalid Group fails before any earlier policy allocates or
mutates source.

Group lowering requires that plan. It emits the existing private props/factory
ABI without rediscovering captures or validating callbacks. TSRX uses the same
lexical capture planner and the same target capture-prop encoder. The old mixed
collector and redundant post-plan `data` validator were removed; there is no
compatibility fallback or second runtime. Plans own cloned callback bodies;
their source-node references belong to the same compilation.

This separates one concrete normalization contract. Source dependency inference,
TSRX boundary validation, other read/callback transforms and module finalization
still require further separation. It does not implement another backend or
remove routing, Group, pending/error presentation, retry or lifetime support.

The new self-contained contract suite covers 20 cases. Existing inline-policy
execution now checks captured owner changes, aliased error/retry bindings,
failure, pending retry and successful recovery. Six paired production fixtures
against `5fef5d5` preserve every HTML/payload/browser byte, including all future
policy code. The new inline Group control is 45,802 raw / 14,968 gzip browser
bytes. This batch makes no bundle-size or CPU improvement claim.

Compiler build, workspace typecheck and changed-source lint pass. Eleven focused
suites pass 163 tests; the final validator-removal gate repeats four of those
files and passes 47 cases. Production Chrome navigation and lazy-route lifetime
checks both pass. The routed check first exceeded 60 seconds while the DOM
comparison was active; it passes when run separately, without changing its
deadline or assertions. The entire root suite was not repeated for this batch.

The local compiler comparison against `5fef5d5` passes all 21 DOM scenarios and
mixed sequences across eight compiled variants plus vanilla, checking text,
classes, order and retained identity after every timed sample. Three samples run
in ABBA order. The before/after browser hashes are identical, so noisy local
timings establish no speed change. Final compiler output is also checked against
all eight recorded component modules after the coordinator/validator cleanup.

### Read replay operations before target lowering — 2026-10-06

`planning/read-replay.ts` accepts the authored program, its lexical scope index
and the read-factory catalog. It snapshots the promise creation expression,
follows unchanged identifier const aliases, and records lexical placement when
a read crosses the creation scope. The planner owns cloned operation nodes and
allocates no generated names or runtime calls. Lowering requires these facts;
it only needs the identifier allocator and does not rescan source or scopes.
The former context-based discovery/lowering pass is removed. Type-expression
unwrapping and binding-to-declarator lookup each have one AST implementation;
the context facade delegates to them.

The old pass copied an outer promise initializer into the read's scope. A
component shadow could therefore change the endpoint used by retry. Crossing
reads now share a private factory beside the original declaration, retaining
its lexical bindings, `this` and `arguments`. Initial promise evaluation order
is preserved, and exported promises do not export generated factories. Direct
and same-scope operations keep their inline replay callback. Both placements
use the existing read controller; no runtime path or dependency version was
added. Generated names reserve identifiers from descendant scopes.

Destructured promises also keep their selected promise rather than replaying
the entire object or array initializer. Mutable, imported, parameter and cyclic
bindings retain conservative behavior; this batch does not infer a new creation
operation for them. Explicit replay arguments and locally shadowed read calls
remain authored operations.

Self-contained tests cover owned source snapshots, lexical shadows, aliases,
factory sharing, export privacy, evaluation order, `this`/`arguments`, and
completed refreshes of object/array destructured promises. The local DOM
comparison against `fc09d7b` passes all 21 scenarios and mixed sequences across
eight compiled variants plus vanilla, with text, class, order and retained-node
identity checks. Update and swap timings use three samples in ABBA order; the
browser hashes are identical, so this batch establishes no CPU improvement.
At this stage, other callback transforms, module-source lowering and TSRX
validation remained open architecture work.

Compiler build, workspace typecheck and changed-source lint pass. The final
focused gate passes 177 cases across 14 files, including Group policy planning
and execution after the coordinator cleanup. The two production Chrome
routing/lifetime checks pass. The whole root suite was not repeated. Program
preparation shares its source scope index with Group planning when no read
lowering changed the tree, avoiding a redundant scope-analysis pass on ordinary
components. Final compiler output matches all eight recorded DOM modules.

### Lazy module sources before target lowering — 2026-10-06

`planning/module-sources.ts` captures module source declarations, canonical keys,
owned fetch/replay expressions and lexical input bindings. It follows closed
replay aliases and local helper bodies, including deferred reads. Property/type
names, local shadows and plain/destructured write targets are excluded. Plans
allocate no runtime identifiers; invalid read plans fail before lowering mutates
earlier declarations. The former combined source scan/lowering implementation
is removed. Lowering consumes the plans and uses the existing request-local
descriptions, source refs and resource controllers.

Compiler-owned rebinding effects retain planned replay inputs even when their
reads occur in a promise callback. Replay consumption boundaries survive AST
cloning; they prevent a false opaque receiver write from feeding the request
back into itself. Explicit writes, known receiver effects and deferred callback
publication remain instrumented. These facts do not alter the dependency rules
of ordinary authored deferred effects.

Verification passes 237 focused tests across 17 files, compiler build, workspace
typecheck, changed-source lint and two production Chrome routing/lifetime checks.
Tests include mounted direct/deferred/helper/alias reads, stable source refs,
live module inputs and callback writes to both local and imported module state.
The full root suite was not repeated. The local DOM comparison against `7aae6c9`
passes all 21 scenarios and mixed sequences with retained identity checks;
its browser artifacts are identical, establishing no CPU gain.

The paired production audit counts all browser chunks. Removing a rebinding
lifetime caused by a noncomputed option key reduces the affected fixture from
39,877 to 39,157 JavaScript bytes and from 13,065 to 12,857 gzip bytes. HTML and
payload are unchanged. Static, counter, inline Group and routed Group controls
are byte-identical; this is a specific dead-lifetime removal, not closure of the
remaining callback/composition or runtime capability work.

### Closed authored content ownership — 2026-10-06

The initial rendering contract now identifies static authored child slots only
after proving their content and callee closed. The existing DOM static-component
placement consumes this fact; it creates no new runtime path. A separate count
of ref/lifetime sites avoids confusing a new child ref with a feature already
retained by the same owner. Live text, child events/refs, callee interaction and
structural slot creation remain unproved and keep ordinary ownership. Repeated
static slot extents need no browser binding shape. Their enclosing factories
still undergo escape and transitive future-creation checks before omission.

The production measurements and supported limits are recorded in the browser
architecture document. Static slots with one or 60 cards now ship the same
8,613-byte counter program. Live-slot and routing/Group controls are unchanged.
This extends initial composition reachability; generic live callback/slot
binding and retained creation remain open work.

Verification passes 275 focused tests across 21 files, compiler build, workspace
typecheck, changed-source lint and three production Chrome checks. Chrome proves
counter updates, exact retained-node identity and no element creation for the
new static slots, alongside existing routed Group/lifetime behavior. The paired
DOM comparison against `10d61aa` passes all 21 scenarios and mixed sequences
with identity checks; its browser artifacts are identical, so no CPU speed gain
is established. The whole root suite was not repeated. Tests and benchmarks use
self-contained authored fixtures; numbered docs and dependency versions are
unchanged.

### Writable initializer ownership — 2026-10-06

Initializer reads no longer override authored writes when classifying a `let`.
A writable binding owns state and evaluates its initializer once. For example,
`let points = story.points ?? 0` with a later `points++` preserves local votes
across prop updates. An unwritten `let sourcePoints = story.points ?? 0` remains
a derivation and refreshes with its source. Downstream projections of either
binding retain their normal reactive updates. This rule applies before purity
checks and replay generation, rather than dropping a diagnostic and allowing
the replay to overwrite authored state.

Module and instance analysis reuse lexical write facts, including receiver and
member mutations and deferred callback assignments. Receiver calls stay
conservative; no method-name whitelist was added. Written component destructuring
bindings now enter instance state, and the whole destructuring initializer stays
one setup operation. Pure if/switch calculations without later writes retain
their existing replay analysis. Const computed mutation guards and existing
module-pattern/request-cell eligibility limits remain enforced.

Self-contained regressions check source changes, full invalidation, independent
instances, shared module readers, keyed row identity, object/array patterns,
subscription callbacks, child callbacks, immutable reset and mutable collections
under immediate and deferred scheduling. All three reported example graphs
compile directly from the unchanged Desktop sources. The focused cross-feature
suite passes 355 tests in 17 files; production Chrome confirms SSR interactivity
and retained node identity. Compiler build and workspace typecheck pass. Numbered
docs, examples, dependency versions and runtime code were not changed.

The previous compiler at `9e02231` reproduces each of the three Desktop errors.
A paired DOM comparison against that commit passes all 21 scenarios and mixed
sequences, with text/classes/order/retained identity validation after every timed
sample. Update and swap measurements use three samples in ABBA order. Browser
artifacts are byte-identical, so this correctness batch establishes no CPU gain.

## Migration order and gates

1. Return/control-flow planning is implemented. Keep generated output unchanged.
2. Exact slot-source inputs now have a separate contract. Continue consolidating
   expression facts and trace writes through reason publication to
   list validation and row replay. VM evidence points to rotation, first-row
   removal and broad retained work. Remove duplicated work only after proving
   what each stage contributes; preserve hidden reads and mixed dirty causes.
3. Plan host children/attributes, structural sites and composition independently
   of runtime construction. Keep refs, effects, data policies and route ownership
   explicit in those contracts.
4. Split configuration/analyzed facts from mutable backend state. Move generated
   module finalization behind the backend boundary, including header coverage.
5. Introduce another target only when its concrete host/lifecycle contracts exist.

Each step requires self-contained contract tests and cross-feature execution:
opaque props/pulls, linked helpers, effects/refs, async rows, routes/request cells,
hydration and failed-render ownership. Compiler-regenerated benchmark output is
compared for unintended changes. Browser gates verify text/classes/order and
retained nodes. Benchmarks measure the complete path; an isolated simplification
does not establish an overall speedup. Dependency versions and pinned upstream
benchmarks stay unchanged. Bundle-size claims require whole delivered graphs;
CPU claims require a separate controlled comparison.

## Validation of the first boundary

Compiler build and changed-source lint passed. Six contract cases verify direct,
tail, if/else and switch returns, source non-mutation, and rejection of a later
invalid component before any factory emission. The broader compiler/DOM suite
passed 158 tests across 11 files, and SSR validation passed 18 tests across five
files. Regeneration leaves tracked benchmark output unchanged. All 25 browser
variants pass retained-node and mixed-sequence gates. This phase change makes
no runtime speed claim.

## Validation of exact source planning

Compiler build and changed-source lint passed. The selected suite passed 204
tests across 12 files, including 17 return/source contract cases, reason gates,
opaque pulls, linked helpers, alias mutations, forms/image callbacks, effects,
routes and hydration. A separate SSR gate passed 18 tests across five files.
Contract tests mutate the analysis context after planning and verify that source
queries preserve their facts, including helper/global clone conservatism.

Compiler regeneration leaves tracked DOM benchmark output unchanged. All 25
browser variants passed identity and mixed-sequence assertions. The browser
runner then exited with a Windows `EBUSY` during temporary-profile cleanup;
the assertions completed before that cleanup error. This change makes no
runtime performance claim; the VM structural-update priorities remain open.

## Validation of primitive pull planning

Compiler build and changed-source lint passed. The two selected suites passed
292 distinct tests across 20 files, including ten new pull-plan contract cases
and the existing primitive-list, opaque-control, callback, effect, linked-helper,
async-form, route, hydration and SSR cases. Contract tests check publication
snapshots, backend AST mutation, synchronous writes, transitive labels and
conservative handling of throws, hidden reads, shadowing and dynamic scope.

All 25 browser variants passed identity and mixed-sequence validation, and the
runner exited successfully. Compiler regeneration leaves tracked DOM benchmark
output unchanged. This boundary establishes no runtime speedup.

## Validation of component placement planning

Compiler build and changed-source lint passed. The selected suites passed 220
tests across 23 files, including eight new placement/route contract cases.
Coverage includes local and linked row sources, aliased props, incompatible
keys, route alias isolation, shadowing, snapshots after source/context mutation,
effects, forms, hydration and SSR.

Compiler regeneration leaves tracked DOM benchmark output unchanged. All 25
browser variants passed retained-node identity and mixed-sequence checks; the
runner exited successfully. This phase change establishes no runtime speedup.

## Validation of structural replay planning

Compiler build and changed-source lint passed. The selected suites passed 217
distinct tests across 26 files, including six new replay-contract cases. They
cover context/factory mutation after capture, lexical shadowing, cloned calls,
canonical keys, prelude/local/member fallbacks, nested lists/conditionals,
render props/children, opaque slots, effects, forms, routes, hydration and SSR.
The six replay cases also passed after canonical key resolution was shared.

Compiler regeneration leaves tracked DOM benchmark output unchanged. All 25
browser variants passed retained-node identity and mixed-sequence checks and
the runner exited successfully. Runtime timing gains remain unverified.

## Validation of region shape planning

Compiler build and changed-source lint passed. The selected suites passed 224
tests across 29 files, including eleven new shape-contract cases. The contract
cases verify non-mutation, ordered callback preludes, const substitutions,
runtime-only parameter clones, shadowing diagnostics, branch selection order,
empty/text branches, keyed-list exclusions and cloned/nested shape lookups.
Execution coverage includes nested composition, render callbacks/props, opaque
slots, effects, forms, routes, hydration and SSR.

Compiler regeneration leaves tracked DOM benchmark output unchanged. All 25
browser variants passed retained-node identity and mixed sequences, and the
runner exited successfully. This change establishes no runtime timing gain.

## Validation of list source, target and key planning

Compiler build and changed-source lint passed. The selected suites passed 312
distinct tests across 37 files, including 12 new site-plan contract cases.
Contract coverage checks non-mutation, optional/module/local sources, explicit
nested-row ownership, key/spread getter ordering, delegated callback validation,
async gating and copied original-call identities. Clearing the analysis context
after capture preserves semantic answers; a clone cannot acquire the original
call's source proof. Existing reactivity, composition, effects, routes, hydration
and SSR gates pass.

All 25 browser variants pass retained-node and mixed-sequence assertions.
Compiler regeneration leaves tracked DOM benchmark output unchanged. This
phase change establishes no runtime performance gain; VM structural priorities
remain open.

## Validation of mutation-journal planning

Compiler build and changed-source lint passed. The selected suites passed 294
distinct tests across 31 files, including 15 new mutation-plan contract cases.
Coverage includes shared item-write syntax, owned/keyed candidate requirements,
lazy scan eligibility, frozen snapshots, original-call identity and disabling
independent consumers. Existing alias, targeted-write, opaque-pull, key,
composition, async/form, effect, route, hydration and SSR cases pass.

Compiler regeneration leaves tracked DOM benchmark output unchanged. All 25
browser variants pass retained-node and mixed-sequence checks. Candidate scanning
is consolidated on the compiler side; no runtime timing gain is established.
The VM priorities remain rotations, first removal and broad retained-row work.

## Validation of contiguous cyclic reuse

Runtime build and changed-source lint passed. The selected suites passed 203
distinct tests across 19 files, including eight new cyclic-cache cases. The
lookup probe verifies one key-cache lookup for complete shifts while preserving
all authored key reads and content updates. Coverage includes failed prediction,
duplicate/recovery paths, SameValueZero keys, immutable replacement items and
an earlier row effect changing a later key. Existing exhaustive reorder,
multi-node/empty-row, cleanup, reentrant unmount, failed-frame, hydration,
reactivity and opaque fallback cases pass.

All 25 DOM browser variants pass identity and mixed-sequence checks. Compiler
regeneration leaves tracked DOM output unchanged. Reduced cache lookup work is
verified independently of timings; end-to-end gains require the next VM run.
The pinned Octane canonical and reorder smoke suites also pass for the
auwla target, including per-operation identity/correctness gates.
The local single-sample timings are not used as comparative performance evidence.

## Validation of removal refresh protection

The six initial regressions failed before the runtime fix. Runtime build and
changed-source lint passed, and the selected suites passed 228 distinct tests
across 21 files, including 13 new removal-refresh cases. They verify props and
content callback reentry, cleanup refresh with replacement items, unconsumed
old-row visibility, interrupted-frame recovery/disposal and structural-only
index precision. Existing exhaustive reorder, failed-frame, cleanup/unmount,
hydration, dirty-render recovery, alias/journal fallback, mixed selection and
image-search form cases pass.

All 25 DOM browser variants pass identity and mixed-sequence checks; compiler
regeneration leaves tracked benchmark output unchanged. The pinned Octane
canonical and reorder smoke suites pass for auwla. These gates establish
correctness and removal of redundant callback replay; they do not establish
comparative timing gains or complete owner-state structural-write proof.

## Render callback source planning — 2026-10-07

Shared region planning now captures render callback syntax, runtime binding
patterns and authored keys before component factory emission. Direct props and
literal object spreads use the same pure normalizer. Plans own cloned content;
the DOM adapter consumes that content and allocates its row factory and
lifetime, without repeating source validation or removing authored keys.
Invalid callback syntax is diagnosed before earlier factories are replaced.

Compiler build, root typechecking and changed-source lint pass. The selected
plan, callback boundary, published callback, named prop and initial list suites
cover 95 checks. They verify non-mutation, typed and destructured patterns,
key paths, eager diagnostics and callback execution. This change establishes
no runtime timing gain. Handler instrumentation and publication still use
backend row ownership; this batch does not claim complete renderer separation.

## Component callback source plans — 2026-10-07

Component planning now snapshots authored callback bodies and lexical helper
identities before a backend replaces any factory. One component snapshot owns
its nested callback bodies; it does not clone the whole module map per owner.
The shared callback plan resolves function-valued props and reachable helpers,
handles helper cycles and supplies write plans parameterized by semantic row
facts. Write queries retain the authored owner even after factory replacement.
Queries can be instantiated when row placement is known; they allocate no
runtime identifiers or DOM statements.

The DOM adapter supplies actual row IDs, refresh functions and mutation-journal
variables, then lowers the existing handler write plan. Component props,
component rows and callbacks retained by setup use that adapter. Named helpers
called from a row keep their factory scope; they cannot acquire the caller's
row-local identifiers. Normal-completion publication remains a result of
successful lowering, separate from the cycle guard. The previous component
callback coordinator is removed. Native event boundaries still use the shared
handler write planner with their event-specific origin and commit adapter.
The helper resolver and conditional-execution analysis have one implementation.

The selected root suites pass 235 distinct checks across 24 files, including
source preservation, helper cycles, semantic row facts, a named helper passed
from nested inline rows, callback publication, async/forms, opaque reads, aliases,
effects, list operations and cleanup. Five production Chrome cases pass for
streaming, composed fetched lists, routed Group and lazy-route lifecycles.
Compiler build, root typechecking and changed-source lint pass.

Seven production fixtures compared with compiler/Vite `8ab100d` retain identical
HTML, payload, JavaScript and gzip sizes: static, counter, todo, fetched component
rows, fetched row children, conditional fetched lists and routed Group. The
composition reductions recorded in [the delivery audit](./merged-delivery-audit.md)
are preserved. Callback separation establishes no runtime timing gain and adds
no browser mechanism or compatibility path.

### Initial region extents — 2026-10-07

The shared initial plan separates a conditional's authored alternatives from
the actual initial selection. Nested closed lists keep initial HTML rows and a
symbolic row proof, so different initial lengths do not become a factory ABI.
Every closed outer row contributes to the merged binding shape. Future-creation
requirements propagate through those row/branch plans before backend lowering.

DOM lowering chooses fixed, end-relative or anchor-relative paths from one
`pathMode` fact. Empty branches and independent variable sibling regions bind
through their source anchors; branch factories retain relative host plans.
Anchor resolution is an optional input to the existing address/shape validator,
not another hydration or reconciliation engine. Existing conditional/list owners
still control updates and disposal. Parser-safe host requirements, lexical slot
mount proofs and incompatible-factory rejection remain explicit boundaries.
Measurements and browser checks are recorded in the delivery audit.

### Private row-prop source proof — 2026-10-08

The shared planner captures a private component's unobserved single-field props
envelope. It resolves lexical identity and rejects escaping envelopes, property
receivers, computed accesses, mutations and dynamic scope without rewriting the
program. DOM lowering selects its existing lightweight ABI and returns normalized
lexical parameters explicitly for reanalysis; its ABI publication is backend state.
The former mixed component implementation is removed.

Eight focused suites pass 98 checks, including shadowing, getter replay, retained
identity, throwing prop evaluation, callback props, cleanup and initial lists.
The transitive boundary check, compiler build, type checking and lint pass.
All 123 compiler output/graph/delivery comparisons match `0133339`; five paired
production SSR fixtures retain identical HTML, payload and JS sizes with the same
runtime. This separates source proof from emission, with no additional byte or
CPU claim. Calculated-source and remaining semantic normalization stay open.

### Calculated list-source planning — 2026-10-08

Shared planning captures calculated collection expressions and their source
placements before generated derivation allocation. Plans retain source snapshots,
ordered receiver locations and callback scope boundaries without changing authored
syntax. DOM lowering consumes those contracts through the existing derivation/list
pipeline; it no longer searches the program for candidates. The former mixed list
normalization implementation is deleted. No method whitelist or list interpreter
was introduced.

Seven focused suites pass 111 checks, including optional chains, unknown methods,
opaque control flow, retained keys, helper operations and initial list adoption.
Compiler build, type checking, lint and the transitive import boundary pass.
All 123 output/graph/delivery comparisons match `7e59b93`; five paired production
SSR builds preserve HTML, payload and JavaScript sizes with identical runtime
packages. This boundary change claims no additional byte or CPU improvement.

### Async source analysis and DOM lowering — 2026-10-08

Source discovery, lexical reads, validation and Group origins now live in shared
analysis. Shared prop plans capture the exact lexical reads; DOM normalization
returns an explicit binding map for source analysis. Module source identities
publish from validated source plans before generated declarations are lowered.
Runtime imports, aliases, replay callbacks, Group/TSRX factories and data-read
rewrites live under `dom/`. Former implementations are removed, without facades.

Twelve focused suites pass 134 tests; the transitive boundary, compiler build,
type checking and lint pass. All 123 compiler output/graph/delivery comparisons
match `cb24e88`, and five production SSR fixtures preserve HTML/payload/JS bytes
with identical runtime packages. Further contracts and bundle reduction remain
tracked in the [execution checklist](./rearchitecture-plan.md).

### Finite JSX selections — 2026-10-08

The shared planner captures finite intrinsic/component candidates, lexical
selectors and ordered authored sites before target lowering. It produces prop
classification facts without mutation. The DOM backend validates native names,
allocates selector scratch bindings and replaces captured JSX sites without
rediscovery. Generated linked imports return explicit normalized bindings to the
source publisher. The former mixed JSX implementation is removed.

Eight focused suites pass 76 tests, including nested alternatives, linked helpers,
render props, lexical planning, parser-neutral ASTs and initial conditionals.
All 129 output/graph/delivery comparisons match `16214b6`. Nine production browser
graphs pass interaction/identity checks and retain identical paired source bytes.
This separation makes no additional byte or CPU claim; the execution checklist
continues to track the remaining contracts and bundle work.
