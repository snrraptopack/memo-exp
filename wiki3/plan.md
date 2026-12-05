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
- [ ] **1f. Octane and the DOM suite** on both trees: list performance must not regress.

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
- [ ] **2c.** What is left of in-place edits is the first edit after a whole new state: each root
  holding that state (App, Metrics, TicketView) walks it again, separately. In-place
  `bulk-update` stays at 2.8 ms (immutable: 0.9). Share one walk among roots that hold the same
  value: holders would name a group of slots, not each slot.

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
- [ ] **4b.** Row props without a `trackRead` closure per read per row: the reads the row
  callback makes of the owner (`props.onInspect`, `props.state.selectedId`) do not depend on
  the row.
- [ ] One update unit per template block instead of a computation per binding, for components
  that are not rows.
- [ ] No node-by-node teardown of a list whose parent is being removed.
