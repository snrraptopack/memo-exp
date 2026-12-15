# Keyed component updates and placement

The [external results](round-six.md#external-comparison-of-884e67cb-and-a303f9bd)
show a gain in five tree creation cases. Of the 96 equally weighted
cases, 24 change one part of a tree and 16 filter a table. A local
Edge profile of prepending to 500 leaves attributed 17% of 338 self
samples to reading list values and 15% to writing the list. The table
filter sample count was too small to rank its costs reliably.

## Work removed

1. An ordered list of bounded components can wait for the forward
   mount pass. The inserted entries have no anchors or nodes to place
   yet. The [placement test](../packages/runtime/tests/render-value.test.ts)
   observed 103 reads of entry boundaries on a prepend to 100 rows.
   It now requires at most three. Mixed lists, reorders, adoption and
   retries still use their usual boundaries.
2. For a known component receiving exactly one destructured named field,
   each surviving mount keeps its own input container. For 100 deliveries
   of that field to one instance, the runtime test checks the identity of
   the props object and argument array and all 100 receiver invocations
   for changed values. For 100 repeats of one unchanged value without
   edits, the count fell from 100 deliveries to zero. An observed edit
   still reaches the receiver, and a failed delivery permits a retry.
   A second mount of the same capture receives an independent object.
   A direct call's arguments stay untouched when switching back to JSX.
   The [compiler test](../packages/compiler/src/optimize/row-lists.dom.test.ts)
   covers evaluation order, in-place editing, a child override and a
   subsequent change of branch. Rebuild both packages for `createKeyedField`.

An experiment keeping another destination index on each retained row
removed a position scan. It added writes to the matching loop and was
slower for both stores in a focused replay. The branch keeps the original
position scan. The single shared matcher still handles both representations.

## Preserving names

In the first version, extracting an anonymous function or class as the
single input changed its name from the prop name to the empty string.
Extracting the key separately could do the same. The compiler now keeps
the property initializer in both cases. The optimized and general tests
check arrow, function and class names plus a class reading `this.name`
in a static initializer on the key.

## Short local comparisons

Edge 159, upstream JS scheduler, two warmups and five measured iterations
per pass. The second pass ran the builds in reverse order. Each row is a
geometric mean of case medians, in ms, from `884e67cb` to this change.
The groups ran separately.

| Group | Cases | Class | Setter |
| --- | ---: | ---: | ---: |
| Tree single edit | 24 | 0.374 → 0.367 | 0.342 → 0.360 |
| Table filter | 16 | 0.391 → 0.336 | 0.346 → 0.365 |
| Tree render | 5 | 4.440 → 4.273 | 3.689 → 3.729 |
| Table render | 4 | 2.804 → 3.077 | 2.572 → 2.463 |

An earlier session gave 0.712 → 0.689 for the class and 0.574 → 0.597
for the setter on single edits. Tree creation was slower for both stores
in that session, while a repeat of just the 500-leaf case favored the
change and varied by pass. The store results disagree. Treat the reduced
work counts as the evidence and leave the overall score open.

```powershell
bun bench/ui-bench/run.ts --baseline=884e67cb --warmup=2 --iterations=5 --filter='(1)]'
bun bench/ui-bench/run.ts --baseline=884e67cb --warmup=2 --iterations=5 --filter='/filter/'
bun bench/ui-bench/run.ts --baseline=884e67cb --warmup=2 --iterations=5 --filter='/render'
```
