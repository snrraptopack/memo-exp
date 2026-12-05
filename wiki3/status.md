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

## Next

- Octane and the DOM suite gates on both trees (rule 6: list performance must not regress).
- Step 2 in `plan.md`. The application benchmark's remaining cost is cause 2 in
  `findings.md` (per-row props and bindings), so step 4's component-row work may come first
  for that benchmark; step 2 is what removes the walks from edits.
