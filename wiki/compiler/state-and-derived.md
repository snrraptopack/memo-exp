# Props, state and derived values

Effect execution locals retain their invocation's values for cleanup, including
shared storage created by helpers during that execution. They do not independently
recompute after the effect returns. Reading an outer reactive binding directly
still reads its current value. This is the 2026-10-26 user decision on
`effects.md`; component/module derivation rules below remain in force.

**Folders:** `features/props/`, `features/state/`, `features/derived/` (graph
classification built in Phase 2; component-local assignment versions built in
Phase 3; local versioned memos and definite body replay built).

`features/state/plan.ts` selects component-owned bindings with assignment/update
sites from the graph. `features/state/dom.ts` allocates a local numeric version per
binding; values stay native JavaScript variables. `core/emit/sites.ts` saves the
versions a site read and reevaluates only when one changes, preserving unchanged
DOM properties such as typed input text. Unknown calls with no known changed
input are not replayed merely because another value was written.

The optional primitive-values pass (`optimize.md`) can omit a local binding's
mutation root and generic text slot only after checking every initializer/store.
Versions, derivations, takeovers and call observations remain unchanged. Its
disposal guard still owns cleanup even in a static scalar component.

Phase 6 includes every component parameter binding in local versions, including
unused or unwritten props, defaults, aliases, nested patterns and rest parameters.
`features/props/dom.ts` retains the last parent value of a binding the child writes
separately from its current local value. An unchanged parent value preserves an
override; a new one replaces it. A binding with no writes needs no such copy, since its
value is what the parent last sent, and a rest binding always keeps one, since its object
is new each time. Object mutations still invalidate consumers without requiring a
new object identity. Component details and direct-call coverage live on
`components.md`.

Phase 8 sources use this same memo engine (`sources.md`). A source snapshot can
change outside an authored store, so its version is an input even when that
source is a group's output. Its request initializer tracks `initializerInputs`
separately: payload builders can use other state without issuing another request
when that state changes. Other computations retain their existing full input
set. Builder observation can receive a payload reader for transparent bindings;
it does not snapshot the resource's implementation object.

`features/derived/plan.ts` plans top-level component declarations, including native
destructuring, and their definite body builders. Computations sharing a statement
form one group: all its outputs reset together and the statement replays once.
Initializers and builders retain their original order, even when another memo
appears between them. Plans retain direct inputs and upstream memo edges. Before
replay, dirty flags propagate across active edges until settled, so an accumulator
resets before a later-declared input recomputes. A taken binding stops propagation
from its former inputs; sites still read only their direct input versions.

A declaration that calls code the compiler can't see is run inside a computation, so compiled
code it reaches can report a read, and is replayed when one changes. `features/derived/fixed.ts`
leaves out declarations that can reach no such read and that nothing later builds:
`const [a, setA] = pair(1)` with `pair` the program's own function, `new Intl.NumberFormat('en')`,
`JSON.parse('[]')`, `[1, 2].map((n) => n * 2)`. They run once, as written. The proof follows the
program's own functions (across modules) and the callbacks given to calls; it reads only locals,
built-in globals, and functions or literal constants nothing reassigns; it reads no member but a
built-in method; it allows no getter, function value or implicitly called key (`toString`,
`toJSON`) in an object made there. Taking a value apart needs it to be an array or plain object
made there, directly or by every `return` of the program's function. Anything else keeps its
computation: a helper reading module state, a callback reading it, a package call, a member of a
module object.

`features/derived/dom.ts` emits those checks before replay and saves input versions
after the computations finish. Each memo output has its own version. `const` memo
storage is writable by the compiler; authored assignments still throw TypeError
after native RHS evaluation and update coercion (`handlers.md`). Direct replay
writes bump versions without scheduling another batch. Functions created during
replay retain normal write notifications when called later. Boolean guards fold
trivial literals (`false ||`, `&& true`), non-deferred memo groups share one `_from`
snapshot per input version, sequential acyclic chains whose upstream steps finish
before downstream steps start run in source order without upfront dirty flags or
`while (_propagate)`, consecutive single-step blocks with identical version-inequality
guards merge, and proven primitive memos (`ComponentPlan.primitive`) compare before
and after values with `Object.is` instead of `unchangedWrite`.

`features/derived/takeover.ts` gives writable memo bindings with candidate later
assignments a local taken flag. Native assignment targets use temporary accessors:
only a successful store outside that binding owner's build scope takes control.
Equal assignments count; skipped logical assignments, empty loops, failed RHS
evaluation and uncompleted pattern targets do not. During replay, stores to taken
bindings are suppressed. A shared statement can still build active siblings;
each step retains its exact outputs, including individual destructured aliases.
An initializer or builder with no active outputs is skipped altogether.

`packages/runtime/src/build-scope.ts` tracks the executing component invocation
per application, independently of lexical nesting and entity id. Setup and replay
enter/leave that scope; a nested component temporarily owns it. Failed commits
clear ownership, and a queued microtask clears frames abandoned by throwing setup,
without generated exception wrappers. Abandoned setup disposes its entity and
collectors; both queued and captured recovery run in the originating application.
`core/emit/recovery.ts` captures ownership
before each authored `try` and restores it at its existing `catch`/`finally` entry,
including in helpers without JSX. Catch patterns evaluate after restoration in
their own scope. A synchronously caught nested setup failure therefore does not
misclassify the parent's next builder write as takeover. Expired captures cannot
revive ownership after a microtask boundary.

Passing a function to Auwla's `$forms` schedules its execution for submission.
The form initializer needs no mutation observation or replay for writes made
inside that action. Those writes use the normal callback path. Derivation and
source tracking both identify the action through `core/graph/data-calls.ts`.

Possible body builders retain per-statement observation flags. Their first run
joins replay only when it changes a candidate output; a read-only receiver stays
held while an immediately invoked callback can build another output. Shared
statements retain their definite outputs even when another possible output did
not change. Setup-only calls do not repeat on unrelated updates.

Calls in variable initializers use the same observation. Each initializer retains
its own static and executed hidden inputs, separately from the other statements
in its memo group. A callback registration therefore stays single-run when a
different builder's input changes; an initializer that actually builds an output
replays with that output. Two native regressions in `derived/takeover.test.ts`
cover an opaque immediate caller and an opaque registration returning a value.

`packages/runtime/src/computation.ts` captures executed hidden reads through
compiled escaping functions. Opaque initializers and sites retain version readers
with stable binding keys; dynamic memo edges participate in dirty propagation
before replay. Nested collectors restore their callers and settle self writes.
Authored catch boundaries and failed/abandoned builds restore tracking too.

A module's plain state (no derivation, takeover, effect, ref or source) is a
`simple` owner: a version, a key, a notifier and a reader, with no build scope,
refresh or completion, since nothing recomputes on read. `x = 1`, `x += 1` and
`x++` stay native inside `_mutated_x(…)`, which returns its argument; only a
destructuring or `for…of` target needs an accessor. A module binding that stays
primitive joins no mutation roots and writes its text directly
(`optimize.md`, "Primitive values").

`features/state/shared-plan.ts` plans module bindings and top-level captured
bindings of factory invocations. An import of a JSON file is one of these in each module that reads
it, since no compiled module defines its data (`importsData`). `shared-dom.ts` retains native storage and emits
version readers, owner scopes and shared write commits; `core/emit/shared.ts`
composes these with memo/takeover and handler emission. Module readers are live
exports imported directly from the defining compiled module, including through
reexports. Factory readers close over that invocation's versions and taken flags.
Shared derivations refresh during a consuming build; native intermediate reads
inside an event remain unchanged until its update boundary.
After a shared derivation refresh, `shared-dom.ts` calls the shared write batch's
`check()`. It releases cached mutation reaches of replaced bindings, as publishing
a shared write does. A refresh runs only when something was written since the
last one began (`stale()`, `runtime/src/write-epoch.ts`): write batch marks,
published versions, observed edits and kernel invalidations advance the epoch,
and nothing else can change a derivation or a watched root. A list of 10k rows
reading `selected` used to refresh once per row; a render now refreshes once
after a write, and again only if that refresh itself wrote. Each binding's reader
passes one hoisted `_version_x` function to `trackRead`, so reading it again in
the same computation updates its dependency instead of allocating another. Both-mode native GC checks verify the previous graph can be
collected after the consuming build; callbacks still read held native values.

Nested lexical blocks now have their own storage activations, selected by
`core/plan/storage.ts`. Declarations stay in their authored block; readers and
replay closures close over its native values. Separate loop iterations and factory
invocations retain independent versions. Block setup shares its enclosing build
owner, while a separate frame identity prevents recursive refresh. Return, break
and continue complete the blocks they leave; authored catch recovery and abandoned
setup settle escaped storage too, without adding exception wrappers. Safe authored
try builders are shared between setup/replay through a lexical arrow; builders
with returns, suspension, var, direct eval or outward jumps retain native placement.
Seven native execution cases and one caught-error case cover these paths.

Runtime computation subscriptions connect shared version keys to each consumer's
captured application/batch. Disposal releases them; one computation changing
dependencies does not unsubscribe another computation owned by the same entity.
Disposing a retired branch collector also removes its disposer from the parent's
ownership set; updating a live collector only replaces its subscriptions.

Ownership registration starts with the first actual subscription, before it is
installed. Empty collectors keep running normally and can discover hidden reads
on later updates, but need no entry or disposal visit. One weak registry handle
per application preserves the creating application's ownership without letting
an escaped empty collector retain that application's storage. The runtime's
`computation-ownership.test.ts` checks late subscription and separate applications;
`retention.test.ts` checks collection while an empty collector remains reachable.
The component fixture checks 3,000 avoided entries for 1,000 prop-guarded rows in
both compiler modes, while keeping updates and complete disposal.
Shared memo collectors isolate setup reads from callers and propagate invalidation
to downstream owners before lazy refresh. One publication wave notifies each
subscription once, including cycles; authored recovery resets abandoned waves.
`runtime/src/shared-writes.ts` publishes shared versions. Shared mutation roots
use weak ownership, preserving aliases without retaining unused factories.
Shared notifications identify the binding actually written as well as all owner
keys needing invalidation. A collector excludes its own written outputs from
its inputs while retaining other inputs in that owner; appending to a diagnostic
log does not subscribe the computation to later appends.

`features/handlers/receivers.ts` handles `this`, private and `super` store targets.
Private/super accesses remain in lexical arrow closures inside their class;
successful stores notify roots sharing the receiver. Class instances, static
fields, inherited accessors and constructor-returned objects retain native behavior.

**Current boundary:** component/module storage, captured factory and block
bindings, hidden reads, possible builders and property/call mutations are built.
Hostile proxies and further reflection coverage remain open (`handlers.md`). Explicit pre-await flushing is built
and verified by native suspension checks (`handlers.md`). The
Phase 3 exit passes under the agreed view scope; later component/list cases remain
failing and are explicitly deferred to their implementation phases.

## What it does

Decides, for every binding in a component or module, whether it is a constant,
state or a derived value, and how each updates.

The compiler adds no meaning of its own. JavaScript runs as written; the compiler
only decides **what to re-run and when to update the UI**. Aliasing, in-place
`sort`, a mutated copy losing its edit when it is derived again: all of that is
JavaScript, and needs no rule here.

## Rules

Classification audit: `features/state/classify.test.ts` covers every row of the
table below for both let and const (literal/reactive initializer, with/without
a later write). The graph retains the initial Derived kind plus takeover sites;
native takeover tests verify the executed transition. `derived/classify.test.ts`
covers globals, imports, opaque accessors/callees, control-flow builders, immediate
and registered callbacks, mutations, patterns and recursive helpers.
`props/classify.test.ts` covers prop aliases/defaults/rest, overrides and helper
parameters. `core/graph` tests cover Source/Ref inputs and propagation; their
production feature classifiers arrive with their implementation phases. Timing,
source readiness and prop reset behavior retain their concept-page behavior cases.

`let` and `const` mean the same thing: either can be state or derived. A binding
follows the inputs of its computation until an actual later reassignment takes
control of it (approved 2026-10-20, superseding snapshots from initialization).

| Computed from | Has actually been reassigned later? | Kind |
| --- | --- | --- |
| nothing reactive | no | **constant**: computed once, never updates |
| nothing reactive | yes | **state**: holds its value until reassigned |
| something reactive | no | **derived**: re-run when what it reads changes |
| something reactive | yes | **state**: holds the later assigned value; no further derivation |

A plain object literal updates field by field (`../decisions.md`, 2026-11-05). In
`const state = { value: counter, input: "" }`, `input` does not read `counter`, so a
change of `counter` leaves it and its edits alone:

- The object stays the same one, so whoever holds it sees the changes.
- A field is computed again only when what its own value reads changes, and then that
  replaces any edit to it (`{ a: n }`, `state.a = 9`, then `n` changes: `a` is `n`).
- A field that reads nothing runs once (`{ id: next++ }`).
- A reassignment still takes control of the whole value (`state = other`).
- A field that reads what the compiler cannot see (`{ a: make() }`) is computed whenever
  any field is; a new object from it replaces any edit to it.
- Only the top level: `{ a: { b: n, c: "" } }` builds `a` again when `n` changes. An
  array literal (`[n, ""]`) and `new Map(…)` are also built again as a whole.
- A literal with a spread, computed key or getter is built again as a whole, and so is
  one that a body statement builds or may build (`state.c = m`, `register(state)`).

Values that may build each other share a computation group. Re-running a group for one
member's change does not create another member again unless that member's own inputs
changed, or a possible builder was seen changing it. Otherwise it would lose edits made
to it (`first.set(key, 2)`). A member with a definite builder starts from its initial
value every time (`features/derived/dom.ts`, `keepsValue`).

- **Reactive** means it reads a prop, state, derived value, source, ref or opaque node.
- **A global the program never writes is not an input** (`../decisions.md`,
  2026-10-21). `Math.PI * r`, `document.title`, `setInterval` and `console` are
  read as they are. A global the program writes (`count = 1` without a
  declaration, `window.count = 1`, `document.title = 'x'`) is an input. Method
  calls on a global (`localStorage.setItem`, `Math.random()`) are not writes.
  The rule is in `core/resolve/globals.ts`.
  - **How an input global updates** (`planGlobalAccesses`, `runtime/src/globals.ts`). Each read
    is `trackGlobal(name, read)`, so the site or memo running it depends on that global, and each
    write is `publishGlobal(name, write)`, so a reader in any component updates. `window.count` is
    the global `count`; `window[key]` reads depend on every global, and writes to one wake them
    all. `typeof x` is tracked whole, so it never throws. A called name is tracked beside the call,
    `(trackGlobal('f'), f)(…)`, which keeps the call as it was; a called member (`window.f()`) is
    not wrapped, to keep its receiver, and neither is a direct `eval`.
  - **Code from text.** `eval` used at all, or `Function` called, may write any global out of the
    compiler's sight (`GlobalWrites.fromText`). Then a global read inside JSX, where a site shows
    it, is tracked too, and the end of each event handler publishes every global
    (`noteCodeFromText`). Such a global is still not an input for setup or a derived value:
    tracking `new Proxy(…)` there would rebuild a module value after every handler and lose its
    edits, which the "strange proxy" cases in `tests/cases/handlers.test.ts` caught.
  - Found by the acceptance re-run (`tests/list-row-calculations.test.ts`, an `eval`-installed
    setter). Before it, a written global updated only a site in the component whose handler wrote
    it, and a bare `{count}` site never.
  - Cases: `tests/cases/state-and-derived.test.ts`, "globals: …". Every mode runs in one process,
    so such a case sets its globals at the top of its module.
- **An import is the binding it names.** Importing a module constant gives a
  constant; importing module state gives state. A package import is opaque.
- **Opaque property reads.** A property read may run a getter or a proxy trap that
  reads other values, so it is opaque, except on a global the program never
  writes and on constant plain data: a never-written binding initialized with an
  object or array literal of literals, without accessors or spreads
  (`const sizes = ['s', 'm']`). The rule is in `core/resolve/members.ts`. A pattern reads
  properties too: `const { value } = box` is opaque as `box.value` is, and an array pattern
  runs the value's iterator. So is a function taking one as a parameter, whose value is unknown.
- **Opaque conversions.** Converting an object (`${box}`, `'' + box`, `{box}` shown as text)
  may call its own `toString`, so it is opaque when the program defines such a method and the
  value may be an object ("Conversions" below).
- **Reassigned later** means `x = …`, `x += …`, `x++` or `for (x of …)` in code that
  runs after the body: a handler, an effect, a callback ref, a timer or promise
  callback, or a function called from one of them. The executed write stops the
  binding being derived, even when it assigns the same value. A callback that
  never runs, an untaken assignment branch, and a short-circuit assignment that
  does not write leave the binding derived.
- **Writes in the component body are part of the derivation.** The declaration and
  every body statement that writes the binding (`if`, `switch`, loops) re-run
  together, in source order, when anything they read changes.
- After a later reassignment, the initializer and body writes that built that
  binding stop replaying. A delayed source must not overwrite the user's write.
- **Mutation is not reassignment.** `x.push(1)`, `x.a = 1` and `delete x.a` keep the
  binding's kind. The edit shows; on a derived value it lasts until the value is
  derived again (`tests/derived-const-mutation.test.ts`).
- **Props** are derived from the parent. Reassigning a prop is a local override
  until the parent passes a different value (`../decisions.md`, 2026-10-19).
- A value computed by a function the compiler cannot see is still derived. The call
  re-runs when its arguments or captured values change. What it reads that the
  compiler cannot see is opaque.

```js
const total = price * qty;            // derived: follows price and qty

let total = price * qty;              // follows price and qty until this click writes it
<button onClick={() => (total = 0)} />

let label = user.name;                // derived: the declaration and the if
if (!label) label = 'Anonymous';      // re-run together when user changes

let label;                            // derived the same way
if (user.name) label = user.name; else label = 'Anonymous';

let sum = 0;                          // derived: the loop re-runs when items changes
for (const item of items) sum += item.price;
```

A local of an ordinary function (a handler, a helper) that only the same run
reads is plain JavaScript, compiled as written: `const t = data[1]` in a swap
handler gets no version, reader or computation. That holds for a function's
own locals and for a block's (`if (…) { const t = … }`,
`features/state/shared-plan.ts`). A local that a later run can read, such as
a closure kept by a timer, keeps its versions, as do a component's block
locals, which feed its markup.

### Callbacks

Timing belongs to an invocation, not a function's name or syntactic location.
A callback invoked while building its owning body's value contributes to that
derivation. The same function invoked later performs a later write. This includes
callbacks that run immediately and are also retained for future calls.

No list of timers, promise methods, observers or array methods determines these
semantics. Known behavior may remove bookkeeping only when the general result is
preserved. Unknown callers get the same runtime treatment.

The runtime must distinguish the owner whose derivation is executing: a callback
writing another component's state during a child render is not rebuilding the
parent's derivation. An async continuation after an `await` is later-running code.
Effects, refs and cleanup execute outside the body's derivation.

Reads and writes in callbacks that have not executed do not become dependencies
of the registration statement. Executed immediate callbacks contribute their
reads and writes. Detecting a reassignment must preserve assignment expression
results, prefix/postfix updates, destructuring, short-circuiting and exceptions.
Object mutation does not end derivation. Prop overrides still yield to a new
parent value.

### Timers and other setup side effects

A body statement that only *possibly* builds a value joins the value's derivation
only if a run changed the value: a callback it was given wrote the value during
the call, or the deep-copy check (below, "Which body statements build a value")
saw a change. Until then it is not replayed with the value, and never because the
owner updated; it runs again only when what it read changed ("Body statements that
build nothing", below).

```js
let seconds = 3;
const id = setInterval(() => { if (seconds > 0) seconds--; }, 1000);
$cleanup(() => clearInterval(id));
```

1. Mount: the page shows `3`. `setInterval` did not call the callback during the
   call, so the statement is not a builder. One interval exists.
2. A click elsewhere updates the component. The statement does not run again: still
   one interval.
3. One second later the callback writes `seconds`: the page shows `2`, then `1`, `0`.
4. Unmount: `$cleanup` clears the interval.

No `$effect` is needed, and nothing names `setInterval`: the same holds for any
function given a callback. The statement reads `seconds` only in a callback it
creates, so a change of `seconds` does not run it again either ("Body statements
that build nothing", below).

### Body statements that build nothing

A top-level body statement that builds no value runs again whenever a value it
read changed since it last ran, side effects included (`../decisions.md`,
2026-11-15). Before, it ran once, as setup.

```js
let count = 0;
console.log('count is', count);        // runs again when count changes
if (count > 10) { log(count); navigate('/'); }  // so does this, log and call included
recorder.record(doubled);              // runs again when doubled changes
const id = setInterval(() => seconds--, 1000);  // reads seconds only later: once
```

- **What counts as read:** what the statement itself reads, and what a call it makes
  reads while it runs (another module's state, a helper's closure). Not what a
  callback it only creates reads later.
- **Only its inputs:** a change of a value it does not read does not run it.
- **Its own writes do not count.** A value it changes is its output, not its input,
  so `if (seen.length < 5) record(seen.length)` runs once, and two statements that
  both write one list (`record(a); record(b)`) cannot run each other forever.
- **A statement that builds a value** keeps its rule: it runs again when that value is
  computed again, which starts from its initializer. One that only *may* build
  (`record(count)`) runs again for its inputs until it is seen to build; from then
  on, its value's derivation replays it.
- **Repeating must be safe.** A setup call that cannot run twice checks first:
  `install(rows)` defining a property on `rows`, which handlers edit, now runs again
  and must skip a property it already defined (`tests/cases/handlers.test.ts`).
- Not covered yet: a statement after the component's first return still runs once
  when control first reaches it (`conditionals-and-lists.md`, "Early returns");
  inside a block that returns, the 2026-10-24 rule already runs it again.
- A statement registering a lifecycle callback (`$effect`, `$cleanup`) is the
  component's setup and runs once.

The compiler plans these in `features/derived/watched.ts` (`WatchedStatement` on the
component's plan). Each records the versions of its inputs after it runs, and a
computation collects reads the compiler cannot see; `Computation.end()` drops what
it wrote (`runtime/src/computation.ts`). The update function runs it again in its
authored place among the derivation steps. The reference implements the same with
`$ctx.changed` (`tests/reference/runtime.ts`), comparing what the statement read,
recorded after it ran, leaving out values it changed itself.

Found by the rule and fixed: a value computed by calling one of the component's own
async functions did not follow what that function reads (`const made = load()`, with
`async function load() { return n * 10; }`). The analysis treated every async call as
opaque, and the function's reads are plain variables, so nothing found `n` at runtime
either. Until now nothing showed it: `made.then(…)` ran once in both the reference and
the output. An async function's body runs synchronously up to its first `await`, so
that part is now part of the call (`#synchronousPart` in `core/graph/inputs.ts`); what
it does after the first `await` runs later and is no input
(`tests/cases/coverage.test.ts`, "r23").

The compiler records these statements as `possible` builders (`BodyBuilder`
in `core/graph/model.ts`; `invocation: 'runtime'` when a callback decides). A
possible builder does not make its binding opaque; it sets `initial.opaque`, which
tells the emitted code to observe that statement's first run.

The reference uses memo setters to observe actual reassignment and compares the
invocation's component owner with the binding's owner. It records executed reads
through callbacks, props and module helpers, including immediate callbacks inside
effects. Source readiness is checked at body callback invocation. This bookkeeping
is test-only; production output continues to use the model in `output.md`.

New reference slots seed input snapshots after their creating component body
finishes. For `const view = <b>{count}</b>; count = 2`, JSX keeps the value captured
before the assignment; an initial settling render must not replay its initializer.
Subsequent changes still rederive it normally. The stored-JSX comparison retains
its explicit initial/later assertions; 200 reference cases across the five affected
state/callback/source/shared/conditional files pass.

### Plain functions

A component's values follow what they read, including reads the compiler cannot see. A
plain function, one that is not a component, runs when it is called, and JavaScript gives
its locals their value then (`core/plan/plain-functions.ts`). So in a plain function:

- A value is **computed again** only for a change the compiler can see, in any scope: an
  assignment, store, `delete` or known edit (`push`, `set`) run by a later call, or a
  source, prop or ref. `let twice = count * 2`, with `count++` in a returned method,
  follows `count`. Only its declaration and definite builders count as its inputs.
- A value that only an unknown call might change **runs once**: `const id = options.id`,
  with `options` passed to an unknown call. The reference recomputes it, so a program can
  differ from the reference here (`../decisions.md`, 2026-11-05).
- A binding nothing can edit has **no reader**, so a read of it is a plain read. One that
  an unknown call might edit keeps its reader, so a later read still shows the edit.
- A **parameter is state** once a later call changes it, in any form:
  `function make(start, options, { nested }, ...rest)`. Before, such an edit did not
  update the page (`tests/cases/linking.packages.test.ts`).

A statement that returns, suspends or jumps out of itself is never replayed
(`cannotReplay` in `computations.ts`), and neither is a declaration that suspends.

### Constant primitives

A module binding keeps a reader because code the compiler cannot see might edit the object
it holds. A primitive cannot be edited, only replaced, and only its own module can replace it,
since an import is read-only. So a binding that is never reassigned, whose initializer is never
computed again (kind `Constant`) and always gives a primitive, holds one value forever
(`features/state/primitive-constants.ts`): a literal, a template, a unary or binary operation,
`undefined`, or another constant primitive, also through an import. It gets **no reader**, and
markup that reads it, in any module, is **static**: no collector, no update.

Found while testing projects (2026-11-12): `export const page = 1` emitted a version, a reader
and a shared write batch, and `<p>{page}</p>` a computation that ran on every update. A
`let count = 1` nothing writes is the same. A primitive derived from state
(`` const label = `n${count}` `` with `count++` somewhere) is `Derived`, and keeps following.

Through a namespace too: with `import * as config`, `config.title` reads the export `title`
when it is a `const` holding a literal (`literalExportRead`, `core/graph/inputs.ts`; decided from
the declaration, since classification has not run yet). Any other read of a namespace still reads
the namespace, a live input. Reading a namespace's own property runs no code (its properties are
the exports' live bindings, with no getters), so `config.count` no longer makes the reading value
opaque (`core/resolve/members.ts`); what an export holds is still checked (`config.user.name`).
Before, `const heading = config.title + '!'` and two sites reading `config.*` emitted 3.8 KB with
a companion module; now 1.3 KB (`tests/cases/linking.test.ts`, "namespace reads").

### Module state nothing reactive reads

A module binding's reader and version exist so a component, an effect or a shared derivation can
follow it. A module's top level runs once, when it loads, so a read there follows nothing
(`features/state/reactive-reads.ts`). A binding keeps its reader only when something may read it
later: a reference inside a function or class body in any module (through imports), a read by the
derivation of a binding that keeps its reader, an `export default` expression another compiled
module imports, or a namespace's export.

Found while building applications (2026-11-12, `server.md`): `export const database = { users:
new Map() }` emitted 1,639 bytes and a server entry (`serve()`, `app.ssr(App)`, `export default
app`) 2,757; now 45 and 280. Any module-level object nothing reactive reads was affected, in client
builds too.

A binding declared in server-only code (`serverOnly`, [server](server.md#backend-code)) never
keeps a reader: that code runs per request or at start, never during a render.

"Inside a function" is conservative: the compiler does not know which functions run during a
render. Narrowing it to functions a component reaches would miss a function stored in an object and
called through it (`api.load()`), so it is not done. A generated `serve()` wrapper therefore keeps
readers for its integration object and, through its derivation, the server function routes.

Generated reader names also avoid every name the module exports, including names
`export * from` forwards; a local export would hide the forwarded one
(`tests/cases/linking.test.ts`, "star-forwarded public names").

### Snapshots

`$snapshot(value)` takes a value once (`features/state/snapshot.ts`, added 2026-11-16 at the
user's request). Without it there is no way to keep "what this was at the start": an initializer
that reads state is derived, and so is a write in the component body, since body statements are
part of the derivation (the rules above). An undo needs the original object; a "changed since the
form opened" check needs the original text.

```js
const saved = $snapshot(state.user);   // keeps this object; undo can put it back
const original = $snapshot(name);
const changed = name !== original;     // follows `name`, compared against its first value
```

- What the argument reads is no input of anything: `InputQueries.inputsOf` skips the call, the
  function summaries leave out its reads and calls (`core/resolve/functions.ts`), and passing a
  value to it is no possible mutation (`core/resolve/writes.ts`). So the binding is a constant,
  or state once a later write takes it: the table's "nothing reactive" rows. A value computed
  from it is constant too.
- The output reads the value once through `_MD.untracked(() => state.user)`.
  A body builder can still write the binding, and replay starts from the value
  the binding already holds. If the snapshot is waiting for a source, replay
  retries the initializer until it takes its first value. A module with nothing
  else to compile still imports the runtime for the snapshot.
- Only a declaration's whole initializer may call it, with one value. Anything else is a compile
  error at the call: `$snapshot` as a value, no value, two, a spread, or a call inside an
  expression (`<p>{$snapshot(n)}</p>`, `$snapshot(n) + 1`), where no binding keeps the value.
- A module that declares or assigns its own `$snapshot` has an ordinary function
  (`snapshotCalls`, `core/resolve/ambient.ts`).
- An export may be a snapshot (`export const first = $snapshot(settings.theme)`). The old compiler
  refused that only because it lowered the call to `let first; first = …`, which an `export const`
  cannot be. For the same reason, its documented alternative (declare, then assign in a separate
  statement) does not take a value once here.
- The reference renderer lowers it to `$untracked(() => value)` (`tests/reference/transform.ts`,
  `prepareSnapshots`). Cases: `tests/cases/state-and-derived.test.ts`, "Snapshots", from the old
  compiler's `tests/snapshot-intrinsic.test.ts`.

### Conversions

JavaScript turns an object into a string or a number by calling its own `Symbol.toPrimitive`,
`valueOf` or `toString`. That method is the program's code, and what it reads is read by the
conversion, not by the expression around it (`core/resolve/conversions.ts`, added 2026-12-02):

```js
const box = { toString: () => String(total) };
const label = `${box}`;   // reads total, through box's toString
<p title={box}>{box}</p>  // so does each site
```

- **Where a value is converted** (`convertedOperands`): a template's parts (not a tagged
  template's), the operands of `+ - * / % ** < > <= >= == != & | ^ << >> >>>`, unary `+ - ~`,
  `x++`, a compound assignment other than `&&= ||= ??=`, a computed key, and `{value}` shown as
  text: a child, or an attribute of a lowercase element other than class, style, action, an event
  and the framework's own attributes. A component's attributes are props, passed as they are.
- **Which values may run code** (`conversionCheck`): none at all, unless some module defines
  `toString` or `valueOf` (a method, property, assignment, or the name as a string, as
  `Object.defineProperty` takes it) or a `[Symbol.toPrimitive]` key. So the usual program pays
  nothing. Even then, a value proven primitive runs none: a literal, a template, an operator's
  result, a primitive global's call (`String(x)`), a host value and its members (unless the
  program writes that global), markup, plain literal data without such a key, and a binding whose
  initializer and every write are primitive.
- **A converting expression is opaque**: the declaration gets a computation and its replay, and
  the method reports its reads when called inside it (the escaping-function tracking above). A
  function whose body converts such a value is opaque too (`core/resolve/functions.ts`).
- **A converting site converts inside its own computation**, so the computation sees the reads.
  The plan lists those sites as `convertingSites`, which `core/emit/sites.ts` and
  `core/emit/render-value.ts` wrap (`conversionOf`); the row-list optimisation leaves them on
  the general path (`optimize/row-lists.ts`). The runtime converts as the site would have, once:
  - an attribute, `value` or `innerHTML` always writes `String(value)`, so `convertToText`
    (`packages/runtime/src/setters.ts`) calls it there. The host does the rest: an array's own
    `toString`, an array holding itself, a `toString` getter read once;
  - a text site's slot shows markup, presentations and server pages as they are, and an array item
    by item, and stringifies anything else. `convertShown` (`packages/runtime/src/render-value.ts`)
    mirrors that: it keeps those, and calls `String` on the rest. An array becomes a copy of its
    items, each read once and converted, so the slot never reads the array again: an index getter
    or a proxy's trap runs once, inside the computation. An array inside itself is left to the slot.
  - Found by review 2026-12-02: a first version converted only objects whose method was not the
    host's, and recursed into arrays at every site. A circular `title` array overflowed the
    stack, a `toString` getter ran twice, and an array's own `toString` was skipped. A second
    review (2026-12-03) found `{items}` still read an index getter twice: once in the copy, then
    again in the slot when the array came back unchanged.
- Found 2026-12-02 when a fixed-declaration test (`features/derived/fixed.test.ts`, "an object
  converted by its own toString") showed the compiler never tracked a conversion: before it,
  `${{ toString: () => n }}` showed its first value forever. Cases:
  `tests/cases/state-and-derived.conversions.test.ts`.

## Inputs and outputs

- In: `Resolved` (initializer references, write sites and where they run,
  mutation sites).
- Out: `Constant`, `State` and `Derived` nodes with their `reads` edges. A `Derived`
  node lists the body statements that build it, in source order.

The graph classification is built (`core/graph/classify.ts`, described in
`core.md`):

| File | What it does |
| --- | --- |
| `features/props/classify.ts` | parameters of components: capitalized functions that own markup, or functions used as a JSX tag |
| `features/props/returns.ts` | Recognizes returned JSX through resolved aliases, assignment values and visible helper returns, including imports; node identities and a visited set keep scopes distinct and cycles finite |
| `features/derived/computations.ts` | each binding's initial computation: initializer, pattern, body builders (definite or possible), reads, and candidate takeovers (later assignments) |
| `features/state/classify.ts` | the initial kind: `Prop`, `Constant`, `State` or `Opaque`; imports start as placeholders |
| `features/derived/classify.ts` | spreads reactivity through reads (a worklist, so cycles end); gives imports their definition's kind |
| `features/derived/plan.ts` | native declarations, definite builders, shared-statement groups and their version inputs |
| `features/derived/watched.ts` | body statements that build nothing, run again when what they read changes |
| `features/derived/dom.ts` | source-ordered, version-guarded replay and writable memo storage |
| `features/derived/literal-fields.ts` | which object literals update field by field, used by the plan and the reference |
| `features/derived/fixed.ts` | declarations that can never change: run once, with no computation or replay |
| `features/derived/fixed.test.ts` | which declarations lose tracking and which keep it (module state, callbacks, getters, packages); both run in the DOM |
| `core/resolve/conversions.ts` | where a value is converted, and whether converting it may run the program's own `toString`, `valueOf` or `Symbol.toPrimitive` |
| `core/resolve/conversions.test.ts` | the usual program and primitives gain nothing; which sites convert, inside their computation |
| `packages/runtime/src/setters.ts`, `convertToText` | an attribute or property value turned into its text inside the site's computation |
| `packages/runtime/src/render-value.ts`, `convertShown` | a text site's value converted as its slot would show it, inside the site's computation |
| `packages/runtime/tests/convert-shown.test.ts` | both: markup kept, arrays item by item or as `String`, cycles, getters read once, reads collected |
| `features/derived/takeover.ts` | local takeover flags and native store targets, checked against runtime execution ownership |
| `core/plan/plain-functions.ts` | what can change in a plain function: which values are computed again, and which need no reader |
| `core/plan/static-data.ts` | immutable literal primitive arrays, primitive records, and arrays of primitive records whose references never escape |
| `features/state/shared-plan.ts` | native module/factory storage owners and live reader exports |
| `features/state/primitive-constants.ts` | bindings that hold one primitive forever: no reader, static markup |
| `features/state/primitive-constants.test.ts` | which constants lose their reader, and which keep it |
| `features/state/snapshot.ts` | `$snapshot(value)`: refuses it outside a declaration's initializer, and emits its untracked read |
| `features/state/snapshot.test.ts` | the errors with their positions, the untracked output, a module's own `$snapshot`, a module with nothing else to compile |
| `features/state/reactive-reads.ts` | module bindings something reactive may read; the rest need no reader |
| `features/state/reactive-reads.test.ts` | top-level-only reads, component reads, derivation chains, imported defaults |
| `features/state/shared-dom.ts` | per-owner versions, readers, source-ordered setup completion and shared refresh |
| `features/state/shared-dom.test.ts` | shared module consumers in separate applications, identity reuse and disposal |
| `features/state/request-owned.ts` | module bindings a server render owns: written by a function, outside server-only code (`server.md`, "Request isolation") |
| `features/state/request-dom.ts` | a server build's module keeps that state, with its machinery, in a record per render |
| `features/state/request-scope.ts` | which identifiers of emitted code name a module variable, past shadowing parameters and locals |
| `features/state/request-dom.test.ts` | renders isolated through imports, namespaces, aliases and defaults; what stays shared |
| `packages/runtime/src/module-state.ts` | a server render's records, built outside any build frame on first use |
| `core/emit/shared.ts` | composes shared state, memo, mutation and takeover emission |
| `features/handlers/receivers.ts` | native receiver/private/super store targets |
| `packages/runtime/src/shared-writes.ts` | publishes shared version changes and watches shared mutation roots |
| `features/derived/plan.test.ts` | pattern identity, definite versus possible builders, and untouched authored syntax |
| `features/derived/dom.test.ts` | native execution: call counts, loops, shared builders, declaration writes, pattern evaluation, const errors and callbacks created during replay |
| `features/derived/takeover.test.ts` | downstream call counts after takeover, helper invocation timing, partial patterns, sibling builders, loop targets and nested component ownership |
| `packages/runtime/src/build-scope.ts` | application-scoped invocation ownership for setup/replay, with nested restoration and exception-boundary recovery |
| `packages/runtime/tests/build-scope.test.ts` | nested owners, application separation, abandoned setup, failed replay and captured-owner recovery |
| `features/derived/recovery.test.ts` | caught nested setup, finally, rethrows and catch-pattern defaults preserve derivation; no exception wrappers added |
| `features/state/plan.ts`, `features/state/dom.ts` | component-owned assignment storage and numeric versions |
| `*.test.ts` next to each | one test per rule above, on real parsed code |

A candidate takeover is never evidence that takeover happened: the runtime decides
when the write executes. Receiver mapping for `this` writes (`store.inc()` changing
the fields `inc` writes) is recorded in function summaries but not yet mapped to
the receiver's binding; the call itself is already a write of `store`.

## Where to add things

- A new way to write a binding (a new assignment form): `core/resolve/`, which
  finds write sites. The rules here do not change.

### Which body statements build a value

A body statement builds a binding when it reassigns it, or changes the value it
holds. Loops count like `if`: `let sum = 0; for (…) sum += x` is the same derivation
as `items.reduce(…)`, so it replays (`../decisions.md`, 2026-10-19).

Whether a call changes the value is decided like this:

- **Known methods**, from the list in `optimize/methods.ts` _(planned)_: the list says
  whether the method changes its receiver (`push`, `splice`, `sort`, `set`, …) or only
  reads it (`includes`, `map`, `slice`, `get`, …). No runtime cost.
- **Anything else** (an unknown method, or the value passed to a function): a runtime
  check around the statement. The value is deep-copied before, the statement runs,
  and the copy is compared after. If it changed, the statement builds the value from
  then on; if not, it only read it. Only these statements pay for the check.

```js
let picked = [];                                              // a handler pushes into it
for (const x of others) if (picked.includes(x)) count++;      // known read: builds count, not picked

const rows = [];
for (const n of items) rows.push(<li key={n}>{n}</li>);       // known change: builds rows

for (const x of others) picked.check(x);                      // unknown: checked at runtime
```

The list only makes this faster. A method that is not on it is still correct
(`../rules.md`, rule 3).

A `var` declared below the top of the body (`for (var i = 0, total = 0; i < n; i++)
total += i`) belongs to the component, so it derives like a `let`: the statement
that declares it is its builder and replays as a whole, with the declaration as
assignments (`features/derived/computations.ts`, `nestedVarStatement`;
`MemoPlan.nested`). Its declarator is no step of its own. A `var` inside a
statement that returns is not derived: it belongs to each run of the selector
(`conditionals-and-lists.md`, "Early returns"). Case:
`derived: a var declared in a loop header derives with its loop, as let does`.

An initializer that is also a possible builder of another value (it passes
something to an unknown call, as `const handle = registry.register(cb)` does)
replays only when its own value's derivation reads something that changed: its
initializer's reads and its builders' reads (`MemoPlan.inputs`). Not merely
because its group recomputed, which would repeat the call's side effects. Before
2026-10-24 only the initializer's reads counted, so `let d = l.reduce(…) > 0 ? 0 : 3;
if (o.b % 2) d = …` replayed the `if` over a stale `d` when `o.b` changed (found by
the full generator, seed -785770448; case `derived: a value whose initializer calls
a method replays from its initializer when a builder input changes`).

### What a library made

A component can hold objects with a life of their own, which code outside the program made: a 3D scene, a map, an
editor. Before 2026-12-31 an edit of one was an input like any other, and a click lost its own change:

```js
const world = new lib.World();
const box = new lib.Box();
world.add(box);                              // may build `world`, and `box` too: it sets `box.parent`
<button onClick={() => { box.turn++; }}>     // made both anew, and `box.turn` was 0 again
```

The rule: **a call's inputs are what it reads and does not itself change, and a library's object is made again only for
the program's own data, never because another of the library's objects changed.** In parts:

1. What only a call that may build a value reads is no input of the value's initializer (`MemoPlan.initializerInputs`):
   `world.add(box)` reads `box`, `new lib.World()` does not.
2. A value that a step was seen to change itself is not that step's input, until a handler assigns it. This holds
   for any value: a step that ran for its own change would run for each change.
3. A library's object that a step puts in another one (`new lib.Mesh(paint)`, `world.add(box)`) is an input only by which object
   it is. The mesh holds the paint itself, so an edit of the paint is there already. If the paint is **made** again,
   the mesh is too.
4. What the program holds is as before. `const mesh = new lib.Mesh(color)` is made again as `color` changes, and so is
   what holds the mesh. A list that a library filled from another list is filled again. `const rows = table.shown()`
   is asked again after `table.sort()`.

`madeByLibrary` (`core/plan/made-by-library.ts`) says which values these are: `const x = new C()`, never assigned again, where `C` is
certainly not the program's (`certainlyForeign`). Anything less sure follows the general rule.

Which call changed what is known only as it runs, so the rule is worked out in two places:

- **In one group** the compiler lists, for each step, which of the group's values it reads and of which an edit makes it run again
  (`planMutual`, `MemoGroupPlan.mutual`). Each value is a bit. The statement that runs notes what it changed, and
  `madeAgain` (`packages/runtime/src/build-group.ts`) gives the values to make again: when a value is made again, every step that
  makes it runs again, and so do that step's other values. A group where a step waits for a source is made again as a whole.
- **Between groups**, and for an object of the module or of another file (`import { paint } from './paint'`, `paints.paint`), the
  read is emitted as `heldRead(() => …)` (`planHeld`, `core/emit/held-reads.ts`): a dependency that is compared by the object, not by its
  version.

It holds the same at the top of a file, in a function, and across files. The reference has the rule on its own
(`tests/reference/library.ts`; `stepReads` in `transform.ts`; `$traced` in `runtime.ts`).

Cases: `state-and-derived.library-objects.test.ts` and `state-and-derived.library-objects-shared.test.ts`. What is emitted:
`features/derived/library-objects.test.ts`. The steps on their own: `packages/runtime/tests/build-group.test.ts`; the reads:
`packages/runtime/tests/held-reads.test.ts`. What such an object costs as the library is called is in
[handlers.md](handlers.md#large-library-objects).

### What a function keeps to itself

Physics, a game, an editor and a chart are often written as one function that sets everything up and gives back a few buttons to
press:

```js
function openScene(canvas) {
  const places = new Float32Array(1200);
  let count = 0;
  renderer.setAnimationLoop(() => { places[0] += 1; /* … */ });
  return { set(wanted) { count = wanted.count; }, close() { renderer.dispose(); } };
}
```

What it returns can be called, but gives nothing back. So no page can ever show `places` or `count`, and nobody has to be told of
them. **Such a function is emitted as it was written**: `count` is no shared state, and `places[0] += 1` is a plain store. An
interpreted phone takes 35 µs for a store that is told of, and a loop makes thousands for each picture.

`keepsInside` (`core/plan/kept-inside.ts`) decides it for a whole function: it keeps all of its values inside or none. It holds when

- all it returns is nothing, a function that gives nothing back, or an object of such functions;
- no value of its own is given to code outside it: stored there, thrown, or handed to a function of the program. Numbers and texts
  are only copies. A library or the browser may have it, since what they change is looked at as they return;
- each function it returns does something to it, or has no use for what changes in it. A function that only reads, and tells the
  world (`apply() { document.title = title; }`), is one that an effect calls to have it told again.

A function with markup, a request, an effect, a class, `await` or `eval` in it is never one. Two kinds of edits inside one are still
told of: a property of a library's object, since the page may have that object from the library too; and what a method of an object in
a list does (`withoutKept`, `features/handlers/plan.ts`). Tests: `core/plan/kept-inside.test.ts`.

## Cases to test

Case files for this page: `tests/cases/state-and-derived.test.ts` (general),
`state-and-derived.callbacks.test.ts` (takeover and unknown callers),
`state-and-derived.memos.test.ts` (memo chains and builders),
`state-and-derived.shared.test.ts` (module and factory shared owners),
`state-and-derived.tracking.test.ts` (hidden reads reported by escaping
functions) and `state-and-derived.conversions.test.ts` (reads made by an
object's own conversion, "Conversions"). Before 2026-10-27 the last four were `callbacks`, `memos`,
`shared-state` and `tracking`, outside the one-file-per-page rule.

**Verified takeover slice:** twelve selected `tests/cases/state-and-derived.callbacks.test.ts`
comparisons cover registered/untaken handlers, equal assignments, aliased timers,
async continuations, logical assignments, postfix/pattern results, shared builders,
destructured siblings, and immediate opaque invocation without takeover. The
existing `a binding derives until a handler reassigns it` also passes. Eight native
execution tests cover the store/notification details; four runtime scope tests
cover nested owners, applications, throwing setup and failed replay. Full callback
acceptance still includes mutation, sources, components, effects and dynamic reads
that belong to the remaining slices.

**Verified memo slice:** six `tests/cases/state-and-derived.memos.test.ts` comparisons cover chains,
loops with break/continue, switch, pattern defaults/rest and shared builders.
The existing const-derived, body-write, if/else and destructuring cases also pass
on the compiler. Ten direct execution tests and three plan tests cover the
ordering and call-count details above without relying on the reference renderer.

The two shared-builder comparisons exposed a reference feedback loop. Its
`transform.ts` now gives definite shared targets their common external inputs;
`runtime.ts` excludes their internal reads and captures the settled inputs after
the shared statement. Their expected outputs were not changed.

In `packages/compiler/tests/cases/state-and-derived.test.ts`. Each must compile
and show on the UI what the console shows.

The old compiler fails these:

- `let label = user.name; if (!label) label = 'Anonymous';`: rejected.
- A loop in the body, `for (const item of items) sum += item.price`: it does not
  re-run when `items` changes.
- `<p>{a}{b} {count}</p>`: adjacent text values are joined with `+`, so two numbers
  are added (`0` instead of `00`, `2` instead of `11`).
- A body loop that only reads a list (`if (picked.includes(x)) count++`): `count`
  never updates (same cause as the loop above).
- A body loop that calls an unknown method: `bag.add(n)` that changes `bag`, and
  `picked.has(x)` that only reads it. Neither updates.

These pass today and must keep passing:

- a counter;
- a `const` derived from state;
- an `if`/`else` that assigns in every branch;
- `sorted.push(x)` on a sorted copy, then the source changes;
- `const items = makeList()`, written, then rendered as a list;
- writes on a `[1].concat([2])` result;
- reassigning a prop with `++`, then the parent sends a new value;
- writing a module value derived from module state;
- destructuring reactive state.
- values returned by helpers, `concat`, an object spread member and `Array.from`,
  with both `let` and `const`, rendered as text or keyed rows;
- mutation of computed-key objects and helper-returned objects;
- a handler reading a method chain on an array literal;
- array, object and `new Set` initializers reading state;
- reassigning a module object;
- mutating a derived copy, then mutating its source;
- prop overrides surviving unrelated prop updates, updating derivations, and
  remaining independent in keyed rows.

The ported root regressions also assert the known text after each step on both
renderers (`Case.check`), independently of their DOM comparison.

The reference gives destructured aliases independent memos: the authored pattern
runs natively once per changed input, and an alias stops following it on its actual
later reassignment. Source/default/rest cases are on `sources.md`. Module derivations
refresh before component rendering.

Module derived bindings now support later reassignment, including imported live
bindings. Module body control flow and derivations inside arbitrary factory
closures still need the broader reference coverage already listed on `sources.md`.

### Callback verification (2026-10-20)

`tests/cases/state-and-derived.callbacks.test.ts` has 22 explicit cases. All pass on the reference;
all fail on the old compiler. Both reference and old compiled versions were
generated for all 22 under `tests/out/callbacks-*/`.

| Cases (the `callbacks:` prefix is omitted) | First expected result the old compiler misses | Old result |
| --- | --- | --- |
| registered handler; setup-and-later callback; aliased timer; async continuation; effect writing branch; child calling parent; props/module helper reads | `30` after the input changes, before a later write | `20` |
| equal assignment | `22` before the equal assignment freezes it | `20` |
| inline arrow; named callback/alias; IIFE; synchronous `.then`; shadowed `setTimeout` | `9` after changing the factor | `6` |
| short-circuit assignments | `2:2:2` after skipped writes | `1:1:1` |
| destructuring and postfix | `2:4:0` before reassignment | `1:2:0` |
| object mutation before reassignment | `2` when the input changes after a local mutation | `99` |
| imported module binding | `15:30` | `15:20` |
| shared statement building two values | `2:4` | `1:2` |
| immediate callback reading a source | Pending UI; an early override subsequently stays `99` | Throws `UnresolvedDataReadError` at mount |
| stored source reader | `4` before the stored callback runs | `2` |
| immediate callback inside an effect | `30:1` after the price changes; later takeover becomes `80:2` | `20:1` |
| returned callback values with captured sources | Pending UI, then `6,12` once the source resolves | Throws `TypeError` reading `values.join` while `values` is undefined |

Four existing expectations intentionally changed with the user's approved rule:
the handler example now shows `20` before reset (old: `10`); the class constructor
shows `2:2` before replacement (old: `2:1`); the getter alias shows `4:4` before
save (old: `4:2`); the rest alias shows `2|3:-` before replacement (old: `1|2:-`).
The first example previously had no explicit check; it now checks every step.
The other source, mutation, prop-override and lifecycle expectations were kept.

Four timer and side-effect cases were added on 2026-10-21. They use the harness's
`{ advance: ms }` step (`testing.md`) and pass on the reference:

| Case | Old compiler |
| --- | --- |
| a `setInterval` countdown works without an effect and registers once | passes |
| `$cleanup` stops a component timer when it unmounts | passes |
| a `setTimeout` write takes over a derived value when it fires | fails: `20` after the price changes, expected `30` (the old snapshot rule) |
| passing a value to an unknown call that only reads it runs once | passes |

Five "unknown callers" cases were added the same day (`output.md`, "Phase 3
design", rule 5). An unknown call must not re-run on unrelated updates, yet must
follow the visible reactive state it reaches. All pass on the reference, which
now tracks state in helper and factory closures (`tests/reference/closures.ts`):

| Case | Old compiler |
| --- | --- |
| a method on an object follows the state it reads | fails: `20:0` after the price changes, expected `30:0` |
| factory functions taken out by destructuring follow their closure | fails: `2` after `inc()`, expected `4` |
| a getter on an object passed as a prop follows the parent state | passes |
| a host function that runs a callback at once follows its captures | fails: `2,4` after the factor changes, expected `3,6` |
| a call with a side effect runs once across unrelated updates | passes |

A generator's body runs when something iterates it, in whatever computation is running then, so it
counts as escaping (`core/resolve/escapes.ts`) and reports its reads at run time. So `const [one] =
walk()` follows what it read, and `const steps = walk()` alone reads nothing and keeps its progress.
Generators across `yield`, async helpers before their first `await` and factories that make
components are in `tests/cases/coverage.test.ts`.

### Function values

A function is a value like any other, as rule 1 requires
(`tests/cases/state-and-derived.functions.test.ts`):

- `run.calls++` in a handler shows on the page, and in a value derived from it. A function
  declaration edited after setup gets the same reader a `const` holding one has
  (`shared-plan.ts`). Edits made while the module runs (`run.calls = 1`) are its setup, so a
  component with `App.displayName = 'x'` pays nothing.
- A binding given a different function later (`format = (n) => 'b' + n`) is an input of whatever
  calls it. The reference now agrees: `Reads.functionOf` names a function only for a binding nothing
  reassigns.
- `optimize/called-functions.ts` only removes functions that nothing can reassign or reach to mutate.

### Module builders

A module's body builds values the way a component's does. In `let total = 0; if (factor > 1)
total = factor * 10;`, the declaration and the statement run again together, in order, when
`factor` changes. A statement waits for a source it reads, and so does what it builds. A write
from a handler takes the value over and stops the replay. A callback counts as part of the
statement only when the statement runs it before finishing (`[1, 2].forEach(…)`), not when it runs
later (`setTimeout(…)`). The compiler always did this; the reference now does too
(`ModuleMemos.planBuilders`, `$moduleBuilder`).

### Mixed state, classes and accessors

Fourteen `complex state:` cases combine module and component state with native
class behavior. They have explicit assertions after each interaction. The old
compiler passes thirteen and fails one:

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `complex state: static class fields and getters feed component derivations` | Both summaries change from `3` to `5`, then `7` | Both stay on `3` after the first static-field write |

The passing cases cover shared module instances alongside independent component
instances; constructors with reactive arguments and constructor snapshots;
preserving instance edits across unrelated writes; getters, setters, postfix
results and clamping; inheritance, `super` and overridden methods; object-literal
accessors; an imported class store combined with module and component values;
constructors returning ordinary objects; direct private-field reads/writes through
accessors and methods; computed accessors and destructured snapshots; setters
updating several fields seen by sibling components; unused own getters; and
symbol-backed accessor derivations.

The reference's own-property snapshots (`tests/reference/runtime.ts`) inspect data
descriptors, including symbols and non-enumerable backing fields, without
invoking own getters. Constructor functions with static data are snapshotted too.
Three unchanged assertions caught reference bugs before comparison: static fields
were ignored, symbol data was ignored, and snapshots executed an unused getter.
All fourteen cases now reach the old compiler and have both generated versions.

This is not exhaustive class coverage. Still to model and test: cached derivations
whose only input changes are private fields or values captured by getters; further
prototype/descriptor changes; and Proxy/WeakMap-backed state. The tested private
case reads the accessor directly in JSX; it does not validate private-only memo
invalidation. These remain correctness requirements, never permitted failures
for the rewrite. JSX combinations with class instances are on `components.md`.

### Spread, rest and recursive helpers

Eleven more cases check ordinary copy/rest patterns and recursive computation.
The ten `spread/rest:` cases cover the exact `const a = [...b]` and `{ ...b }`
forms: local mutations survive unrelated writes and reset when their source
changes. Both copies remain shallow. A write through a shared nested reference
also changes the source, so the derived copy replays under rule 11. Native array
and object rest, computed exclusions, symbols, defaults, reassigned rest snapshots,
rest parameters/spread arguments, and module-to-component copy chains are covered.
The `recursive patterns:` case uses mutually recursive helpers over a nested tree.

The reference passes all eleven. The old compiler passes rest parameters with
spread arguments and nested rest/default patterns; nine cases fail:

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `spread/rest: array copy mutations survive unrelated writes until the source changes` | After editing `a`, changing `b` rebuilds `a` as `1,2,3` | `a` stays `1,2,9` while `b` is `1,2,3` |
| `spread/rest: object copy writes additions and deletions reset only with its source` | Source mutation restores `a.qty = 2`, `label = 'base'`, and removes the local extra field | Keeps `qty = 9`, missing label and the local extra field |
| `spread/rest: array spread is shallow and nested mutations still reach the original` | Shared nested mutation changes both sources and replays `a` to just `2` | Nested value changes, but `a` incorrectly retains its appended `9` |
| `spread/rest: object spread shares nested references while isolating top-level writes` | Shared nested mutation replays `a.count` to source value `1` | Keeps local `a.count = 9` |
| `spread/rest: array destructuring rest can be mutated and rederived` | Pushing `9` into `tail` shows `2,3,9` immediately | Still shows `2,3` |
| `spread/rest: computed object rest excludes selected keys and retains symbols` | Setting `rest.other = 9` shows `9`, retaining its symbol and excluded-key behavior | Still shows `2` |
| `spread/rest: a reassigned rest binding is a snapshot while other aliases remain derived` | Before takeover, source mutation updates `selected` to `2` and `rest.other` to `3` | Both remain `1` and `2`; later override assertions are not reached |
| `spread/rest: module and component copies each preserve local edits until their input changes` | Updating `moduleCopy` to `1,9` replays `localCopy` to `1,9` | `localCopy` keeps its stale `1,8` edit |
| `recursive patterns: mutually recursive helpers rederive from nested state` | Native recursion computes `3`, `4`, `8`, then `16` as nested state/module factor change | Rejects recursive helper `sum` as something that "cannot be analyzed" |

All assertions are unchanged. Ten cases have both generated versions; the
mutually recursive helper is rejected before emit. Further recursive/aliasing
programs belong in the generator too, not just hand-written examples.

### Known bugs: a body that edits its own state through a function

Found 2026-12-31 while writing `tests/cases/state-and-derived.builders.test.ts`; all older than that
day's change. `count` is state, and `list` is `[{ n: 0 }]`:

- `const mark = () => { list[0].n = count; return 1; }; const size = mark();` never ends when `count` changes.
- `function late(list, n) { if (n > 1) list[0].n = n; return n; } const size = late(list, count);` edits
  `list` only in a later run. What is derived from `list` after it still shows the old value.
- `class Store { n = 0; set(n) { this.n = n; } }`, `const store = new Store();` and
  `const size = put(1);` in a module, where `put` calls `store.set`: a handler's `store.set(7)` runs
  `put(1)` again, which undoes it.
- `function fill(list, n) { list.push({ n }); return list.length; } const size = fill(list, count);`: the
  compiler makes `list` again with the statement, as `const rows = []; rows.push(…)` is documented to
  do; the reference adds to the same list. The reference is to be corrected.


