# Findings

From the run of commit `3b92329` on 2026-12-04 and a reproduction of it in headless Chrome
(compiled `bench/frameworks/application/adapters/auwla.tsx` with the checked-in compiler,
bundled with the runtime, driven by the benchmark's own events).

## What the benchmark shows

The micro suites are healthy: Octane js-framework 3rd, keyed reorder 1st. The application
suite is not. At 1,000 tickets every interaction costs about 10 ms and allocates about
12 MB, including `inspect`, which changes one class and makes 3 DOM mutations. A cost that
does not depend on the change is a cost that depends on the data.

| 1,000 tickets, same run | inspect | triage | bulk-update | heap per inspect |
| --- | ---: | ---: | ---: | ---: |
| auwla `3b92329` | 10.2 ms | 10.3 ms | 10.4 ms | 12.7 MB |
| memoized-dom `d14564da` (July) | 0.3 ms | 0.3 ms | 0.5 ms | 0.09 MB |
| Solid 1.9 | 0.9 ms | 1.0 ms | 1.9 ms | 0.2 MB |

## Measured causes

Three variants of the same compiled program, identical DOM after every scenario
(1,000 tickets, median of 9, Chrome in the cloud container; compare rows, not machines):

| Variant | load | inspect | triage | search | organize | navigate | bulk |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| As compiled | 15.6 | 11.6 | 13.0 | 14.1 | 17.1 | 10.6 | 14.7 |
| Mutation observation removed | 11.9 | 6.4 | 5.8 | 6.3 | 9.0 | 3.7 | 7.4 |
| + shallow props, stable listener | 10.6 | 4.6 | 4.7 | 6.4 | 8.3 | 3.7 | 5.5 |

Heap per `inspect`: 11.7 MB, then 3.1 MB. Garbage collection was 42% of the profile.
The second row is a measuring device, not a fix: it drops in-place mutation.

### 1. Calls the compiler cannot prove are observed by snapshotting what they reach

`observeMutation` (`runtime/src/mutation.ts`) walks every object reachable from the
call's reads with `Reflect.ownKeys` and property descriptors, takes a shallow snapshot of
each, runs the call, snapshots again and compares. In this program three calls per
interaction are observed: `run` → `applyApplicationScenario`, and `visibleTickets`,
`selectedTicket` in `TicketView`. Each reaches the whole state: 1,000 tickets.

All three are compiled program functions from `model.ts`, and none edits anything. They
miss the read-only helper proof (`optimize/helpers.ts`) because they use ordinary code:
string methods, `.find(cb)`, `.slice().sort(cmp)`, a helper calling a helper, spreads.

The reason they are observed at the call site at all is a convention, written in
`features/handlers/plan.ts` (`aliasBindings`): "a plain function's parameter, whose
caller observes the call". The callee does not report edits through its parameters, so
every caller must snapshot.

### 2. Rows pay a re-render cost and a signals cost together

- Each update of `TicketView` maps 1,000 tickets to new props objects with two
  `trackRead` closures each (`mapRows` → `createCompiledValue`).
- `sameValue` on a new props object always fails, so every row bumps its props version and
  re-evaluates all 9 bindings, each between `begin()`/`end()` of its own computation.
- `onInspect` is a new arrow on every parent update, and `setListener` removes and adds
  the native listener: 1,000 of each per interaction. `setRowListener` already avoids this
  for proven row lists, not for component rows.

### 3. The DOM shape

Each row is an `aw:value` comment, the `li` and an empty text node: 3,003 mutation records
on load against Solid's 1,003. `navigate` removes 3,001 nodes one by one from a list whose
parent is removed next.

## Why it feels like patching

Correctness comes from a pessimistic runtime (observe whatever is unproven) and speed from
proofs that each recognize one shape: closed lists, read-only helpers, called functions,
handler reads, keyed comparisons, row edits. Code that matches a shape is fast; code that
misses by one detail pays a cost proportional to all reachable data. Benchmarks match the
shapes, applications do not, so each new application pattern needs a new proof.

The fix is to invert the default: make the base mechanism correct and cheap, and let
proofs only remove overhead. `plan.md` has the steps.
