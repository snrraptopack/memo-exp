# Handlers, writes and mutation

**Folder:** `features/handlers/` (component-local assignment/update planning and emission built).

## What it does

Finds every place that changes state and makes the UI update after it.

## Files and current slice

| File | What it does |
| --- | --- |
| `plan.ts` | Groups graph write sites by native assignment/update/loop operation and binding identity; identifies readonly targets |
| `dom.ts` | Preserves native operations and their results, bumps local versions, marks pending commits and preserves const errors |
| `dom.test.ts` | Executes compiled modules to verify write semantics, scope, per-instance state and site replay |
| `handler-values.ts` | Refuses an event attribute given a change instead of a function (below, "A handler is a function") |
| `handler-values.test.ts` | The error and its place, every form a change is written in, a component's `on…` prop, and the functions left alone |
| `mutations.ts` | Emits direct member-store targets and delete notifications; replay uses silent versions |
| `mutations.test.ts` | Native computed-key order, receiver/logical semantics, partial patterns and member loop targets |
| `receivers.ts` | Plans and emits this/private/super store targets with lexical class access |
| `callbacks.ts` | A function that writes state and is handed to other code commits as it returns (below, "Callbacks") |
| `compiled-calls.ts` | Calls of compiled functions take no snapshot, since the callee reports its own edits (below, "Self-reporting calls") |
| `store-methods.ts` | Proves that a receiver stays private to a class instance and its direct callers, including named importers |
| `compiled-calls.test.ts` | Which calls use `observeCompiled`, a plain call or a snapshot; listener and ref parameters; known methods with inline callbacks; host constructors |
| `foreign-values.ts` | Whether code may run foreign code, or a name may hold what it made: packages, code from text, unknown globals, nested values (below, "State foreign code keeps") |
| `host-globals.ts` | The globals a browser or an engine defines, and the framework's own; any other is foreign |
| `host-globals.test.ts` | That list against what TypeScript's libraries declare |
| `given-data.dom.test.ts` | A JSON file's data and a package's, handed to the program's own functions: what shows, and how often it is compared |
| `foreign-crossings.ts` | Each place a value crosses between the program and foreign code, wrapped so the runtime registers the value itself (below, "State foreign code keeps") |
| `packages/runtime/tests/foreign-code.test.ts` | The registry of data foreign code can touch: reported when it changed and not otherwise, kept children, two runtimes, promises, late globals, a proxy trap during a check, a stretch that throws |
| `tests/generator/foreign.test.ts` | Random programs with a foreign library against the reference |
| `tests/cases/handlers.foreign-unseen.test.ts` | With more handed over than a boundary compares: a package's code that no call shows (getters, setters, conversions, iterators, `instanceof`, traps, a call that throws) edits a row, and the page shows it as the listener returns |
| `tests/cases/handlers.foreign-values.test.ts` | Foreign getters, conversions and iterators read through helpers, known methods, state, lists, assignments, listeners and module helpers |
| `tests/cases/handlers.compiled-calls.test.ts` | Reference comparisons for edits made through a compiled function's parameters: stores, known edits, foreign calls, callbacks, nested helpers, destructuring, props, throws, other modules |
| `packages/runtime/tests/compiled-calls.test.ts` | `observeCompiled`: no notification without an edit, deep and detached edits, foreign calls inside, recovery after a throw, before an `await` and at the next microtask, returned promises |
| `core/emit/await.ts` | Preserves native await expressions while flushing writes after operand evaluation and scheduling resumed observation recovery |
| `await.test.ts` | Native immediate-suspension checks, return await, operands/receivers, awaited call arguments and suspended factory ownership |
| `packages/runtime/src/mutation.ts` | Member target preserving native key conversion, getter/setter receiver and successful-store notification |
| `packages/runtime/src/library-objects.ts` | Which of a library's objects are compared around a call, and how far ("Large library objects" below). `foreign.ts` sets it up at the first call that is known to be foreign (`useLibrary`) |
| `packages/runtime/src/foreign.ts` | Everything about data that code which is not compiled can touch: the registry, its checks and the calls. It installs itself in `mutation.ts` (`installForeign`) when compiled code names one of its functions. An app that hands nothing to such code leaves it out, 2.7 kB compressed |
| `packages/runtime/src/mutation-roots.ts` | The roots of components and of shared state, and the index from an object to the roots that hold it. A file of its own, as an app that only assigns its state needs no more of the two |
| `packages/runtime/src/mutation-clock.ts` | When an object, or a field of it, was last edited: what a component, an effect and a kept row ask (`mutatedSince`, `sameFields`), without the rest of `mutation.ts` |
| `packages/runtime/tests/mutation.test.ts` | Descriptor snapshots, cyclic/native data, partial-call recovery and key order |
| `packages/runtime/tests/mutation-roots.test.ts` | Index membership cleanup on disposal/replacement, retained live aliases, opaque edits, interrupted rebuilds and disposal during reflection |
| `optimize/methods.ts`, `optimize/method-facts.ts` | Known reads stay plain calls and known edits report their root (`optimize.md`, "Method calls") |
| `optimize/aliased-results.ts` | A host call whose result holds its argument's values (`Object.values(counters)`) is observed around the use that edits that result (below, "Edits through a call's result") |
| `optimize/methods.dom.test.ts` | Callback classification and native updates, overrides and order, with optimizations on and off |
| `tests/cases/handlers.test.ts` | Reference comparisons for handlers, async writes, helper callbacks, accessors, method/prototype replacement and index/property-key conversions whose edits must reach the UI |
| `packages/runtime/src/recovery-hooks.ts` | Lets write batches and build scopes restore observations and computations after a throw without importing those modules, so a program that has neither does not retain them |
| `packages/runtime/src/write-batch.ts` | Captures the application and entity, publishes groups of pending writes, and shares recovery scheduling across unfinished batches |
| `packages/runtime/tests/write-batch.test.ts` | Scheduler independence, nested listeners, native receivers/results, exceptions, disposal and application isolation |
| `packages/runtime/tests/write-batch-recovery.test.ts` | Commit/callback counts, parent-child overlap, later writes, explicit renders, cross-application order and recovery failures |
| `packages/runtime/tests/retention.test.ts` | Completed batch, observation and notification payload release, bounded recovery scheduling, and guaranteed recovery of abandoned calls |

Explicit DOM event attributes get their listener name from `core/plan/jsx.ts`.
`onClick` becomes `click`, and both `onDoubleClick` and `onDblClick` become
`dblclick`. The spread-prop path resolves the same names in
`packages/runtime/src/dom-props.ts` because the prop name may only be known at
runtime. The DOM test dispatches `dblclick` against both spellings and the
spread form.

The outer listener and pre-await boundary drain newly dirtied batches as well as
the initial set. A parent commit can deliver props that dirty a child; that child
settles before the same listener returns. A focused runtime regression and the
native SVG component update check cover this propagation.

Phase 7 ref writes use this same assignment/mutation pipeline (`refs.md`). A
mounted ref node is an imperative DOM handle, so mutation reach traversal does not
inspect its DOM implementation fields. Direct DOM stores do not publish state
edits, and a ref binding's mutation notifier retains the general path if that
binding later holds an ordinary object. Rebinding the ref still publishes its
version. The reference checks that editing ref text/attributes leaves an
identity-only effect asleep.

Phase 8 sources also reuse these mutation emitters. Their optional payload
readers are shared by direct call observation, possible-builder observation and
watched roots. A completed payload edit calls the data runtime's existing
`notifyResolvedValueMutation` hook before committing the binding's version.
Unlisted methods retain the general observer; no new method list decides source
semantics (`sources.md`).

Phase 9 imports reuse the same mutation plans. Imported bindings have no writable
local version: mutation helpers notify the actual data roots. Local/imported
targets of one call merge into one observer. Namespace targets supply separate,
guarded export-value reads, preserving native identity without reflecting over
uninitialized cyclic exports (`linking.md`). A call to a `@auwla/*` export
(`mount('root', App)`) never edits the values it receives, so it adds no
imported observer. Before 2026-10-28 every application entry emitted an empty
notifier and an observer around `mount`.

Each contiguous group of batches from the same application enters one kernel
commit. First-mark order is retained across interleaved applications; the kernel
orders parents before children within a group. A weak per-application entity
index connects batches to the kernel's generic `onEntityRender` hook. A write is
acknowledged when its entity starts rendering, including explicit entity and
descendant renders. A parent marking an already queued child therefore does not
cause a duplicate update, while a later sibling writing an already rendered child
still schedules another update. Entity and render callback objects are unchanged.

Each batch remembers the creating application's index. It enters the index
on the first write left pending. A synchronous commit consumes its own batch
before scheduling the render. A component that only receives props through
that path needs no index entry. Disposal also skips deletion from the
computation and mutation-root registries if the owner holds no entries.

Unfinished batches share one recovery callback that captures no row. Completed
batches leave its pending set immediately. Recovery reserves a continuation before
entering opaque observation or rendering, so a failure cannot strand remaining
rows or applications. Only the first batch is consumed before observation;
remaining batches stay recoverable if observation itself throws. Helpers live on
the batch prototype, while public methods remain bound for use as callbacks.

The native 200-row check renders every row with one kernel commit and one queued
recovery after a successful listener (previously 200 commits and 201 callbacks).
The retention check holds that callback without running it and verifies completed
row data can be collected. Both compiler modes also check a constant callback
budget during the authored fixture's 100-row edit. These work and liveness checks
do not establish a timing improvement or resolve the reported VM OOM.

The subsequent same-compiler ABBA runner check shows faster component-row updates
in both orders, with mixed clearing and inline-row results (`optimize.md`,
"Implementation order after Phase 6"). The full shared-code audit passes all
95 runtime tests and 248 compiler unit/native tests; comparison cases retain only
the existing 100 Phase 7/8 failures (`../status.md`).

Simple assignments and updates call a generated helper **after** the native
operation succeeds; the helper returns that operation's value. Logical assignment
uses its native short-circuit condition, so a skipped assignment does not bump a
version. Destructuring uses private setter targets at the original target's lexical
scope, while JavaScript still evaluates the pattern, defaults, rest and result.
Each completed target reports separately: a later throwing getter cannot hide an
earlier write. Loop targets report each completed assignment.

Const targets use generated accessors: compound updates read and coerce the
current value, and the setter checks the binding's temporal dead zone before
calling runtime `rejectConstAssignment`. The runtime throws TypeError, unaffected
by an authored binding named `TypeError`. This preserves authored write errors
when a derived const uses writable compiler storage, and avoids bundlers rejecting
the generated program for a direct assignment to a const. The same write emitter
supports silent version bumps for direct memo replay; callbacks created there
keep their normal commit helpers.

Writable memo targets with takeover candidates use the derived feature's store
accessors instead of a second write wrapper. Native JavaScript still evaluates
assignments, updates, loops and patterns; each successful target store decides
whether to mark takeover and notify. Writes during that owner's setup/replay build
the value without taking over, and taken targets ignore replay stores while sibling
targets remain active (`state-and-derived.md`).

An event site with a replaceable handler installs its value through `setListener`
(`packages/runtime/src/setters.ts`): it installs nothing for a value that is not a
function (removing a previous listener), and wraps a function in the component's write
batch. The installed listener forwards to the site's current handler, so a new function
replaces the handler in place rather than removing and adding the native listener
(`wiki/compiler/handlers.md`, `packages/runtime/tests/listener-swap.test.ts`).
A site installed just once uses `setFixedListener` and the same batch
wrapper without allocating a forwarding record. This includes a proven
local listener in a compiled leaf row. Its binding stays fixed while the
props it reads can change. A callback supplied as a prop can itself change
and keeps forwarding. Inline row function literals keep their shared
native listener. A changing site keeps the installed listener for the next call
(`core/emit/sites.ts`).

Native listeners preserve their receiver, arguments and return value. Their outer
return flushes pending writes, even with an immediate test scheduler; nested
listeners do not flush an intermediate value. Listener depth is shared across
batches: an event that changes shared state flushes every pending consumer at its
outer return, including consumers in another application. Per-batch depth still
controls that batch's direct flush. The cross-application nested-listener runtime
test verifies neither consumer renders early and both render once on return. Timers and
promise callbacks use the queued microtask boundary. Setup writes seed values;
`beginMount` then records render-time invalidations without scheduling unfinished
sites. `activate` settles remembered changes after every site is ready.
A batch marked while a commit renders another entity, such as a row component given new props by
its parent's render, joins that commit (`committing`, `runtime/src/kernel.ts`), whose drain renders
it in its next pass. Before, the mark waited for the microtask after the parent's task: the rows
showed the old props for a task, a frame under a frame scheduler, and took a second commit. A mark
from the entity's own render keeps the pending path (`tests/scheduling.test.ts`). The comparison
cases run updates synchronously; `SCHEDULER=deferred` runs them in a microtask, as a browser does.
A component with no state has no batch, and its handler is wrapped by `batchlessListener`, which
counts as a listener: its writes to other owners (module state another component shows) commit
as the outermost handler returns, not a microtask later (`tests/scheduling.test.ts`). A function
handed to other code commits as it returns too (below, "Callbacks").
Notifications retain the originating application
and entity identity, so a delayed callback cannot update a replacement instance.
Error recovery resets the listener depth at the next microtask without adding
`try`/`catch`/`finally` around authored code.

Direct property assignment/update/delete now bumps the root binding's version.
Native member targets notify each successful pattern/loop store independently;
computed keys convert once before the RHS. The mutation emitter starts from the
authored member's receiver and key and applies rewrites to each child. This keeps
the target assignable when source readiness wraps the whole property access as a
read, as with a member ref on a component prop. A mutation never takes over the root
binding or makes a const assignment illegal. Definite property builders replay
silently with their inputs. Three comparison cases in `cases/handlers.mutations.test.ts`
verify derived readers, retained edits and body replay. Opaque receiver/argument
calls now observe data before and after the native call. Descriptor snapshots
avoid unused getters and include cycles, symbols, hidden fields, Map/Set, Date
and binary data. A throwing call is completed at an authored catch boundary or
the next microtask. Calls retain their native result and receiver.

A name that is not state can still hold state's objects: `const row = rows[0];
row.label = 'b'`, a row's `item.done = true`, `first().label = 'b'`. Those edits go
through the same runtime helpers with no version of their own, as an imported
value's do (`features/handlers/plan.ts`, `aliasBindings`, `planCallRootedEdits`), and
the alias index finds the state holding the object. A destructured name counts
the same as a plain one, judged by the declaration or parameter that owns its
pattern (`patternRoot`). Examples: `task` in an `entries()` row
`([index, task]) => <li/>`, `{ task }` taken from a row object, and
`const [first] = rows`. Before 2026-11-11 such edits changed the object and
nothing showed it (`features/handlers/aliases.test.ts`, both modes). Not
included: a value the function just allocated and has not passed on
(`isFreshLocal`), and an event listener's parameter, the event
(`compiled-calls.ts`, `reportsThroughParameters`).

**Self-reporting calls** (`../../wiki/compiler/handlers.md`, step 1, 2026-12-05). A function's parameters,
plain or destructured, are aliases too, so a compiled function reports every edit it makes
through them: stores, deletes and known edits through the barriers, a foreign call it hands
them to through its own observation. A call of such a function therefore takes no snapshot
(`features/handlers/compiled-calls.ts`). Its plan is marked `compiled`, and it emits
`observeCompiled(reads, notify).finish(call)`: the runtime compares the edit clock before and
after, and only if it moved asks `mutatedSince` of each read. When every read it would notify
is an alias (the no-op notifier) it is a plain call. A callee qualifies when `ownFunctionOf`
resolves it, it lives in a module compiled for the browser, it is not `async`, a generator or a
function returning JSX, and does not read `arguments` or call `eval`. A package's value among what
it is given is passed as the third argument of `observeCompiled`. Before, a plain function's parameter was left to its caller, which snapshotted
everything the call reached; in the application benchmark that was the whole state, three
times per interaction. Plain functions' alias plans also get the known-method lowering
(`optimize/methods.ts`, `loweredOutsideOwners`), so `p.items.filter(f)` stays a plain call. A
known method given only inline compiled callbacks is a plain call too (`callbacksAccountedFor`,
`reportsItsEdits`): the callback reports its edits, and a foreign call it makes is observed
there. A host constructor (`new Map(entries)`) only reads its arguments. Besides an event
listener, a host element's `ref` callback and an `addEventListener` listener receive a node
or an event, so their parameters are not aliases.

**A call handed no data takes no snapshot either** (2026-12-25). `pen.fillRect(x, y, 20, 20)` on a
canvas's context is observed with `observeMutation`, as nobody compiled `fillRect`. It is handed
numbers and a handle (`runtime/src/handles.ts`), so it can edit nothing the caller sees. The runtime
then compares the reads alone after the call, on the same stack as compiled calls
(`holdsNoData`, `mayEdit` in `runtime/src/mutation.ts`). In Lynx's engine, which only interprets, such a call
went from 55 to 25 µs, and an app that draws makes thousands. A store into a handle's field looks for no
other root that holds it, as the walk never enters a handle. Tests: `packages/runtime/tests/mutation.test.ts`.

**Names nobody has a clock for are handed over as they are.** In a plain function, `context` and `size` of
`context.fillRect(0, 0, size, size)` are aliases: their notifiers do nothing, and as nothing writes them again before the
call is done, their readers would only read what the call was given. So such a call emits
`observeAliases([context, size]).finish(call)` instead of two arrays of functions (`isPlainAlias`,
`features/handlers/mutations.ts`). The runtime observes it only if one of the names holds data. A name that is
assigned again anywhere, or one with a notifier, keeps `observeMutation` for the whole call.

For `const store = new Store()`, a simple setter can also report its own
write. The proof requires a private class with literal data fields, an implicit
constructor and methods that only copy a parameter into an own field. Every
use of the instance must be a supported field read or direct method call.
Inheritance, a method replacement, exposing the constructor or receiver,
dynamic scope and unproven exports keep ordinary observation. A field value
can escape and later change. Its own edits still go through the normal barriers.
With a module notifier in the client, the receiver write uses `ownedTarget`.
Its fourth argument marks a private receiver. Replacing the field advances
the write epoch and publishes the binding version. It leaves the mutation
clock for shared objects alone because no row or prop can hold that receiver.
The runtime still updates indexed roots and tracks edits to the field value.
Other owned writes retain their object stamp.
Request-owned state keeps the ordinary receiver barrier. A changed proof is a
cross-module dependency for [incremental builds](project.md).

Cases: `tests/cases/handlers.compiled-calls.test.ts`; runtime: `packages/runtime/tests/compiled-calls.test.ts`.

Component roots are watched by object identity through data fields; changed
objects notify aliases and shallow copies that actually share them. Disposal
removes those roots. Classification keeps potential source roots reactive, while
runtime identity decides which versions change. A read is a potential root only
when its value can become part of the mutated binding (`features/state/classify.ts`,
`mayFlowIntoValue`; the server's request ownership asks the same question). Seven mutation
comparisons pass.

**A read flows unless the compiler proves it is dropped.** Walking up from the read, each step
must either pass the value up without running code with it, or drop it, again without running
code. Any other step keeps the read, including a node no rule names.

- **Passes:** parentheses, type assertions, `?.`, `&&`/`||`/`??`, a conditional's branch, a
  sequence's last expression, and a read of a sealed literal's own data property
  (`core/resolve/sealed.ts`). A sealed literal is a module binding with these properties:
  - it is declared once with a plain object literal: no accessors, spreads, computed keys or
    `__proto__`;
  - it is not exported and never written;
  - every reference to it only reads one of its own keys.

  An own data property is found before any prototype, so the read runs no code.
- **Drops:** `typeof`, `!`, `void`, `===`, `!==`, a conditional's test, an expression a sequence
  discards, and a conversion (arithmetic, `<`, `==`, template text, `++`) of a value
  `conversions.ts` proves a primitive (`runsNoCode`): a literal, an operator's result, a binding
  that only ever holds those, or a sealed own property holding one. A primitive converts without
  calling any method.

Nothing else is proven, so everything else keeps the read:
- **Calls:** as an argument or as a method's receiver.
- **Stores and hand-offs:** assignments and defaults, tags, spreads (iterators), `await` and `yield`.
- **`in` and `instanceof`**, on either side: `Symbol.toPrimitive`, `Symbol.hasInstance`, a proxy's
  `has`.
- **Other property reads:** even literal data inherits from `Object.prototype`, which may hold a
  getter, and an own property can be replaced through an alias the compiler does not follow.
- **Conversions of any object:** its own hook, one a proxy's `get` trap or a name built at run time
  supplies, or a replaced `Array.prototype` or `Object.prototype` method.
- **Calling a function:** `let rows = build(3)` may get back data `build` holds, so an edit of
  `rows` keeps `build` reactive. Closed lists rely on that (`optimize/closed-lists.ts`,
  `candidate`). Request ownership does not own such a function: it holds nothing a render could
  copy. It follows what the function reads instead (`server.md`, "Request isolation").

So `const local = value * LIMIT` with `const LIMIT = 3` leaves `LIMIT` alone. `v.length <=
settings.limit` drops a private `settings` that nothing else reaches. An exported `limits` stays
kept in `v.length <= limits.title`, since another module may alias it (`request-dom.test.ts`,
"owns a literal reached through ...").

Until 2026-12-04 the rule was the reverse: the walk dropped a read at the first operator and listed
what still hands the value on below it. Then the reversed rule trusted helpers that were not proofs:
a scan for conversion hooks, and literal data's inherited methods. Each review round found one more
way JavaScript runs code with an operand (an assignment, a tag, a method's receiver, a getter,
`valueOf`, an iterator, `in`, `instanceof`, a proxy's `get` trap, an inherited getter or conversion).
Each has a two-render fixture in `request-dom.test.ts` ("follows a value handed on ..."). The read
is asked of the file that holds it (`toolchain.md`).

For reactivity, `conversions.ts` (`mayRunCode`) still trusts literal data, functions, markup and the
host to convert with built-in methods. When no module names a conversion hook, it treats every value
as converting without the program's code (`wiki/open-work.md`, D38).

Finding the roots that share an edited object must not cost the size of all
mounted data on every write. The runtime keeps, per root, the set of objects it
reached when it was last walked (`Reach` in `runtime/src/mutation-roots.ts`, `walk`
in `mutation.ts`). A compiled store adds what it wrote.
A store that may drop an object marks the set stale, and so do a delete and a
receiver write. An opaque call or an uncompiled setter forgets the set of each
root it touched. So a miss is exact.

A root that now holds another value, within a turn, is extended from that value
rather than walked again: objects already in its set are linked to where they
were found and not descended into, since what they hold is in the set too. Only
new containers are read. The set is then stale. After 16 extensions the next one
walks from scratch, which bounds what the set keeps (`wiki/compiler/handlers.md`, step 2b).

The set records, for each object, the container and key it was last found under
(a store and a `push` or `unshift` record theirs). A hit on a stale set is first
checked up those links against the data as it is now, each by its own data
descriptor, to the root's value. When every link holds, the root still reaches
the object. When one does not, or the object came through a Map or Set entry or
an edit that did not say where, the root is walked again before notifying. So a
removed object never notifies its old root.

An edit of a root's own value is a hit even when its set is stale, so only a hit
on an object the root may have dropped is checked. A known array method edit
(`editArray`) records the objects it may add, its arguments, and marks
the set stale, instead of forgetting it. Dense shared data roots can reuse that
reach across consecutive structural edits. Component roots release stale index
memberships after a completed update, as described below.
Receiver edits record the exact insertion argument interval. Reaches with
accessors or array holes are forgotten instead: native calls can materialize
values that their data descriptors did not contain. The next lookup discovers
those new aliases without invoking unused getters (`optimize.md`, "Method calls").

For cached list callbacks, `rowNeedsEvaluation` treats an incomplete traversal
as a reason to recompute. A failed inspection alone does not notify state readers.
See [row reuse](optimize.md).

Component roots are also indexed by the objects they reach. A component can mount
one per instance, so 10k rows would mean 10k roots. A store looks up only the
roots holding the edited object, rather than visiting every mounted component:
update 10k spent 3 s in that loop (1,000 stores × 10k entities). The index may
keep extras, which the reach check rejects. A new root, or one after an unknown
edit, is walked before the next lookup.

A root can name the fields its component reads (`fields`). An edit to any other field of the
object it holds is not a change for it (`optimize.md`, "Read fields").

Only `watchMutationRoots` creates the per-application index. Alias checks
can skip component candidates while it is absent or empty. Shared module
and factory roots still receive notifications, including before the first
component starts watching and after the last one leaves. Checking an
update or releasing an entity does not allocate a missing index.

A root whose binding was reassigned has already marked its own component, so the
emitted `_update` re-checks that component's roots (`checkMutationRoots`).
Each indexed root records the buckets it joined. Disposal detaches those
memberships and clears its cached reach, so long-lived data does not accumulate
dead root records. Rebuilding a root first detaches its previous graph; an
interrupted rebuild stays pending for the next lookup. Completed component
updates also detach changed or stale graphs before their lazy rebuild, extended
ones included, so no membership outlives the update that dropped its object. Opaque
edits can forget the reach before that update, and still release its old buckets.
Reflection that disposes an owner cannot reattach its dead root.
The 200-cycle mount/dispose regression leaves zero memberships (previously 200),
and the remaining native checks verify that current aliases still notify.
Reading every root on every store is not needed. Components with no roots
register none. Module and factory roots have an index of their own, built the same
way: an edit looks only at the shared roots that hold the edited object. They are
not always few. An app with a store per page and a cache of rows had enough of them
for the look at each to be most of the work of building a long list. A typical write
(`row.label = x`) costs two index lookups and one check per holding root.

A shared root has no component whose update re-checks it, so three things keep its
index right. A compiled assignment reports itself and re-checks the roots of its
binding (`checkSharedMutationRoots`). An assignment made while a component builds its
own state publishes nothing (`noteOwnOutput`), so it sets `unreported.writes`, and the
next edit checks every shared root once. The slots are kept by list and place, without
holding the list, so a factory's roots go with its instance (`dropShared`).
Tests: "finds a shared root whose binding was written while its state was being built" and
"looks at no shared root that does not hold the edited object" (`packages/runtime/tests/mutation.test.ts`).
Known limit: uncompiled code that adds an object to watched data outside an
observed call is not seen until that root is walked again.
Shared writes also check the identities of already cached native bindings and
release a reach whose value was replaced. Shared derivation refresh calls the
same check after replay, since it can replace a value after its input write
published. These checks read native storage, without walking data or invoking
unused accessors. Native GC checks cover reassignment without a later mutation;
compiled checks cover collection after a lazy refresh in both modes.

An opaque call takes one shallow snapshot of each object its reads reach, before
and after. A read is notified when one of its objects changed or the read now
gives another value. This answers the same question as a deep snapshot of each
read, without taking two more.
An `async` call returns its promise at its first `await`, before the edits after
it. So `finish` given a native promise reports what changed so far, keeps the
observation pending, and watches the promise's end on a side chain; each resume
after an `await` recovers pending observations, and the end is the final check.
The caller gets the call's own promise back, so an awaiting caller still catches
its failure. The side chain marks the promise handled: a call its creator keeps
quiet (a cancelled server action) stays quiet, and a failed async handler nobody
awaits is not reported as an unhandled rejection. While it awaits, a read that now
gives another value is not blamed on the call (it cannot rebind its caller's
variables), nor is an object another edit reported since the last check. Only a
native `Promise` counts: a `$fetch` resource can have its own `then` and comes back
unchanged. Cases: "an async call editing an argument after await", "edits between
two awaits", "a rejected async call" in `tests/cases/handlers.mutations.test.ts`;
runtime: the two async tests at the end of `packages/runtime/tests/mutation.test.ts`.
Before this, `async decide(row)` that set `row.status` after an `await` updated the
row but not a list filtered by status.
Completed observations immediately clear their read/notification closures,
values, reach sets and snapshots, including when a caller retains the completed
handle. Successful calls do not leave those payloads alive until recovery runs.
Mutation recovery queues once per application turn, using that application's
runtime. An abandoned call stays strongly reachable until its first recovery;
after that it uses a weak reference while a native awaiting caller retains its
own handle. Notification-wave recovery also queues once per turn and does not
capture completed subscriber sets. The retention tests hold recovery callbacks
without running them, cross task boundaries, force collection with bounded
retries, and check weak-reference liveness; they do not infer leaks from timings
or a heap-size threshold.
The notification-wave fixture creates its payload in a separate task, keeping
possible dead temporaries off its awaiting test frame. Its collection assertion
still runs before the held recovery callbacks, so they cannot hide retention.
Receiver writes through `this`, private fields and `super` now report changes to
their receiver's roots. Module/factory versions and shared roots notify subscribed
consumers (`state-and-derived.md`). A shared binding's watched root and its edits
use one notifier function (`shared-dom.ts`, `_mutated_x`). An edit made through
that binding (`data[i].label = …`) has already notified it, so `notifyAliases`
does not walk that root when it has no current reach: after `data = buildData()`
the first edit no longer reflects over all 10k items. The root is walked when an
edit through another binding needs it, as any unwalked root is. A component's
roots name their binding's edit notifier as `direct` (`core/emit/dom.ts`), so the
same holds for component state: an edit through `data` neither walks `data`'s
root eagerly nor notifies it twice. Proxy-specific reflection behavior still needs
coverage.

An edit is told to every live application of a page (`editedApplications`,
`runtime/src/mutation.ts`), not only to the active one. Past an `await` nothing says
which application the code belongs to, and the page's first one is active. An edit there
to an object that a component shows (`const shown = chat.messages.find(…); shown.id = saved.id`)
was missed by any other: a native app, which has its own (`universal/lynx/mount-app.ts`),
and a piece of a page that a server rendered (`page-bindings.ts`). A server keeps each
request's application across an `await`, and an edit there stays in its request.

The snapshot costs the size of the data the reads reach: about 70 ms per call on
10k rows, even for `items.slice(1)`. With optimizations on, a method the compiler
knows takes no snapshot: a read is a plain call and an edit goes through `editArray`
(`optimize.md`, "Method calls"). Only an unknown call pays for one.

Three more calls take none, because observing them could never find a change:

- a call whose receiver is a ref that can only hold a node (`el?.focus()`): the name is
  declared empty, never written, and only given as `ref={el}` on host elements. A snapshot
  does not look inside a ref's node anyway. A component's `ref` is an ordinary prop, so it
  does not count;
- a method called directly on a `$track` handle with no arguments (`tracked.refresh()`):
  it is the data package's, and what it changes shows through the handle's tracked reads.
  `tracked.data.touch()` reaches the payload and is observed;
- a step of a derived value that can edit nothing and writes none of the values it was
  suspected of building (`visible = notes.filter((n) => n.title.includes(q))` for `q`). Only
  the observation goes: the plan keeps the step, so what waits for it still waits, and the
  flags that would have recorded a change stay false (`MemoGroupPlan.idleBuilders`).

**A step that hands a value to the program's own function asks the edit clock** (2026-12-31). In
`const rows = rowsOf([...thread.messages, ...written])` the call may have built `thread` or
`written`, so the step was observed with a snapshot of both: every message, walked before the call
and again after it. On a phone that took a quarter of the time a chat of 2,000 messages needed to
prepare its rows (250 of about 1,000 ms), though `rowsOf` only reads. Where compiled code is the only code that
can edit an object in the step, it reports its edits itself, so the step emits `observeCompiled`
(`optimize/methods.ts`, `onlyReportedEdits`; `MemoGroupPlan.reportingBuilders`). The snapshot stays
where the step edits something itself (`rows.push(…)`, `user.name = ''`; nothing reports those
while a component is set up), calls something nobody compiled, or may build a library's value or a
private store. Cases: `tests/cases/state-and-derived.builders.test.ts`.

A program with no other unknown call then leaves the snapshot code out of its bundle.

Shared mutation notifications carry the exact written binding key. Hidden-read
collectors exclude that computation's own outputs, while other shared inputs
remain subscribed (`state-and-derived.md`). Call wrappers composed at module and
component scope preserve callback instrumentation through authored copy origins
(`core.md`).

Before each native `await`, the operand evaluates once and pending write batches
flush even inside nested listeners. The same value then reaches native await;
resumption schedules observation recovery for calls whose arguments suspended.
Observations retain updated baselines across recovery rather than becoming
permanently closed before the actual call. Abandoned observations use weak
references after their guaranteed recovery microtask. Shared async owners leave
their setup scope when suspending, so their caller can continue building.

The Phase 3 gate passes under the agreed view scope. A native regression covers
Object.setPrototypeOf, Object.defineProperty and Reflect.deleteProperty without
invoking an unused getter.

Snapshots and alias scans use reflection, so a proxy's reflection traps can run; a browser offers
no way to tell a proxy apart without asking it. A trap that throws, or a revoked proxy, must not
stop the app, since only the compiled code asked: one such object is a leaf with no data to
watch (`reachable`, `snapshot`, `editedBelow`, `storeEdit`, `ownField`). Before this, one revoked
proxy in watched data made every later handler in the app throw. Cases: `tests/cases/handlers.test.ts`,
"does not stop the app".

Nested-block storage, shared storage and explicit await boundaries are built.

A `WeakMap` or `WeakSet` cannot be listed, so a snapshot cannot see an edit to one. An
unknown call that reaches one reports a change, except during a render, where
`cache.set(key, compute())` only fills a cache and reporting would loop. So
`labels.set(token, sameValue)` re-runs an effect reading `labels` on the compilers but
not on the reference, which counts real edits by wrapping the native methods. Cases:
`tests/cases/state-and-derived.test.ts`, "a weak collection".

### Callbacks

A function that writes state and is handed to other code (a subscription, a timer, a listener
added with `addEventListener`) commits as it returns, as an event handler does
(`features/handlers/callbacks.ts`). Before, its writes waited for the recovery microtask, so
`emit()` followed by a read of the page showed the old value (`tests/r20-cleanup.test.ts`). A
function qualifies when a planned write or edit is in its own body, or it calls by name a
function that qualifies, and it escapes (`core/resolve/escapes.ts`). Not a component, not a
function holding its own state (`emitShared` builds its body and rewrites its returns, and its
copies map back to the authored returns, so the final copy would take that rewrite back), not an
element's `on*` handler (`setListener` wraps those) and not a generator. A function only ever
called directly belongs to its caller's stretch. In a program with foreign code a function also
qualifies, writing or not, when foreign code may call it or run in it and it may begin a stretch of
its own; one foreign code may call also takes its parameters and gives back its return values
(below, "State foreign code keeps").

It leaves where it ends. A `return` inside a `try` or `catch` with a `finally` ends after that
`finally`, which may still write (`try { count = 1; return; } finally { count = 2; }` showed `1`):
the `return` sets `_returning`, and the outermost such `finally` leaves at its end. A `return` in a
`finally` replaces the first and leaves itself. An async function ends its synchronous stretch at
its first `await` (or `for await`), or at its return when it has none (`async () => { count = 1; }`
waited for the microtask); after an `await` it runs from a microtask, which the recovery microtask
commits. Such a function leaves through one flag (`leaveCallback(value, _open && !(_open = false))`),
so it leaves exactly once however it ends. Found by a review on 2026-11-10.

The body is instrumented rather than wrapped: `enterCallback()` first, `leaveCallback(value)` at
each return and at the end, so the function keeps its identity (`removeEventListener(receive)`
still finds it), name, length and hoisting. The replacements are registered on the authored
nodes before components are composed and hold the authored body, so `copy` applies the other
features' replacements inside them. The new body is built on the body's existing replacement when
there is one: source readiness declares per-call records at the top of a body that builds a value
from a source (`sourceReadinessStorage`), and before 2026-11-12 the instrumented body dropped them,
so the function used them undeclared (`features/handlers/callbacks.test.ts`; found lowering `$routed`,
`routes.md`). In the runtime the count is the listener count. The
outermost return does not commit inside a component's setup, render or effect (`isBuilding()`): a
callback run there (`items.forEach((item) => total += item)`) leaves its writes to that commit.
A listener that belongs to no batch schedules the recovery microtask on entry, which resets the
count if it throws (`enterListener`, `runtime/src/write-batch.ts`). Tests:
`tests/scheduling.test.ts` (a subscription, a listener added and removed by hand, `finally` blocks
nested, returning again or completing normally, a `return` in `catch`, async callbacks with and
without `await`, an async expression body, `for await`, and a callback that throws).

## Rules

- A later callback's actual binding reassignment ends that binding's derivation;
  registering the callback does not. The rule is uniform for known and unknown
  callers, with no callback API name list (`state-and-derived.md`, "Callbacks").

- **Any function that writes a reactive binding is a handler**: an event callback,
  an effect body, a callback ref, a helper called from them, a `setTimeout`
  callback. `capturesOf(fn)` lists the outer bindings it reassigns. Mutation sites
  come from `core/resolve/`.
- **Any expression that gives a function is a valid handler**: an arrow, a function name, a member
  (`onClick={actions.go}`) or a call result (`onClick={make()}`, evaluated at
  render). The old compiler rejected the last two.
- **A handler is a function.** `onClick={open = !open}` is evaluated as the component renders, like any
  attribute's value: it changes `open`, so the component renders again and changes it again, and the page
  stands still with no error. `handler-values.ts` refuses it (`AW-C004`) for every `on…` attribute of an
  element or a component, also as `count++`, `ready && (open = true)` or in a conditional. An assignment
  whose right side is a function, or a call that may give one (`save ??= makeSave()`), stays. In `.auwla`,
  `@click={open = !open}` is right, as JSX+ makes the function.
- **Every method call on state is a possible mutation**, so the state's readers
  update after it. `optimize/methods.ts` _(planned)_ may say a call does not
  mutate (`items.map`, `items.slice`), which skips that update. A method not on
  that list keeps the general path. It is never rejected.
- Passing state to a function the compiler cannot see is also a possible mutation.
- **The UI shows what the console would show.** Writes in one synchronous stretch
  are batched. The UI updates when that stretch ends:
  - when the handler returns;
  - before each `await`, because the handler pauses there;
  - at the end of each `.then`, `setTimeout` or listener callback.

  The user: "it needs to follow how it will appear in the console".

  ```js
  async function run() {
    step = 'uploading';
    await upload();      // UI: uploading
    step = 'processing';
    await process();     // UI: processing  (the old compiler skips this one)
    step = 'done';       // UI: done
  }
  ```
- Each `writes` edge gets a reason id. A site updates only for reasons on its paths.
  This is an optimization (`optimize/reason-routing.ts` _(planned)_); without it the
  general path updates every reader of the binding.
- **An edit through a getter.** `const store = { get list() { return items; } }`, then
  `store.list.push(2)`. A snapshot of `store` never runs the getter, so it cannot see the edit. The
  state a root's own getters read is what such a call can reach, so those are watched as well
  (`stateBehindAccessors`, `features/handlers/plan.ts`), and the known-method fast path, which reports
  to one root, leaves such a call to the general form. Found by replaying the old tests' programs
  (`testing.md`).
- **A row edits module state through its own name.** `let todos = […]` at module level, then
  `todos.map((todo) => <li onClick={() => { todo.done = !todo.done; }}>…)`. The row's edit reports
  itself (`_edited_todos(todo.done = …)`), with no runtime helper to find the state that holds the
  object. In a component, the module state has no version of its own, so the edit reported to the
  empty notifier meant for imports, and the page never changed. Module state's own notifier
  (`_mutated_todos`) now comes from the shared owner (`moduleNotifiers` in `core/emit/shared.ts`).
  Other edits still report through the runtime helper. Found by replaying the old tests' programs.

### Edits are not reads

Reading `lifecycle` to run `lifecycle.push(x)`, or `state` to run `state.count = 1`, finds the
object to edit; it is not a read of what that object holds. `emitMutations` (`mutations.ts`,
`untrackRoot`) reads the edited root binding through `untracked(reader)` for a store, a `delete` or
a known editing call (`editArray(_MD.untracked(_read_lifecycle), "push", …)`). Every other read in
the target stays tracked (the `index` in `rows[index].done = true`), and so do a call that passes
state to unknown code and a known reading call (`items.map(row)`). Vue 3 does the same for array
mutators. Without it, an effect that only writes some state, as the `.auwla` team example's pages
do through `note()`, depends on it and runs again when anything else writes it (now that effects
keep the keys they write, `effects.md`). `mutations.test.ts` checks the output and that a click
elsewhere does not run such an effect; it fails without the change.

**The static inputs follow the same rule** (2026-11-16, `core/resolve/edit-roots.ts`). They counted
the root of an edit as a read, so `const countAtom = atom(0)`, where `atom` runs
`values.set(key, 0)`, was built again on every later edit of `values`: a new key holding 0 each
time, so a Jotai-shaped store never seemed to update. A store with `=`, a `delete`, a known editing
call with no callback, and `set`/`add`/`delete`/`clear` on a binding declared `const x = new Map()`
(or `Set`, `WeakMap`, `WeakSet`, the global constructor) are no input. `+=` and `++` were never
inputs here; a field read, a lookup, a method on what may not be a collection and a call with a
callback stay reads. `edit-roots.test.ts` checks both lists and the store in a page.

**The language's functions that edit what they are given first follow it as well**
(`core/resolve/editing-functions.ts`): `Object.assign(state, patch)`, `Object.defineProperty`, `Reflect.set` and
their like. Both the static inputs and the emitted code ask `onlyEdited`, which gives the first argument where the call is
a statement of its own. `Object.assign` gives the object back, so a call whose result something takes is a read, and what
the patch reads is always one. Without it, a page that ran `begin()` as it opened, with `Object.assign(ride, { km: 0 })`
in `begin`, began again at each step of the ride. `edit-roots.test.ts` and `mutations.test.ts` check it.

**A derivation follows state it edited behind a guard** (2026-11-16, `runtime/src/computation.ts`,
`settleEdits`; `features/state/edits.dom.test.ts`). An edit published while a computation runs
(`publishVersions`) used to count as its own output and leave its dependencies, so
`if (!seen.includes(name)) seen.push(name); return seen.length` in a helper stopped following
`seen` in the component that ran it: neither of two components updated, and a Jotai store that
fills its Map on first use left the component that filled it at 0. Now such an edit stays an input
when the run read the state before editing it (the guard) and again after. An unguarded edit
(`seen.push(name); return seen.length`) still leaves, so an initializer runs once, as JavaScript
runs it; a later run that edits again despite its guard stops following, so two statements cannot
wake each other forever. A binding a build assigns (`noteOwnOutput`, `s = s || {}`) always leaves.

The runtime's alias index (which root holds an edited object, `runtime/src/mutation-roots.ts`) reads
every registered root's value on an edit. Those reads ran inside whatever computation was running,
so an effect pushing to one array came to depend on unrelated roots, such as a page's loading data
source, and ran again when that data arrived: the team example's People page logged
`people:shown, people:left, people:shown` on one visit (found by the user, 2026-11-13). The index
now reads roots untracked (`readRoot`). The JSX+ routes test checks every visit's exact lifecycle;
it fails without the change.

### Edits of a chosen value

`(first ? a : b).n++` names the object it edits only through a choice. A write site was found by
climbing members from a name, so this was none, and the page kept the old value (found 2026-12-24).
Now a value is also followed through what gives it unchanged: a condition's branches, `&&`, `||`,
`??`, a sequence's last value, an assignment, and an array or object literal (`editOfChosen`,
`core/resolve/writes.ts`). An edit it ends in is a site of every name that may be the one, of the
kind `argument`: as a call given both, it may change either, so the edit is observed and only what
changed is reported. That covers stores, updates, `delete`, methods not known to read, and the
language's functions that edit what they are given (`Object.assign(first ? a : b, patch)`,
`Reflect.set`). Other calls need nothing: the program's own functions report through their
parameters, and foreign code is watched by the values it is handed. `const picked = first ? a : b; picked.n++` needs none
of this: `picked` is an alias. It also registers a chosen receiver, `(own ? box : lib)?.attach()`.
Cases: `tests/cases/handlers.edit-shapes.test.ts`.

### Edits through a call's result

`Object.values(counters)` edits nothing it is given, so it stays a plain read. But its result holds
`counters`' own objects, and `Object.values(counters).forEach((c) => c.n++)` edits them through it:
nothing there names `counters`, and the page reading `counters.a.n` never changed (found by
`examples/stress-lab`, "r3 Object.values(...).forEach increments", 2026-11-18). Now, for the host calls
whose result holds their arguments' values (`Object.values`, `Object.entries`, `Object.fromEntries`,
`Array.from`, `Array.of`; `returnsArgumentValues`, `optimize/effects.ts`), a use that edits the result
right where it is used is what the observation wraps (`editedUseOfResult`, `aliased-results.ts`;
`planMutations`, `plan.ts`): a method called on it whose callback is not known to edit no object, or a
member of it written or called (`Object.values(x)[0].n = 1`). Any other use still only reads, so row
reuse over `Array.from(items, row)` is unchanged. The case is `shared: a module function editing
objects it reached through Object.values notifies readers`.

`for (const c of Object.values(counters)) c.n++` needs none of this: the loop's `c` is an alias
(above), so its edit reports through the alias index.

### State a package keeps

A value an uncompiled package made can keep its state where no snapshot sees it, in the package's
closures or private fields. `const store = createStore(() => ({ count: 0 }))` from `zustand/vanilla`
holds `count` in a closure; `store.setState(…)` changes it and leaves `store` as it was, so the
observation saw nothing and `{store.getState().count}` never moved (`examples/stress-lab`, the four
"npm zustand" cases). The old compiler showed it because it re-checked opaque readers every frame.

The compiler marks the names that hold a foreign value (`foreign-values.ts`, `holdsForeignValue`;
below, "State foreign code keeps"). After a call that ran such code, every view that reads such a value
reads it again, once, as the handler ends (`runtime`, `shownMayDiffer`, `noteShownChange`). A call of the
program's own that is observed passes those reads' indices (`observeMutation(reads, notify, [0])`) as
hidden reads, for the same. A site whose inputs hold a foreign value
runs on each update of its owner, and that owner registers to update after such a call
(`core/emit/sites.ts`, `watchShown`). The value is not reported as changed, so a derivation of it
keeps what it computed. That is what the reference does, and what JavaScript does: setup code does
not run again, and nothing it read visibly changed. Until 2026-12-05 the value was reported as
changed, so derivations of it ran again, and a module's `const w = lib.wrap(data)` made a second
wrapper (found by `tests/generator/foreign.test.ts`; cases "a view reads closure state again",
"a module's wrapper is made once").

Not while a computation runs (`tracking()`): a render or an effect calling `store.getState()` would
wake every view of the store, and two of them would keep waking each other. So a `setState` made
synchronously in an effect's body is not seen; one from a handler, a timer, a promise callback or a
module function is. Cases: `runtime/tests/mutation.test.ts`, the cases above, and stress-lab's probe
end to end.

### State foreign code keeps

Foreign code is any the compiler does not compile: an installed package, code run from text
(`new Function(…)`, `eval`, also through `window`), a file the compiler was not given, or a global
no browser or engine defines (`host-globals.ts`), which a third-party script put there (`makeBox`,
`$`, `Stripe`). A value it made can run it again with no call the compiler sees: a getter, a
setter, `valueOf` or `toString`, an iterator. That code can change program data it was handed,
under any name, at any time: `make(state)` returns a box whose getter does `state.count++`.

The runtime finds those changes; the compiler only says where data crosses (`foreign-values.ts`).
No authored read is rewritten for this, so no site has to be found, and none can be found wrong.
The second design (81e1aee0) rewrote reads, and a review found three kinds of wrong site: `typeof`
of an absent global, a snapshot a second runtime consumed, a child kept after its container let it
go.

- **The registry** (`runtime/src/foreign.ts`, `makeTouchable`, `checkTouchable`): every object
  that crosses between the program and foreign code is kept, weakly, with a shallow snapshot, and so
  is everything it reaches: a child foreign code keeps after its container lets it go is still
  there. At each boundary of the app's own code the registry compares what may have changed (next
  point) and reports only what did, as an edit would be, in every live application runtime; what a
  changed object holds now is followed again. Boundaries: a listener's end (batched or not), a callback's end, before an
  `await` and after it resumes, and the recovery microtask after one that threw. After a resume the
  app's code runs a stretch no listener closes, so the recovery microtask the resume queues makes
  its check. A foreign call compares nothing itself: it leaves a check due (["A call is only
  noted"](#a-call-is-only-noted)). A check asked for inside a computation stays due rather than being dropped
  (2026-12-05, the timer cases in `handlers.foreign-values.test.ts`). An edit through a
  barrier keeps a touchable object's snapshot current and makes what it stores touchable
  (`editTouchable`), and so does an observed call reporting an edit of one (`observeMutation`):
  reported again by the next check, from outside the computation that made it, the edit woke that
  computation. An effect adding a new listener to a module's `Set` (which hands it to
  `Set.prototype.add`) then ran forever; the devtools found it in a page with a package import
  (2026-12-06, `handlers.foreign-values.test.ts`). Code the check runs while it reads (a proxy's
  trap) begins no boundary: one did, and each check scheduled the next forever (2026-12-05,
  `foreign-code.test.ts`).
- **What a boundary compares** (`checkTouchable`, 2026-12-24): it follows what ran, not how much the
  packages hold.
  - Foreign code ran since the last check (`foreignRan`): everything touchable, at once, so its
    changes show as the callback returns. The compiler says so where the program names foreign code
    (`namesForeignCallee`): the wrapper of a value coming in is `fromForeign`, a call the runtime
    makes is `calleeOf(f, true)` or `methodOf(o, k, true)`, and `tick()`, which hands and gives
    nothing, is wrapped too. A callee nobody can trace (`props.onPick(item)`) is decided by the
    runtime: it is foreign if it, or what it is called on, came from foreign code
    (`madeByForeign`). A callback called from outside any other code of the app counts once foreign
    code was ever handed a function (`noteOutsideCaller`; `enterCallback` is given something,
    `void 0` for no parameters, in a function foreign code may call).
    What runs with no call in sight is noted as well (2026-12-27, `convertsForeign`, `runsUnseen`,
    `convertsAssigned`): a getter whose value is dropped, `text += box`, `map[box]`, `{ ...box }`,
    `value instanceof Kind`, `key in box`, a loop or a pattern that binds nothing. Where the operand
    itself is wrapped (`touchedAfter(box)`), the store around it stays its own emitter's.
  - Foreign code threw: what notes that it ran stands after what it gives, and is never reached. So a
    `catch` whose `try` may run some notes it, with a parameter or without, and a stretch that ended
    without its check (`stretchOpen`) counts as one in which it ran, at the recovery.
  - The program stored in an object that a package made: a setter ran, if there is one
    (`noteForeignAccessor`). Otherwise it may be a proxy, which nothing tells from the object it stands
    for, and its trap may have changed what the program handed over. So what was handed over is compared
    (`handedOver`), and not what the packages themselves hold: typing in a form that `schema.parse`
    gave reads no schema.
  - None ran: only the 32 objects that crossed or changed most recently (`recent`). The rest are
    compared in slices with a pause between them (`compareLater`), a round taking about a second.
    That finds what foreign code changed on its own schedule, and what a getter did where nothing
    names foreign code (`props.box.value`, a getter it put into the program's state).
  - It ran inside a computation: the slices too. Nothing is compared inside one, and `clsx(…)` or
    `format(date)` in a render would otherwise make every boundary compare everything.

  Every boundary used to compare everything. An app importing a schema library and an icon set read
  943 objects at each click, key press, timer and `await`, 44 ms a time in a phone's interpreter,
  though no foreign code ran in any page change. Comparing also makes no new snapshot now
  (`unchanged`), and a chain's steps are not registered: the program never holds `z.string()` in
  `z.string().trim()` (`onlyLeadsToForeignCall`). The tests in `foreign-code.test.ts` count what a
  boundary reads, so the cost cannot come back unseen. To check that the evidence is complete, build
  the runtime with `SLICE` 0 and `PAUSE` 5000 and run `handlers.foreign-values.test.ts`: one case
  may fail, the getter put into the program's state.
- **Calls that only look foreign** (`callHanded`, `programCollectionCall`): the compiler cannot
  type `sites.set(key, value)` or `element.getBoundingClientRect()`, so it hands them over as
  foreign calls. The runtime knows better when the callee is the language's own `Map`, `Set`,
  `WeakMap` or `WeakSet` method on a collection that is not touchable (and not a proxy the program
  made), or a page read that runs no script (`getBoundingClientRect`, `getAttribute`, `matches`,
  `closest`, `querySelector`, `contains`, `getComputedStyle` and a few more) on the page's own
  object: no foreign code runs. The collection's method looks at the one entry it is about before and
  after (`callCollection`), so it costs the same whatever the collection holds. Each such call used to
  compare every touchable object first and register what it stored or returned; the devtools'
  recorder, putting every note of a documentation page into maps and measuring each part, took
  13 seconds to start a recording (2026-12-06, `foreign-code.test.ts`). A touchable collection
  still takes the full path, so what it stores becomes touchable.
- **The framework's own records are handles**: site notes (`site-notes.ts`, `note`) and the lists
  the inspector returns (`hot.ts`) are never compared or walked (`handles.ts`). The devtools read
  every note on the page; as values from the runtime, a package, each became touchable, and every
  boundary of the app's code compared thousands of them while the devtools were on.
- **Where values cross** (`foreign-crossings.ts`): the runtime registers the values themselves,
  never the names that led to them, since an argument can be any expression
  (`remember(current())`). What a call hands is registered once, after everything the call
  evaluates and right before it runs, because registering reads, and reading a proxy foreign code
  made runs its traps: never between two arguments or two steps of a spread (a seventh review,
  2026-12-05). So the runtime makes such a call (`callHanded`, `constructHanded`, `tagHanded`) from
  what the program's code found, in its order: the callee, or the method read from its receiver
  (`methodOf`), then every argument evaluated into an array (a spread iterated there, as the call
  would), then the handed values registered, and the call made with the `Reflect.apply` and
  `Reflect.construct` the runtime kept when it loaded, never what `Reflect` holds by then. Handed only a
  number, as in `log(rows[5].id)`, foreign code can edit only what it was handed before: `rows` is not
  registered. A receiver is registered unless foreign code
  certainly made it (`certainlyForeign`): `(own ? box : lib).attach()` may be called on `box`,
  which no name registers any more. A name filled in later is foreign code's when every value it is
  given is, or is a placeholder (`let sdk = null; … sdk = lib`), decided in the program's own module
  that defines it. One that may also be given the program's object, or whatever a parameter holds,
  is not. On `sdk.log(rows[5].id)` with a module's `sdk`, the module's plan and the component's meet
  on one call, and the later one finds it handed over already (`handedCalls`, `mutations.ts`). An optional call stays the
  program's own, since its chain may skip it. It registers its arguments itself, and says when it is over
  (`mayBeSkipped`): `calledOptional(sdk?.log(...handedArguments([rows[5].id], [0], true)), true)`, with `true` where the
  program names the callee as foreign code. That needs a receiver that is registered already. For `box.tick?.()`, `super.save(row)`
  and a call containing markup, what the call names is registered around it: `aroundHanded(box, row).finish(…)`. Where the chain goes on after such a call
  (`sdk?.track(x).catch(f)`, `list?.push(x).toFixed()`), its optional link is tested first, so
  the wrapper cannot end the skip (`core.md`, "Optional chains").
  Tests: `foreign-code.test.ts`, `mutations.test.ts`, `handlers.foreign-values.test.ts`. Where the
  runtime cannot make the call as written (an optional
  chain, which may skip it, around the call or inside its callee, as `(sdk?.methods.send)(…)`,
  which still evaluates its arguments before it fails and otherwise keeps its receiver;
  `super`; a direct `eval`), the call stays the program's own and its
  arguments go through `handedArguments`, which registers them once all are evaluated and gives
  them back to spread from an iterator of its own. A call containing markup, which its emitter
  owns, keeps its node: each crossing argument is wrapped in `touchedByForeign` where it stands.
  Other crossings are wrapped in `touchedByForeign`, which gives its value back unchanged, only
  where a value is passed or received: never around a name, an assignment target, a callee, the
  operand of `typeof`, `delete` or `++`, or a link inside an optional chain; a callee is found
  through parentheses and the chain it ends (`(sdk?.methods.send)(…)`). Going out:
  the arguments of a call, `new` or tagged template whose callee may be foreign code (spread ones
  too) and the receiver it is called on, the arguments of a host function given a foreign value
  (`Object.assign(lib, {…})` runs its setters), what is assigned to a foreign object's member, to a
  global through the global object or to an undeclared global. Coming in: such a call's value and
  that of any call given a foreign value but the program's own functions, a member read of a
  foreign value (a getter's result), a read of an unhosted global, an `await`ed foreign value, what
  `for … of` takes from a foreign iterable, what a destructuring of one binds (`touchedAfter`), what
  a `catch` receives from a `try` in which foreign code may run. A call that may edit state
  is made where such edits are planned (`observedCrossing`, `mutations.ts`). The host's own objects are never values to
  register (`window`, `document.body`): handing `window['sdk'](item)` once registered the global
  object as the receiver, and every boundary then compared the whole page. Temporary inline data
  containers (`{ timeZone: tz, hour: 'numeric' }`, `[a, b]`) and fresh host constructions
  (`new Date(time)`, non-escaping `const fmt = new Intl.DateTimeFormat(...)`) are likewise never
  registered as wrappers on `touchable` because no reactive root can hold them: `callHanded` /
  `handedArguments` encode negative indices (`-1 - i`, or `receiver = 2`) to register only own
  property/element values (`makeValuesTouchable` / `touchedValues`), and fresh host constructions
  register only their crossing constructor arguments, avoiding built-in whitelists.
- **How foreign code gets in** (`foreignSources`): a package's import, a global no host defines, code
  from text, `import('lib')`, and a module passing a package on (`export { sdk } from 'lib'`,
  `export *`, `export * as`), found through any number of the program's own barrels
  (`outsideSpecifiers`, `core/resolve/exports.ts`). Until 2026-12-24 the last two did not count, so
  a program with nothing else foreign was compiled as having none, and what the package changed
  later stayed old on the page. An `import()` whose name is worked out as it runs may load
  anything, so it counts. One of the program's own module counts if an export of it may hold a
  foreign value, as a namespace import of it does. One whose result is dropped
  (`await import('./theme.css');`) does not, as `import './theme.css'` does not, nor the
  framework's, nor one the compiler wrote for a route's lazy page (`isRouteModuleLoad`). Tests: `handlers.foreign-entries.test.ts`, `foreign-values.test.ts`.
- **Which calls are foreign code** (`handsToForeign`): unless known by name (`wiki/rules.md`,
  rule 3): the program's own functions (an inline function called at once too), an object
  literal's method nothing replaces (`programMethod`), the host's functions (`hostPath`, which looks
  through the global object: `globalThis.sdk` is the global `sdk`, which no host defines; a member
  of a browser object is the browser's unless the program writes it, lets the object escape, or
  runs code from text, with no list of what browsers define: `hostMember`), the
  framework's (`@auwla/…` and the configured `runtimePath`) and what a framework call returned, a
  known method of a value foreign code did not make, and a promise's `then`, `catch` and `finally`.
  A callee that may be either (`ready ? save : sdk.save`) is foreign if either is.
- **Functions foreign code may call** (`mayBeCalledByForeign`, `callbacks.ts`): what foreign code
  passes in (the parameters, and a non-arrow function's `this` and `arguments`) and what it gets
  back become touchable. A function that may begin a stretch of its own (a timer, a listener) and
  in which foreign code may run ends with a boundary (`runsInItsCaller`, `mayRunForeignCode`).
- **Sources** (`watchedSources`): what a module's package imports and the unhosted globals it reads
  hold, read again at each check (`watchForeign`). A global is read through its property descriptor
  (`globalData`), so watching it runs no getter; by its own name only where the module reads it so,
  which no binding of the module shadows. A name only called is not watched.
- **What registration runs**: the walk reads descriptors, never a getter, and a promise is not
  followed (a `then` would mark its rejection handled); what it resolves to crosses where the
  program awaits it. A proxy the program made (`new Proxy`, `Proxy.revocable`, also through the
  global object) is never inspected: its target is registered instead, since what foreign code does
  through it reaches the target or runs a trap the program wrote, which reports its own edits. To
  know the target, the runtime makes the proxy (`constructedProxy`, `calledRevocable`) from exactly
  what the program's code found, in its order: the callee, or the method read from its object
  (`methodOf`), before the arguments, which are passed as written. It remembers the target only
  when what was found is the language's own `Proxy`. One walk keeps one record of what it has
  seen, across a proxy's target too: a target that reaches its proxy is walked once. A proxy
  foreign code made is inspected like any object, so its `ownKeys`, `getOwnPropertyDescriptor` and
  `getPrototypeOf` traps run when it is registered and at each check while it is touchable:
  reading it cannot be done otherwise; one whose traps change data the page can reach makes every
  check find a change. A spread argument hands what its iterable yields: the call's own array
  iterates it, once, and the values are registered with the other arguments. The proxy
  construction and the spread first replaced the program's own operation (`Proxy` found after the
  arguments; the iterable read into an array and spread again), a sixth review, 2026-12-05: a
  crossing may watch what the program's operation produces, never do it differently.
  A destructuring of a foreign value takes the
  value whole; what a getter gave a name is registered after the binding where no emitter owns the
  declaration (a plain function's, or the module's at its end), not in a component's body.
- **Hidden reads**: as above, "State a package keeps".

None of this applies to a program with no foreign code in any module the page runs
(`inForeignProgram`; server-only modules do not count), nor to a server build. A call of a compiled function that is given a
foreign value is self-reporting as any other, and tells the runtime of the value (below, "A film at 8 frames a second").

**What is no foreign code**, though nobody compiled it or it looks unknown:

- **A JSON file** (`isDataFile`, `core/resolve/exports.ts`), the program's or a package's. It holds data and can run nothing.
  The module that imports it follows it as a constant of its own (`importsData`, `features/state/shared-plan.ts`), so an edit
  of it shows, also one made in another module.
- **Every global of the platform** (`host-globals.ts`). The list is compared with TypeScript's libraries by
  `host-globals.test.ts`. A name that is missing makes no page wrong, only slow.
- **The language's own functions** (`Math.min`, `Object.keys`), also where the program hands out `window`. Only a write of the
  program's own (`Math.min = …`) puts something else there.
- **`document` and the global object where a name for them is only read from** (`const page = document`, `onlyReadFrom`), and
  whatever the framework's own packages do with them (`frameworkModules`): they hand them to no foreign code.

What is out of reach: foreign code that changes data on its own schedule while no app code runs (a
library's own timer). It shows at the next boundary or, where packages hold more than 32 objects,
within about a second after it. In development the stale check reports a
derived value it left out of date (`features/stale/`). Cases:
`tests/cases/handlers.foreign-values.test.ts`, `tests/generator/foreign.test.ts` (random programs
with a foreign library, against the reference), `runtime/tests/foreign-code.test.ts`.

### A call is only noted

A call of a library, or of any function that nobody compiled, compares nothing. It notes what it was handed and that such code
ran (`callHanded`, `called`). **One look follows, as the stretch of the app's own code ends** (`checkTouchable`): what a click's
handler, a timer or a callback did is looked at once, whether it made one call or ten thousand.

Until 2026-12-31 each call was compared by itself: all that it named, before it and after it. Coloring 400 shapes one by one
compared the whole scene 400 times, and each new kind of library needed an exception to that. It served nobody:

| Who could see a change before the handler ends | Why it need not be compared at the call |
| --- | --- |
| The handler's own code | It reads its variables and objects as they are. That is JavaScript, and needs no help. |
| A derived value (`const total = …`) | It is a plain variable. It is made again as the component updates, after the handler. |
| A view | It is drawn after the handler too. |
| An effect's own code, which reads a module's derived value after its call | Such a value is made anew when it is read there. So it asks first: `shared-writes.ts`, `stale`. |

So an effect is the one place that needs an answer sooner. There, only what crossed since the last answer is compared
(`crossed`, `checkCrossed`): when a module's value is read, and as the effect ends, before it notes what its inputs were. What a
library edits in an effect is thereby the effect's own edit, and doesn't run it again.

- **While a view or an effect is computed, a call asks for no look and no view to be read again** (`called`, `tracking`). A render
  that calls `store.getState()` would be made again, and call it again, without end.
- **What an async call does later** is looked at as its promise settles (`afterAsync`), whether or not anybody awaits it.
- **A known object costs one lookup** when it is handed over again (`makeTouchable`). What it holds by then is found by the look at
  the end (`followTouchable`).
- **A function in an object that is handed over** is looked for once for each object (`lookedThrough`): from then on foreign code
  may call into the program at any time.

| With no compiled-ahead JavaScript, as on a phone | Compared at each call | Now |
| --- | --- | --- |
| 10,000 calls of a library in one click | 1,104 ms | 118 ms |
| A library sorts 10,000 rows of the page | 248 ms | 30 ms |
| A library changes one of 10,000 rows | 228 ms | 94 ms |
| A step of a three.js scene that the page shows a part of | 9.9 ms | 0.5 ms |

What still compares around a call (`observeMutation`): code that is not a library's, and that the compiler could not follow, in a
program with no foreign code at all; and the steps that build a derived value (`features/derived/dom.ts`).

Tests: `foreign-code.test.ts` ("many calls in one stretch of the app compare once, at its end", and the ones after it),
`mutations.test.ts`, and every case with a library in it, against the reference.

### A film at 8 frames a second

The website's homepage draws a film from a JSON file of some 3,000 objects, anew at each frame. Written by hand it needed
0.5 ms of JavaScript a frame. Compiled, it needed 130 ms (2027-01-01). Four rules were wrong, and none of them had to do with
films:

| What the compiler or the runtime did | Now |
| --- | --- |
| A call of the program's own function was compared before and after with all that it was handed, once a part of that came from foreign code. `lastAt(track, time)`, a look at a dozen entries, read thousands of objects, ten times a frame. | The function reports its own edits. Only a getter of the value could go unseen, so the run is noted, and the stretch's end compares once (`noteGiven`). |
| A JSON file counted as foreign code. | It is data of the program's own. |
| A callback that a render runs (`rows.map((row) => …)`) began a stretch and had no end, as if it had thrown. So after each update of such a view all that foreign code can touch was compared. | Only code outside a render and an effect begins one (`enterListener`). |
| `event.target instanceof Element` in one module, or a `document` handed on by the devtools, made every `document.createElement(…)` of the program a run of foreign code. | See "What is no foreign code" above. |

The third one reaches the furthest: every program with a package and such a view paid it at each update.

Tests: `given-data.dom.test.ts`, `host-globals.test.ts`, `foreign-values.test.ts`, and `foreign-code.test.ts` ("a callback that a
render runs costs no more afterwards than a boundary without foreign code").

### Large library objects

An object of a library's own class can reach a great deal: a MapLibre map holds its style, its tiles
and their vertices. At first all of it was registered, snapshotted and compared before and after each call of
the library, and an app with a map in a component hung for over 30 seconds as it opened (2026-12-30).
`plain` was the only way out, with the map in a file of its own.

A limit for each object, which was the first answer, did not help a three.js scene: it is dozens of objects, each
small, and one frame compared 3.3 million values for a page that showed none of them (2026-12-31). So there are two rules,
and the first one counts most.

#### Only what the page goes by

A change that nobody can see needs no comparing. A library's object that **no view shows, and no effect, derived value, prop
or shared state that is read holds** is `unseen` (`library-objects.ts`): it has no snapshot, is in no check, and every walk stops
at it. There is no list of libraries and nothing to mark in an app.

- **Who goes by a value says so as it reads it** (`noteReader`, `mutation-clock.ts`): the bindings of a component that its
  markup, derived values and statements read, props, the inputs of an effect, shared state that something reads. From then on
  the object, and what the page reaches through it, is compared (`show`). It never goes back to `unseen`.
- **The compiler leaves out what is never read** (`optimize/unread-roots.ts`): an object of a component that only handlers and
  effects' own work use is no mutation root. One that a callback or an effect reads has a root with a `key`, which counts from the
  moment that something computed reads that key (`followedKeys`, `computation.ts`; `unfollowed`, `mutation-roots.ts`).
- **Reads that go by nothing inside**: `heldRead`, what a computation makes itself (`builds`), and `renderer.compile(world)`.
- An effect that uses one name of a package goes by that name, not by the package (`THREE.MathUtils`; `features/effects/plan.ts`,
  `inputAt`), and by no class that it only makes objects of. With the package as the input, each run compared all it exports.
- **The program's own data is always followed**, also where only a hidden object of the library holds it: `world.spin()` that
  changes a row the page shows updates the page.

What must be true: whatever the page shows of an object, it read, and the read went through one of the places above. An
object that reaches the page through another of the library's (`shown = world.children`) is found from there.

Tests: `packages/runtime/tests/unseen-objects.test.ts`, `optimize/unread-roots.test.ts`, and the cases of
[What a library made](state-and-derived.md#what-a-library-made).

| One step of | Values compared before | Now |
| --- | --- | --- |
| a three.js scene in a file of its own | 77,331 | 5 |
| the scene in the effect | 77,331 | 5 |
| the scene in the component | 3,356,357 (2.2 s) | 5 (0.3 ms) |
| the scene in the component, with one of its numbers shown | 3,356,357 (2.3 s) | 4,488 (1 to 3 ms) |
| a map with 12 markers | 87,925 (26 ms) | 2,436 (4 ms) |

#### As far as there is room

An object that the page does go by can still reach a great deal, so the runtime follows it only so far (`Extent`, `followInstance`):

- **Which**: an instance of a class (`isInstance`: not a plain object, a list, `Map`, `Set`, `Date` or bytes)
  that foreign code made, and what is found new inside one. A result of a call that ran foreign code is
  that code's (`called`).
- **How far**: the nearest objects first, up to `MOST_VALUES` (500) fields, entries and bytes for one
  object with all that it holds. A marker that is put on a map shares the map's room. A list that grows
  past the limit is left out from there on, and the object that holds it counts as changed (`outgrew`).
- **What is left out** (`isBeyond`) is in no walk: not in a root's reach, not in a snapshot, not in what an effect's
  inputs are compared by (`mutation-clock.ts`, `leaveOut`).
- **The program's own data is always followed in full**, also where a library's large object holds it: it was
  registered as it was handed over. An object of the program's own class is the program's.
- **What a view shows** of the object does not depend on this. It reads it again after each call
  (`noteShownChange`).

What must be true for this to be right: a change deep in a library's object is seen only through the library, by a
call or a read that the page makes again. What it misses is an effect that follows a value deep in a large
object (`$effect(() => save(map.style.layers.length))`): it runs again when something near changes.

Where only a library's own objects changed, or a `Map` or `Set` by its own method, nothing else of the data
differs (`Edit`, `exact`). The indexes of the roots are extended from what changed, not made again: with 12 markers in a
`Map`, each of a press's 70 calls walked through all the markers. That press took 2 to 3 times as long.

Measured with MapLibre and 12 markers in one component: the page opens, and a press that replaces all markers
takes about 90 ms, also with 5,000 points of the program's own given to the map. The program's points are
compared once as a callback ends, about 40 ms for 5,000 on this machine.

Tests: `packages/runtime/tests/foreign-code.test.ts`, from "a call of a library's large object reads a
bounded part of it".

### Edits through a literal

A literal that holds a value hands it on as the value itself would be (`core/resolve/writes.ts`,
`literalHolder`): `save([user.a])`, `save({ first: user.a, rest: [...user.list] })` and
`[counters.a, counters.b].forEach((c) => c.n++)` are `argument` sites of the call the literal is
given to or called on, as `save(user.a)` is. A known method that only reads (`[a, b].includes(x)`,
`callOnlyReads`) is not a site, and neither is a literal kept in a name (`const pair = [user.a]`),
whose name is an alias. Before 2026-11-18 the `forEach` edit inside a module function changed
`counters`' objects and nothing showed it; the reference already did (cases `shared: a module
function editing objects it listed in an array literal notifies readers`, and its for…of
counterpart in a handler).

A framework call never edits what it is given (`frameworkCall`, `plan.ts`), now for any state,
not only imported values: a route link's `buildRoutePath(path, { id: props.id })` is not observed.

## Inputs and outputs

- In: `Resolved` (reassignment and mutation sites, captures).
- Out: `Handler` nodes and `writes` edges; `EventSite`s in the plan.

## Where to add things

- A new way code can change state (a new syntax form): `core/resolve/` mutation
  sites. Handlers pick it up without changes here.

## Cases to test

In `packages/compiler/tests/cases/handlers.test.ts`.
The local assignment slice also has nine `tests/cases/handlers.counters.test.ts` comparison
cases, all passing: independent counters, helper batching, expression results,
logical assignments, patterns, loop targets, timers, live properties/attributes/
handler selection, and repeated attributes. Seven direct execution tests cover
unrelated/no-op writes, typed text, instance isolation, shadows, partial throwing
patterns, defaults/rest and block scope. Eight runtime batching tests pass.
Existing `typing into an input` and `an async helper preserves return await` pass
on the compiler; the full handlers file is not yet a Phase 3 exit pass.
Callback takeover cases are in `tests/cases/state-and-derived.callbacks.test.ts`; their expected and
old-compiler results are on `state-and-derived.md`, "Callback verification".

The old compiler fails these:

- `onClick={actions.go}` and `onClick={make()}`: rejected.
- A write between two `await`s: it shows `uploading` until the end, never
  `processing`.

These pass today: reassigning module state from a handler; typing into an input.

The reference also asserts an async helper using `return await defer(...)`.
Readiness guards must preserve its async body rather than move the `await` into a
synchronous thunk.

Old messages not yet checked against valid code:
  - "handler assigns X which is neither module state nor a handler local";
  - "module-state write cannot produce a value" (server builds).
