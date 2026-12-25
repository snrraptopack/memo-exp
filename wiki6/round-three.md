# Work per component and cached row

## Benchmark machine at `9ad909b6`

The user supplied a second run from the separate Chrome sandbox. All builds
passed 96 spec checks. Times are geometric means of per-case medians in ms.
Only compare columns from this session. Second passes varied by up to 14%.

| Group | Cases | `9ad909b6` class | Setter | `ffc26de2` class | Setter | Solid |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| JS total | 96 | 0.44 | 0.41 | 0.48 | 0.47 | 0.23 |
| Full render total | 96 | 2.41 | 2.32 | 2.53 | 2.48 | 2.26 |
| Table render | 4 | 1.68 | 1.63 | 1.82 | 1.86 | 0.90 |
| Table remove all | 4 | 0.99 | 0.79 | 1.08 | 0.96 | 0.34 |
| Table sort | 8 | 0.55 | 0.50 | 0.63 | 0.62 | 0.37 |
| Table filter | 16 | 0.33 | 0.27 | 0.33 | 0.32 | 0.12 |
| Table activate | 16 | 0.26 | 0.24 | 0.29 | 0.27 | 0.28 |
| Animation | 4 | 0.25 | 0.22 | 0.25 | 0.27 | 0.24 |
| Tree render | 5 | 2.64 | 2.66 | 3.37 | 3.31 | 0.77 |
| Tree remove all | 5 | 1.50 | 1.41 | 2.08 | 2.10 | 0.81 |
| Tree reverse | 4 | 0.83 | 0.74 | 0.83 | 0.82 | 0.69 |
| Tree insert, remove or move one | 24 | 0.31 | 0.29 | 0.33 | 0.29 | 0.13 |
| Tree worst cases | 4 | 0.69 | 0.68 | 0.78 | 0.78 | 0.33 |
| Tree unchanged | 2 | 0.03 | 0.10 | 0.03 | 0.14 | 0.01 |

Solid led JS. Svelte led full render at 2.07 ms. Auwla took 1.78–1.90
times the best JS time and 1.12–1.17 times the best full render time.
Tree creation and removal improved by about 20% and 30% respectively.
Smaller differences are difficult to separate from run variation. Table
filtering and single tree edits account for 40 of the 96 cases.

## Callback results

The table's outer loop uses `fromRows`. Mapping 100 items with one tracked
read on row 51 previously allocated 100 collectors. The same test now uses
two and reruns exactly the one affected row on a version change. Filtering
100 rows to alternating survivors, then requesting an earlier skipped row
and the final row, put 99 items in a lookup before and 49 after. The
[row reuse rules](../wiki/compiler/optimize.md#row-reuse) preserve occurrence
order. The tree's conditional loop still evaluates both the branch decision
and the selected key as written.

## Component mount and disposal

The [browser check](../bench/ui-bench/check.ts) now counts two kinds of
weak map insertion during the first render of the 156-node tree. Before
the change it saw 157 empty creation scopes and 157 write batch entries.
Both counts are now zero. The component still gets a write batch. Its
creating application indexes it on the first pending write. Server and
adoption builds still reserve creation numbers. Owners without tracked
computations or mutation roots skip those registry deletions at teardown.

80 runtime and 236 compiler tests passed for cached callbacks. The mount
and teardown run passed 132 runtime and 190 compiler tests. These groups
overlap. Type checks and the browser gate passed. Keep the timing run on
the benchmark machine.

## Conditional roots and single component sites

At `9ad909b6` a keyed component returning a conditional fragment added seven
nodes on prepend. The root conditional already owns two anchors. Moving those
and the live contents between them works even after a branch switch. The
element in a branch can also supply its own start in a regular child site.
Other fragments keep their original representation.

In Edge the optimized wrapped row now adds four nodes and removes none for
both TSX and JSX+. The general build still adds seven. Both keep 100 existing
elements and focus. The test that changes a branch before rotating three rows
initially counted 23 nodes, now 14. A second test checks an empty branch,
reordering and a delayed exit in both modes.

Compiling the supplied `Main.auwla` with the setter and its class equivalent
in Edge gave three comments in the 100-row table and 33 in the tree. The
benchmark sandbox reported 104 and 35 respectively at `9ad909b6`. The local
fixture checks just the table body and sees one comment with optimization.
341 compiler tests in 12 files, two additional leave cases, and 167 runtime
tests in 11 files passed. These checks count work and verify behavior. The
next benchmark run should compare the same 96 cases with `9ad909b6` in the
same session, including both stores and both JS and full render time.
