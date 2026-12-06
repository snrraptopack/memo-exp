# Status

Branch `architecture/write-barriers`, from `3b92329`.

## Done

- **Step 1** (`plan.md`): compiled functions report edits through their parameters, and their
  calls are observed by the edit clock instead of a snapshot. Application benchmark at 1,000
  tickets: `inspect` 11.2 → 4.8 ms, heap per `inspect` 12.7 → 4.1 MB (`measurements.md`).
  Cases, runtime and compiler unit tests at their baseline.

  Test text that changed, all in tests of the compiler-next implementation, none in cases:
  - `optimize/helpers.dom.test.ts`, `optimize/methods.dom.test.ts`: the proxy "the call is
    observed" now accepts `observeCompiled(` as well as `observeMutation(`. A proven helper
    is still a plain call, so every "not observed" assertion is as strict as before.
  - `features/handlers/aliases.test.ts`: "leaves a plain function's destructured parameter to
    its caller" pinned the convention this step reverses. It now checks that the function
    reports the edit itself, that the call uses `observeCompiled`, and that the page shows it.
  - `optimize/methods.dom.test.ts`: "observes a call whose callback edits an object" and two
    lines of "decides from the name" pinned the rule that an inline callback editing its item
    makes the method call a snapshot. They now check that the callback reports the edit and
    the method call is plain, with a mounted page; a named or unseen callback is still
    observed.

- **Step 4a**: `TicketRow` compiles as a leaf row; listeners forward to their current handler.
  Application benchmark at 1,000 tickets: `inspect` 4.8 → 1.4 ms, `load` 10.2 → 5.2 ms,
  `bulk-update` 5.1 → 1.5 ms. Load, organize and bulk-update are now below Solid's in the same
  run; inspect and triage are about 0.6 ms above it.

- **Step 2a**: a store into an object only its own name reaches skips the alias walk.
  Application benchmark at 1,000 tickets: `inspect` 1.4 → 0.8 ms, heap per `inspect` 1.3 →
  0.35 MB. At or below Solid on every scenario of the same run except `navigate`.

- **Step 2b**: a root whose value changed within a turn is extended instead of walked again.
  `triage` 1.12 → 0.82 ms immutable, 1.72 → 1.33 ms in place (`measurements.md`).
- **Fix found by the root tests**: the compiler's module probing crashed on a path through a
  file (`./logo.svg/index.ts`) on Linux and macOS, which broke the Vite build of any app
  importing an asset by its file name (`project/paths.ts`).
- **Fix found by the generators at 200 programs**: `[...items].sort(f)` in a render was planned
  as an edit of `items`, and inside a `Group` rendered without end (`optimize/methods.ts`).
- **Foreign code's getters, conversions and iterators** (`foreign-values.ts`, `foreign-uses.ts`,
  `runtime/src/mutation.ts`): a regression a reviewer found, then three more holes a second review
  found, closed by a second design (`decisions.md`). 22 cases, 5 runtime tests.
- **Foreign code, third design** (`decisions.md`): a runtime registry of the data foreign code can
  touch, compared at boundaries; the compiler only marks where data crosses and rewrites no read.
  The category review passes 12 of 12 (second design 9, `main` 2). A new generator with a foreign
  library (`tests/generator/foreign.test.ts`) passes 600 programs; it found that a foreign value's
  hidden state made derivations run again, fixed. Also fixed: a check that looped through a proxy
  trap. 27 cases, 11 runtime tests. Cases 952, compiler unit tests 1353 (one IPv6 test fails for
  want of IPv6 here), runtime 257, generators at 200, root stages as before (the two Vite tests
  below). The application benchmark compiles byte-identically.
- **Foreign crossings registered as values** (`decisions.md`): a fourth review's three findings
  and every other kind of crossing, 18 cases failing at `edeb223c`; the generator gained the
  crossings. Also fixed on the way: the page itself registered through a receiver (cases took
  950 s), and a closed list's markup left uncompiled by a wrapper around its call.
- **Members of browser objects without a list** (`decisions.md`): a fifth review. `document.sdk`
  is decided by what the program writes there, a spread hands what it yields, and a proxy the
  program made registers its target. 6 cases failing at `d2401d60`; the generator hands through
  `document` and spreads. Cases 976, runtime 259, generators at 200, the twelve review cases pass,
  the application benchmark compiles byte-identically, root stages as before.
- **Timers and async code with foreign code**: the app's own timers, microtasks and promises
  worked; after an `await`, a change foreign code made did not show (a check consumed too early).
  Fixed in the runtime; 18 cases, 6 failing at `3c11a3fc`. The frame check for a library's own
  timer is paused at the user's direction (`plan.md`).
- **A sixth review** (`decisions.md`): the proxy construction and the spread wrapper had replaced
  the program's own operations, and a proxy cycle defeated the walk's record of what it had seen.
  Fixed; 4 cases and a runtime test failing at `3c11a3fc`, 4 more guarding the other crossings.
- **A seventh review** (`decisions.md`): what a call hands is now registered once, after the
  call's own evaluation, and the runtime calls with the `Reflect` it kept. 6 cases failing at
  `b03731d8`. The VM runner runs the Octane baseline pair in both orders.
- **An eighth review** (`decisions.md`): a callee holding an optional chain keeps the call native;
  the receiver of a parenthesized optional method is no longer lost.
- **The user's VM run** (`measurements.md`): the application benchmark confirms this container's
  numbers; the DOM suite is level; Octane's gap was the runner's order, not the code.
- **The user's VM run at `75c4e958`** (`measurements.md`): the application benchmark is level with
  `c891f603`; Octane in both orders is level or ahead except `run` and `clear`, which are within
  the order effect; a run with more samples would settle them.

- **Step 4b and list teardown** (`plan.md`, `measurements.md`): one version reader per tracked
  binding, so rows make no closure per read; a list inside a node a region removes whole leaves
  with it. `navigate` 11 to 19 % less, heap per `inspect` a quarter to a third less. Per-row
  costs are below Solid's everywhere measured; a fixed cost per interaction remains.

- **Step 2 prototype, then tuned** (`plan.md`, `decisions.md`): recording every member read made
  the application benchmark three to six times slower; the tuned version (reads recorded only for
  keys written in place) brought memory back but stayed 1.5 to 2 times slower, and was correct
  without the walk only after redesigning how updates are decided. Not taken; no code kept.
- **List teardown, five reviews** (`decisions.md`, `wiki/compiler/conditionals-and-lists.md`):
  skipping a list's clear inside a removed branch could not be made safe, since code run at any
  point could move the list. A nested removal now always runs, once, after the enclosing nodes
  have gone (or have left), and clears its parent in one call only when it holds exactly the
  rows going. `navigate` keeps its gain. Each finding has a test failing at the commit it was
  found on.
- **The contract for outside DOM changes** (`docs-next/refs.md`, `wiki/compiler/refs.md`): what a
  ref may do, an empty element as a library's, and what teardown keeps when a container moves.
  Two cases check the library promise.
- **The walk, measured** (`plan.md`): in-place `bulk-update` walks the tickets about twice per
  run, not once per component; reading each object's fields once per lookup cut the walk's
  descriptors a fifth and changed no timing. Not kept.

## Closed (2026-12-06)

The branch closes here. What is left is not certain enough to pursue on it:

- Steps 3 and 4 in `plan.md` (one effect summary per function; update units and the fixed cost
  per interaction that keeps Solid ahead on `inspect` and `triage`) want their own branch, each
  starting from a measurement.
- The walk costs at most about half a millisecond of an in-place interaction at 1,000 tickets,
  and only on the first edit after the data is replaced; not worth a cache.
- Not promised yet: no crash when outside code rewrites Auwla's nodes (an extension, a
  translator). Untested.
- A dev-mode warning when a list finds nodes it does not own among its rows: optional.
- The user's run of Octane at `--samples=20` in both orders would settle `run` and `clear`.
- Two Vite tests fail in this container and at `3b92329`, for reasons recorded in
  `decisions.md` and `measurements.md`; on the user's Windows machine they may pass.
- The corpus replay where its `CORPUS` directory exists.
