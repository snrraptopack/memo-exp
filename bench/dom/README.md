# DOM List Benchmark

## Compilers

The builds use this checkout's compiler and write `compiled-*.ts` (tracked, so the output can
be read in the repository) and `state-placement-results.md` for timings; a snapshot compiler
(`BENCH_COMPILER=<entry>`, `../load-compiler.ts`) writes `compiled-*.custom.ts` beside them.
`bundle.ts` builds the browser page from the selected set. `bun run bench:vm` (`../README.md`)
runs the whole suite; `bun run bench:dom:compare --before-ref=COMMIT` times it against a
baseline commit, whose own compiler builds the baseline (`--before-compiler=old` for its
`packages/compiler`, as at `d6e678b`; `next` for its `packages/compiler-next`, or for its
`packages/compiler` once that was renamed on 2026-11-18).

## Quick checks

To check a change without a full run, `bun run bench/dom/quick.ts` builds both
compilers and times chosen scenarios side by side. Options: `--scenarios=10k`, a
list of names, `--samples=3`, `--adapters=module-component,vanilla`. It checks
every timed sample but skips the full untimed validation pass.
`BENCH_RUNTIME_SOURCE=1` bundles the runtime from source, so `profile.ts` names
its functions; report timings from the default package build.

`bun run bench/dom/profile.ts --adapter=module-component --scenario="select 10k"`
CPU-profiles one scenario from the last quick bundle and lists functions by self
and inclusive time.

A desktop is noisy. `gh workflow run bench-quick.yml --ref compiler-rewrite` runs
the same on a GitHub runner and writes the tables, and optional profiles
(`-f profile="module-component:select 10k"`), to the run summary.

To isolate a runtime change, add `-f runtime_ref=COMMIT`. This also runs the
existing create/clear comparison in before/after/after/before order, compiling
both columns with the current compiler and bundling each runtime from source.
The baseline must support the current compiler's runtime API. The report and
raw samples are uploaded with the quick results. Compare these columns to
attribute the runtime change; timings from separate workflow runs cannot do so.
Use `-f runtime_operations=create,update,clear` to include updates, or select
other operations supported by the comparison CLI.

For a compiler change that also changes its runtime API, use
`-f compiler_ref=COMMIT` instead. It compares both compiler revisions with
their matching runtimes in the same ABBA order and uploads `compiler-comparison.md`
and its raw samples. `runtime_operations` selects operations for either comparison.

## Local comparisons

`bun run bench:dom:compare --before-ref=COMMIT` compiles the same authored DOM
fixtures with an isolated Git snapshot and the current source, then measures
them in before/after/after/before order. All nine variants retain the existing
21-scenario and mixed-sequence correctness gates; every timed sample checks
text, classes, order and retained node identity outside timing. Seven samples
per cell are the default. Production bundles use deterministic input seeds.

```sh
bun run bench:dom:compare --before-ref=e0cd1d5
bun run bench:dom:compare --before-ref=e0cd1d5 --isolate=runtime --operations=swap,remove,reverse --samples=15
bun run bench:dom:compare --before-ref=e0cd1d5 --isolate=compiler --full
bun run bench:dom:compare --before-ref=12f687b3 --before-compiler=next --validate-only
```

`--isolate=runtime` uses the current compiler with each runtime;
`--isolate=compiler` uses each compiler with the current runtime. The default
`both` uses the matching compiler and runtime from each revision. Runtime-only
comparison requires compatible generated/runtime APIs. The default timing
selection covers the eleven 10k scenarios; `--full` also times the 1k scenarios.
The current side includes uncommitted source changes, recorded in the metadata.

The baseline compiler defaults to the snapshot's `packages/compiler`: the old compiler before
2026-11-18, this one after. `--before-compiler=next` selects the rewrite from a snapshot of either
age for `both` or `compiler` isolation.
`--validate-only` runs all correctness gates once on each snapshot, with no timed
samples or timing report writes. Its generated files use a separate directory.

The runner writes isolated generated files, browser hashes, raw sample arrays
and a comparison report under `dist/compare/`. It does not replace tracked
generated apps or the main timing results. Builds finish before measurement;
each page closes before the next comparison run. Unchanged vanilla remains a
noise control. Local comparisons establish workload evidence, not a VM ranking.

Run `bun run bench` from the repository root. The build compiles every TSX
variant through the compiler/linker, bundles them with vanilla, and runs the
operations in headless Chromium. Each number is the median of seven samples.
One combined report is saved to `state-placement-results.md`,
with raw numbers in `state-placement-latest.json`. Headings distinguish Module
state, Component state, and the two mixed placements.

The additional fixtures, build, browser harness, runner and report writer live
in separate `App*Owned`/`AppModule*` and `state-placement-*` files. The original
three-way benchmark files remain intact; run `bun run bench:dom:module` to run
that harness alone. `bun run bench` runs all placements together in one report.

## Mutable and immutable updates

`bun run bench` also includes a separate comparison of mutable and immutable
partial updates, swaps, appends and removals at 1k and 10k rows. Its 16 compiled
variants cross both update styles with all four state placements and both row
representations. They are generated from authored TSX in `update-style-source.ts`
through the compiler/linker by `update-style-build.ts`. The new browser, runner
and report live in separate `update-style-*` files.

The comparison appears under **Mutable and immutable updates** in the same
`state-placement-results.md`, with its raw results nested in `updateStyles` in
`state-placement-latest.json`. The original nine-variant matrix remains in that
report. To run only the new comparison, use `bun run bench:dom:updates`; its
standalone reports are `dist/update-style/results.md` and `results.json`.

Mutable partial updates change existing labels; immutable partial updates map
a new array and copy only the changed records. Mutable swaps assign two existing
positions; immutable swaps map a new array with the same retained records.
Append uses push/concat and removal uses splice/filter. These authored paths
perform different allocation and iteration work, which is included in timing.
Neither style is assumed to be faster.

Each sample starts from a fresh mounted list, resets a seeded random generator
for matching labels, and selects row 500 before timing. There is one untimed
warmup per operation/variant and seven measured samples, with rotating variant
order. Every sample validates text, order, classes, counts and retained DOM
identity outside timing. Untimed mixed update/swap/remove/append sequences also
check selection after removing the selected key. Lists are cleared and their
owners unregistered after each sample. Timing covers synchronous execution and
DOM writes, without waiting for paint.

After building, `bun run bench/dom/update-style-run.ts --validate-only` checks
the new matrix alone. `bun run bench/dom/state-placement-run.ts --validate-only`
now checks both matrices without overwriting timing reports. A local
`--samples=1` run is a smoke check, not a performance conclusion.

## State placement matrix

| Result prefix | List data | Selection state |
|---|---|---|
| `module` | Module | Module |
| `owner` | List-owning component | List-owning component |
| `module-data` | Module | List-owning component |
| `module-selection` | List-owning component | Module |

Each placement has component-row and inline-row variants: eight compiled
implementations plus vanilla. Owner selection reaches component rows through
a boolean prop and an owner callback; module selection is read/written directly
by the row. These are actual authored state paths, including their prop and
callback costs. Row components do not each own an independent selection state:
that would change the single-selected-row workload.

The suite covers creation, replacement, every-tenth-row updates, first selection,
selection transitions, swapping, removal and clearing at 1k and 10k rows, plus
append/prepend/truncation/reversal/scattered removal at 10k.

Every operation has an untimed correctness pass, and every timed sample is
validated afterward. Checks cover text, classes, keyed order, row counts and
preserved rows, including retained DOM node identity. Untimed 1k/10k sequences
also select, reverse, remove the selected key, append and select again.
Generated rows must have unique ids and nonempty labels; new
creation/replacement must use new ids. Selection moves from row 500 to 501,
checking both classes. Validation and setup are outside the timed interval.
Adapters rotate measurement order, and each measured fixture is cleared after
validation so other variants do not retain large lists during its measurement.

The scheduler is synchronous; timings cover JavaScript and DOM writes, not a
completed browser paint. Vanilla uses direct node references and hand-written
operations. Near-zero timings cannot support precise ratios.
Compare placements within one run.
