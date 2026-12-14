# Creation and teardown

## Starting point

The user's four-round external comparison of `22326060` with `a2d3f354`
put Auwla at 0.39 ms for the class and 0.36 ms for the setter across 96 JS
cases, down from 0.44 and 0.43 ms. Filtering and single edits improved with
both stores. Table creation, tree clearing and tree reversal changed little.
Full-render rankings were sensitive to pass variation. All cases passed.

In our local Edge session the five setter tree clears measured 4.021, 3.974,
3.878 and 3.920 ms for `a2d3f354`, `737e7436`, `123296ad` and `22326060`.
The previous local slowdown did not reproduce consistently. Compare builds
in the same run. Absolute numbers from the two machines differ.

The [local runner](round-four.md) accepts several saved labels separated
by commas. To repeat this comparison before changing the current build,
use the following command with the snapshots saved on this machine.

```powershell
bun bench/ui-bench/run.ts --baseline=a2d3f354,737e7436,123296ad --store=setter --iterations=4 --filter='/removeAll'
```

Optional `--warmup=2` adds two upstream iterations per case at the start
of each pass. It saves them in `initial` in the JSON files and omits them
from the medians. The default still includes every iteration.

## DOM site cleanup

The compiler already combines a component's site disposals into a single
arrow. [Lifecycle registration](../wiki/compiler/effects.md) can keep
that arrow directly. The browser tree check now counts 157 direct callbacks
and zero arrays, previously one array per owner. The same registration
also records when the owner is being drained, replacing an additional
set insertion and deletion for every owner. Rebuild runtime and compiler
together because compiled components use the new `cleanupSites` export.

The short setter creation comparison with two warmup iterations and five
measured iterations was flat (5.58 to 5.65 ms across nine cases). Clear
times varied in opposite directions by store. Rely on the allocation
check for this change. The runtime, compiler and root lifecycle groups
passed 126, 355 and 45 tests respectively.

## Mount profiles

With the cleanup change, a 500-leaf render attributed 21% of 888 update
samples to cloning, 13% to insertion and 12% to entity registration.
For the 100-row table, cloning accounted for 17% of 1,156 samples and
insertion 10%. Listener installation and native registration together
accounted for another 12%. These are self samples of the source build.

## Fixed listeners

The [100-row table](../bench/ui-bench/check.ts) used 500 forwarding
records for 500 local event handlers. The compiler now emits
`setFixedListener` at sites that install once, including the exact
references proven by `onlyLocalListeners`. The same fixture has zero
forwarding records in both modes. The existing batch still wraps the
handler. A mixed row test changes a callback prop and a label on the
same keyed element. The new callback and the fixed handler both read
the new values.

Two short scheduled passes of `table/[100,4]/render` with two warmup
iterations and six measured ones compared this change to `d68115e0`.
The setter went from 9.28 to 9.17 ms and the class from 9.68 to 9.48 ms.
Each pair changed direction between passes. The work reduction is
confirmed. These samples cannot establish a wall-clock improvement.

## First selection and neighbor probes

The Octane fixture counted only keys prefixed with `key=`. That predates
the shared matcher's numeric identity representation. Counting the actual
row records revealed one full map allocation on the first optimized
selection and four across four general selections. The test still expects
zero and four. It passes now that a list with proven consecutive safe
integer keys can resolve the selected position directly. The proof runs
while committing positions. Gaps, permutations and numeric strings retain
the [general lookup](../wiki/compiler/optimize.md).

The shared matcher used to probe index -2 at the start of a list. An
inherited getter there could throw before any row was matched. Both
representations now check the bounds of their internal arrays. An
increasing numeric identity above the known maximum needs no neighbor
probes. The tests cover negative bases, missing selections, type changes,
reordering and out-of-bounds getters.

## Combined comparison with 22326060

Local Edge 159, upstream JS scheduling, two passes in opposite orders,
one warmup and four measured iterations per case per pass. Creation and
removal ran separately. Numbers are geometric means of case medians in ms.

| Group | Cases | Setter before → after | Class before → after |
| --- | ---: | ---: | ---: |
| Table render | 4 | 3.702 → 3.340 | 3.348 → 3.459 |
| Tree render | 5 | 6.197 → 5.467 | 5.339 → 5.953 |
| Table clear | 4 | 1.995 → 1.903 | 1.881 → 1.778 |
| Tree clear | 5 | 3.946 → 4.307 | 4.318 → 3.405 |

The stores moved in opposite directions for tree creation and clearing.
The spread between passes was large. These 18 cases support no new
overall score. Use the reduced allocation counts as regression gates.
All 96 DOM cases passed for each store. The final targeted run passed
182 runtime tests and 371 compiler tests. Browser identity, focus,
event and DOM work checks passed. Both packages built successfully.

## External comparison reported after round six

The benchmark machine compared `a303f9bd` with `22326060` across all 96
cases. The ownership commits `0655ab67` and `76dda6ab` came later. All
correctness checks passed, with unchanged DOM counts and list repros.

| Metric in ms | Class before → after | Setter before → after |
| --- | ---: | ---: |
| JS | 0.41 → 0.40 | 0.37 → 0.36 |
| Full render | 2.52 → 2.59 | 2.40 → 2.55 |

The JS change is smaller than the 4–10% variation between passes.
Two alternating 30-iteration reruns gave overlapping results for tree
reversal and table clearing. Neither regression was confirmed. The
setter full-render passes differed by 34%. Treat this round as flat.
The allocation and lookup checks above are the reproducible gains.
