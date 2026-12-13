# Reducing mount, update and disposal work

## Benchmark machine at `ffc26de2`

The user supplied results from a separate sandbox. The unchanged UIBench
sources in that clone are untracked. Each state style passed all 96 checks.
The report used ten iterations and two passes in opposite order. Each number
is the geometric mean of per-test medians in milliseconds.

| Operation | 0.1.3 setter | Class | Setter | Solid | Svelte | Vue | React |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| JS, all 96 | 1.27 | 0.63 | 0.59 | 0.30 | 0.35 | 0.42 | 0.45 |
| Full render, all 96 | 4.39 | 3.27 | 3.30 | 3.20 | 2.87 | 2.99 | 3.29 |
| Table render | 3.08 | 2.49 | 2.42 | 0.96 | 1.29 | 2.22 | 1.25 |
| Table remove all | 1.51 | 1.26 | 1.23 | 0.41 | 0.51 | 0.86 | 0.70 |
| Table sort | 0.69 | 0.78 | 0.67 | 0.45 | 0.53 | 0.56 | 0.56 |
| Table filter | 0.38 | 0.41 | 0.36 | 0.15 | 0.20 | 0.26 | 0.26 |
| Table activate | 0.33 | 0.34 | 0.29 | 0.30 | 0.16 | 0.23 | 0.21 |
| Animation | 0.34 | 0.35 | 0.29 | 0.28 | 0.28 | 0.29 | 0.24 |
| Tree render | 10.19 | 5.30 | 4.95 | 1.01 | 4.76 | 4.18 | 1.38 |
| Tree remove all | 5.42 | 3.37 | 3.24 | 1.13 | 1.79 | 2.10 | 1.52 |
| Tree reverse | 9.26 | 1.36 | 1.33 | 1.08 | 1.61 | 1.21 | 1.31 |
| Tree insert, remove or move one | 3.22 | 0.44 | 0.40 | 0.19 | 0.23 | 0.27 | 0.47 |
| Tree worst cases | 3.83 | 1.08 | 1.10 | 0.44 | 0.65 | 0.67 | 0.92 |
| Tree unchanged | 0.10 | 0.03 | 0.17 | 0.01 | 0.01 | 0.01 | 0.07 |

Compare against the 0.1.3 setter from this session. The older session in
[findings](findings.md) has a different baseline. The new report put the
setter at 2.00 times the fastest JS mean and the class at 1.14 times the
fastest full render mean. The two passes differed by 2–8% per framework.

## Single element component rows

The optimized browser build kept an entire value slot, a comment and a text
anchor around every recursive component and table row. The compiler can
prove a stable root even for components with their own lists and listeners.
Use that element directly in the shared reconciliation pass. Keep the
component instance and all its reactive behavior.

Local Edge checks using [the browser gate](../bench/ui-bench/check.ts)

| Work counted | `ffc26de2` | Direct element rows |
| --- | ---: | ---: |
| Nodes added on a conditional prepend in optimized TSX and JSX+ | 3 | 1 |
| Nodes moved on a table rotation | 3 | 1 |
| Children across 31 lists in a 156-node tree | 527 | 217 |
| Existing leaves lost on insertion | 0 | 0 |

The tree now has 155 child elements and two list boundaries per parent.
The table still has 500 cells. A component returning a conditional fragment
retains its range. Tests cover mixed rows, failed mounts, duplicate keys,
leave transitions and server adoption. The timing effect remains unmeasured.

## Keyed component props

Key-first JSX with known props can build one forwarded props object. A
destructuring receiver with every field supplied as an own property can
use its usual per-field checks directly. The browser check counts
`Object.keys` calls on table row props when rotating 100 rows and then
filtering to 50. The general build made 300 calls and removed 150 nodes
during filtering. The optimized build made zero calls and removed 50 nodes.
Both kept all surviving rows. A listener on the moved cell saw its new text.
Compiler tests also cover in-place edits, observable whole props, missing
fields, key order, spreads and duplicate keys.

## Tree teardown

The browser gate prepends one leaf to the 156-node tree and clears the root
list. On `142ac47b`, the gate counted 360 JavaScript reads of `nextSibling`
and 156 individual `removeChild` calls on lists. After the change, it counts
zero reads and six individual removals. The other 30 lists clear their
contents in bulk. Each component still disposes. See the
[ownership and leave rules](../wiki/compiler/conditionals-and-lists.md).

The compiler and runtime type checks passed. The final teardown run passed
113 runtime tests and 312 compiler tests, including conditionals, components,
lists, leave and server adoption. A separate Edge check compiled the supplied
`Main.auwla` with the setter and its class-store equivalent. Both rendered
500 cells, moved and activated a row, filtered, cleared, updated animation
styles, kept all 125 leaves through a reversal plus insertion, cleared the tree
and remounted 500 cells. The entry used a stub of the UIBench host callback.

## Next timing run

Rebuild the compiler, runtime and unchanged UIBench projects together in
the benchmark sandbox. Repeat all 96 checks for both stores, then compare
against `ffc26de2` in the same session. Check table render, remove, filter and
activation, tree render and remove, and the aggregate JS and full render means.
The work counts here cannot establish a new framework ranking.
