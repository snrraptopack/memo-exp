# Progress

Baseline `b1090740`. On 2026-12-13 the compiler type check and 213 focused tests passed.
The [browser probes](findings.md) exposed missing work and identity checks.

1. Done. Share list matching and movement across compiled elements and general values.
2. Done. Preserve keyed identity in JSX+ conditional loops and check the emitted program.
3. Done. Check the cached row timestamp against unrelated and in-place edits.
4. Done. Optimize private setter calls and local listener declarations.
5. Check the combined changes in browser builds, including focus, teardown and updates.

## Shared reconciliation

Four red tests at the base showed extra removals on both slot strategies, an abandoned
anchor on a throwing read and two conversions of an object key. They pass with
`ListPass` and `placeRows`. The old independent matcher now lives in the runtime tests
as an oracle. The compiler still owns the proof that a row is one element.

On 2026-12-13 `bun check -p packages/runtime/tsconfig.build.json` and the runtime build
passed. In the runtime, 93 tests passed in row-list, render-value, list-index, leave
and route-slot. In the compiler, 228 tests passed in row-lists.dom, row-reuse.dom and
the three conditionals-and-lists case files. Browser verification follows the JSX+ step.

## Conditional rows

Revision 12 of S-FOR covers branches, including nested conditionals, declarations and
authored groups. The three new normalization expectations failed before the change.
93 JSX+ loop and compile tests pass, including FOR-003 in both optimization modes.
`bun wiki2/spec/check.ts` checked 60 fixtures including 36 JSX baseline executions.
The task-board test revealed an independent strict wrapper error with callback
`arguments`. The compiler now keeps this function-local binding out of injected
globals. Added the missing incremental project cache entry found by the structure check.

## Verified row time

The first regression saw two walks after one unrelated edit. The second showed
stale text when a proxy edited an already visited leaf during inspection. Both
failed before the fix. Reuse now requires a complete check with a stable clock.
44 runtime list-map, mutation and mutation-roots tests and 7 compiler row-reuse
tests passed after rebuilding the runtime. Its build type check passed.

## Leaf handlers

Both a function declaration and a const arrow used as a direct event listener
missed the compiled row factory before the change. Both now retain their element,
read replaced props and stop propagation. 68 compiler row-list and row-reuse
tests passed with the compiler type check. Other setup still takes the full path.

## Private stores

The closed setter test initially found two nested snapshots. Class field writes
now use their module notifier when the receiver stays private. All other methods
keep the existing JavaScript path. A negative test exposed a namespace re-export
without a local use, so forwarding modules keep observation too. The incremental
test compares hot and cold builds when another importer gains and loses an escape.
63 handler, alias, mutation, project and compiled-call case tests passed, including
edits through aliases of a field value. The compiler type check passed.
