# Optimizations

**Folder:** `optimize/`. The stage, disable switch, retained-list-index pass and
method-call pass are built. Further list fast paths remain below.

## What it does

Holds every fast path. The general rules in `features/` handle all valid code;
an optimization only makes a case faster.

Production minified and gzip size are measured alongside speed and memory
(user, 2026-10-28). General emitter refactors can remove duplicated compiler-owned
structure without an optional pass: stored views share their HTML/SVG site program
through the existing namespace-aware template emitter (`core.md`). Both optimizer
modes keep the same namespace, capture-order, update and disposal contract.

Runtime dependency boundaries also apply to both modes: callable adapters omit
the opaque component factory dependency after branding their function, while
dynamic tags retain it (`components.md`). This removes unused rendering capability
without adding an authored-code proof. The shared program cache and the checks on
cached calls are unchanged. The primitive counter saves 6,431 B minified and
2,222 B gzip against the preceding alias-correctness batch. Four sampled graphs
that still need the full renderer grow by 29 B minified (17–29 B gzip); VM speed
and memory measurements remain required.

## The contract

```ts
interface Optimization {
  readonly name: string;
  /** A faster plan that behaves the same, or null to keep the general one. */
  match(general: ModulePlan, graph: SemanticGraph): ModulePlan | null;
}
```

## Rules

1. **An optimization never rejects code.** When it cannot prove its case, it returns
   `null` and the general path runs.
2. **A known method name is what it says, decided at compile time.** The compiler
   never checks at runtime that `items.slice` is the array method
   (`../rules.md`, rule 3, and "Method calls" below). What a callback does, what a
   helper edits and what a module redefines are still proven from the source.
3. **Each optimization states its proof conditions and tests both paths.** Every
   comparison test runs with optimizations on and off, and both must match the
   reference (`testing.md`). Tests support the contract; a passing benchmark
   fixture does not establish that the proof covers every valid input.
4. **List optimizations also need `bench/`:** the numbers must not regress below the
   `d6e678b` baseline (`testing.md`).
5. **Optimizations run after the plan is built and before emission**, in the order
   listed in `optimize/index.ts`. `compileModules(..., { optimize: false })`
   bypasses all optional passes; `{ optimize: { skip: ['route-regions'] } }` leaves out the
   named ones, so a benchmark can time one pass against the same build without it
   (`bench/navigation`). An unknown name is an error. The comparison harness emits both strategies,
   into `next/` and `next-general/`, and checks both against the reference.
6. **Correct first.** A case gets its general path, with tests, before any fast path
   for it is ported.

## Planned optimizations

| File | Makes faster |
| --- | --- |
| `called-functions.ts` (built) | Removes component functions that are only called or installed as listeners from state: no version, mutation root, tracked read or site update |
| `inert-locals.ts` (built) | Removes component-local imperative-only bindings (only read in event handlers, `$cleanup`, or private imperative helpers, and unaliased) and immutable static literal `const` data from state, writes, mutation roots, and tracked reads |
| `unread-roots.ts` (built) | An object of a component that nothing computed reads is no mutation root, and one that only a callback or an effect reads is one from the moment that something reads its key. So a package's calls compare nothing for it (`handlers.md`, "Only what the page goes by"). Tests: `unread-roots.test.ts` |
| `primitive-values.ts` (built) | Proves component-local bindings remain primitive; writes text without a generic child slot and omits immutable mutation roots, preserving disposal and version behavior |
| `retained-list-index.ts` (built) | Selects private row-index retention for non-primitive child sites, without changing authored expression evaluation |
| `method-facts.ts` (built) | What each known method name does: copy, read or edit ("Method calls" below) |
| `methods.ts` (built) | Known reads stay plain calls and known edits report their root, decided at compile time. Unknown names keep the before/after check ("Method calls" below) |
| `effects.ts` (built) | Whether a callback or argument can do more than read and create values |
| `aliased-results.ts` (built) | Which callbacks edit no object, and the use that edits a host call's result when that result holds the call's arguments (`handlers.md`, "Edits through a call's result") |
| `route-regions.ts` (built) | A component's route region is one value slot, not a three-branch conditional (`routes.md`, "Files") |
| `text-fusion.ts` (built) | Adjacent static text and read-only `{expression}` children share one text node, and expand into one slot per part if a part turns out to be an object at runtime |
| `closed-lists.ts` (built) | Proves nothing but compiled code can reach a list's items, then skips rows that kept their item, stores without an alias lookup, and writes row text directly ("Closed lists" below) |
| `owned-objects.ts` (built) | A store directly into an object only its own name reaches (`store.state = next`: a plain literal, never reassigned, exported, passed, stored or called as a method) walks no other root before its alias lookup (`ownedTarget`); `wiki/compiler/handlers.md`, 2026-12-05. Tests: `owned-objects.test.ts`, `tests/cases/handlers.owned-objects.test.ts` |
| `handler-reads.ts` (built) | Reads in an event handler are the plain variable: no computation is running there, so `trackRead` has nothing to tell. Nested functions that may be stored stay tracked |
| `keyed-map.ts` | keyed `.map` over state reuses rows |
| `array-ops.ts` | `push`, `splice`, `sort` update only the rows they touch |
| `dom-only-rows.ts` | rows with no reactive work are plain DOM |
| `reason-routing.ts` | a write updates only the sites on its paths |
| `row-edits.ts` | an edit of one item's field updates only that item's row in a list that is not closed (an item reaches unproven code). A closed list does this, also when its rows read other state or call the program's pure functions ("Closed lists"); any other list evaluates every row after an item edit. Rows calling a function with an effect (`trace()` logging) are not row lists at all, by the row-reuse rule, so the old tests' row-render counts for those stay higher. The old compiler kept the edited rows' keys (`ChangedKeys`). Measured by `tests/list-row-calculations.test.ts`, "same-row calculations": its rows call `trace()` and read `suffix`, so its text is right and its row-render counts are not (acceptance re-run, 2026-11-10) |
| `static-hoist.ts` | static templates are created once |

## Called functions

`called-functions.ts` runs first. General planning makes every declared
component local state, so `const run = () => { … }` received a version, a
mutation root, `trackRead` wrappers and an update check at each listener site,
although its value never changes. In Octane that was 20 such handlers. The pass
removes a binding from `ComponentPlan.state`, `mutationRoots`, `trackedReads`,
`keyedComparisons` and every site's inputs when:

- it has one `const` declarator whose initializer is an arrow or an unnamed
  function expression (a named one can reach itself by its own name);
- the graph records no write of any kind: no reassignment, member store,
  method call (`run.call`) or argument (`register(run)`);
- every reference is the callee of a call (`run()`, `run?.()`; not `new`) or the
  value of an intrinsic element's event site in a component, branch or stored
  value. A component prop (`<Child run={run} />`), alias, property read, text,
  attribute or `typeof` keeps it general;
- it is no memo target, and the module has no `eval`, `with` or source flow.

Then nothing can reassign the function or reach its object to edit it, so no
output can change through it. The component compiles the binding as it compiles
the equivalent inline `onClick={() => { … }}`, including when that leaves the
component without local state or a write batch. The listener receives the same
function either way. Octane's compiled app fell from 14.4 KB to 11.6 KB
minified (3.7 to 2.9 KB gzip).

`called-functions.test.ts` checks each admitted and excluded reference form,
dynamic scope, the unchanged authored AST, and compares listeners, calls,
recursion, branch/stored listeners and row handlers against the reference in
both modes. The reference's wider gap for function-valued bindings is recorded
in `state-and-derived.md`; this pass only covers bindings where both agree.

## Primitive values

`primitive-values.ts` runs after called functions, before retained-list indexing. Its proof is keyed by
resolved binding identity, never a type annotation or the binding's spelling:

- The binding belongs to a compiled component, is Constant/State/Derived, and has
  one plain `let`/`const` declarator. Parameters, patterns, var/redeclarations,
  refs/sources and implicit `for...of`/`for...in` values retain the general path.
- Its initializer is absent (undefined) or has a syntactically guaranteed
  primitive result (`core/plan/template.ts`, `alwaysPrimitive`). Identifier and
  call initializers remain unproven; there is no alias fixed-point inference.
- Every resolved reassignment, including nested callbacks/getters, must write
  that exact identifier. Destructuring/iteration stores retain the fallback.
  Plain/logical stores require a syntactically primitive RHS; successful numeric,
  bitwise and update operations store primitives. Native coercions and throws
  still execute as written. An untaken unknown store still defeats the proof.
- Calls/member operations cannot turn a primitive argument/receiver into an
  object. Their existing mutation observation and notifications are retained.
  Modules with direct eval, with, or source-flow presentation are not specialized;
  a source's native primitive result can still need an object-valued pending view.

The shared primitive-expression query accepts these proven identifiers only at
text sites. Conditional branches and stored captures use the same binding facts;
spread children stay general. The pass returns new plans and leaves the authored
AST, versions, memo/takeover execution, inputs and write instrumentation unchanged.
Only proven primitive roots leave `ComponentPlan.mutationRoots`. Proven primitive
component bindings are also recorded on `ComponentPlan.primitive` so scalar memos
compare directly with `Object.is`. When memos, setup statements, and sites run no
authored code (`memosRunNoCode`, `setupRunsNoCode`, `siteRunsNoCode`), text sites
need no disposal guard and `ComponentPlan.quietScope` allows `core/emit/dom.ts`
to elide `BuildScope` and register the entity after mount. When a primitive text
expression is additionally proven to produce only `string | number | bigint`
(`alwaysDirectText`, excluding `null`, `undefined`, `boolean`, and `regex`
literals), `TextSite.directText` allows `core/emit/sites.ts` to write `_text.data
= value` directly on the browser (or `String(value)` into `_view.t` on the
server) without `_MD.textValue(...)`, and local identifier updates read the
binding directly instead of introducing a temporary `const _next`.

A former slot keeps an active flag (`TextSite.guardDisposal`) when it updates and
preceding code can unmount the view. Adjacent guarded text sites with no
intervening disposal share one flag, and mount writes run unguarded since disposal
cannot have occurred yet. Later update writes are ignored once disposal clears
the flag. Stored `RenderValuePlan` entries and inline row templates start quiet
when their enclosing block runs no impure statements before returning (since
`ValueSlot.write` and `row-list` already guard disposed entries before invoking
`update()`), so quiet row/view text sites omit `_textActive` unless an earlier
site in the same view can run authored code.

`row-lists.ts` also prunes routed comparison reads from `ComponentPlan.trackedReads`
(avoiding dead `_readKey`/`_readVersion`/`_publishedVersion` scaffolding), lowers
rows whose pre-`key` attributes are proven pure from `static-data.ts` and
`method-facts.ts`, and drops `_siteComputation` (`dynamicSites`) for lowered row
lists over immutable static data whose rows make no dynamic tracked reads (and
`closed-lists.ts` does the same for quiet local closed lists without prop-mutating
leaf handlers). Routed row lists without a collector call `refresh()` directly. It retains component/entity ownership even for otherwise static scalar
components, so those cleanup registrations cannot leak. This is necessary when an
earlier attribute coercion unmounts a view during its update: without the flag the
detached text changed after disposal in optimized mode, while the unchanged
general path left it alone. The native regression fails with that guard removed.
This removes the generic slot machinery, not its lifetime semantics.

`primitive-values.test.ts` checks admitted/excluded stores, shadowing, branch and
capture facts, immutable general plans and dynamic-scope/source fallbacks.
`primitive-values.dom.test.ts` compares replay/takeover, later object writes,
implicit iterable values and pending presentation against the reference in both
modes. Native both-mode checks cover interrupted updates and static cleanup
ownership. Existing state, callbacks, mutations and refs cases stay unchanged.

## Retained row index

The pass changes private row matching and representation. It returns fresh component,
branch and stored-value plans whose non-primitive text sites select
`createIndexedValueSlot`. `core/emit/sites.ts` lowers that choice; this is still a
general child-value site, not an explicit iteration plan. The planned explicit
list emitter belongs in `features/lists/` when iteration lowering is built.
Neither the authored AST nor its graph identities change.

For a known local function declaration with one host element or one conditional
at the root and no reassignment, `retained-list-index.ts` records the component
call in `boundedCalls`. The conditional already supplies both endpoints. Dynamic
scope, data source policies and hot builds keep general boundaries. An indexed
site can use the component's start directly. An unproven sibling in the
same array keeps its range. See [component keys](components.md#keys).
The shape also records whether the first attribute can be passed directly as
the key and whether the receiver sees only named fields. A missing field
can invoke an inherited getter with the whole props object as its receiver.
When the proof succeeds and exactly one property follows the key, the
emitter can capture the field separately. The [component receiver](components.md#keys)
still runs after evaluating both expressions in source order.

`packages/runtime/src/list-index.ts` retains the first row for each identity.
Every reconciliation uses a fresh identity token to consume each old row at most
once. Unmatched primary rows are disposed in old row order, followed by old
duplicates in their old order, checked against `runtime/tests/reference-list.ts`. A cache is valid
only for the exact private row array it indexed. It detaches before authored
getters, key coercion or cleanup can run; a throw discards partial indexing, and
reentrant calls use independent records. Slot clearing releases the cache.

Both strategies use `list-values.ts` for array-child traversal: native length
conversion, holes, inherited indices and one read per present value. The fast
path makes no assumption about the array-producing expression, method names,
callbacks, object aliases or key types. Native calls and mutation observation
remain intact. It still traverses rows and allocates next-row/value arrays;
render-value captures, row callbacks and opaque snapshots are not removed by
this pass. Value slots keep a record per row, including the old position.
Both strategies use the compiled rows' matcher and placement planner. The retained
strategy keeps the index across updates. Converting an object key happens once
before matching because its conversion can have side effects or reenter.

`runtime/tests/list-index.test.ts` checks duplicate/state/disposal behavior,
throwing keys, reentry, inherited getters and 3,375 three-step sequences of
binary-key lists up to length three against the unchanged general matcher.
Native compiler checks retain custom/overridden calls and callback arguments.
The unchanged 1,000-row inline fixture, selecting four different rows, builds
four matching maps in general mode and zero new matching maps in optimized mode.
A 30-update matcher check builds 30 general maps versus one retained map.
These are work counts, not VM timing or memory results.

## Method calls

A method name is decided at compile time and nothing checks it at runtime. The
user, 2026-11-04: if the code says `arrays.one` exists, it is "not up to us to check
it at runtime to see if it exist that is the user bug" (`../decisions.md`). There
is no callee identity, species, prototype or descriptor check anywhere.

`optimize/method-facts.ts` lists what each known name does: `copy` and `read` only
read their receiver, `edit` changes only its receiver. `optimize/methods.ts` uses
it for each `receiver.name(…)` that would otherwise be observed:

| Call | Emitted |
| --- | --- |
| A known read, with no callback, an inline one that edits no object, or an inline compiled one, which reports its own edits (`handlers.md`, "Self-reporting calls") | The call as written, with no observation |
| `map` shown by a row list, or with reusable rows | `list.map(receiver)` or `mapRows(receiver, cache, callback)` |
| `Array.from(items, row)`, likewise (`mapping-calls.ts`; lowered from the host-global path, not a method fact) | `list.from(items)` or `fromRows(items, cache, callback)` |
| A known edit (`push`, `splice`, `sort`, …) | `editArray(receiver, "push", [args], notify)`: the native call, then the root is reported |
| A known edit of an array literal (`[...items].sort(f)`) | The call as written: the literal is a new array each time, so no name's data changes, whatever its elements read |
| A named callback, an async or generator callback, one in server-only code, an unknown name | The general `observeMutation` (`handlers.md`) |

`editArray` reports only an actual change: `push`, `pop`, `shift` and `unshift`
change an array exactly when its length changes, and the others compare a shallow
copy, which their own O(n) work already costs. `[].pop()` re-runs nothing (source
generator seed 600622771 pins this). A receiver that is not an array has its own
method and is always reported, so `stack.push(x)` on a custom class still updates.

An array literal's edit was once planned as an edit of the names its elements read. In a
render, `[...items].sort(f)` then reported `items` while the render ran: the copy is sorted
anew each time, so it always changed, and inside a `Group` the component rendered without end.
The source generator found it (seed 7, run 138), and `handlers.fresh-receivers.test.ts` pins it.

`effects.ts` judges callbacks: a callback is effect-free when it stores nothing
outside its own locals, deletes nothing and does not suspend. Calls are allowed
when the compiler knows they only read: the methods above, pure host functions
(`String`, `Math.*`, `JSON.*`, `Object.keys`, …) and, for observation only
(`ownFunctions`), the program's own effect-free functions. Row reuse cannot see such a
function's reads, since they are not the callback's, so it accepts one only when nothing
it reads can change and it reads only `STABLE_GLOBALS` (`pureOwnFunction`,
`closed-lists.ts`): `format(price)`, not `track(id)` writing a log, nor one reading state.

Observation asks a narrower question: can this call edit an object? So it also accepts
writes to plain names (`nameWrites`): `items.forEach((i) => { total += i.price; })`
stores a number, edits no object, and that write reports itself. Since 2026-12-05
(`wiki/compiler/handlers.md`, step 1) `row.n = 2`, `[row.n] = [2]` and `delete row.n` in an inline
callback report themselves too, through the barriers, and a call it cannot judge is observed
inside the callback; the method call is then plain (`callbacksAccountedFor`). Row reuse and
"does this call build its value?" keep the strict question, because skipping or
replaying such a callback would lose the write. Cases:
`tests/cases/handlers.unchanged.test.ts`, "a callback writing a name".

A direct call of the program's own function needs more. `help(rows, start)` with `rows.slice(start)`
looks effect-free, but `start` can be an object whose `valueOf` edits anything
(`tests/cases/handlers.test.ts`). So only a body made entirely of `name = name` or
`name = literal` counts (`callOnlyStoresNames`), which runs no authored code:
`const select = (id) => { selected = id; }`. This keeps Octane's row click from
retaining the snapshot.

### Closed lists

The old compiler skipped rows whose item is the same object on a structural write.
`closed-lists.ts` does the same, with a proof that makes the skip exact: a row shows
a function of its item, so it can show something new only if the item was edited,
and every edit of a closed list's item is visible.

A list is closed when every item is a record of primitives the program allocated,
and no item or array of items reaches anything unproven. The proof follows values:
`#kindOf` says what an expression produces (`scalar`, `item`, `fresh` or `view`),
and `#use` follows where a value goes, through every reference of every alias, into
the program's own functions and across modules. A use it does not know rejects the
list, which then takes the general path. So does a list that may hold what foreign code
made or had stored into it (`handlers/foreign-values.ts`, `holdsForeignValue`), checked
before the proof starts: that code may hold its items too.

A row list over the root is the one use that hands the items to rows. Both spellings
of it count (`#rowsOver`, through `mappingCall` in `mapping-calls.ts`):
`rows.map(row)` and the intrinsic `Array.from(rows, row)`, which JSX+ writes for a
direct `for...of` loop in markup. The emitter then gives the skip to whichever the
author wrote: `list.map(rows, unedited)` or `list.from(rows, unedited)`. A row list
over anything but the root itself, such as an alias, rejects the list.

A value returned from a function reaches whoever calls it, so `#useReturn` follows
the function's calls. A function literal written as an `on*` attribute of a DOM
element has only one caller, the event dispatch (`returnsToEventDispatch`).
`addEventListener` ignores the result, and delegated dispatch only compares it with
`false`, so returning the list or an item there is a use that keeps nothing. This
admits the one-line handler `onClick={() => rows.reverse()}`. A component's prop and
a host with a spread or reordered attributes (`isComponentCall`) stay unproven.
`closed-lists.test.ts` runs its accept and reject lists in both spellings, and
`conditionals-and-lists.closed.test.ts` runs every case a second time with its
lists written as `Array.from`.

| Written | Closed? |
| --- | --- |
| `rows = buildData(10)`, `rows.slice()`, `rows.concat(…)`, `[...rows, { id }]` | yes |
| `rows[i] = rows[j]`, `rows.reverse()`, `rows.splice(i, 1)` | yes: moves |
| `rows[i].label = 'x'`, a row's own `item.done = true` | yes: edits |
| `items = removeRow(items, row)`, where the helper only copies | yes, followed into it |
| `<button onClick={() => rows.reverse()}>`, `onClick={() => rows = rows.slice(1)}` | yes: a DOM element's event handler returns into the dispatch, which keeps nothing |
| `<Pick onPick={() => rows} />`, `<button {...attrs} onClick={() => rows}>` | no: a component may keep the result; the spread path reads `then` from it |
| `lib.track(rows[0])`, `held.set('a', rows[0])`, `picked = rows[0]` | no: it left |
| `{ meta: { n: 1 } }`, `new Row()`, `{ get label() {…} }` | no: not a record of primitives |
| `const row = rows[0]; row.label = 'x'` | no: the edit needs the alias index |
| `rows.map((row) => <li>{fmt(row)}</li>)` | closed, but rows are not skipped: `fmt` is passed an item and may read anything |
| `rows.map((row) => <li>{format(row.label)}{suffix}</li>)` | yes, rows skipped: `format` has no effect and reads nothing that changes; `suffix` is tracked |
| `rows.map((row) => <li>{track(row.id, row.label)}</li>)`, `track` writing a log | closed, but not a row list: skipping the row would skip the write |

What it buys, with nothing checked at runtime:

- `RowListPlan.moved`: `list.map(rows, unedited)` (or `list.from`). A pass skips rows keeping their item,
  and their index if they read one, unless an edit since the last pass changed that item.
  Item equality uses `Object.is` so changing the sign of zero updates the row.
  Null and undefined keys use the source index even when the row body ignores it.
  Object and function keys still undergo string conversion every pass. Check
  for edits again after conversion because it can run user code.
  Each edit counts and names its item: `rows[i].label = x` is
  `(_item = rows[i], _edited_rows(_item, _item.label = x))`, which holds the item where
  the store evaluates it, and records the edit's count in `_editedAt_rows`. The list
  then gets `uneditedItems(_editedAt_rows, seen, now)`, which says whether an item is
  unedited as each row is reached: a row made earlier in the pass can edit a later row's
  item (a custom element's constructor), and the reference, rendering rows in order, shows
  that (`row-lists.dom.test.ts`, "shows an item edit made earlier in the same pass"). A
  list nothing edits gets `true`. So "update every 10th row" evaluates 10% of the rows, not
  all of them (`row-lists.dom.test.ts`, "evaluates only the rows whose items were
  edited"). An edit whose item is not a member store notes every item. A pass still
  evaluates everything after a routed value changed, after `invalidate`, or after a pass
  that did not finish. A row skipped has only item fields, its index, constants,
  routed comparisons, the program's own pure functions of those (`pureOwnFunction`: no
  effect, reads nothing that changes, only `STABLE_GLOBALS`) and tracked state outside
  the list to show.
- Rows that read state outside the list (`State` or `Derived`, never the list itself) are
  skipped only in a pass where nothing but items changed. The site's computation then
  begins without a reset (`begin(false)`, `RowListPlan.moved.outside`), so a pass that skips
  rows keeps what they read, and `whenQuiet(unedited)` returns `false`, every row, when any
  of it changed (`row-lists.dom.test.ts`, "evaluates only edited rows when rows also read
  outside state").
- A list may start from the program's own builder (`let rows = build(30)`): the binding is
  derived from that call, which reads nothing that changes, so it is computed once
  (`readsNothingChanging`). A builder reading a counter that changes (`next++`) is not.
  `Array.from(…, callback)` as the initializer is still opaque to classification, so such
  a list is not closed.
- `MutationPlan.closed`: `_moved_rows(rows[1] = t)`, `_edited_rows(rows[i].label = x)`.
  No other root can hold an item, so the list needs no mutation root or alias walk.
- Row text sites write directly, since a field holds a primitive.

The list is not a language whitelist. An unknown name still works through the
general observation. A name the module itself gives another meaning
(`redefinedNames`: a class or object method, `x.slice = …`, `Object.defineProperty`)
is unknown in that module. `{ filter: 'all' }` defines no method. A known name is
trusted on a receiver from another module.

A known method reads its arguments and edits at most its receiver, so
`buildData(1).concat(items)` and `out.push(item)` change nothing reactive. The
exception is a receiver rooted in a host global or an import: `_.fill(items, 0)`
passes `items` to a library that can do anything with it, so that call stays
observed. An edit through an optional
link keeps the general form, since the call may not happen. Source flow wraps some
calls in a readiness wrapper (`wrappedBySources`): a read stays plain inside it and
an edit stays observed.

Checks: `optimize/methods.dom.test.ts` pins each decision and that no output contains
a callee check; it also compares native updates, overridden methods, effectful
callbacks and evaluation order in both modes.

## Keyed comparisons

Every component row reads `selected === props.item.id`, so changing `selected`
woke all 10k rows: 10k notifications, batch marks and updates for a change that
flips two classes. `optimize/keyed-comparisons.ts` marks `x === e` and `x !== e`
when all of these hold:

- `x` is a plain reference to a shared binding owned by this module, on the left,
  so it is read first as written;
- `e` has no explicit effect (`effects.ts`);
- `e` does not read `x`;
- `x` holds the value itself (`requestReads`, 2026-12-30). Where `x` can hold a request, the program
  means its answer (`readSourceValue(x)`), and the binding gives the request: never `null`, and the
  same when the answer comes. `if (watch === null) return;` in an effect let a `null` answer through to
  `watch.now`. Routed row comparisons ("Selection routing") ask the same question.

The emitter (`features/state/shared-dom.ts`) declares `_peek_x` and `_version_x`
next to the reader. It replaces the comparison with
`trackEquals(_peek_x(), e, _peek_x, _version_x, key)`, negated for `!==`.

`trackEquals` (`runtime/src/computation.ts`) records a keyed dependency: only
whether `value === e` held. A publish of the key notifies the readers keyed by
the new value plus those that matched before. It does not need every earlier
value to have been published. `===` never converts, so the result can flip only
for those readers. Map keys treat `NaN` as equal, which at most adds a
notification. A computation that compares the same key with two values, or also
reads it plainly, falls back to a plain dependency. `changed()` reports a keyed
dependency only when the comparison flips.

Checks: `runtime/tests/computation.test.ts` covers that 1,000 readers wake 2 per
selection, re-runs, the fallbacks and disposal. `optimize/keyed-comparisons.dom.test.ts`
covers which comparisons qualify, and identical classes in both modes through
selection, reselection, `NaN` and a row whose key changes. The DOM bench fixture
counts 1, then 2, row updates per selection, against every row on the general
path. Compiled row lists can now route the same comparisons directly to their
old and new row keys ("Selection routing" below).

## Row reuse

Every list change re-ran `items.map(callback)` for every item. A profile of
removing one of 10k component rows shows the callbacks, their allocations and the
resulting GC as the largest cost. Each row's value was then re-checked downstream
(`sameProps`, `mutatedSince`), though almost nothing had changed.

`optimize/row-reuse.ts` proves facts about a callback argument. It never looks at
the method name. The callback must:

- be an arrow taking at most `(item, index)`, without a rest parameter;
- have no explicit effect (`effects.ts`);
- return JSX on every path, a compiler-owned value, so reuse never hands authored
  code a shared object;
- read nothing reactive except through tracked readers (shared bindings), besides
  its own parameters and locals. Other free variables must be constants that
  depend on nothing reactive (`isReactive`), or globals whose values depend on nothing
  (`STABLE_GLOBALS`, `effects.ts`; `Math` but not `Math.random`). "Changes nothing" is not
  "gives the same result": `Math.random()`, `Date.now()` and `window.innerWidth` edit
  nothing, yet mapping again would show another value, and a cached row would not. These
  were accepted until a review found it. Bodies of nested functions are not run, so they
  do not count.

`optimize/methods.ts` records `rowReuse` on the call. The emitter declares one
`createRowCache(usesIndex)` per call site and owner instance, and emits
`mapRows(receiver, cache, callback)`. A receiver that is not an array has its own
`map`, which runs as written.

`Array.from(items, row)` gets the same treatment (`optimize/mapping-calls.ts`,
`rowReuse.form: 'from'`), because JSX+ lowers a direct `for...of` loop in
markup to it (`../../wiki/language/syntax.md`, "Direct loops"). Only the intrinsic: `Array`
neither declared nor assigned in the module, no module-defined `from`, exactly two
arguments, no spread or optional call. The emitter writes
`fromRows(items, cache, callback)`. `iteratedItems` reads an array whose iterator is
the intrinsic one directly and collects anything else with `Array.from` (sets,
generators, strings, array-likes, an array with a replaced iterator). The cache
then runs in its `dense` mode: a hole is an `undefined` item, as `Array.from` gives
it, not a hole in the result.

`runtime/src/list-map.ts` reuses an item's previous result when all of these hold:

- the occurrence is the same value as before (duplicates keep their order);
- a complete inspection finds no edit since the row's last successful check
  (`rowNeedsEvaluation`), and the edit clock stays still during verification;
- the index is the same, when the callback reads it;
- the row's computation reports no changed tracked read.

Reuse advances the row's timestamp, so a single unrelated edit costs one
inspection. If reading descriptors fails or a proxy edits a previously visited
object during the check, run the callback again. Every row shares
its reads with the computation around the call, so the site still re-runs when
any of them changes. The result has native `map`'s shape: the same length and
holes, and the same `thisArg` and arguments.

The cache retains previous rows in occurrence order. Check skipped occurrences
before advancing through the previous array, indexing only the rows bypassed
while looking for the next match. A queue with a read position keeps duplicates
in original order, even if later gaps add more occurrences of the same item.
Initial creation, unchanged mappings, append and truncation need no matching map.
Within one pass an empty finished computation can collect the next callback's
reads. A row with a dependency, write, edit or captured computation scope
retains its own collector. A nested call starts a separate pass.
This replaces generation bookkeeping that reduced allocation but regressed
creation in the controlled runner comparison; allocation counts alone are not
performance evidence.

The cache detaches before length or element reads can run authored code, so
reentry uses independent state and an exception cannot publish a partial pass.
An empty result drops all rows at once. Authored items and results are untouched.
The work check creates zero matching maps through creation, 30 unchanged updates,
append and truncation. Native cases compare all 3,375 three-step binary-item
sequences with a linear first-unused model, with index use on and off, and cover
holes, duplicate edits, throws, reentry and collection of removed items.
Mapping and reconciliation still scan every row; structural updates are not yet
targeted to their changed positions.

The item lookup supplies only a candidate. `Object.is` checks it before reuse,
because a Map groups signed zeros while JavaScript arithmetic distinguishes
them. `list-values.ts` shares native length conversion with the map cache, so
proxy-supplied lengths truncate, clamp or throw as native `map` does. Runtime
regressions cover these boundaries; a both-mode DOM check swaps signed zeros.

A reused value is marked verified at the current mutation time. A value slot
writing that same value again skips its update only if nothing at all was edited
since. So an edit during the update, for example by a child's setup, still takes
the full path.

Component state and props read inside a callback are already emitted as tracked
reads (`ComponentPlan.trackedReads`, `trackRead(readVersion, …)`, with one
`const _readVersion = () => version` per binding, so a read in a row makes no
closure per row per pass and the runtime's same-reader check matches; step 4b,
`wiki/compiler/handlers.md`). Row reuse accepts exactly those reads. `keyed-comparisons.ts`
also keys `x === e` at such a read: the emitter in `core/emit/dom.ts` writes
`trackEquals(x, e, () => x, readVersion, key)`. A selection then rebuilds only
the rows whose comparison flips. The site still re-runs on the version change
and checks each row on this general reuse path. Compiled row lists additionally
route eligible selection changes without re-running `map` (below).

Checks: `runtime/tests/list-map.test.ts` covers reuse, in-place edits, index use,
holes, duplicates, `thisArg`, tracked reads, dependency sharing and the verified
mark. `optimize/row-reuse.dom.test.ts` covers which callbacks qualify, and
identical output in both modes through edits, replacement, reversal, duplicates,
shared and local reads.

## Row lists

The old compiler's list shape (`../decisions.md`, 2026-10-25): when a text site's
whole value is `items.map((item, index) => <li key={…} …>)`, the rows are
compiled and reconciled from the array, with no render value, capture array,
row closure or nested value slot per row.

`optimize/row-lists.ts` marks the site (`TextSite.listStrategy: 'rows'`) and its
call (`method.rowList`) when:

- the call has row reuse (`row-reuse.ts`);
- the callback's body is one element with one root, or a block of `const name =
  value;` statements ending in `return <element>` (`rowShape`; `.auwla`'s `const`
  in a `for` block lowers to this, FINALIZE D22), and its parameters are plain
  identifiers;
- the root's `key`, if any, is its first site, so evaluating it before the row
  keeps the authored order, and it reads none of the row's own names: the key
  function takes the item alone;
- the general path observes none of the row's own names (`observesDeclared`). A
  `const` a handler captures gets a version and a tracked reader there, so an edit
  of the object it holds shows; a row declares plain names, which is the same only
  for a primitive (`alwaysPrimitive`, through earlier names), never written and
  never edited;
- the site belongs to a component's own template (or a conditional branch of
  it), where the callback is evaluated. Rows inside stored JSX stay general.

`core/emit/row-list.ts` declares, before the site evaluates, a key function and
a row factory taking the callback's parameter names, and
`createRowList(anchor, owner, key, create)`. A row declares its own names with
`let` when it is made. Its update assigns its parameters, works those names out
again in order, and evaluates every site again in order. A closed root's `moved`
skip treats a name as stable when its value is (`rowIsStable`); a handler written as a
function literal is created once and reads the assigned parameters. The mutation
lowering replaces the call with `list.map(receiver)` (`Names.of` gives both emitters
the same name). The callback is gone, so its stored JSX emits no render program:
each row exists once in the output. A receiver that is not an array has its own
`map`, which supplies the items.

A list with pure rows (`method.reusable`) also gets `reuseRow`: a row is skipped when its item, the
mutation clock and the reads tracked while it was evaluated are as they were. The reads are compared
first, a number each, and the item is gone through only when they are as they were. Until 2027-01-01 it
was the other way round: a click that changed the selected row walked the 1,000 items of the
application benchmark and then ran every row anyway (0.84 ms of 2.5). That is sound where the
rows' reads are tracked, as in the component itself. The copy of a small component (`RowComponents`)
reads its props as plain parameters, so there a list whose rows read one is emitted without `reuseRow`
(`#mutationsOf`, 2026-12-30). Before, `function Row({ n })` with `kinds.map((kind) => <li>{n}</li>)`
showed the first `n` forever. A list whose rows read only their own item keeps the skip, and an
element's event handler does not count, as it reads the parameter when the event comes. Checks:
`tests/cases/conditionals-and-lists.props.test.ts`.

`Array.from(items, row)` with the same callback is a row list too; the call
becomes `list.from(items)`, which reconciles the items `iteratedItems` gives, holes
as `undefined` items. A closed root gets the same `moved` skip in either spelling
([closed lists](#closed-lists)). `optimize/mapping-calls.dom.test.ts` checks recognition (the
intrinsic only), both-mode identity through moves, duplicates, holes, a `Set`, an
array-like and edits, for element and fragment rows, and the iterables above.

Compiled rows share one destination-aware template and site program, just like
stored values and leaf component rows. The template emitter selects node creation
and caches prototypes by document/namespace; updates, listeners, keys and disposal
are emitted once. Planning no longer builds an unused second SVG template per
stored expression. `core/emit/row-list.test.ts` checks custom tags, explicit SVG
and `foreignObject` in both destinations through edits, reorder and clear, against
the reference and both optimizer modes.

`runtime/src/row-list.ts` reconciles with the general path's identity and order
(`list-values.ts`, `list-index.ts`, `render-value.ts`): the key as a
string, or `#index`; each identity reuses its first old row; old duplicates are
never reused; unmatched rows are removed in old order, then old duplicates; a
reused identity whose key value changed by `Object.is` (`1` after `'1'`) mounts
again, after those removals. Faster than the general path: a committed row that
is not a duplicate is the only first occurrence of its identity, so any such
untaken row whose identity agrees is the match. The list tries the rows after
and before the last match first (unchanged, shifted, inserted and reversed runs
need no lookup or key string), keeps its identity index across passes, updated
only for rows created, removed or mounted again, and knows a new row is a
duplicate when its identity was already taken in the pass. A number above every
number any row has had as its identity is new, so a list keyed by growing ids creates
rows without building the index at all; the first lookup builds it, from the committed
rows and those the running pass has created. A row's index is its position unless the
array has holes, so only an array with holes allocates a list of them, and a pass that
keeps the same rows in the same order records nothing. Moves follow the
longest increasing subsequence (`list.ts`), and a list that is all of its parent
clears with one `replaceChildren`. With no old row staying, the old rows leave before the
new ones go in, as the general path does, so a replace clears in one call too. What a
row's cleanup sees in the DOM during a list update is not guaranteed: the renderers differ.

Without `try`: a pass records the rows it creates. A throw leaves them pending,
and the next pass or disposal removes them; the committed rows stay. A getter
that renders the same site again supersedes the pass it interrupted: the inner
pass recovers the outer one's new rows and commits, and the outer pass stops.

A row can also be `<Row key={…} a={…} />` for a **leaf component**: a
module-level declaration, never reassigned, with at most one parameter, either a
plain name or a plain destructuring of it (`{ item, active: on }`), no setup
apart from local listener declarations, no local state, derivations, writes,
edits, takeovers or refs, and one
element root. A call the method facts lowered to a plain read is not an edit
(`String(props.item.id)`, `props.tags.join('+')`; since 2026-12-05, `wiki/compiler/handlers.md`), but
a mapping call that renders rows is: a leaf has no list of its own. Its instance does nothing
but show its props, so
`RowComponents` (`core/emit/row-list.ts`) compiles its template once more at
module level as `function _Row_row(props, owner)`, where its names resolve as
written.

`onlyLocalListeners` accepts function declarations and const function literals
used only as direct event values. The plan retains the exact references
to these declarations. The row factory copies them once beside the
live prop bindings and installs those listeners once. It still refreshes
other handler values on the same element, including a callback supplied
as a prop. Calls during rendering, uses outside events, rebinding and
dynamic scope keep normal component setup. Tests update a keyed cell and click
the same element before and after, in both optimization modes.

A destructured field becomes a local of the row, and the row's update assigns each
one from the new props object before its sites run. Only a field that reads a named
prop into a name qualifies (`destructuredProps`): a default, a rest, a nested pattern
or a computed key runs code or copies the object, so it stays a general component, and
so does a field named `key`, which a row takes out of its props. A call through a local
has no `this`, as written. In a closed list each local is followed as an alias of what
its prop holds. A selection comparison matches through them too, so `selected ===
item.id` and `selected === id` route by key as `selected === props.item.id` does.

A component whose only uses are rows is not emitted (`ModulePlan.rowOnly`): each row
comes from its factory, and nothing else can call it. An export, a read of its name, a
tag anywhere else, or a module with `eval` or `with` keeps it.

A closed list proves what each leaf's text gives, so the factory writes that text
directly (`RowListPlan.row.scalarText`). The fact belongs to the list: the component's
own sites stay general for other callers, and a list that holds objects gets its own
factory. A row with nothing to clean up has no `dispose`, in the factory and in the
list's entry around it.

A leaf with plain destructured parameters (`destructuredProps`), distinct attribute
names other than `__proto__`, and values that cannot observe property-name
inference (`needsPropertyName`) receives positional parameters directly after its
row owner (`_Row_row(_rowOwner, a, b)`) instead of allocating a props object on
each mount and update. When the callback takes one item identifier and passes it
directly as the single prop without declarations, the list calls the factory
without an outer wrapper entry. Leaf factories reuse their incoming `_rowOwner`
for value slots, `createRowList` reuses `_slotOwner`, and `_rowOwner` omits
`invalidate` when the leaf never mutates its props.

The general props path builds the props object in authored order (after `key`) and
passes a new one on each update. The general receiver keeps the old object
while its fields are the same; the row does that too (`sameProps`) unless every
use of `props` is a plain member read, which cannot observe the object's
identity. `props.select(id)` passes `props` as `this`, and the general path
observes that call as an edit of `props`. A leaf may make such edits of its
props, but only in its handlers, never while it renders: the row keeps the same
observation, and its notification invalidates the row list
(`RowList.invalidate`), whose version the mapping site reads, so the site
shows the rows again. This covers the owner-placed bench rows.

What differs from the general path is only timing the console cannot see: a row
mounts while its item is evaluated, before unmatched rows are removed, and
sibling rows leave the DOM together when the whole parent clears.

Checks: `runtime/tests/row-list.test.ts` compares reuse, creation order and
disposal order with `reconcileList` for every two-step sequence of up to three
keys over `1`, `'1'`, `2` and `null`, keyed and unkeyed (7,225 each), 60 random
20-step sequences on one list per mode (the retained index), plus holes,
moves, bulk clearing, a throwing key, reentry and the slot fallback.
`optimize/row-lists.dom.test.ts` compares each step's DOM node identity in both
modes through moves, duplicates, holes, `'1'`/`1` keys, `reverse`, `splice`,
edits and clearing, and covers handlers after a swap, a receiver with its own
`map`, stored JSX and arrays inside rows, SVG rows and the qualification limits.
The same traces run for keyed and unkeyed leaf component rows, a both-mode
check passes one props object as `this` while its fields stay the same, and the
leaf conditions are checked one by one.

### Selection routing

`RowListPlan.routes` records strict comparisons of tracked bindings with the
row's key member chain, such as `selected === row.id`. Only reads evaluated
while rendering qualify; a handler's later reads do not. For a leaf component,
`props.item.id` or a destructured `item.id` can be matched through `item={row}` to the
outer `key={row.id}`, and a destructured `id` through `id={row.id}`.
`!==` qualifies too. Local site inputs lose the binding only if every read of
it in the site is routed. Other inputs and plain reads still take the full path.

The emitter leaves the authored callback's tracking intact for custom methods.
Only compiled row copies use untracked reads. Leaf factories are specialized
by those comparisons, so using the same component under another key retains
ordinary dependencies. `Names.of(node, base)` shares distinct peek/version/key
names between shared-state emission and row emission.

`createRowList` receives the key member path. During full mapping, routing is
enabled only for unique, non-null primitive keys reached through own data
properties. Accessors, inherited properties, object keys, missing keys and
duplicate/colliding identities keep full mapping. A shared routed binding has
one subscription per list; local bindings already wake their owner. `changed`
asks for full evaluation when routing is unavailable. Otherwise `refresh`
looks up old/new keys, updates their union once
in row order with current items/indexes, and preserves DOM and handler captures.
While recording positions after structural changes, a routable list checks
whether every raw key is a safe integer equal to the first key plus its
position. In that case a selection can use the difference directly without
creating an index. A nonnumeric selection cannot strictly equal these keys.
For a gap, reorder or change to another key type the retained identity
index handles the lookup. These checks use the evaluated keys and never
reread an authored property.
An unchanged comparison value does no row work. A targeted update also collects
newly reached dependencies into the site's collector. Disposal releases route
subscriptions before invoking any row disposal that could throw.

Checks: native cases cover 10k rows with 1/2/0 updates for initial selection,
changed selection and reselection, and zero key re-evaluations. They retain
fallbacks, strict equality, recovery, reentry and disposal. Both-mode DOM checks
cover other inputs, newly reached shared reads, custom methods, conditional
remounting, multiple routes and leaf-factory specialization. Five reference
comparisons cover selection with edits and mixed keys. The unchanged Octane and
all four component-row benchmark fixtures each assert 1 then 2 row updates and
zero key re-evaluations at 1k rows. These are work counts; fresh VM timings and
the OOM reproduction remain required before claiming the performance exit.

### Quick browser measurements after routing

[Run 40324188637](https://github.com/amiheretheophilus/auwla/actions/runs/40324188637)
at `50c92d29` compares old and next at the same snapshot: seven DOM samples per
cell at 10k rows, three Octane samples, and targeted next-only CPU profiles.
Every timed DOM sample and both Octane harness/identity gates passed. Selection
is 0.1–0.2 ms across all eight framework placements. It is close to old at this
report's 0.1 ms DOM precision; zero-valued cells are rounded, not zero-cost work.
Large gaps remain. Module-component create/update/clear are 32.7/5.5/2.3 ms
next against 19.4/1.6/0.8 ms old. Owner-component update is 7.2 against 1.5 ms.
Octane has eleven lower next medians, three ties and ten higher medians out of
24; `runlots` is 107.5 against 63.5 ms, and `select_lots` is 0.2 against 0.1 ms.

Profile symbols are resolved against the uploaded `quick-next.js`: `r6` is
`setTextData`, `r7` cached template cloning, `j4` row reconciliation, and `T4`
row removal. Creation samples include `cloneNode`, the compiled row factory,
listener installation and GC. Module-component update includes the full row
pass, text writes and GC. The clear profile is dominated by `replaceChildren`
and GC; it does not establish that empty disposal callbacks are the main cost.
Profiled elapsed times include instrumentation and must not replace the timing
table, and `(program)` samples must not be counted as compiler work.

The emitted artifacts expose a concrete next candidate: old guards number/string
operands and fuses `{item.id}: {item.label}` into one text node. Its other branch
concatenates values under `try/finally`, so it cannot define the new fallback's
semantics or exception strategy. Next still has three text nodes and separate
lazy slots. Guarded text fusion can reduce cloning, updates and removal work,
but must keep child-value semantics and evaluation order without exception
wrappers. It is followed by reducing full-row data-update
work and listener/props allocation based on repeat measurements. These are next
steps, not measured speedups. The identical vanilla creation control varies from
19.4 to 23.9 ms between columns, so this shared-runner run is directional evidence,
not the counterbalanced VM performance exit. It does not exercise the complete
update-style matrix that previously exhausted memory. Downloaded reports and
bundles are in ignored `bench/dom/dist/ci-40324188637/`.

### Gap analysis against the old compiler (2026-10-26)

Profiles name where time is spent but not what removing it would save. This
analysis therefore times variants instead: the module-component output
(`App.tsx`) is copied and edited by hand to remove exactly one cost. Variants
run on the same page as the old output, interleaved, with a forced GC before
every timed sample (`--js-flags=--expose-gc`). Without that GC, a previous
sample's garbage landed on random variants and two runs disagreed by up to 30%.
With it, repeat runs agree within about 5%. The variants are unsafe, and their
local times are relative only. The scratch harness is in ignored
`bench/dom/dist/ablation/`.

Local medians in ms, 10k rows (15–25 samples):

| Variant (one change to next's output) | create | update | clear |
| --- | ---: | ---: | ---: |
| old compiler | 73–82 | 5.0–5.3 | 3.7–4.2 |
| next as emitted | 152–154 | 20–24 | 12.0–12.2 |
| one text node for `{id}: {label}` | 124 | | 11.8–12.3 |
| no per-row listener at all | 132–137 | | 11.2–11.4 |
| old's delegated listener | 136–138 | | 11.1–12.2 |
| no per-row routing check (`stableKey`) | 139–142 | | |
| fused text + delegation + `className` | 96–101 | | 10.5–10.7 |
| plain writes, one notification (handler) | | 10.8–11.9 | |
| …and no routing check | | 9.9 | |
| …and no props object per update | | 9.7 | |

What each gap consists of:

- **Update.** Observing the handler's 1,000 `data[i].label += ' !!!'` writes costs
  about 9 ms here, about 9 µs per write. Each write allocates a property-key
  probe, a target object, a descriptor, two sets, an array and a generator,
  and checked every shared root (since December 2026 only those that hold the edited
  object, see [handlers](handlers.md)). Old sets a flag and notifies once after the
  loop. Old's markDirtySubtree misses aliases held by other components, so the
  notification must stay. Its per-write cost need not. The routing proof's
  `getOwnPropertyDescriptor` per row and pass costs about 2 ms. The remaining
  ~4.5 ms is the row pass itself. Each pass allocates `next`, `keys` and
  `indexes` arrays and a closure. Old reuses its buffers and has a same-shape
  fast path.
- **Create.** About 70 ms locally, spread over several costs:
  - Three text nodes instead of one: about 28 ms (cloning, insertion, GC).
  - A listener and its wrapper closure per row: about 17 ms.
  - The routing proof: about 12 ms.
  - `setAttribute('class', '')`: a few ms.
  - Per-row objects: the row's `{node, update, dispose}`, the factory's wrapper
    with three more closures, the `Row` record, and an identity string and Map
    entry per row.

  Together the first three bring create to about 1.2× old.
- **Clear.** DOM removal is not the difference: fusion and delegation barely
  move it. The cost is per-row JS:
  - an identity `Map` delete for each row;
  - two dispose calls, row and wrapper, where both are usually no-ops because
    value slots are lazy;
  - a `parentNode` check for each row.

  Old's compiler proves rows own no resources (`resourceFree`) and clears the
  whole range with no per-row work.
- **Swap/remove** are within noise of old locally (CI: 2.1 vs 1.1 ms swap).
- **The update-style matrix's slow update is not retention (2026-10-28).**
  `__measureUpdateStyle` in `bench/dom/update-style-browser.ts` times one
  variant on a fresh page and after every other variant ran, with a forced GC
  before each sample. Module-component-mutable update 10k is 73–107 ms fresh and
  79–149 ms afterwards in local Chrome. The module-level shared-owner registry
  stays at about 12 entries. The main matrix shows the same gap on its own
  (`quick.ts`, module-component update 10k: old 8.8 ms, next 31.0 ms), so the cost
  is the general update path listed above, not a long-lived-page effect.

The old compiler's shapes worth keeping:

- adjacent text fused into one node, guarded by `typeof`;
- delegated events;
- `className`;
- one notification per handler instead of one per write;
- row buffers reused across passes, with same-shape, append-only and
  removal-only fast paths;
- bulk clear when rows own nothing;
- raw keys in the identity `Map`.

Do not copy:

- old's `try/finally` around fused text (rule 5);
- markDirtySubtree in place of alias notification (it misses other
  components' copies);
- throwing on duplicate keys;
- delegation that changes what a handler can observe.

**Correctness lesson.** Every regression found in this work was in one fast path,
read-only helpers (`32f55255`; fixed in `babb31b6`, `7edc5540`, `0f072957`). Its
proof reasoned about authored JavaScript (callbacks, coercion, accessors, method
and prototype replacement) and missed cases. Planned work is therefore ranked by
where its proof lives:

1. **Runtime refactors with unchanged semantics.** Lowest risk. The existing
   mutation and row-list model tests already pin the behavior.
2. **Compiler-owned structure guarded at runtime.** For example, fused text
   behind `typeof` checks, or a bulk clear when no row created a slot. The proof
   is about code the compiler emitted, not about authored code.
3. **Proofs about authored code.** For example, skipping a row update, or
   delegation. Each one needs every assumption listed on this page, and a case
   that breaks each assumption. The case must be checked to fail with that
   guard removed.

Every step runs the case files in both modes and the generators. Its timing is
confirmed by an interleaved variant run before it lands. The order:

1. Write observation without per-write allocation. Keep the same notifications,
   stamps and alias records (class 1).
2. Row-list pass buffers reused. The routing proof is checked once per row and
   item, not on every pass. Bulk clear skips per-row teardown when no row
   created a slot (classes 1–2).
3. Guarded adjacent-text fusion (class 2). It applies only while every operand
   is a primitive. A row whose operand becomes an object switches to the
   general nodes for good. On update, each changed operand writes the whole
   string, so a later operand that throws leaves exactly the text the general
   path would have written. Text-node boundaries are not a semantic guarantee.
   The text content is.
4. `className` for HTML elements, and fewer per-row objects and closures (class 2).
5. One shared native listener per list instead of a wrapper closure per row
   (class 2). Delegation is rejected (`../decisions.md`): a row is never provably
   unexposed, because every document-level listener receives `event.target`.
   With delegation, listeners other code adds to a row, `stopPropagation` on the
   row, non-bubbling dispatch and clicks on detached rows would all behave
   differently. The delegation row's ~17 ms is therefore not fully recoverable.
   The shared listener saves the wrapper allocation, and `addEventListener` per
   row remains.

## Read fields

`optimize/read-fields.ts`, last in the order. A child follows only the fields it reads of what its
parent hands it. A message in a chat is given the whole chat, for its members:

```jsx
function Bubble(props) {
  const { message, chat } = props;
  const sender = chat.members.find((member) => member.id === message.from);
  return <p onClick={() => props.onView(message)}>{sender.name}: {message.text}</p>;
}
```

Every message sent is an edit below that same chat. Followed as a whole, each bubble looked through
all the messages for the edit, and ran again for it. The pass notes `{ members: 1 }` for `chat` and
`{ message: { from: 1, id: 1, text: 1 }, chat: { members: 1 } }` for `props`
(`ComponentPlan.readFields`); `1` is all there is. The emitter writes each set once per module, as a
constant (`core/emit/read-fields.ts`), and hands it to whatever asks whether the value changed:

| Asked by | With the fields |
| --- | --- |
| The component's mutation root (`handlers.md`) | walks and indexes those fields only, and is not told of a store to another field |
| The receiver of props (`output.md`, "Props in the child") | `sameFields` compares the props that are read; `mutatedSince(value, seen, fields)` looks below them |
| An effect's input (`effects.md`) | the same two questions |
| A read of a request's data (`sources.md`) | `readSourceValue(chat, fields)` follows a version that an edit elsewhere in the data does not move |

`onView` is in none of the sets: only the event handler reads it, when it runs, so a new arrow function
from the parent is no change to the child. The child takes the new object of props either way.

**Which object, which field.** An edit is noted with its object, its time and, for a store, its field
(`stampField` in `runtime/src/mutation-clock.ts`), from the moment some reader names its fields. A setter, a
deletion and a method call are edits of the whole object, and so is every store to an object with more
than 32 stored fields, which is a table.

**When a value counts as a whole.** It is handed on, spread, given to a child or a function, read by a
computed name, taken with a rest, or asked by a method: `cart.total()` may read any field through
`this`. The component's own object of props is the exception, as a parent's function has no use for the
object it is handed in. At run time, an array, an instance of a class and an object with a getter among
the fields count as a whole too, and what holds them still counts by its fields: of
`chat.messages.length` the array is followed, and of the chat only `messages`.

The pass leaves a component alone that names `arguments`, and a module with `eval` or `with`. Tests:
`optimize/read-fields.dom.test.ts` (which components run, with the data in the component and loaded),
`runtime/tests/root-fields.test.ts`.

## Repeated code

Gzip absorbs most of a repeat, so these show in minified size and in what the browser has
to parse, more than in transfer size. FlowOS: 7.1 kB less minified, 1.3 kB less gzip,
counting the snapshot calls above.

- A site with updates evaluates the same expression when it mounts and when it updates.
  From 20 syntax nodes up (`worthSharing` in `core/emit/sites.ts`, a limit measured on FlowOS)
  it is written once, as `const _evaluate = () => expr`, which keeps `this` and `arguments`.
  An `await` or `yield` must stay where it was written, and a row keeps its copies, since
  it would pay for a closure per row.
- A derived value written from several places shares one store
  (`features/derived/takeover.ts`). It holds nothing per write. A single write stays inline,
  so an instance that never writes does not pay for its closures.

## Read-only helpers

`items = swapRows(items)` was observed by snapshotting everything `items`
reaches, before and after the call, though `swapRows` only edits the copy it
makes. `optimize/helpers.ts` proves a called helper edits only what it
allocates (`../decisions.md`, 2026-10-26):

- a module-level function declaration, never reassigned, with plain parameters,
  not async or a generator; the call has no spread and effect-free arguments;
- its body stores, updates and edits only its own locals and members of its
  fresh constants (`const result = rows.slice()`, `[…]`, `{…}`), never a member
  of something read from them (`result[0].label = …`). Object literals with
  accessors or a custom `__proto__` stay observed: a store or read can execute
  their authored setter or getter despite the receiver being newly allocated;
- it never changes a fresh receiver's prototype. Computed store parameters
  must also differ from `__proto__`, checked without converting them early;
  locally built keys whose string concatenation could produce that name keep
  observation. Computed object-literal keys use data-property creation and need
  only the primitive conversion check;
- it calls only array methods: copying (`slice`, `concat`, `filter`, `map`,
  `toReversed`, `toSpliced`, `with`) and reading (`indexOf`, `includes`, `at`,
  `find…`, `some`, `every`) on parameters or its own arrays, and editing
  (`push`, `pop`, `shift`, `unshift`, `splice`, `reverse`, `fill`) only on its own
  arrays; callbacks must be inline function expressions whose executed bodies
  have no explicit effect. A named or parameter callback stays observed: reading
  its function value does not prove what calling it does;
- every argument a native method converts, computed store key and computed
  object-literal key is a proven primitive, or a helper parameter whose argument is
  a primitive at the call: an expression that always gives one, or a `const` with
  such an initializer. A computed key must also be a literal other than `__proto__`.
  This is decided at compile time; an object passed there, or a value the compiler
  cannot see, keeps observation. Numeric loop indices retain the fast path;
- it constructs, deletes and suspends nothing.

A proven call stays a plain call, with no runtime guard. This preserves edits from
`valueOf`/`Symbol.toPrimitive`, including a conversion that throws. Octane's
`updateRows`, `swapRows` and `removeRow` qualify; `shuffleRows` calls a generated
`random()` and stays observed.

Checks: `optimize/helpers.dom.test.ts` qualifies each rule and shows a helper's result
in both modes. Named callbacks and unproven conversions cannot establish the helper
proof. `tests/cases/handlers.test.ts` compares callback edits, index and property-key
coercion, own/inherited setters, getters, and a setter that edits before throwing
against the reference in both compiler modes. Own/computed method replacement,
direct/computed prototype replacement and a locally concatenated prototype key also
match the reference.

### Outside review and correctness gate (2026-10-26)

The supplied review correctly identifies list-wide selection, props allocation,
local read closures, event listeners, teardown and narrow row eligibility as
performance work. These are deferred while the helper proof is hardened. Its
OOM attribution is unproven: allocation churn and falling back for destructured
rows or spread arguments do not establish retained-heap growth or the cause of
the reported crash. A fix cannot be claimed to eliminate that OOM without a
repeat run and memory evidence.

The proposed shortcuts also need their own proofs. Skipping a row must account
for all reactive inputs and observable work, not only item identity and index.
Spread argument iteration can edit the receiver, replace a method or throw;
event delegation must preserve dispatch order; fused text must retain child-value
semantics. No claimed percentage or "100% correctness" guarantee is accepted
from the review alone. The old runtime already has guarded list paths, so it is
not accurately described as always assuming native methods and plain data.

## Implementation order after Phase 6

Write batches now share recovery scheduling and publish dirty entities in groups
through the existing kernel commit. The native 200-row listener check drops from
201 recovery callbacks and 200 commits to one of each, without skipping a row.
Completed batches also release row data before queued recovery runs. Error,
ordering and ownership boundaries are on `handlers.md`.

The same-compiler ABBA comparison from `d5abe1f0` to `248f8a83` passes every
placement/identity gate and improves component-row updates in both orders. At
10k, module-component update is 57.2 to 28.2 ms and 75.2 to 52.8 ms; module-data
component update is 60.2 to 39.4 ms and 78.2 to 51.6 ms (seven samples per cell).
Clearing and inline-row changes are mixed, and creation cells show substantial
runner drift. Same-run old/next timings still show a large gap. The update profile
continues to show recursive mutation reachability and `mutatedSince` checks,
mapping/reconciliation and GC. Results and raw-sample locations are in
`../status.md`; this does not close the performance floor or the reported VM OOM.

Row creation also pays fixed runtime ownership costs. Computation disposal
registration now waits until the collector actually subscribes. In the unchanged
module-data component fixture, creating 1,000 rows adds zero ownership entries
instead of 3,000, and zero per-row ownership sets instead of 1,000. The collectors
still run and can discover reads later; authored expressions and prop guards are
unchanged. Both compiler modes check those counts along with update and clear.
The lifecycle and retention contract is on `state-and-derived.md`.

The isolated ABBA runner comparison at `8ede65b2`'s runtime, against `4fde956e`,
passes placement and identity gates in both orders. Owner-component clear 10k is
33.5 to 26.0 ms and 29.4 to 25.5 ms (seven samples). Creation is mixed, and
module-component clearing is slower in one order. This supports a limited
teardown benefit, not a general creation win; the old compiler remains faster.
The run, raw-sample location and other measurements are recorded in `../status.md`.

1. **Establish the work being removed.** Inspect the emitted inline-row and
   component-row programs and extend the existing fixture work counters where
   needed. Count row evaluations, snapshots, listener changes and DOM writes;
   correctness counters do not substitute for VM timings or memory measurements.
2. **Build the optimization boundary first.** Add `optimize/index.ts` between
   planning and emission in `compile-program.ts`, with a switch to disable the passes.
   Each pass returns a new plan or keeps the general one. It never edits authored
   AST nodes, and graph facts remain keyed by resolved bindings/references.
3. **Remove list allocation and repeated row work.** A proven keyed iteration
   can retain row programs and their state instead of allocating render-value
   arrays, capture tuples and closures for every unchanged row. Callback arguments
   (including index and collection), evaluation order, side effects and key
   behavior remain part of the proof. Unsupported shapes use the existing array
   value-slot reconciliation.
4. **Route changes to affected outputs.** Use dependency and write paths to avoid
   unrelated row/site work. Selection can touch the previous and new matching
   rows only when the row's other inputs and observable work are unchanged.
   Preserve listener captures and native event behavior before reducing listener
   replacement; delegation is not a general assumption. Direct primitive text
   writes already exist in `core/emit/sites.ts` and are not a new optimization.
5. **Remove observation only with an effect proof.** Even native `Array.map` can
   run callbacks or accessors that mutate state. A custom method called `map` can
   do anything. Keep native call evaluation and the opaque fallback whenever
   those effects cannot be accounted for. Targeted array operations need the same
   argument, alias, callback and exception guarantees.

Passes live in `optimize/`, general language behavior in `features/`, shared plan
types in `core/plan/`, and reusable DOM/lifecycle operations in `packages/runtime/`.
An explicit list plan's emitter belongs in the planned `features/lists/` folder;
recognition/proof logic stays in its optimization pass. A feature never imports
another feature, and `compile-program.ts` orders compiler stages.

Each pass includes native checks for why it applies and why it must fall back:
overridden/unknown methods, mutating callbacks, getters, aliases, sparse arrays,
index/collection arguments, duplicate or changing keys, and partial writes before
an exception. Run unchanged comparison cases and generated programs with passes
enabled and disabled. Validate retained DOM, state and disposal alongside output.
Keep the cases, proof limits and file map on this page and the relevant concept
page. Readable helpers and comments explain each proof and fallback boundary.

Start with the stage/switch and one list pass. Add further passes only after that
pass's correctness and work checks hold. The performance exit still requires
fresh VM speed and memory results against the old compiler, including the workload
that previously ran out of memory.

## Where to add things

- Add a file, register it in `optimize/index.ts`, add its test and, for lists, a
  bench case.
