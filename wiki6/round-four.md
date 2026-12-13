# Reproducing UIBench locally

The external comparison of `a2d3f354` with `9ad909b6` found better creation
times but little movement across 96 cases. Filtering and single tree edits
account for 40 cases. The four table clears gave conflicting results by store.
Measure these operations separately with the same browser and input states.

## From the repository root

Use the workspace Bun dependencies and Chromium. Set `PUPPETEER_EXECUTABLE_PATH`
if the browser is outside the locations in [browser.ts](../bench/ui-bench/browser.ts).
Bun imports the compiler source directly. Rebuild runtime dist after runtime edits.

```powershell
bun run --cwd packages/runtime build
bun bench/ui-bench/check.ts
bun bench/ui-bench/run.ts --save=before
```

`check.ts` verifies DOM work, identity and focus in TSX and JSX+.
[run.ts](../bench/ui-bench/run.ts) compiles [Main.auwla](../bench/ui-bench/Main.auwla)
with both stores. It downloads the [pinned UIBench runner and CSS](https://github.com/localvoid/uibench-base/tree/efacae672bbf4133360a928305876ee1de643e64/gh-pages/0.1.0)
once into the ignored `bench/ui-bench/.cache`, checking SHA-256 on every load.
It runs the upstream preflight and a smoke case. Our additional check replays
both states of all 96 desktop cases against the DOM. A plain run needs no flags.
`--save=before` freezes both application bundles under a fresh label. Keep
the fixture unchanged across comparisons.

After editing and rebuilding, select cases by regular expression.

```powershell
bun bench/ui-bench/run.ts --baseline=before --focus='tree/\[500\]/\[insertFirst' --rounds=100
bun bench/ui-bench/run.ts --baseline=before --focus='table/\[100,4\]/(filter|removeAll)' --rounds=40
bun bench/ui-bench/run.ts --source --profile --store=setter --focus='tree/\[500\]/\[insertFirst' --rounds=800
```

Paired runs alternate order across two passes by default. Each build gets a
fresh page in one browser. A focused run warms up five times and measures
only synchronous `update(to)` after `update(from)`. This excludes painting
and changes scheduling and GC behavior. Compare only like runs. Each result
is the geometric mean of per-case medians. Combined medians pool the passes.
The printed run directory contains the exact bundles and raw samples by pass.
The runner prints results by group. To reopen the group table without
repeating a run, use `bun bench/ui-bench/report.ts <numeric-run-directory-name>`.
The report rejects unequal case sets or sample counts across builds.
`--profile` adds a separate replay and writes Chrome CPU profiles. The summary
counts self samples beneath `targetUpdate`, excluding setup. Use `--source`
for readable function names in diagnostic profiles. Use the default built
runtime for timing comparisons.

For a longer run on the benchmark machine, use `--iterations=10` instead
of `--focus` to run the upstream scheduler and all 96 cases. Add `--full`
to select its full render mode. These commands measure Auwla only.
For short runs with the same upstream scheduling, `--iterations=4 --filter='(1)]'`
selects the 24 single tree edits. This is a literal substring. Use
`--filter='/filter/'` for table filters and `--filter='/removeAll'` for clears.

## Where the time went

On this machine in Edge 159, the source profile for a single prepend to
500 leaves found 41% of 539 update samples in `createRenderValue`. Every
conditional row evaluated its branch and key, then inserted a temporary
object in a weak map. The [capture representation](../wiki/compiler/conditionals-and-lists.md)
now avoids that insertion. In the first paired replay of 24 single edits
(26 repeats per case per pass, reversed second pass), the geometric mean of
case medians fell from 0.085 to 0.036 ms for the setter and 0.091 to 0.046 ms
for the class. Both passes favored the change. This measures synchronous
updates after warmup, separate from the upstream frame scheduler.

The 100-row filter and clear profiles attributed about 29% and 34% of
update samples to `removeChild`. Removal also unregisters entities, disposes
the nested cells and checks which nodes still belong to the list. The
setter and class use the same disposal path. Retained rows also paid for
one weak map insertion per verification. The 100-row reuse regression
test counts 100 before and zero after moving verification into the capture.

## Short scheduled comparisons

The following pairs used the upstream JS scheduler in Edge 159, fresh pages
and reversed order on the second pass. Each row compares the saved
`a2d3f354` bundle with both capture changes. Each group ran separately.

| Group | Cases | Iterations per pass | Setter before → after (ms) | Class before → after (ms) |
| --- | ---: | ---: | ---: | ---: |
| Single tree edits | 24 | 4 | 0.448 → 0.384 | 0.462 → 0.437 |
| Table filter | 16 | 3 | 0.597 → 0.524 | 0.620 → 0.618 |
| Table clear | 4 | 5 | 2.338 → 2.224 | unmeasured |
| Tree clear | 5 | 5 | 3.645 → 3.776 | unmeasured |

The setter improved on single tree edits in both passes. The short runs
give weak evidence for small differences. The two passes disagreed on the
direction of the combined clear result. Do not infer an overall score,
a cross-framework ranking or a fix for removal costs from these samples.
192 runtime and 343 compiler tests passed, as did the browser work checks,
the 96-case matrix for each store and the package type checks.

## Matching across gaps

The [shared matcher](../packages/runtime/src/list-index.ts) now handles a
filter that drops every second row without creating a 100-entry map. A
later move still finds a skipped key. Retaining all rows also avoids two
old-list scans. Both work checks failed before the patch. The list test
group passed 98 tests including comparisons to the reference model.
A short two-pass replay against `737e7436` covered all 40 filter and single
edit cases and both stores. The setter filter result was essentially flat
(0.132 to 0.131 ms). Treat the work counts as the regression checks.

## Mixed children and removal

In the supplied table the ID cell leaves its text anchor beside the
mapped cells. Calling `replaceChildren` on that row would disturb a sibling.
The browser check used to count 100 requests for live `tr.childNodes`
collections across filtering 50 rows and clearing the rest. It now counts
zero. The runtime checks the first child before asking for that collection.
Individual disposal avoids allocating callbacks when transitions are
inactive. It still checks ownership and transitions after cleanup.
One test moves a cell and then throws during disposal of the next one.
Another starts an exit in cleanup. Both pass.

### Final short runs against the saved a2d3f354 bundle

The table shows before and after in ms using the upstream JS scheduler,
two passes in opposite orders. Each selection ran in a separate session.
The last two columns give the geometric means of per-case medians.

| Selection | Cases | Iterations per pass | Setter | Class |
| --- | ---: | ---: | ---: | ---: |
| Single tree edits | 24 | 4 | 0.441 → 0.397 | 0.447 → 0.444 |
| Table filter | 16 | 5 | 0.574 → 0.497 | 0.589 → 0.535 |
| Table clear | 4 | 4 | 2.328 → 2.156 | 2.226 → 2.072 |
| Tree clear | 5 | 4 | 3.633 → 3.829 | 3.836 → 4.050 |
| Table clear, repeat | 4 | 5 | 1.983 → 1.985 | 2.362 → 2.049 |
| Tree clear, repeat | 5 | 5 | 3.245 → 3.976 | 3.895 → 3.341 |

Both filter passes favored the changes for both stores. The setter's tree
edits improved in both passes. Class tree edits were flat. Removal remains
unresolved. In particular, the setter's tree clear was slower in both short
sessions. A profile of the updated setter clearing 500 leaves put 38% of
198 samples in `removeChild`, 11% in owner cleanup and 10% in subtree
unregistration. Emptying a shared parent blindly would break ownership and
cleanup order. Further batching needs evidence that no intervening cleanup
can observe or move a sibling, including during failure and reentry.

Final verification covered 196 runtime and 343 compiler tests, the TSX
and JSX+ browser gate, all 96 DOM checks per store and package type checks.
One case exercised full render mode. These short JS selections cover 49
distinct cases. There is no new overall or cross-framework score.
