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
`--profile` adds a separate replay and writes Chrome CPU profiles. The summary
counts self samples beneath `targetUpdate`, excluding setup. Use `--source`
for readable function names in diagnostic profiles. Use the default built
runtime for timing comparisons.

For a longer run on the benchmark machine, use `--iterations=10` instead
of `--focus` to run the upstream scheduler and all 96 cases. Add `--full`
to select its full render mode. These commands measure Auwla only.
