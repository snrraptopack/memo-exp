# Lists and update costs

Branch `ui-bench` starts at `b1090740` on 2026-12-13. Read [the ground rules](../wiki/rules.md),
[findings](findings.md), [decisions](decisions.md) and [progress](status.md).

The goal is one way to match and place rows. A compiler proof can remove work such as
building anchors, reading a key again or evaluating a handler. Losing a proof must still
give correct JavaScript behavior and preserve the DOM of unaffected rows.

The detailed contracts live in [lists](../wiki/compiler/conditionals-and-lists.md),
[optimization](../wiki/compiler/optimize.md), [handlers](../wiki/compiler/handlers.md)
and the [JSX+ draft](../wiki2/spec/semantics.md). [Wiki 3](../wiki3/README.md) explains
the existing write barriers and the tradeoffs of tracking reads.

Record correctness and work counts here. The user approved focused local profiles
and short timings for this investigation. Keep long comparisons on the benchmark
machine and timings from different machines separate.

The [browser check](../bench/ui-bench/check.ts) covers five list shapes in both
syntaxes, a table with event handlers and a recursive tree with a class store.
See [the results and reproduction steps](status.md#browser-verification).
The [second round](round-two.md) starts with the benchmark machine's measurements
at `ffc26de2` and records the work removed since then.
The [third round](round-three.md) starts with the same-session comparison
of `9ad909b6` and `ffc26de2`.
The [fourth round](round-four.md) adds local UIBench checks, paired runs and CPU profiles.
The [fifth round](round-five.md) profiles creation and teardown at `22326060`.
The [sixth round](round-six.md) follows a leaf through setup, dependency tracking and disposal.
The [seventh round](round-seven.md) examines keyed component updates and placement.
