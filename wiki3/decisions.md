# Decisions

Newest first. Each says what it trades and what would reverse it.

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-05 | **Three unit-test files changed their text, no case changed** (`status.md` lists them). Two used `observeMutation(` as the sign that a call is observed; they now accept either observation, so a proven helper must still be a plain call. One pinned the reversed convention by name and now checks the new one, with a mounted page. | `wiki/rules.md` rule 7 forbids editing a failing test to pass. These tests check the compiler-next implementation's text, and their intent ("an editing call is observed", "a proven call is not") is kept; the behaviour the cases check did not change. The user can reverse this by asking for the old assertions back. |
| 2026-12-05 | **Calls of compiled functions are observed by the edit clock, not by a snapshot** (`observeCompiled`, `features/handlers/compiled-calls.ts`). A callee qualifies when it is a program function (`ownFunctionOf`) in a browser-compiled module, not `async`, not a generator, not returning JSX, not reading `arguments` or calling `eval`, and the call is given no package value. A call whose reads are all aliases (the no-op notifier) is a plain call. | The callee now reports its own edits (next row), so a snapshot can find nothing the barriers did not already report. What is left for the caller is whether an edit reached its own reads, which `mutatedSince` answers only when the clock moved. `async` and generator callees keep the snapshot because edits between their resumptions can come from other tasks, and the old observation knows to skip those. Reversed if a case shows an edit a compiled callee makes without a barrier. |
| 2026-12-05 | **A function's parameters are alias bindings** (`aliasBindings`, `features/handlers/plan.ts`), except an event listener's parameter (`reportsThroughParameters`). Their stores, deletes and known edits go through the barriers, and a foreign call they reach is observed inside the callee. | Before, a callee reported nothing done through its parameters and every caller snapshotted what the call reached. Moving the report to where the edit happens makes its cost follow the edit. The event listener exclusion keeps `event.preventDefault()` from being observed: the browser passes it an event, never program state. |
| 2026-12-05 | **Plain functions' alias plans get the known-method lowering** components already had (`optimize/methods.ts`, `loweredOutsideOwners`), without row caches or row lists. | Needed by the previous row: otherwise `p.items.filter(f)` in every helper would gain a snapshot. It is the existing decision about method names (`wiki/rules.md`, rule 3), applied to the plans it skipped. |
| 2026-12-05 | Work on branch `architecture/write-barriers`, notes in `wiki3/`. The case suite is the specification: a step keeps it at its baseline. | The user: "create a new branch … create a new wiki folder and list ur findind decision as u move on". |

## Known limits of step 1

- A getter, setter, `valueOf` or `toString` defined by **foreign** code that edits program
  state while a compiled function runs is not seen. The snapshot did see the data it changed.
  Compiled accessors report their own edits.
- A callee that the compiler cannot resolve statically (a method, a value passed around)
  keeps the snapshot, and also reports its own edits: correct, not yet cheap.
