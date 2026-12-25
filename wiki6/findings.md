# Evidence before changes

The supplied UIBench report covers 96 cases with a synchronous scheduler. Its geometric
means for JavaScript are 1.11 ms with a module setter, 3.15 ms with a class store and
0.24 ms for Solid. Full render means are 4.22, 6.14 and 2.35 ms respectively. Vue has the
lowest full render mean at 2.14 ms. These are the user's measurements. Ratios of group
means cannot assign a fraction of total time to any one defect.

## Browser checks on the branch base

Compile the supplied entry, items and component with `compileModules`, bundle with the
client runtime and mount with `setScheduler(run => run())`. In Edge, observe child list
changes including descendants. Prepend one fresh item to 100 alternating rows. Count
retained elements by reference and count all added and removed nodes including anchors.

| Row | Kept | Added | Removed |
| --- | ---: | ---: | ---: |
| Element or simple component with key first | 100 | 1 | 0 |
| TSX ternary returning keyed components | 100 | 303 | 300 |
| JSX+ loop with keyed components inside if/else | 0 | 405 | 398 |
| Keyed component returning a conditional fragment, both syntaxes | 100 | 707 | 700 |
| Element with a dynamic attribute before its key | 100 | 303 | 300 |

For the TSX ternary a last-to-first rotation moved 99 rows, the other direction one.
Prepending lost focus on a retained, focusable row. With optimizations off even the
simple element moved all 100 rows. A temporary placement experiment preserved focus.
It left JSX+ branch identity broken because the row was still an unkeyed fragment.

On a five-way tree three levels deep, inserting a new first child at the root kept
zero of 125 leaves. A direct keyed ternary kept all 125. Summing the child node counts
of all tree lists gave 1,147 with the generated fragments and 527 with the ternary.

## Other costs

- Count `Reflect.ownKeys` calls on the 156 data nodes only. After mounting, pass a fresh
  outer wrapper around the same tree. The compiled class method caused 1,092 enumerations,
  direct field assignment 312 and the module setter zero. The method's own write barrier
  runs inside an opaque call snapshot. Alias and prop checks account for more work.
- After one unrelated edit, replacing the root while retaining its children caused 155
  enumerations on each further replacement. Verified cached rows kept the original time.
- With 100 table rows and five cells each, a local named click handler gave 2,002 child
  nodes across tbody and tr elements. Inlining the same handler gave 1,102. Both read
  the updated text on click and stopped propagation. Activation changed one attribute.
- The scheduler batches writes until the outer callback returns. Calling `commit()`
  inside it can precede publication. Keep the synchronous host setting for UIBench.
