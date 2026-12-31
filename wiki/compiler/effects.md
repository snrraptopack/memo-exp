# Effects

**Folder:** `features/effects/` (DOM built; Phase 8 adds readiness).

## What it does

Runs `$effect` callbacks after commits, re-runs them when what they read changes,
and runs their cleanup.

## Files and implementation

- `plan.ts` recognizes unshadowed lifecycle calls by binding and finds the native
  statements that activate them, including visible helper calls. Component returns
  remain in their selector; only non-returning registration statements are wrapped.
- `handed.ts` finds what an effect only hands on: `scene` in `$effect(() => openView(canvas, scene))`. An effect that
  gives a cleanup has set up something that lasts and holds the scene itself. If a library made the scene, an edit inside
  it doesn't run the effect again, which would open the view anew at each picture of an animation. Whether it gave a cleanup and who made the
  object is known only as it runs, so `plan.ts` marks such inputs (`handed`) and `runtime/src/effect.ts` decides (`holdInputs`).
  Tests: `handed.test.ts`.
- `dom.ts` emits lifecycle calls and activation watches. All arguments, including
  extra arguments and spreads, evaluate in authored order. No exception wrapper
  is emitted.
- `markers.ts` refuses `$effect` or `$cleanup` used other than as a direct call
  (`const run = $effect`, `fn($cleanup)`, `typeof $effect`), which would stay in the output
  and fail with "$effect is not defined" (`../decisions.md`, 2026-11-16). A module's own
  function of that name is left alone. `markers.test.ts` covers each form.
- `runtime/src/effect.ts` shares registration with old output. The compiler opts
  into the existing computation collector and write batches. Effects run after DOM
  work and deferred refs, replace their subscriptions after execution, and settle
  their own writes. Existing build-frame recovery keeps throwing callbacks retryable.
- `runtime/src/effect-scope.ts` owns activations in the existing entity tree. A
  registration site plus its occurrence distinguishes loop iterations. Missing
  occurrences dispose their effects. A helper inherits the calling activation.
  Early-return selectors retain, dispose and reactivate their reached groups.
- `runtime/src/build-scope.ts` marks effect execution ownership. Shared storage
  initialized during that execution retains its native values for cleanup instead
  of independently replaying its memos.

## Rules

- The DOM emitter registers its combined site cleanup arrow with
  `cleanupSites`. The runtime stores a lone generated arrow directly.
  A second registration keeps both callbacks in registration order.
  Ordinary `cleanup` callbacks keep their existing array receiver, including
  a single authored callback. Disposal runs in reverse order and collects
  errors. A null registry entry during disposal prevents a nested teardown
  from draining the same owner twice or registering further cleanup on it.
  The entry is removed even after failure. Other applications can dispose
  or register the same ID independently. Disposal hooks are shared across
  applications. Unregistering an entity in one application must not create
  stores for features used only in another. See `runtime/tests/cleanup.test.ts`.

- An effect's reads are found like a derived value's: whatever it reads in its body,
  directly or through derived values and helpers it calls. Reads inside callbacks it
  creates are not its reads: they run later (`connection.onMessage(() => unread++)`).
- Of a package imported whole it goes by the names it reads (`THREE.MathUtils`), not by all the package exports, and by no class
  that it only makes objects of (`new THREE.Mesh()`): `inputAt` in `plan.ts`. Test:
  `features/derived/library-objects.test.ts`.
- What code that nobody compiled changed of what the effect handed it is found as the effect ends, before the effect notes what its
  inputs were (`checkCrossed`, [handlers.md](handlers.md#a-call-is-only-noted)). It is the effect's own edit, and doesn't run it again.
- Of a prop it follows the fields its component reads: an effect with `chat.messages.length` in a
  component that also shows `chat.title` does not run for `chat.draft = '…'` (`optimize.md`, "Read fields").
- An update of a binding (`x++`, `x += 1`) is a write, not a read: it does not make
  the effect re-run when `x` changes. Otherwise every effect that counts something
  would re-trigger itself (`../decisions.md`, 2026-10-19).
- The component body is setup code: it runs once. `fetch(...).then(...)` or
  `defer(...)` in the body starts once, and its writes update the UI later.
- It runs after its owner commits and its refs have mounted, then again whenever a
  node it reads changes. Its cleanup runs before each re-run and at teardown. An
  element with a ref that has not entered the page after one frame holds no effect up.
- A write that leaves the same primitive or field value is not a change (`n = 1` when
  it is 1, `o.a = 1`). A new object is, even with equal contents (`rows =
  rows.slice()`). See `tests/cases/handlers.unchanged.test.ts` and `../decisions.md`,
  2026-11-05. Reassigning the same object still reports: an effect reading `rows`
  re-runs after `rows = rows`, since code the compiler cannot see may have edited it.
- `$effect` inside `if`, a loop or a helper is accepted. Its reads include the
  condition.
- An `async` callback is accepted: it runs, and its cleanup is whatever it resolves
  to, or none.
- Locals created during an effect run belong to that execution (user decision,
  2026-10-26). `const value = count; return () => log(value)` retains that run's
  value. `return () => log(count)` reads the outer binding when cleanup runs.
- A resolved async cleanup belongs to its original execution. If that execution
  was replaced or removed, run the late cleanup immediately; never replace the
  current execution's cleanup with it.
- Writes inside an effect are writes like any handler's (`handlers.md`). Editing state is not
  reading it either: `log.push(x)` or `state.count = 1` reads its root untracked (`handlers.md`,
  "Edits are not reads"), so an effect that only edits `log` does not follow it.
- An effect's own synchronous writes do not re-run it (`../decisions.md`, 2026-10-19), but it keeps
  following what it genuinely reads, even state it also writes: in `seen(log.length); if
  (log.length === 1) log.push('auto')` its own push is settled when the run ends, and the next push
  by anything else runs it again. The runtime used to drop every key the effect wrote from its
  dependencies, so that effect saw `[0, 1]` and never ran again; effect computations now keep them
  (`createComputation(…, keepsOwnWrites)`, `runtime/src/computation.ts`). A derivation still drops
  what it assigns (`s = s || {}` never replays when `s` changes), and what it edits of other
  state unless the edit was guarded and read again (`handlers.md`, "Edits are not reads"). `mutations.test.ts` checks
  `[0, 1, 3]`.
- **State an effect makes** is not its input. A local that a callback shares is state (`n` in `let n = 0;
  button.onclick = () => n++`), and an effect that read it while it ran followed it: at each later change it ran again, and
  made another. An effect that made a map, with a callback that asks the map for its zoom, made a new map at every
  zoom (2026-12-30). As the call that made the state ends, the state's reads are forgotten
  (`features/state/shared-dom.ts`, `settled`; `runtime/src/shared-writes.ts`): at a return, an `await`, a jump out of
  the block and the end, for the effect and for each function that it calls. What is read of the state afterwards counts as ever, so
  a store that a function makes at its first use is an input of whoever reads it. The component's own variable is an
  input also where the effect wrote it: `view = make(); view.on(…)` reads `view`. Cases:
  `tests/cases/effects.own-state.test.ts`.
- An effect belongs to the app it was made in, and so does the condition around it. What they read may be written while
  no app is active, or another one: on a native page a timer, an answer or a socket's message runs in none. So both are
  put on their own app's list (`notify` in `runtime/src/effect.ts`, `Activation` in `effect-scope.ts`), as a write batch
  does for its component. A browser page has one app, always active, and never shows a mistake here;
  `effect-scope.test.ts` writes from outside the app.
- An effect with a non-empty `pending(n)` first runs when its sources commit
  (`sources.md`).

## Inputs and outputs

- In: `Resolved`, the graph.
- Out: lifecycle calls and activation groups in the plan, reusing the graph's
  binding read/write facts and runtime computation tracking.

## Cases to test

In `packages/compiler/tests/cases/effects.test.ts`: 18 reference comparisons,
each also run with compiler optimizations enabled and disabled. Added cases pin
named callbacks/helper reads, unexecuted callback captures, truthy activation
retention, DOM/cleanup order, per-run captures, loop occurrence removal, both
early-return shapes, helper registration ownership, stale async cleanup and native
argument evaluation. The original assertions remain unchanged.

`packages/runtime/tests/effect-scope.test.ts` independently checks obsolete and
post-unmount async cleanup, replacement with the same entity id, recovery after a
throwing callback and loop/helper ownership.
It also verifies ref ownership before setup completes and early cleanup detachment.

The old compiler fails these:

- `$effect(async () => …)`: rejected.
- An effect that does `runs++` (or `starts++`), including one inside an `if`: the
  old runtime counts the update as a read, so the effect re-triggers itself until
  its cycle guard throws.

These pass today and must keep passing:

- setup code in the body runs once;
- an effect tears down before it runs again;
- an effect reads a ref;
- `$cleanup` runs when the component unmounts, including one in a helper, which belongs to the
  component running it (`ownCleanups`, emitted only in a graph with such a helper);
- an effect at module scope.

The reference compares effect inputs after refs mount, and records them after the
callback's synchronous writes. Those writes update the UI without immediately
re-triggering the same effect (`../decisions.md`, 2026-10-19). When a conditional effect leaves, its cleanup's
writes get another render too; the case asserts the start and stop counts. See
`refs.md` for the ref-identity log case.

The reference independently reconciles per-render registrations and loop
occurrences. It retains generated readiness reads' binding identities while
component slots are lowered, and async cleanup generations prevent stale results
from overwriting current teardown. These fixes retain the explicit expectations,
including the user-approved per-execution capture rule.

`$cleanup` in a branch, a helper and a list row, and an async effect whose result arrives after a
newer run, are in `tests/cases/coverage.test.ts`.
