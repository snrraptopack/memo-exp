# Sources and readiness

**Folders:** `features/sources/`; the test reference is built in
`packages/compiler/tests/reference/`.

## What it does

Finds values that load over time and makes everything computed from them wait.

## Compiler files and current boundary

All compiler paths below are under `packages/compiler/src/`.

| File | Owns |
| --- | --- |
| `features/sources/classify.ts` | Source-valued calls/returns, framework API binding identity and status-only read facts |
| `features/sources/classify.test.ts` | Graph checks for direct/aliased APIs, helpers, imports, request inputs, takeover sites and status dependencies |
| `features/sources/plan.ts` | Component-owned source declarations, request inputs and readiness paths cut by later assignments |
| `features/sources/dom.ts` | Existing data subscriptions/rebinding, payload reads, cleanup ownership and consuming-site guards |
| `features/sources/plan.test.ts` | Request/settlement dependencies, delayed seed paths, immutable syntax and absence of generated exception wrappers |
| `features/sources/flow-plan.ts` | Readiness along authored control flow: payload reads, guarded sites, lazy branches, patterns, `Group`/`suspend` elements, body builders and callback statements |
| `features/sources/flow-dom.ts` | Emits that flow on fresh syntax: readiness inputs that keep the handle, builder steps, branch choices and lexical presentation |
| `features/sources/reach.ts`, `reach.test.ts` | Which values can hold a handle or a pending marker, over the whole graph; readiness is emitted only for those ("Where readiness is emitted") |
| `features/sources/places.ts`, `places.test.ts` | A part of a value (`others.user.name`), and what a name in a pattern gets of the whole ("Parts of values") |
| `features/sources/origins.ts` | Every place in the code that gives a name its value |
| `features/sources/fold-inputs.ts`, `fold-inputs.test.ts` | What a guard asks for, without what it need not ask twice |
| `features/sources/reach-random.dom.test.ts` | Generated programs that must show the same with the proof and with every guard kept |
| `features/sources/asked.dom.test.ts`, `given.dom.test.ts` | Pages followed step by step: how often a request is made, and what a function gets that is given one |
| `features/sources/delivery.ts`, `delivery.test.ts` | The smaller `$fetch` for a module whose calls load with no body ("Delivery" below) |
| `features/sources/actions.ts`, `actions.test.ts` | The non-GET contract: a `$fetch` action (or a facade around one) reached from setup or module scope is a compile error; callbacks are not calls |
| `core/graph/model.ts`, `index.ts`, `rules.ts` | Readiness edges, separate from ordinary reactive dependencies |

Data runtime files used by the emitted code (`packages/data/src/`):

| File | Owns |
| --- | --- |
| `source-readiness.ts` | `WaitingSourceInputs`, `whenSourceInputs`, branch/switch choices, builder and binding readiness |
| `source-presentation.ts` | `Group` policies and `suspend` regions on the runtime's detached-region coordinator |
| `source-scope.ts` | Source ownership by the invoking component/helper frame, retained declarations, lazy module sources, requests made where they are used (`askSource`) |
| `asking.ts` | Who asks for a request, and what each has asked for already ("A request made where it is used") |
| `source-effects.ts` | Effects whose source inputs wait, on the runtime's scheduling and cleanup |
| `transparent-actions.ts` | An awaited action returns the request the engine already dispatched |

The graph recognizes `$read`, GET `$fetch` and visible helpers returning them,
including named linked helpers and re-exports. A request remains `Source` when
its arguments change. Aliases retain edges to their original source. A helper
that only creates a source, returns a payload field, or returns a promise,
iterator or callback is not itself a source factory. Changed callable values
and unknown request methods remain opaque; non-GET promises are not sources.

`$track(source)` reads the handle's status without waiting for its payload.
That edge remains reactive but does not propagate `pending`. A payload access
such as `$track(source.child)` still waits. Read facts keep their original
reference identities through visible helper expansion. Simple visible helper
parameters forward this distinction: status-only parameters do not add a wait,
and parameters with a payload use still do.

Direct `$read`/GET `$fetch` declarations at component setup now execute. Stable
API aliases work, and status-only captures and simple forwarding helpers retain
their handles. Payload derivations and consuming sites wait before reading an
unavailable value; the default pending presentation is empty. An early assignment
cuts a seed's readiness path, including an assignment of `undefined`.

Source snapshots notify the existing component batch in its captured application.
`ownResolvedValue` and `ownCleanup` attach disposal immediately. Changed
request inputs use `rebindResolvedValueFromFactory`, preserving loaded data and
ignoring obsolete requests through the existing data engine. `$read` receives a
replay thunk for retry. No second request engine or ownership stack is added.
The thunk goes to the `$read` call itself, the innermost copy of it (`flow-dom.ts`). When another
feature had wrapped the call, as for `$read(alias)` of a module promise (the argument is observed,
`observeMutation(…).finish($read(alias))`), it went to `finish` instead, and `refresh()` threw "This
read source has no replay operation". Case: "a $read of a module promise through an alias refreshes".

The shared memo engine distinguishes a source's request inputs from payload body
builders. Source settlement wakes its group even when the source is also an
output; only changed request inputs repeat the initializer. Observed payload
methods use the existing mutation observer with a payload reader and
`notifyResolvedValueMutation`, including unlisted methods. Root observation and
possible-builder snapshots inspect that same payload.

A `$snapshot` initializer in a replay group can wait for its first source value.
The compiler retries it while the binding holds a waiting marker, including a
binding from a destructuring pattern. Once the snapshot settles, only the later
body builders can change it during replay. See [snapshots](state-and-derived.md#snapshots).

Compiled reads report a source dependency through `trackSourceRead`
(`packages/data/src/transparent.ts`) under one of two keys. `$track` getters and
`sourceStatusInput` read the status key, bumped on every transition. Payload
reads and readiness checks read the payload key, bumped unless data, error and
readiness are as they were (`statusOnly`). An in-place write leaves the same
object, so it says that it is one: `written` is another value after it
(`fetchResourceWritten`). Before 2026-10-27 one key served both, so starting a refresh
re-derived `const view = { name: user.name }` and re-ran effects reading it.
Until 2026-12-24 a notification that changed nothing was taken for a write. A live
connection that opens again sends such ones, so each reader of its data ran again.

Two kinds of reader follow less than the whole payload. A guard asks only whether the data is there,
so an in-place write does not run it again (`ready`): what the guarded code reads, it follows itself.
And a component that reads some fields of the data names them, `readSourceValue(chat, fields)`
(`optimize.md`, "Read fields"). An edit made by the program is told with `notifyResolvedValueMutation`,
and the runtime noted what it changed, so only the readers of that field hear of it (`seenInFields`).
Any other write, as `mutate(…)` from a package, is told to them all.

An answer equal to the data that is there leaves that data in place
([same-data.ts](../../packages/data/src/same-data.ts)), so its readers do not run either.
It is compared with the data as the app has edited it: an answer that undoes an edit
is taken. Dates, maps and sets are looked into. Whatever cannot be seen for certain is taken as new,
which costs a reader one more run and is never wrong: any other class of object, data in which one
object stands in two places on one side only, an empty place in a list against `undefined`, and an
object with a getter. No getter is called for this: the app has not asked for what it gives, and one
that threw left the read refreshing for ever (until 2026-12-27).
Known limit: uncompiled code that edits a source's data outside any observed call, with an
edit nothing was told of, no longer shows by the next answer if that answer has the same edit.
Tests: `packages/data/tests/same-data.test.ts`.

A value's readiness (`sourceBindingInput`) counts a builder step's recorded
waiting only while one of that step's sources is still unsettled. Two builders
of one value each ignore only their own step, so without this they kept each
other waiting forever after the source settled (2026-10-27, source generator
seed 1066878729; case "a value an initializer may change stops waiting once
that initializer runs").

A step that only may change a value makes it wait until the step has run once
(`settleSourceStep` marks `ran`); after that, only if the memo engine's builder
observation saw a run change it (`noteSourceChange`, passed to `emitMemos` as
`observedChanges`). This is the reference's `mayChange` (2026-10-27, source
generator seed -25242095).

**A string does not wait for a call it is only given to** (2026-12-24). In
`const visible = filter(products, search)`, with `filter` imported and `products` loading,
`search` waited too, as the call might have changed it. So the search field over a list was
away until the list had loaded, and with it the "All" chip that shows the category. Nothing can
change a string, a number, a boolean, `null` or `undefined` that it is given, so for a step in `possible`
such a value is ready at once (`isChangeable` in `source-readiness.ts`). Whether it is one is
only known at run time, so the check is there. An array, an object or a function waits as before.

One kind of possible step can do more: a callback passed to unknown code may give the binding another value,
`run(settings.on, () => { count = 5; })`. The compiler tells these apart (`BodyBuilder.reassigns`) and lists them in the
readiness cell as `reassigns`; for them the number waits too. Cells without such a step do not have the field.
The reference does the same for what it is given (`isChangeable` in `reference/runtime.ts`); it has never traced a
callback given to unknown code, so that part is pinned by `plan.test.ts` and `transparent.test.ts`.

The reference tracks a memo's initializer separately from its slot value
(`MemoSlot.initializer`): a later body write can replace a `Waiting` value while
the initializer has still not run (generator seed 1932424307). A declarator
step definitely builds the binding it declares, so taking that binding over
releases the values its waiting initializer may change; such bindings get a
readiness cell even without builder steps of their own.

A builder step counts the values it definitely builds (`builds`). When later
writes take all of them over (`takeSourceBinding`), the statement counts as
skipped (decisions, 2026-10-19) and stops making the values it only may change
wait, even though replay may still run it for them; the release is published
through the step's own version, since no source changed (2026-10-27, source
generator seed 271311366).

`packages/data/src/resource.ts` gives a null-target source a `null` payload with
status `idle`. Both direct and factory rebinding to null clear committed data
without sending a request. Data regressions pin those paths, and that an
abandoned request reports no success.

Source-readiness guards (`features/sources/flow-plan.ts`, `planInputs`) track
their outermost guard `boundary` across recursive branches so a nested branch
whose test reads a binding declared inside `boundary` (such as a block-scoped
`const` inside an `if`) is never pre-evaluated before its block runs. Pattern
destructuring (`flow.patterns`) skips suspended initializers (`await`/`yield`)
so async callbacks keep native destructuring without colliding with callback
boundary wrapping. Indirect pending reads inside `ownedSourceEffect`
(`packages/data/src/source-effects.ts`) catch only `sourcesNotReady` errors,
subscribe to those sources inside the effect's computation, and wait until they
commit. `<Group pending={...}>` accepts either a render function or a direct
element/node (`resolvePendingPresentation`, with JSX elements wrapped lazily by
`flow-dom.ts`).

To keep emitted source-flow code compact without sacrificing soundness:
- `flow-dom.ts` skips `memberObjects` already present in `payloadReads` so
  member accesses never emit nested `readSourceValue(readSourceValue(x))`.
- `reach.ts` treats unshadowed ECMAScript/Web built-ins (`Date.now()`, `new Map()`,
  `Math.*`, `console.*`, `setTimeout`, etc.) and pure `@auwla/router` `route`
  fields (`pathname`, `params`, `params.*`, `query`, `query.*`, `href`, `search`,
  `hash`, `matched`, `pending`, `signal`) as non-source values and skips
  zero-argument/primitive-only quiet built-ins and static namespace member reads
  in `#mayWait` even when `#unknown` / `#unknownWaits` are true.
- `flow-plan.ts` lifts `testInputs` out of branchless conditionals/logical
  expressions (whose arms have no source inputs) instead of emitting
  `sourceBranchInputs`, `sourceChoice`, and `_sourceChoices` IIFEs; skips
  zero-wait `whenSourceInputs` around `retainSourceValue`; and ignores bare
  identifier props forwarded raw to components (and already-guarded component
  props) in `openingElementWaits`.
- `flow-dom.ts` (`allElementAttributesGuarded`) skips wrapping
  `createSourceComponentValue` in a redundant outer
  `presentSourceValue(whenSourceInputs(() => [], () => ...))` when the element
  has no tag/spread inputs and every dynamic attribute is already guarded (or a
  literal/function/identifier), while keeping intrinsic elements in `elements`
  so their waiting attributes still go through `createSourceComponentValue`.
- `flow-dom.ts` (`unwrapNestedBranchTests` / `detachNestedBranchTests`) avoids
  nesting a duplicate `whenSourceInputs` on a branch test already covered by an
  enclosing conditional's `whenSourceInputs`, while leaving `replacements`
  intact for `selectSourceBranch`.
- `reach.ts` (`outsideRender`) computes the greatest fixed point of
  non-component functions that can never run synchronously inside a render
  source computation (DOM `on*` listeners, `ref` callbacks, lifecycle hooks,
  `$forms` actions, unshadowed timer/microtask callbacks, `$effect` cleanup
  returns, and helpers called exclusively by them). `flow-plan.ts` skips dead
  `whenSourceInputs` guards and `callbackStatements` (`sourceBuilderWaiting`)
  inside those functions while keeping `readSourceValue` unwrapping and JSX
  guards intact.
- `reach.ts` recognizes the configured `runtimePath` (`Resolved.runtimePath`)
  alongside `@auwla/*`, and non-GET `$fetch` / server-function action facades.
  Its syntactic classifiers are in `reach-helpers.ts`.
- `planSourceSites` (`flow-plan.ts`) computes per-site source participation so
  non-source sites inside a `sourceFlow` component skip `_siteComputation`,
  `readPreparationScope`, and eager value slots, keep non-waiting intrinsic
  elements inside component templates (`template.ts` `sourceElements`), unify
  multi-site branches and `RenderValue` programs, and unlock compiler
  optimizations (`called-functions`, `handler-reads`, `inert-locals`,
  `primitive-values`, `row-lists`, unified `_sync`) for `sourceFlow` modules.
  The program for views and the one for text both ask `sourceOf`
  (`core/emit/sites.ts`) whether a site waits. They must agree: a leaf component
  written in place has no function of its own left to call.

Phase 8 is built (2026-10-27). General source flow (module, helper and callback
creation, reassignment, patterns, lazy statements and branches, builders,
effects), `Group` policies and atomic `suspend` preparation run through the
files above, and the Phase 8 guard (`core/plan/later-phases.ts`) is removed.
The phase gate (`scripts/phase-gate.ts`) now treats a failure naming Phase 8 or
earlier as unexplained.

## Reference files

All paths below are under `packages/compiler/`. This is test code only.

| File | Owns |
| --- | --- |
| `tests/reference/sources.ts` | Independent `$fetch`, `$read`, source state, refresh and readiness values |
| `tests/reference/readiness.ts` | Source imports, guarded expressions, module derivations and payload reads, using yuku |
| `tests/reference/preparation.ts` | Walks the active subtree without DOM, collecting waiting consumers and prepared component output |
| `tests/reference/transform.ts` | Component slots, delayed seeds, native destructuring, guarded statements and early returns |
| `tests/reference/runtime.ts` | Waiting effects, `Group` policies and presentation at consuming sites |
| `tests/harness/requests.ts` | Deterministic JSON responses, network failures and request history |
| `tests/cases/sources.test.ts` | Source cases with explicit assertions on the reference and compiled output |

## Rules

- `$fetch`, `$read`, `$track` and `$forms` work with or without an import: the
  framework declares them global and supplies their imports
  (`packages/compiler/src/jsx-types.ts`). `core/resolve/ambient.ts` appends the
  import to a module that uses one without a binding; a local declaration of the
  same name shadows it, and a module that assigns the global keeps the global.
  Before 2026-10-27 the compiler only recognized imported calls, so examples
  using the ambient form (fieldnotes, octopulse, stress-lab) compiled to calls of
  an undefined global.
- A **source** is a `$fetch` call, a `$read` call, a GET server function call, or a
  call to a helper that returns one. The helper may be in the same module or
  imported; yuku's `definition()` finds it either way. The old
  compiler missed same-module helpers.
- Server functions that are not GET are actions. They are never sources, because a
  mutation must not run just because a component rendered
  (`../decisions.md`, 2026-10-18).
- An action is called only from code that runs later: an event handler, a form,
  `$effect`, a callback or timer, or a function called from one of them. A call
  in a component body or at module scope, directly or through a helper the body
  calls, is a compile error (`../decisions.md`, 2026-10-20):

  ```
  auwla: `createUser` is a POST server function: call it from an event handler
  or $effect. To load data, use a GET function.
  ```

  This is a contract of the framework's server functions, not a restriction on
  JavaScript. Where the compiler cannot trace a call (an opaque function), the
  data runtime throws in development when an action starts during a render.
- **Readiness** (`../rules.md`, rule 8): a node with a non-empty `pending(n)`
  (`core.md`) waits for those sources, everywhere:
  - a derived value is "not ready";
  - a **seed** (state whose initializer reads a source) takes its value when the
    source commits, unless the state was written first;
  - an effect first runs when its sources commit;
  - a source whose request reads another source does not start until that one commits;
  - a render site shows its boundary's pending UI;
  - an early return that reads a source waits too.
- A module-scope source (`export const users = $fetch('/api/users', { query: { search } })`)
  is described once and made lazily per runtime (`describeSourceValue`). So is a live,
  generator or page server function's (`export const me = getMe()`), whose facade returns
  `createStreamingSource(…)` or `createPageSource(…)` (`internalSourceCall`, `classify.ts`): until
  2026-11-26 only `$fetch` and `$read` counted here, so on a server such a read made its request
  when the module loaded, outside every request, with a relative URL, and every page's server
  render failed (found in Conduit; vite's `live-ssr-built.test.ts`). Its declaration
  runs again when an input it reads changes, and `followModuleSource` then rebinds the
  request made from it to the new inputs through the registered factory; the module keeps
  the same ref. Before 2026-11-10 the declaration assigned the same ref again and the request
  kept its first inputs. A read inside a callback the call runs later (`Promise.resolve().
  then(() => ({ id }))`) is not an input, as in the reference.
- A handler that reads a source before it has loaded gets a compile-time warning,
  not runtime magic.
- Loading and error UI come from the nearest `Group` boundary (`Boundary` in the
  plan). SSR uses the same plan: it waits, or renders the error UI.
- The error policy's `retry` can be passed directly to a DOM event listener.
  A failed retry returns the source to the error policy without an unhandled
  rejection. A caller that awaits `retry()` still receives the rejection.
- A failure without an error policy leaves the page as it was (2026-12-31): the pending policy, or the content from
  before. It is reported once with `reportError`, and asked for again after 1 s, 2 s and at most 30 s where that can help
  (`canHeal`), or at once when the network is back (`data/src/unshown-failure.ts`; `presentSourceValue` for an ordinary
  site, the `unshown` parameter of `createPreparedRegion` for a `suspend` region). It was thrown before, which emptied a
  suspended page: on a phone away from its server a chat slid in with its "Back", and the failure took both away. A server
  still throws. Cases: `tests/cases/sources.unshown.test.ts`.
- An ordinary `Group` adds no DOM and keeps static content mounted. Each consuming
  site settles independently. `pending` and `error` inherit separately through
  groups and component calls; an empty group passes both through.
- A policy runs when its site evaluates (`createPresentationValue` calls it at once), so
  what an inline policy reads, such as `pending={() => <i>{label}</i>}`, is that site's
  input: writing `label` shows the policy again. The slot used to call it later, outside
  any computation, and the shown policy never changed.
- A `suspend` element's `key` is part of its region's identity: a new key is a new instance,
  prepared off-screen behind the pending policy as a first mount is (`createSuspendedSourceValue`
  takes the key). Before 2026-11-12 the new instance was swapped into the published region, so its
  static part showed at once with only its data pending (case "a suspended element given a new key
  is prepared again behind the pending policy"). A route region keys its content this way, so a new
  param prepares a suspended page again.
- A `suspend` region woken by a write asks whether anything it read changed before it evaluates its
  content again (2026-12-27). A write to a module wakes every reader of what the module derives, so content
  that writes such state woke itself for ever (`server/tests/text-evaluation.test.ts`).
- A `suspend` region prepares its active subtree off-screen and publishes together on initial mount.
  Its refs/effects run only on publication. Inactive branches and unused sources
  do not block publication. Child-owned sources and sources consumed by active
  effects participate; unused component props do not. Nested fallbacks are withheld
  under the outer atomic boundary's policy.
- Committed content stays visible during refresh and replacement by a pending
  source. New assignments win over older completions; failures still reach the
  error policy. A remounted owner has its own initial presentation.
- Only a **replacement** keeps old content: a new request in the same binding
  after one loaded (an input change, a reassignment). A site that starts reading
  a source that never loaded (a branch now chosen) shows the pending policy, not
  what it showed before (`../decisions.md`, 2026-10-19).
- Branches are lazy at any depth: in `'Hi ' + (signedIn ? user.name : 'guest')`
  and `f(a && b)`, only the branch that runs makes the site wait. Statements too:
  `if (useScore) total = user.score` and a `switch` case (with fall-through) wait
  only when they run. Inside a loop nothing is chosen ahead: each iteration can
  choose differently, so the loop waits for everything it reads.
- A source inside an object waits where it is read: `props.user.name` waits for
  `props.user`, the way `user.name` waits for `user`.
- A body statement that passes a value to a call, or calls a method on it
  (`collect(names, users)`, `items.sort()`), may build it. Until that statement
  has run once, the value waits for the statement's sources; after that it waits
  only if the call was seen to change it. A method the compiler knows only reads
  (`items.includes(x)`, `items.reduce(…)` with an inline callback that only
  computes) builds nothing, so its value does not wait for it, in both compiler
  modes and on the reference (`optimize/effects.ts`, `callOnlyReads`;
  `../decisions.md`, 2026-11-05). Another binding's initializer is such a
  statement too (`let total = sum(items) + count` makes `items` wait while `count`
  loads), and the statement's reads count wherever they are declared (2026-10-27,
  found by the source generator against the compiled output).
- Waiting is about what the page shows, not about the value. Rendering,
  derivations and effects wait; a handler reads and writes the real value
  JavaScript has (`let items = [1, 2]` is `[1, 2]`, and `items.pop()` works).
- A snapshot written by a handler before its source loads keeps that write: the
  body statements that build its first value are skipped, since in JavaScript
  they ran before the handler (`../decisions.md`, 2026-10-19).
- A `null` target sends no request and the payload is `null` at once, not pending
  (`docs/05-data.md`: "pauses the request and clears the payload"). No request
  ran, so `$track(source).status` stays `idle` and nothing reports a success
  (`../decisions.md`, 2026-10-27). Payload readers use
  `fetchResourcePayloadSnapshot`, which sees the paused `null` as committed.
- Destructuring a source is valid; the pattern runs when the payload exists
  (`../decisions.md`, 2026-10-19; the docs' `AW-S004` error is gone). The names are
  derived like any other: they follow a new request, a refresh and a mutation of
  the payload. A name written later is a snapshot; its siblings stay derived.
  `const { name } = $fetch(url)` works like `const user = $fetch(url); const { name } = user`.

## Reference implementation

`$when` checks raw inputs before authored code runs. An unavailable computation
returns a `Waiting` value carrying its sources, rather than evaluating against
`undefined` or throwing a suspension signal. `$value` reads the payload in ready
computations. No `try`/`catch`/`finally` is introduced.

A source that took a loaded one's place (an input change) reports `refreshing`
and not `pending` while it loads, as `docs/05-data.md` says and the data runtime
does; before 2026-10-27 the reference reported a fresh load.

A prop can hold a source handle several members deep, so `prepareModuleReads`
unwraps the receiver of each nested member (`$value(props.user).name`). Inside
an optional chain that would cut the chain in two (`$value(node?.tagName)
.toLowerCase()` throws where `node?.tagName.toLowerCase()` yields `undefined`),
so such a chain runs link by link through `$chain`, which keeps the
short-circuit, the evaluation order and each call's `this`. `delete`, `super`
and private-name chains stay as written, without unwrapping (2026-10-27; the
ref case "a derivation of a ref updates after mount" caught it).

Builder readiness is tracked at run time (`Instance.blocked` in
`reference/runtime.ts`). A statement whose guard finds its inputs waiting
records itself with the values it builds and those it may change
(`statement(…, builds, mayBuild)`); another binding's initializer that is still
`Waiting` does the same for the values it may change (`memo(…, mayBuild)`,
observed like `observe`). A value's `pending` is its own callbacks' waiting
plus every blocked entry that targets it; an entry lasts until its statement
runs, as the compiled output's builder steps do. The statement's own guard
chooses the branches that run, so a test it can evaluate never makes anything
wait. A memo whose value is still `Waiting` never ran its initializer and is
retried every render, since an input can become ready without changing value
(generator seed 1762547711). A statement that is blocked now counts as not having run (`ran`), so it is
retried once its inputs are ready; before 2026-10-27 a loop builder blocked on
a later render was never retried and kept its reset value (generator seed
729503972). While a statement's guard or an initializer evaluates, its own earlier
entry is ignored (`evaluateAs`), as the compiled `sourceBindingInput(…, ignore)`
ignores the reading step: otherwise an initializer that reads the value it may
change kept waiting on its own stale record after a mutation let it run
(2026-10-27, generator seed 854541308). This replaced a static `builderInputs` thunk evaluated where the value is
declared, which could not read the value itself (so such a test was never
evaluated ahead) or anything declared after it. The source generator, comparing
compiled output with the reference, found all three (2026-10-27; three cases
under "Found by the generated source programs").

Status inputs retain the actual uses reached through called local helpers,
so a `$track`-only helper can run while its source is pending. A helper that
also reads a payload still waits. Simple local helper parameters carry the
source handle through calls, including forwarding calls; payload reads inside
the helper unwrap it. Handle preservation and payload readiness have separate
sets, because a mixed-use helper needs the handle while also waiting. The same
read traversal supplies binding dependencies and their uses. This analysis is
independent of the compiler and does not add a second reference evaluator.

The inputs of an expression are built branch by branch (`inputsOf` in
`readiness.ts`): `$branch` reads a test's inputs, evaluates the test, then lists
the chosen branch's inputs; `$switch` does the same for a `switch`. A test is only
evaluated ahead when it reads nothing declared or written inside the guarded code
(`ReadsOf.evaluable`). Limit: the test is evaluated twice (once there, once
by the authored expression), so a test with side effects runs twice. `$path`
follows `a.b.c` through plain objects and arrays (data properties only, never a
getter) to find a waiting value inside one. `Source.replacesLoaded` marks a
replacement; `$ctx.mayChange` keeps an unknown call's reads as inputs until it is
seen not to change the value. A slot always holds its real value; `slot.pending`
records that statements building it still wait, and guards and effects read it
through `$ready(slot)`. `CellSlot.writtenLater` marks a write from a handler or
an effect; `$ctx.statement` then skips the statements building that cell. Module derivations and module patterns are
built the same way as a component's (`ModuleMemos`).

A seed keeps a separate "written" flag, so even a user write of `undefined`
prevents a later load from replacing it. Destructuring evaluates the authored
native pattern once per input change and gives each alias its own cell or memo.
Module derivations update before component rendering. Helpers returning a waiting
computation retain its source dependencies.

The reference owns its request state independently of the production data runtime.
Both runs get the same deterministic transport. Current fetch fixtures use JSON;
promise fixtures can resolve or reject. `$track` supports status reads and refresh.
Server function cases import the client module the framework itself generates
from a `define.function` file (`tests/harness/server-functions.ts`, using the
real `analyzeServerFunctionModule` and `generateServerFunctionClient`). A GET
function returns `$fetch(path, { query })`, so it is a source. Any other method
is an action: the reference's `$fetch` starts the request at the call and returns
a promise of the response.

Atomic preparation evaluates component bodies into descriptors and retains their
slots while loading; it creates no DOM and runs no refs or effects. Publication
uses the prepared outputs, connects the whole subtree, installs refs, then runs
effects. Refresh and source replacement keep the committed nodes and content.
Creating or discarding a prepared instance also schedules another reference pass:
its setup/cleanup may change values rendered earlier, while fallback DOM remains
identical. The keyed-draft case caught this reference bug; its assertion was kept.
Failure belongs to the attempted inputs. A failed region keeps its prepared
instances and is prepared again on every render with them: a child whose inputs
did not change reuses its failed source (no new request), so the failure stays; a
child that now reads something else (new props, or a changed value it captures)
makes a new request, a new attempt. An external refresh turns the failed source
pending, which also ends the failure. Retry discards the failed instances, so
child work is created again, and refreshes failed sources owned outside.
(Before review, failures were reused by comparing the region's descriptors and
props, which missed captured values; the case is below.) Recovery cases caught the reference retaining stale errors; their
assertions were also kept.
The runtime keeps the draft the same way (`runtime/src/prepared-region.ts`, `keepsDraft`, 2026-12-04):
a draft that failed on a request stays prepared off-screen, its retained sources (`retainSourceValue`)
keep an unchanged request's failure, and the region waits again once no consumed request has failed.
A crashed draft is still released, and retry releases a kept one. A kept draft not on screen lives
off-screen: one that failed after `check` inserted it, before activation, goes back there
(`withdraw`). While some of its requests still fail, the error shown is one of theirs: when the shown
one recovers, the next failing one's error replaces it (`recover`), as the reference shows its
first failed source on every render. Both from review, 2026-12-04, with unit tests in
`tests/prepared-region-errors.test.ts`. Before, every failure released the
draft, and any change the region read (`suspensionInputs`, displayed values included) started a new
attempt that sent every request again. Cases: "a shown value that changes leaves the failed request
alone until retry", "a prop that reaches no request ..." (`tests/cases/sources.test.ts`); unit:
`tests/prepared-region-errors.test.ts`.

A request the transport could not make fails with `Network request failed` (kind `network`), the
platform's error as its `cause`, as in the reference: `networkError` and `rejectedTransport` in
`data/src/errors.ts`, at each transport call (`resource.ts`, `streaming.ts`, `live-multiplex.ts`)
and where a live read shows a dropped connection. `canHeal` counts it as healable, as the raw
`TypeError` was. A loader's or a promise's own error keeps its message. Case: "a fetch the network
could not carry fails with the same message everywhere".

Component instances claim their sources. Abandoning a draft releases its owners,
aborts unshared fetch work and ignores late completions. A remaining GET consumer
keeps its shared source alive. A failed draft is released without mounting;
retry refreshes failed external sources and recreates child-owned work. Explicit
request cancellation through `$track` is still separate, unfinished work.

## Inputs and outputs

- In: `Resolved`, linked module summaries (`linking.md`).
- Out: `Source` nodes and their `pending` sets; `Boundary` regions in the plan.

## Delivery

The public `$fetch` carries what any call might need: body encoding, a promise for an
action, and restoring server data. `features/sources/delivery.ts` gives a module the
smaller function when every use of its `$fetch` import is a direct call that loads with
no body. The check is per module: one call needing more keeps the public function for
that module.

| Build | Import becomes | Leaves out |
| --- | --- | --- |
| `dataDelivery: 'universal'` (default) | `createBodylessSource` | Body encoding |
| `dataDelivery: 'client'` | `createClientSource` | Body encoding and restoring server data, about 9 kB |

Only a proven GET counts. The old compiler also accepts `HEAD`, but the public `$fetch`
returns a promise for anything that is not a GET, so that would change what the call
returns. Options the compiler cannot read, spread arguments, passing `$fetch` along,
copying it and re-exporting it all keep the public function.

Vite already passes `dataDelivery` (`packages/vite/src/graph/collector.ts`): `client`
unless the app has a server entry. Phase 10 must force `universal` for a server build,
as the old compiler does for `routedEnvironment: 'server'`.

`DATA_DELIVERY=client` runs the cases and generators as a client-only build. Whether a
call qualifies is tested in `features/sources/delivery.test.ts`.

### Refreshing a promise

`$read(promise)` gets a replay thunk, which `refresh()` runs to make the promise again. When a
`const` in the same function names the promise and nothing writes it (`const promise = loadUser();
const user = $read(promise)`), the thunk runs its initializer (`boundPromiseInitializer`,
`flow-dom.ts`), as the reference does (`boundPromise`, `tests/reference/transform.ts`). It ran the
argument, the first promise again, so a refresh requested nothing (found by `examples/stress-lab`,
"d read: separately bound promise, then refresh", 2026-11-18). A promise from another function, such
as a module's, still refreshes as itself. The case is `a $read of a promise made by a call in the
component refreshes by calling it again`.

### A resource the author holds

`createDataRuntime().$fetch(url)` hands back the resource itself, whose `.status`, `.pending` and
`.data` the author reads directly (`examples/data-reactivity`). An ambient `$fetch` returns the same
kind of object, which compiled code reads through, so `.status` there is a field of the data. A value
can reach any site by any route, so the runtime cannot tell the two apart by looking, and the compiler
read `users.status` of an explicit resource as a field of its data: blank while loading, then
`undefined`. Found by replaying the old tests' programs (`testing.md`). Now each `x.$fetch(…)` call on
an object is wrapped in `markExplicitResource` (`markExplicitFetches`, `features/sources/delivery.ts`),
and `isResolvedSource` in `packages/data` leaves a marked resource alone. The case is `a resource from
a runtime the author holds shows its own status`.

Left alone, it was also never followed: a page read `user.data?.name` once and kept the blank when the
data came (found by the bundle audit's browser check, `bench/package-size`, `request-opaque`). Now
`readSourceValue` tracks a marked resource's status (`trackExplicitResourceRead`, `transparent.ts`),
which every transition moves, so a site reading through it is evaluated again; the subscription is on
the resource itself, since `observeResolvedValue` follows sources only. The case is `a resource from a
runtime the author holds shows its data when it arrives`.

### A value handed on whole

Some positions move a value on as JavaScript does instead of reading it (`handsOn`,
`features/sources/classify.ts`): `board = result`, as `const board = result` already did; `return
result` from a `$forms` action, whose request `$forms` tracks for `form.pending`; and
`optimistic({ source: [notes, summary] })`, whose requests it protects. Before, each read the
request's payload: the action returned a waiting marker, so `form.pending` never turned on and `board`
kept its old value; `optimistic` got the notes array and threw.

Such a read is neither a payload read nor a status read. Its input is `sourceHandedInput`
(`packages/data`, `source-readiness.ts`): a request passes through as it is, loading or failed, while a
waiting marker, a value computed from a request that isn't ready, still waits. So `seen = title`
inside an effect, with `title` computed from a loading user, waits for `title` as before. The reference
has the same rule written independently (`passesOn` and `$passed`, `tests/reference`), and its own
small `$forms`. The case is `a $forms action that returns its request through a local name is pending
until it settles`; the browser cases are vite's `server-pages`, `live-streaming` and
`live-notes-effects`.

**The runtime's own functions** (`takesRequestsWhole`, 2026-11-26). An argument to a function of
`@auwla/data/internal` (`trackResolvedValue`, `disposeFetchResource`,
`subscribeFetchResource`, `isFetchResource`, …), or to a function one of them returned (the release
`protectLiveSources` gives), is handed on whole: those functions take a request, never its payload.
`optimistic` (`@auwla/utils`) is a native package, compiled with the app, and calls them with
the request it has just started. Each read the request while it loaded and threw "read before it
committed", so a vote in a built app failed (found in `examples/fullstack`). The dev-server tests
missed it: they alias the package to its source outside the compiler, which runs it uncompiled.
Two of its uses were ordinary code and still read the value, so `optimistic.ts` changed with it:
the "same operation twice" check keys a `WeakMap` by the request's tracker (one per request) rather
than the request, and `release(existing ? source : result)` became two plain calls. A user's code
does not import `internal`; the reference has no such rule and no case exercises one. Checked by
`reach.test.ts` ("hands a request whole to the runtime's own functions") and vite's
`optimistic-built.test.ts`, a production build clicked in a browser.

### Names and paths (2026-12-30)

    function Card(props) { return <b>{props.count + 1}</b>; }
    … <Card count={count} />        // `count` is a request

A component gets the request itself as an attribute, so `props.count` can be one as much as the name `count` can. The rule is
that **a path is read as a name is read**. Where the code uses what is at the path, it is written `readSourceValue(props.count)`,
and the guard around it lists the path. Before, only a longer path was read through (`props.user.name`), and `props.count` alone
gave the request: `[object Object]`, or a condition that was always true.

A path stays as it is where its value only moves on, since whoever gets it reads it (`movesOn`, `classify.ts`): it gets a name
(`const user = props.user`), it is returned, a component or `$track` is given it, a member is read of it. A condition moves on
what it picks. So `const user = props.user; $track(user).pending` works before the data is there, as it does for a declared
request (`pathUse`).

Only a path at which a request itself can stand is written so (`SourceReach.requestPaths`). Where only a marker can be there, the
guard has waited for it already. And a path that could hold one only because unknown code may give anything is left alone, since
that is every path of an app.

Cases: `tests/cases/sources.paths.test.ts`, 54 ways to read or hand on a path. 48 failed before.

### What is shown by itself (2026-12-30)

    {open ? <Form /> : user.name}
    return user.name;

Data that waits is shown by its boundary (`presentSourceValue`): the pending policy, then the data or the error policy. Only
what stood in `{…}` as a whole had that, and a guard. But a conditional with markup in it evaluates its test and each of its arms
by itself, and a component can return data without markup around it. The page crashed there while the request loaded ("read before it
committed"), or showed `[object Object]`.

So `flow-plan.ts` gives a guard and a boundary to everything the page shows by itself (`show`, `choose`):

- a JSX child;
- what a component returns, in each of its returns;
- in a condition that holds markup, each value that an arm gives. Its tests get a guard alone.

The guard around a whole condition covers its parts, so inside that one theirs are left out (`unwrapNestedBranchTests`, `flow-dom.ts`).

Cases: `tests/cases/sources.chosen.test.ts`. 27 of its 28 failed before.

### A request made where it is used (2026-12-30)

    <p>{$fetch('/me').name}</p>
    const load = (id) => $fetch('/users/' + id);   …   {load(3).name}

A declaration keeps its request by its place in the code, and moves it to another address when its inputs change
(`retainSourceValue`). A request in the markup has no such place. The render that makes it runs again after the answer, and
then asks again. With the answer in the cache that was invisible, but a request that had failed was made anew by the render that
should have shown the failure, without end, and a `$read(promise)` froze the page.

So whoever asks, the component or the module, keeps what it asked for (`askSource`, `asking.ts`). It gets the same request when it asks
for the same thing again, a failed one too. A new try comes from `retry`, a handler, an effect or a new component. The request
ends with its component, a live or streamed one as well.

`cache: false` says to ask each time, and `$read(load())` makes another promise each time. Both ask again whenever the render runs.
Give such a request a name: a declaration asks once.

A function called for a declaration (`const user = load(3)`) makes the declaration's own request, which nobody else may hold, or
moving it would move theirs. Until the declaration has its request, making it can stop at another one it needs
(`$fetch('/user/' + me().id)`). What it asked for on the way is kept for the next try (`declaredValue`, `source-scope.ts`).

Cases: `asked.dom.test.ts`, which counts the requests, and `tests/cases/sources.asked.test.ts`.

### A module's request that needs another one (2026-12-30)

    export const me = $fetch('/me');
    export const team = $fetch('/teams/' + me.teamId);

`team` can only be made once `me` has its data. Its description (`describeSourceValue`) now says what it waits for, so a reader of
`team` waits for `me`, and fails with it. It crashed before. When `me` changes, the next reader of `team` has it made again from
the new data, and it moves there as a component's declaration does (`followInputs`, `transparent-module.ts`).

## Where to add things

- A new kind of source: one recognizer in `classify.ts`. Readiness follows from
  the graph and needs no new code.
- A new way to get at a part of a value: `places.ts` when it is a pattern, `#holdsAt` and `#partOfNameHolds` in `reach.ts` when
  it is an expression, with a case in `tests/cases/sources.parts.test.ts`.
- A new place where the page shows a value: `show` or `choose` in `flow-plan.ts`.

## Where readiness is emitted

Every readiness helper is the identity for a value that is neither a source
handle nor a pending marker (`WaitingSourceInputs`): `readSourceValue` returns
it, `whenSourceInputs` ignores it as an input, `presentSourceValue` returns it.
A readiness guard around a member ref is a read rewrite. The ref's implicit
write still uses the authored receiver and key, including source reads inside
them (`handlers.md`, `reach.test.ts`).

Builder steps and binding readiness cells live in their function invocation or
the module. A nested block can own reactive bindings while its builder still
uses the function's readiness storage. `reach.test.ts` covers a helper with
readiness-guarded code on both sides of a reactive block.

Until 2026-10-28 any module of a graph importing `@auwla/data` wrapped
every read, guard and JSX child, so FlowOS emitted 439 `readSourceValue` and 243
`whenSourceInputs` calls. `features/sources/reach.ts` proves which values can
hold one, and readiness is emitted only for those. FlowOS keeps 82 and 52.

`entries` (`options.ts`) says which modules code outside the graph can use. An export of
any other module is called only from the graph, so the proof follows what those calls pass,
through each file's import binding and any re-exports. A component in another file drops
its readiness: `request-component-structures` from 50 readiness calls to 14. What it cannot
follow by name stays assumed open: a namespace or dynamic import of the module, a captured
or anonymous default export, and anything an entry forwards. Without `entries`, every
export is open, and the harness runs that form with `ENTRIES=all`. A build tool must list
every module it loads directly, or a call the graph cannot see would lose its readiness.

A module where readiness can never matter skips source flow altogether, in a graph where
other modules use it (`freeOfSources`). It does not import the data package, nothing in it
can hold a source or wait, and every component it shows is the same. A `Group` policy
passes down through the components between it and a source, so a module showing one that
needs readiness, or one the proof cannot name, keeps it. A source created by a callback run
in such a module belongs to the nearest frame above that owns sources. Once the unknown-code
flag is set, a module is still free when it evaluates nothing unknown code could have made: no
call, member read, global, `this`, `await`, `yield` or `import()`, in its functions too
(`evaluatesNothingUnknown`). Markup with literal text, and components, is all it shows. Before
2026-11-20 the flag alone ruled it out, and any real app sets the flag by putting a source in
an object or array literal somewhere, so Triaxis's static footer, hero and approach sections
carried readiness and the data package's internals.

The proof is one fixpoint over the whole graph with facts that only grow:
bindings that may hold one, functions that may return one, functions whose run
may wait, and two flags for unknown code. A binding may hold one when:

- its initializer or an assigned value is a data call other than `$track`, a
  call of a graph function that may return one, or an alias of a binding that
  holds one;
- its initializer is a guarded root that reads such a binding or runs a function
  that waits (the guard returns the marker);
- a statement that builds it may wait (`BodyBuilder.waits`): it has a readiness cell;
- it is a parameter, and some known call or JSX attribute passes such a value. An argument that is a
  name or a path is read first, so the function gets the data, unless it takes the request itself (`#given`);
- it is a part of a value that holds one there ("Parts of values" below);
- it is an exported function's parameter, an import from outside the graph, or
  a captured default (assumed);
- it comes from unknown code (a host call result, a callback parameter, a payload
  property, a global, `this`) and the unknown-code flag is set.

The unknown-code flag is set by a dynamic import, an import from outside the
graph other than `@auwla/*`, or a raw handle or marker reaching unknown
code. A route's lazy page loader (`routes/split.ts`,
`moduleLoader: () => import("./Page.tsx").then((m) => [m["Page"]])` in the table handed to
`installRouteTable` of `@auwla/router/internal`) does not set it, and nothing in it holds a source
or waits: the namespace is read only for the component the router registers (`tableLoader`,
`#tableLoaders`). Before 2026-12-03, where the flag was set, every route's loader carried
readiness. An app's own manifest is not the compiler's table: `createRouteManifest([{ …,
moduleLoader }])` runs as written and sets the flag (review 2026-12-03). Before, every browser build with a lazy route set the flag, and
readiness wrapped host calls such as a form handler's `event.preventDefault()` in the
directory example; `reach.test.ts` checks the loader leaves it unset and an authored
`import()` still sets it. Nor does a stylesheet (`import './App.auwla.css'`, in every `.auwla`
file with a `<style>`): it runs no code, and a CSS module's exports are class names. Until
2026-11-20 it did, so every app with a stylesheet had the flag set. An identifier read in an ordinary position is unwrapped to its payload, so
passing it hands unknown code the payload. Raw values escape through: a
non-identifier argument of an unknown call, an array or object element, a member
assignment, `throw`, `yield`, a tagged template, an unknown component's
attributes, a props object passed on, an exported binding that holds one, or the
return of a function unknown code calls.

A function's run may wait when it reads such a binding or runs another that may
wait. A second flag records whether unknown code can run such a function. Host
calls, getters, coercion and iteration then may wait too. Native listeners,
`ref` callbacks and `$effect`/`$cleanup` callbacks run from the runtime outside
readiness computations, also when passed through a component's prop. They do
not set this flag. (Assumption: authored code does not dispatch a DOM event
synchronously inside a render expression.) Nor does `mount('root', App)`, which starts a
root of its own with nothing from its caller. Every app calls it, so if it set the flag,
every app whose root waits would guard all its host calls. Nor does a `$forms` action
(`$forms(action)`, `$forms({ action })`), which runs on submit as a handler does; what it returns
reaches the page through the form, already a source. Nor does a component's closing tag
(`</Panel>`), which names the component its opening tag invokes. Until 2026-11-20 both set the
flag, found in Triaxis: a form action awaiting a server function, and `<AuthForm>…</AuthForm>`
with a prop read from a form, each made every host call in the app a possible wait.

**The server's program compiles a component as the browser's does** (2026-11-22). A server build
also holds the server entry and its generated modules, and the proof read them as any other code,
so it set both flags there and not in the browser: a component without data compiled with
readiness on the server, its server HTML did not fit the browser's template, and hydration mounted
the page again (`lazy-route-browser`, with its lazy `Detail`). Three causes, each fixed in
`reach.ts`:

- `app.ssr(App)` handed `App` to unknown code. A method call on what a framework call returned
  (`const app = serve(…)`, also chained) now counts as `mount` does (`frameworkValueCall`), by
  the import's specifier, since a server build compiles the entry's `@auwla/server` as a
  generated wrapper of `serve()`.
- Backend code (`serverOnly` modules no other module imports: the entry, the generated `serve()`
  wrapper and route registry, `backendModules`) runs outside every render. Its imports from
  outside the graph (the tool's delivery module, a backend's `hono`), what it hands to unknown
  code (`export default app`) and its functions the server runs (route handlers) set neither flag.
  A server-only module a component imports still counts.
- A server function's facade returns `createPageSource(…)` or `createStreamingSource(…)` from
  `@auwla/data/internal` (`server/generate.ts`). These are sources now
  (`internalSourceCall`); they had counted as unknown code, a source only where a flag was set,
  which the first two fixes cleared on the server: a server page showed `[object Object]`
  (`pages.app.test.ts`).

Cases: `reach.test.ts` ("a server app's ssr(App)", "the source a server function's facade
returns") and `application.test.ts` (a component without data compiles alike on both sides, also
under a `hono` backend).

A read wrapped in `readSourceValue(…)` ends its chain there. In `forms.result?.photos.map(…)`,
wrapping `forms.result?.photos` meant `.map` ran on undefined when there was no `result`. A chain
with an optional link under a wrapped read now tests the link's object first, in a module
variable, and runs the rest only past the test (`keepShortCircuits`, `core/emit/chains.ts`;
`core.md`, "Optional chains"):

    (_chainHead = readSourceValue(forms).result) == null ? void 0
      : readSourceValue(_chainHead.photos).map(…)

Several such links get one test each, innermost first. A method call keeps its receiver
(`_chainHead.bind(_chainReceiver)(…)`), whose own optional links are each tested, since it is read
outside its chain. Found by replaying the old tests' programs (`testing.md`).

Removing an input never changes waiting, because a value that cannot wait
contributes nothing. A guard is removed only when it can neither return a marker
nor collect waiting from what it runs. Retained declarations
(`retainSourceValue`) keep every input: that list is the request's identity.
`eval` or `with` anywhere in the graph keeps everything.

### Parts of values (2026-12-30)

    function Card({ at, ...others }) { return <Inner {...others} />; }
    const held = { one: a, two: b };   const { one, ...left } = held;

An object, a list, the props or the arguments of a function can hold a request in one of their parts. That is no fact of the proof
but a question to it: can a request stand at `left.two` (`#holdsAt`, `#nameHoldsAt`)? The question goes from the code that reads
the part back to the value it was put in, wherever that is: through names, patterns, rests, copies (`{ ...props }`), array methods,
what functions return, and the attributes of each `<Card …>` in the graph. `places.ts` says which part of the whole each name
is, and `origins.ts` where a name got its value. Before, the proof followed only a path through the props or a literal, and
everything else was blank, `[object Object]` or a crash.

Four rules keep the questions right and cheap:

- **They ask for one of two things** (`Wanted`). A guard has to know of a request or a marker (`either`). Whether to write
  `readSourceValue` depends on the request alone, as no guard keeps a request to itself.
- **A name in a literal counts for its data.** In `style={{ color }}` or `keep({ user })` the name is read, so what is held there is
  what its data can hold, and not the request (`inside`, `places.ts`). Before that rule, one waiting attribute in a literal made
  every value of the app that comes from unknown code a possible request.
- **An answer stays.** "Yes" stays for good, since facts only grow. "No" stays until there is a new fact (`Visited`). A
  component that shows itself (`<Tree node={props.node.next} />`) asks for a longer path each time, and after eight long ones
  the question is for all that is in the value.
- **Only modules that a render can get a value from take part** (`modulesOfRenders`). An app's server code is most of its graph.
- **A route's page is given what its elements say** (`givenOutside`, `core/resolve`). In a browser build the router loads the page
  with the `import()` that the compiler writes in its route table. An `import()` opens a module to code outside the graph, so anything could
  be in the page's props: `me.name` in a literal could hold a request, and with it every value from unknown code in the app. Kasa's
  browser build had both flags set for that alone, while its server build had none. Without them its native bundle is 107 kB
  smaller, and a row of a chat makes 5,984 calls instead of 7,468 while it scrolls in.

For Kasa the whole proof takes 240 to 280 ms, about as long as before.

Cases: `tests/cases/sources.parts.test.ts`, and `given.dom.test.ts` for a condition that asks a function in the props.
`incremental.test.ts` has an edit in one file that changes what a component in another gets.

### An app with server functions (2026-12-26)

In `bench/meta-frameworks`, one server function in an app gave every component readiness, and a page of
50 rows took 1.9 ms on the server instead of 0.5. Four causes, each with a test in `reach.test.ts`
("in an app with server functions") or `plan.test.ts`:

- **A write counted as a source.** The generated facade of a `post` function calls `$fetch`, which then
  gives a promise and never a source (`sendsAction`, `classify.ts`). It was handed to unknown code, which
  set the flag. A target that may be `null` still counts: that request can be paused.
- **A primitive counted as built by what it is passed to.** In
  `rows.filter((row) => row.title.includes(filter))`, the call made the statement a builder of
  `let filter = ''`, so `filter` waited while the rows did. Nothing can edit a primitive, so only another
  value given to the binding counts (`startsPrimitive`, `derived/computations.ts`).
- **Everything beside a loaded value was compiled to wait.** `SourceFlowPlan` now says which children and
  elements may (`shownWaits`, `elementWaits`), and the others are compiled as in any component: a
  plain text site (`TextSite.ready`), a fused text, a compiled condition.
- **A loaded list was made as a value for each row.** Inside the guard that waits for it, the server
  prints it from its values, as it does a list that never waits (`printGuardedList`, `printed-fill.ts`).

**An element whose attributes wait** is stored markup with one guard for all of them
(`SourceFlowPlan.markup`), when they are all named. A spread, a listener that waits and a form keep
their component. So does whatever is planned as a call all the same (`isComponentCall`): `children` as an
attribute, or one attribute written twice (`class` with `className`). It is never stored markup, so taking
its attributes' guards left none, and reading the value threw (a review of #28, `relative-fetch.test.ts`). An element that waits inside markup that doesn't is a value of its own there too
(`isSourceAttributeSite`, `core/plan/template.ts`). Before, its attribute's guard gave the waiting value
to the attribute: `<Group pending={Spinner}><g><circle r={shape.r} /></g></Group>` showed
`r="[object Object]"` until the shape came, and no spinner. `packages/vite/tests/loaded-page-built.test.ts`
has a browser take over such a page, in each way it can be sent.

### Callbacks of array methods (2026-12-27)

    const rows = list.rows.map((row) => row.id === edit.id ? { ...row, name: edit.name } : row);
    … rows.map((row) => <li key={row.id}>{row.name}<b>{row.score}</b></li>)

`map`'s callback waits for `edit`, so it returns a marker while `edit` loads. The proof counted it as a
function unknown code calls, whose result reached unknown code: both flags were set, and every value of
every row, in every component of the app, had a guard of its own. On a page of 100 such rows they were half
the time of the render.

A callback that waits also **blocks the guard around it** (`recordSourceWaiting`), which then gives its own
marker, so nobody sees the array `map` made. A native array method called by name (`method-facts.ts`) is
therefore followed like a function of the graph (`arrayCallback`, `reach.ts`):

- it waits where its callback does, at that call and nowhere else;
- what its callback returns sets the flag only when it is a source itself (`ids.map((id) => $fetch(…))`),
  or when the array does not go straight to a guarded place (`guardedRoot`): a declaration, a JSX child or
  attribute, a return, through other array methods. As an argument or an entry it could be kept;
- in `rows.map(…).filter((row) => …)`, `filter`'s `row` can be the marker, so it keeps its guard;
- `reduce` hands its callback what it returned before, and stays unknown code.

An object's entry that is a name (`{ user, at: 1 }`) no longer sets the flag either: the object waits as a
whole and then holds what `user` gave, not the request.

**Two lists joined hold what their data holds** (`#listHoldsAt`, 2026-12-31). A name that is spread is read there, so its
rows are data, even where the name itself may wait. A chat shows what the server sent and what was written since:

    const rows = rowsOf([...thread.messages, ...written]);

`rowsOf` could edit `written`, which therefore waits while `thread` does. That made each row of the joined list a possible
marker, and every expression in `rowsOf` got a guard: 45 on that page instead of 5. For 2,000 messages they were most of
the 1.2 seconds that a phone took before it made the first row.

**The row's own guard needs no evaluation of its own** when nothing in it waits by itself: the one around
`map` hears it (`SourceFlowPlan.rows`, `whenRowInputs`).

**A branch asks only for what is not settled before it is chosen** (`fold-inputs.ts`): `row.id === edit.id ?
edit.name : row.name` waits for `edit` once, and `ready ? list.a : list.b` for `list`, with no choice made
ahead. Where the test waits, what both arms read still waits after it, so that a failure only they can meet
is not shown sooner.

There is a difference between what the guard lists and what is ready. In `{(a.ok ? b.name : c.name) + a.name}` the guard lists `a`
beside the condition, but it looks at its list only once it has read all of it, and by then it has run the condition's test. So the test
has to ask for `a` itself. It was left out as "asked for already" until 2026-12-30, and the page crashed while `a` loaded. A `switch` case that is
fallen through to doesn't have its test run, so it no longer waits for what that test reads.
Tests: `fold-inputs.test.ts`, `tests/cases/sources.conditions.test.ts`.

`reach-random.dom.test.ts` compiles generated programs beside a module with `eval`, which keeps every guard,
and compares the page before and after each answer, in any order, after a failure and after a click. 1,900
programs showed the same; it also found that `{ user, at: 1 }` lost `at` once `user` loaded (`hasFields`,
`runtime/src/mutation.ts`), which was so before.

### What a package can bring (2026-12-27)

Importing any package set both flags, so in an app that uses `clsx` or `date-fns` every value could be a
source. A package can only bring one in when it, or a package it depends on, uses `@auwla/data`. The project
answers that from the installed manifests, all the way down (`makesNoSources`, `project/packages/native.ts`).
A package of the workspace, one that is not found and a virtual module still count: their code need not name
what it uses. So does handing `$fetch` itself to other code (`useQuery(key, $fetch)`). What the app hands such
a package is followed as before.

**An edit that changes these facts compiles every file they reach.** The incremental cache compared what each
module exports, so a request put in an array in one file left the others without the readiness a cold build
gives them, until the dev server was started again (`factsOf`, `project/incremental.ts`).

### Reads the compiler cannot name

Some reads reach a source by a path no input names: a computed key (`queries[tab].name`), a class
field (`store.user.name`), a `Map` (`map.get('user').name`), a call (`sources[0]().name`, where the
helper returns a waiting marker). The guard's inputs cannot list that source, so the read reaches
the transparent handle and throws `UnresolvedDataReadError` (or the source's failure, or
`readSourceValue` meets the marker). The guard catches it (`onUnresolvedRead`,
`packages/data/src/source-readiness.ts`), the one runtime `catch` (`../decisions.md`,
2026-11-11): such an error carries its sources, the computation waits for them as for a named input,
and what the code left open is restored as after an authored `try` (`tryBuildScope`). Any other
error is rethrown. Before, these crashed while the source loaded. The reference's `$when` catches
its own not-ready error the same way, and reads through a call's result with `$value`. Cases:
`tests/cases/sources.unnamed.test.ts`; the rethrow, which the harness cannot expect, in
`features/sources/unnamed.dom.test.ts`.

**A statement that builds a value waits the same way.** `if (peer !== null) status = lastSeenText(peer.seen);`
is handed to `runSourceBuilder` as a function, which runs it in the same guard (`whenSourceInputs`). When the helper reads
something still on its way, the values the statement builds wait for that too, and it runs again from their
declarations, so a loop that had pushed some rows does not push them twice. A statement that declares a `var` is
the exception: a function would keep the `var` to itself, so it waits for the sources it names only.

**The test of a condition has a catch of its own.** A guard runs it before the code it guards, to know which arm to wait for, and so
outside that code's catch. In `{user().ok ? a.name : b.name}` it threw while the user loaded. Now the condition waits for what its test met
(`sourceBranchInputs`, `sourceSwitchInputs`, 2026-12-30).

**What the compiler unwraps, it also counts as a read that may wait.** `at + settings.get('zone').name` reads
through a value that may be a request (`memberObjects`), so the function around it may wait, and so does its caller
(`#readsHeld`, `reach.ts`). The two must ask the same question: a read that is unwrapped but not guarded throws.

### What a guard that waits for nothing costs (2026-12-30)

Nearly every guard waits for nothing, and a row of a chat went through a hundred of them. On the native target the page
runs in an interpreter, where a call costs about as much as thirty plain steps. A guard of two values made 23 calls and now
makes 11: its two closures, one question for each value it is given and reads, and three of ours. So on this path
(`whenSourceInputs`, `readSourceValue`, `tryBuildScope`):

- a question is a field or a set read in place (`knownSourceObjects`, `sourceOrigins`, `known.runtime`), and no function;
- what a throw goes back to is read into variables, not captured in closures: which computation runs, how many compiled
  calls are open, and how many observations have been opened (`MutationStore.opened`), as those that the throw left open
  have a number from there on;
- a statement (`runSourceBuilder`) goes through the same function, and needs no build frame of its own.

Making a guard cheap is second best. The best is none, where nothing in it can wait ("Where readiness is emitted").

### A comparison with an answer (2026-12-30)

`payloadReads` lists every read that means a request's answer. An optimization that looks at the binding itself, and not
at the read, must leave those out: the keyed and the routed comparisons did not, so `watch === null` compared the request
(`optimize.md`, "Keyed comparisons"; `tests/cases/sources.compared.test.ts`).

## Cases to test

`tests/cases/sources.test.ts`: 88 cases, all passing on the reference. Ten component
execution cases cover delayed derivations, request arguments/replacement, null
targets, early undefined takeover, chained requests, owner disposal, shared GETs,
late promise completion, unlisted payload methods and source-backed native maps.
Four status
regressions pin helper captures before commit, failure of an unused payload,
forwarded status parameters and mixed status/payload parameters. They exposed
and fixed reference guards treating status-only captures/arguments as payload
reads, and argument lowering losing the handle needed by `$track`. Their
original expectations were retained. The original
27 give 18 passes and 9 failures on the old compiler; the null-target case fails
it (written on review, it caught the reference treating `null` as a new load);
four destructuring cases give 2 passes and 2 failures (the direct
`= $fetch(url)` case caught the reference destructuring the source object instead
of its payload); five cases of sources inside ordinary JavaScript (body loops,
unknown calls, nested lazy branches, whole sources passed to children, module
patterns) give 1 pass and 4 failures, and caught four reference gaps; five lazy
statement cases (`if`, `switch`, fall-through, a lazy early return, a branch in a
loop) all fail on the old compiler; three server function cases (a GET source
following its arguments, a POST action awaited in a handler, a POST in
`$effect`) give 2 passes and 1 failure; two cases found by the generated source programs (below) both fail on
the old compiler; two more `suspend` lifecycle cases (a captured value changing
in a failed child, a removed region sharing a GET) give 1 pass and 1 failure;
the 14 atomic cases give
8 passes and 6 failures; eleven further atomic lifecycle cases give 6 passes and
5 failures. These failures must pass on the compiler. Two spread cases (2026-11-16, from the
acceptance run) read a source inside `{...{ value: user.name }}`, on an element and on a component:
the element waits, then shows the payload. They caught the reference leaving that read unguarded
(`$spread`, `tests/reference/runtime.ts`), and both fail on the old compiler.

Verified on the reference:

- `$read`, `$fetch`, aliased imports, null and undefined payloads;
- derivations through helpers, source destructuring with nested patterns/defaults/
  rest, delayed seeds and writes before a seed is ready;
- effects through derivations, early-return conditions and chained requests;
- module sources/derivations, imported helpers and GET client facades;
- independent sites, inherited policies, errors, retry and refresh status;
- committed content during replacement, latest-assignment wins and remounting;
- matching GET consumers, unused module fetch declarations and lazy top-level
  conditional expressions/derivations.
- Atomic Group/component/element activation, child-owned requests, withheld static
  siblings and nested fallbacks, connected refs before effects, effect-only source
  consumers, abandonment/remount and stale completions, shared GET ownership,
  failures/retry, and committed DOM identity during refresh/replacement.
- Source-dependent branches revealing new descendants, keyed draft setup/cleanup
  and stale completions, nested error policies, module ownership across abandonment,
  shared failures with separate policies, removal of a pending branch, and remount
  after failure. Recovery also covers failed external input replacement, removal
  of failed branches, changed child props and external refresh of the same source;
  unrelated renders do not retry. All eleven lifecycle cases have both versions.

**Old compiler failures.** These are the first observed failures in each case;
an early failure can prevent comparison of its later steps. All cases are in
`tests/cases/sources.test.ts`. Rows group cases only where the observed bug matches.

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `a null target pauses the request and clears the payload` | Setting the target to `null` shows `none` with no new request | Shows `loading` |
| `destructuring a fetch call directly follows a changed request input` | `loading`, then `Ada`, then `Grace` after the id changes | Empty text at mount: it destructures before the payload exists |
| `a written destructured name is a snapshot while its sibling stays derived` | `name` keeps `manual` while `role` follows a refresh to `owner` | Throws `UnresolvedDataReadError` (`user` read before it committed) |
| `a write before a source seed is ready wins over the seed` | An early write shows and keeps `manual` | Keeps showing `loading` |
| `an effect waits through a derived source value` | `ADA 1` after resolution | `not run 0`; the effect never runs |
| `a chained request does not start with an unresolved argument` | Wait, request comments, then render its array | Throws `list 'App/when0/comments' requires an array; received object` |
| `a module source and an imported helper preserve readiness` | Wait, then show `ADA` | Rejects the derivation: helper `userName` supposedly writes reactive state |
| `status reads stay available and refresh keeps committed content` | Status shows `pending` immediately | Shows `loading` |
| `an unused source and an inactive branch do not block an active site` | Inactive branch shows `off` | Shows `loading` |
| `a conditional derivation waits only for its chosen branch` | Inactive derivation shows `off` | Shows `loading` |
| `a body loop over a source waits, then follows mutation and refresh` | `loading`, then `3`, `8` after a push, `10` after a refresh | Throws `UnresolvedDataReadError` (`cart` read before it committed) |
| `an unknown helper filling an array from a source waits and replays` | `loading`, then `Ada`, then `Ada,Lin` | Throws `UnresolvedDataReadError` (`users`) |
| `a lazy branch inside a larger expression waits only when chosen` | `Hi guest` and `false` at mount | Both sites show `loading` |
| `a source destructured at module scope waits and is imported` | `loading:loading`, then `Ada:admin` | Rejects with `AW-S004` |
| `a body if waits only when its branch reading a source runs`; `a body switch waits only for the case that runs`; `a switch case falling through reads the next case too` | The value waits only once the branch reading the source is chosen | Never waits: shows `0`/`here`/`two` and logs `UnresolvedDataReadError` |
| `an early return with a lazy condition waits only when it reads the source` | `no` while signed out | Shows `loading`: waits for `user` though `!signedIn` already decides |
| `a loop decides per iteration, so a branch inside it is not chosen ahead` | `loading` until prices arrive | Shows `0` before the prices load |
| `a POST server function is an action: it runs when called, then a refresh shows its result` | `saved` shows `no`, then `Lin` after the action resolves | `saved` renders empty from mount |
| `suspend lifecycle: a failed child retries when a value it captures changes, without new props` | Changing module `userId` requests `/user/2`, shows `loading`, then `Ada` | Keeps showing `offline` |
| `a handler uses the real value while a statement that may change it waits`; `a snapshot written before its source loads keeps the write` | Wait, then `1`/`clicked` | Throws `UnresolvedDataReadError` (`settings` read before it committed) |

**Generated programs** (`tests/generator/sources.test.ts`). Each random program
is printed twice: with `const s0 = $fetch('/s0')` answered at random points
between the clicks, and with `const s0 = { value, items }` inline. Once all
responses arrive, both must show the same page; an exception in a handler fails
the run. Its first runs found the two reference bugs in the cases above (a waiting
value replaced the real one, so a handler threw; a late statement overwrote a
handler's write). 200 programs now pass.
| `a module derivation waits and follows later source refreshes` | Defer `user.name.toUpperCase()` until ready | Throws `undefined is not an object` during module evaluation |
| `a destructured seed written before loading keeps its override` | Delay the seed; preserve its early override | Throws `UnresolvedDataReadError` |
| `suspend ignores unused sources and inactive branches` | Publish `off` immediately | Keeps the entire region on `loading` |
| `suspend waits for a source consumed only by an active effect` | Withhold `child` until that source resolves | Publishes `child` while its effect is still waiting |
| `suspend retries every failed external dependency as one boundary` | Retry both failures and show `loading` | Remains on `right failed`; also reports rejected errors |
| `suspend delays refs and effects until the whole subtree is connected`; `suspend abandons child work and ignores late completions after remount`; `suspend rolls back failed child owners and creates fresh work on retry` | Run each published effect once | Module-counter increments subscribe the effect to itself and reach the render-cycle guard (three failing cases) |
| `suspend lifecycle: replaces a keyed draft and releases its setup exactly once` | Initial setup is visible as `1:0:0:0`, then replacement setup/cleanup are visible exactly once | Initial UI remains `0:0:0:0`; emitted `setups++` has no write notification |
| `suspend lifecycle: a new external source replaces failed preparation without remounting` | Replacing the source leaves the old failure and shows `loading`, then `Ada` | Keeps showing `offline` after replacement |
| `suspend lifecycle: removing a failed branch publishes the remaining active content` | Removing the failed branch publishes `Staticoff` | Keeps showing `offline` |
| `suspend lifecycle: changed child inputs replace failed work while unrelated renders do not retry` | A new child `id` starts `/user/2`; an unrelated counter change starts no request | Changing `id` leaves only `/user/1` in the request history |
| `suspend lifecycle: external refresh recovers the same failed source passed to a child` | Refresh leaves the failure and shows `loading`, then `Ada` | Keeps showing `offline` after refresh |

The first 25 atomic cases have both generated `reference/` and `compiled/` outputs
under `tests/out/<case>/`. An old compile rejection leaves no compiled module;
runtime and assertion failures retain the emitted code for inspection.

## Known bugs

Found on 2026-12-30 beside the fixes above, in this compiler and in the one before it. They are next once the list on the native
target is done:

- **A pattern inside the pattern of the props, on something that waits**: `function Card({ box: { name } })` with `box={request}`, or
  `{ list: [first] }` with `list={[a, b]}`. JavaScript takes the marker apart as the function is called, before there is a guard. It stays blank
  or throws `{} is not iterable`. `const { name } = props.box` in the body works. The way to close it: write such a pattern as that
  declaration.
- **A default that reads a request**: `function Card({ user, name = user.name })`, `const { name = a.name } = {}`. It throws while the
  request loads. The same rewrite closes it.
- **A request that a function gives, used as a value itself**: `{get('count') + 1}` with `const get = (key) => $fetch('/' + key)`. A member of it
  is read (`get('user').name`), the request itself is not. A name for it works: `const count = get('count')`.
- **`$read(load())` in the markup** makes another promise each time the render runs, and so asks without end. A declaration asks once.

## Known limits of the reference

The list from review is covered: lazy statements, server function fixtures,
generated source programs, and the captured-value `suspend` retry. Tests cannot
list every program (the user: "we just need to adapt to a better structure");
the compiler's general rules (`core.md`: one graph, `Opaque` instead of errors)
carry the rest. These are limits of the test reference, not permitted compiler
behaviour. Each gets a case when a compiler slice touches it:

- More interleavings of shared owners and source generations under `suspend`.
- Computed paths (`props[key].name`) and sources inside class instances or
  Maps: `$path` follows static names (and constant keys, `box[0]`) through plain data only. Such a
  read now waits through `$when`'s catch ("Reads the compiler cannot name"), but `$path` still does
  not name the source as an input.
- `const promise = Promise.resolve({ id }); const user = $read(promise)`, then
  `id++; $track(user).refresh()`. The compiler shows the new `id`, as the old compiler's test
  asserts (`data-forms-read-compile.test.ts`). The reference refreshes the first promise and keeps
  the old one. Found by replaying the old tests' programs (`testing.md`).
- Imported helpers whose sources are already warm on their first call, plus more
  re-export, closure and alias combinations.
- Full `$track` lifecycle callbacks/cancellation, fetch validation/non-JSON
  transports, complete error details and remaining request API contracts.
- More callback/alias and failed-setup ownership interleavings. (Status-only
  transitions now have replay-count coverage: "a status-only transition does not
  re-derive a payload value".)
- Live/generator/`page()` server functions are not modeled.

## Compiler tests to write (not reference cases)

The reference compiles nothing, so these are feature tests in
`features/sources/` once the compiler exists. Each must be a compile error with
the message above:

- a POST/PUT/PATCH/DELETE function called directly in a component body;
- the same at module scope;
- through a local or imported helper the body calls;
- inside a body `if`, a derived initializer, or a destructuring default.

And each must compile: a call in an event handler, a form action, `$effect`, a
`setTimeout` callback, and an async function called from a handler. Plus a
runtime test: an action started through an opaque function during a render
throws in development.
