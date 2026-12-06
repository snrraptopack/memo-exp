# Plan

Continue at the first unchecked step. Each step keeps the case suite at its baseline and
records its numbers in `measurements.md`.

## Step 1. Compiled code reports its own edits; only foreign calls are snapshotted

The convention today (`features/handlers/plan.ts`, `aliasBindings`): "a plain function's
parameter, whose caller observes the call". The callee reports nothing it does through
its parameters, so every caller snapshots everything the call reaches. Step 1 inverts it.

- [x] **1a. Runtime: `observeCompiled(reads, notify)`.** The call of a compiled function
  needs no snapshot, only an answer to "did an edit since the call began reach one of my
  reads?". It takes the edit clock (`mutationTime`), runs the call, and if the clock moved,
  asks `mutatedSince` of each read. A call that edits nothing costs a clock comparison.
  Throws are recovered like observations: at an authored catch, before an `await`, and at
  the next microtask.
- [x] **1b. Compiler: callees instrument edits through their parameters.** Parameters of
  every function in a compiled, browser-side module become alias bindings, so their
  stores, deletes and known edits go through the existing barriers (`mutationTarget`,
  `deleteMutation`, `editArray`), and a foreign call they reach is observed there. Not the
  parameter of an event listener: the browser passes it an event.
- [x] **1c. Compiler: calls of compiled functions use `observeCompiled`.** A call whose
  callee is a program function (`ownFunctionOf`) in a compiled module, not async or a
  generator, not a component, not using `arguments`, `eval` or `with`, and given no
  package value (`holdsPackageValue`), is a self-reporting call. When every read it
  notifies is an alias (the no-op notifier), it stays a plain call.
- [x] **1d. Plain functions' alias plans get the known-method lowering** that components
  already get (`optimize/methods.ts`), so `t.name.toLowerCase()` on an alias is not
  snapshotted. Same decision as for components, extended to the plans it skipped.
- [x] **1e. Verify:** compiler unit tests, case files, runtime mutation tests, the app
  bench A/B (`measurements.md`).
- [x] **1f. Octane and the DOM suite** on both trees: list performance must not regress. The DOM
  suite on the user's VM is level with `3b92329`. Octane's gap there came from the runner's order:
  the same two bundles timed interleaved are level (`measurements.md`). Still owed: an Octane run
  on the VM in alternating order, below.

Expected effect on the application bench: the three observed calls per interaction are
compiled `model.ts` functions, so they cost O(1).

## Step 2. Reads subscribe to objects; writes notify subscribers

Replaces the reach index (`walk`, `reachable`, holders, `notifyAliases`, `checkMutationRoots`,
`mutatedSince`'s descent): a member read inside a computation records the object; a barrier
notifies that object's subscribers. Cost then follows what was read and what was written.

- [x] **2a.** A store directly into an object only its own name reaches skips the walk
  (`optimize/owned-objects.ts`). Application benchmark `inspect` 1.4 → 0.8 ms.
- [x] **2b.** Incremental indexing within a turn (`runtime/src/mutation.ts`): a root that now
  holds another value is extended from it, and a hit on a stale set is checked along recorded
  links before walking again. `triage` 1.12 → 0.82 ms (immutable), 1.72 → 1.33 ms (in place).
  Released at update completion as before: `mutation-roots.test.ts` holds that guarantee.
- [x] **2c. Folded into step 2**, not done separately: shared walks stop mattering once there are
  no walks. Tried on 2026-12-05 anyway, as a walk shared by every root holding the same value: no
  gain, and reverted. The roots holding the application state are each component's `props`, a
  different object per component, so no two roots hold the same value; what they share is the
  state below them, and sharing a subgraph inside a walk needs to know everything reachable from
  each object, which a walk that skips what it has seen does not keep. In-place `triage` and
  `bulk-update` at 1,000 tickets still spend most of their time walking (1.4 and 2.0 ms, against
  0.6 and 0.7 immutable; `measurements.md`). What it was: what is left of in-place edits is the first edit after a whole new state: each root
  holding that state (App, Metrics, TicketView) walks it again, separately. In-place
  `bulk-update` stays at 2.8 ms (immutable: 0.9). Share one walk among roots that hold the same
  value: holders would name a group of slots, not each slot.

### Step 2 design (2026-12-06, for review before any code)

**What it replaces, and why.** Today a write through a barrier (`mutationTarget`, `editArray`,
`deleteMutation`, an opaque call's observation, the foreign registry) asks which component roots
can see the changed object (`notifyAliases`). It answers from an index built by walking each root's
value: every object it reaches is a membership of that root (`holders`). Reads cost nothing; the
first edit after a root holds a new value pays a walk of everything that value reaches, once per
root. In-place `triage` at 1,000 tickets is 1.4 ms against 0.6 immutable, nearly all of it five
such walks (`measurements.md`). The walk is also what step 3 and the update units would have to
reason around.

**The idea.** The compiler sees most reads. A read of a member of data inside a computation (a
render site, a memo, an effect, and a compiled function they call) records the object it read
from, on that computation. A write notifies the computations that read from the object it changed.
Nothing is walked: the cost follows what was read and what was written.

**Pieces, in order. Each keeps the case suite at its baseline and is measured.**

- **2d. Runtime: object subscriptions** (`computation.ts`). `readFrom(object)` records `object` on
  the running computation, at most once per pass (the frame's own set); a computation drops its
  subscriptions when it begins again and when it is disposed. `wroteTo(object)` marks every
  computation that read from it, through the batch it belongs to, as a version change does today.
  Primitives and objects the runtime knows are not data (DOM nodes, the compiler's `props`
  objects) are not recorded.
- **2e. Compiler: record reads** (`core/emit`). At a member read of possibly mutable data in a
  tracked context, `obj.k` becomes `readFrom(obj).k`, and a computed or optional read likewise.
  Not where the object cannot be edited in place by anything the program does (a fresh literal
  never stored, a value only ever replaced, the `owned-objects.ts` proof), not for `props` and
  `state` themselves, which keep their bindings' versions, and once per object per straight-line
  block where the same object is read again. A compiled plain function emits the same reads, which
  record on its caller's computation.
- **2f. Reads the compiler cannot see.** A value handed to code the compiler does not compile (a
  package, foreign code, a host function that reads deeply such as `JSON.stringify`) is read whole:
  the computation subscribes to everything it reaches, by the walk used today, kept for that
  computation only and released with it. This is where the reach index survives, scoped to the
  values that need it.
- **2g. Writes.** Every barrier calls `wroteTo` on the object it changed; an opaque call's
  observation and the foreign registry call it on each object they found changed. A store that
  replaces a value notifies the container's readers, which read again and record the new object.
  Assigning a binding keeps its version, as now.
- **2h. Remove the index.** Once 2d to 2g hold the suite and the generators: `walk`, `reachable`
  for roots, `holders`, `notifyAliases`' root search, `checkMutationRoots`, and what keeps reaches
  in step. `mutatedSince` stays for compiled calls (`observeCompiled`) unless the subscriptions make
  it redundant there too.
- **2i. Measure.** The application benchmark, its in-place variant, Octane in both orders, memory
  per operation, and the bundle.

**Prototype result (2026-12-06): recording every read costs far more than the walk saves.**
2d (`readFrom`, `wroteTo` from `stamp`) and a first 2e (every authored member read of data
recorded, behind a flag, beside the index) were built and measured; the suite passed with it on.
On the application benchmark the recording alone made `inspect`, `triage` and `bulk-update`
three times slower at 1,000 tickets (0.7 → 2.4 ms) and six times at 3,000 (1.4 → 9 ms), with four
to five times the memory, and `load` 30 % slower (`measurements.md`). The cause is the app's own
shape, which is common: a derivation (`visibleTickets`) reads every ticket on every run, so it
records and re-subscribes thousands of objects each time, where today reads are free and only
the first in-place edit after a new state pays a walk. Removing the index (2h) could not win this
back for the immutable scenarios, which never walk. Reverted, code kept outside the branch.

**Tuned version (2026-12-06), also not taken.** Every saving in 2e and 2f was then built: a read
recorded only once its key had been written in place somewhere (a bit per key otherwise, no
allocation), no reads through `props` or of values made in the same expression, a value handed to
uncompiled code read whole. Memory per interaction came back to today's; time stayed 1.5 to 2
times today's (`inspect` 0.97 → 1.7 ms at 1,000, 2.0 → 3.1 ms at 3,000), from the call on every
read, and the bundle grew 2.6 KB. With the index switched off, in-place `triage` and `bulk-update`
were 1.4 to 2.7 times faster than today, but that is not correct in general: the compiled update
code re-runs what binding versions say changed, and the index is what moves those versions when
nested data is edited (a derived copy `[...b]` stopped following `b[0]`; a module initializer ran
again and reset the store). Correct without the index means redesigning how updates are decided,
not tuning. Discarded; no code kept.

**The walk, measured (2026-12-06).** In-place `bulk-update` at 1,000 tickets walks the tickets
about twice per run, not once per component as assumed; the other walks are of small values. A
cache reading each object's fields once per alias lookup cut the walk's descriptor garbage by a
fifth (384 → 303 KB per run) and changed no timing beyond noise; reverted. The benchmark resets
to a new state before each run, so it measures the first edit after all the data was replaced,
the one edit that must walk; the walk is at most about a fifth of that interaction.

What this leaves for in-place edits is making the walk itself cheaper or rarer, not replacing it:
fewer property descriptors allocated per object (most of the garbage), walking only roots that
can hold the edited object, or keeping a walk of a value across a reset when the new value shares
most of the old one's objects. Steps 3 and 4 do not depend on removing the walk.

**Costs and risks to watch.**

- A read now costs a call and a set operation in a tracked context. A list of 1,000 rows that each
  read one ticket records 1,000 subscriptions on mount, as signals do in Solid; an edit of one
  ticket then wakes one row. The once-per-pass set and the "cannot be edited" proofs keep it down;
  if mount slows, rows can record on the row's own update unit instead (step 4).
- A missed read is a stale page, so the fallback (2f) must cover every read the compiler cannot
  see. The generators and the foreign-code cases are the guard; the reach index stays until they
  pass with it removed.
- Memory moves from one membership per object per root to one per object per reading
  computation: usually fewer, since a root's walk took everything below it, read or not.
- Order of work: 2d and 2e can run beside the index (both notify), which lets the suite compare the
  two before 2h removes the old one.

## Step 3. One effect summary per function

Replaces the shape-specific proofs (read-only helpers, closed lists, called functions,
handler reads, keyed comparisons, row edits) where Steps 1 and 2 make them redundant. A
weak summary can only cost speed.

## Step 4. Output shape

The compiler already has the light shapes (row lists, leaf rows compiled as
`{ node, update(props) }`); the work is mostly making programs reach them.

- [x] **4a.** A leaf row may read its props through calls lowered to plain reads, so
  `TicketRow` compiles as a row of a row list; a site's listener forwards to its current
  handler. Application benchmark `inspect` 4.8 → 1.4 ms (`measurements.md`).
- [x] **4b.** Row props without a `trackRead` closure per read per row: one version reader per
  binding (`core/emit/dom.ts`). Heap per `inspect` at 1,000 rows 345 → 243–286 KB, at 3,000
  900 → 613–624 KB. What is left per row there is the app's own: `onInspect` is a new arrow each
  time the app renders, so every row takes a new handler, and `props.onInspect` is a plain read
  of the key `props`, which also makes `ticket.id === props.state.selectedId` a plain dependency
  (`trackEquals` defers to one). Per-row cost is already below Solid's in every scenario measured;
  the gap left is a fixed cost per interaction, below.
- [ ] One update unit per template block instead of a computation per binding, for components
  that are not rows.
- [x] No node-by-node teardown of a list whose parent is being removed (`disposeBeforeRemoving`,
  `removedWithEnclosing` in `runtime/src/leave.ts`): `navigate` 11 to 19 % less.
- [ ] A fixed cost per interaction of about 0.1 to 0.25 ms more than Solid's (ten tickets: inspect
  0.41 against 0.18 ms, navigate 0.47 against 0.33), spread over the scheduler, the commit and
  many small calls with no single hot spot. Step 3's effect summaries and the update units are
  where it would go.

## Foreign code (from five reviews, outside the numbered steps)

What foreign code (a library the compiler does not see) changes in program data must reach the
UI. Each design and fix has a row in `decisions.md`.

- [x] Foreign getters, conversions and iterators (second design).
- [x] A runtime registry of what foreign code can touch, compared at boundaries (third design),
  with a generator that includes a foreign library.
- [x] What crosses is registered as values where it crosses (`foreign-crossings.ts`).
- [x] Members of browser objects without a list (`hostMember`), spreads of iterables, proxies the
  program made.
- [x] The app's own timers, microtasks, promises and async functions calling foreign code; fixed
  a check consumed too early after an `await`.
- [x] A sixth review: making a proxy and spreading an iterable now do exactly what the program
  wrote; a proxy cycle is walked once.
- [x] A seventh review: what a call hands is registered once, after the call's own evaluation;
  calls the runtime makes use the `Reflect` it kept at load.
- [ ] **Paused by the user.** A library that changes data on its own timer, socket or worker
  message: today the change shows at the next boundary of the app's own code. Only two ways to
  notice sooner. (1) Wrap each way a library can schedule work (`setTimeout`, WebSocket,
  `postMessage`, IndexedDB…): a list of browser APIs that breaks on the first one left out, and it
  patches globals, so no. (2) Proposed: compare the registry once per animation frame, only while
  something is registered (it is held weakly), skipping frames where the app's own code already
  checked; browsers pause frames in background tabs. Cost: one shallow snapshot per registered
  object per quiet frame, so it grows with what was handed to foreign code (a 10,000-row array to a
  chart library). Measure on the VM first; if large data costs too much, run the check less often
  when it is slow, at the price of a change taking a few frames to show.

## Measurements owed

- [x] Octane on the user's VM with the targets in alternating order (step 1f): run at `75c4e958`
  (`measurements.md`). Level or ahead everywhere but `run` and `clear`, whose gaps come from the
  pass where this checkout ran first and are about the size of the order effect itself.
- [ ] Settle Octane `run` and `clear`: the pair in both orders with `--samples=20`.

## Lowest priority: rare cases

Recorded so they are not lost; nothing else waits on them.

- [ ] **A program's own function as a built-in iterator** (found 2026-12-05). A program that
  replaces `Array.prototype[Symbol.iterator]` with one of its own functions overflows the stack:
  the compiler gives that function a callback boundary (`enterCallback`, it is handed to the
  browser), and the runtime's own `for…of` over arrays on the boundary's path (its arguments, the
  registry walk over `Reflect.ownKeys`) calls the replaced iterator, which enters the boundary
  again. A library doing the same is not affected, since code the compiler never sees gets no
  boundary. Rare: a program has to replace a built-in's iteration with compiled code. The fix is
  for the runtime's paths reachable from a boundary not to iterate through the language's
  replaceable protocols (index loops over arrays; the same question for `Set` and `Map`
  iteration), which touches much of `runtime/src/mutation.ts` and `write-batch.ts`. Plain
  JavaScript runs such a program; the case harness's reference runner overflows too, so a case
  needs a reference of its own. The user marked it lowest priority. The same goes for the
  runtime's walk reading with `Reflect.ownKeys`, `Object.getOwnPropertyDescriptor` and the
  `forEach` of `Map` and `Set` as they are at that moment (calls the runtime makes for the program
  already use what it kept at load).
- [ ] **A direct `eval` in a foreign call's arguments that writes program data** (an eighth-review
  follow-up, 2026-12-05). `sdk.remember(item, eval("item.count++"))`: the call's observation now
  starts after the arguments are evaluated (so that no foreign proxy's trap runs before them), so it
  takes the already-changed `item` as its baseline and the page stays at `0`; `80f132e6` showed
  `1`. Only a direct `eval` writes there unseen: `Reflect.set`, `Object.assign`,
  `Object.defineProperty` and `Array.prototype.push.call` in the same place all update the page.
  The fix, if it is ever wanted: take the observation's snapshot before the arguments again, but
  skip objects already registered (a foreign proxy is registered when it arrives, so no trap runs
  early; the registry's check right before the call covers them), and register the handed values
  after the arguments as now. Left for later: the user chose to move on.
