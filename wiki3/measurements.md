# Measurements

Numbers come from the same cloud container (2 vCPUs, Chrome for Testing 158 headless), with
nothing else running, except the first section, from the user's benchmark VM. Compare rows within
one table, not with another machine. The user's VM is the reference for speed claims
(`../wiki/rules.md`, 13).

## Step 2 prototype: recording every member read (container, 2026-12-06)

Every authored member read of data in browser modules read its object through `readFrom`, and
every observed edit notified the readers (`wroteTo`), beside the reach index. Same method as the
tables below; mean ms of 40 runs and heap allocated per run, two rounds.

| Scenario, tickets | index only | index + recorded reads |
| --- | ---: | ---: |
| load, 1,000 | 4.81–5.10 ms, 1.1 MB | 6.20–6.54 ms, 2.1 MB |
| load, 3,000 | 14.1–14.7 ms, 3.3 MB | 20.4–20.5 ms, 6.1 MB |
| inspect, 1,000 | 0.71–1.05 ms, 0.24 MB | 2.42–2.46 ms, 1.19 MB |
| inspect, 3,000 | 1.43–1.54 ms, 0.62 MB | 8.13–9.54 ms, 3.44 MB |
| triage, 1,000 | 0.75–0.82 ms | 2.35–2.44 ms |
| bulk-update, 3,000 | 1.41–1.49 ms | 9.63–9.95 ms |
| navigate, 1,000 | 1.30–1.39 ms | 1.58–1.61 ms |
| in place: triage, 1,000 | 1.56–1.60 ms | 3.28–3.49 ms |
| in place: bulk-update, 1,000 | 1.81–2.02 ms | 3.69–4.26 ms |

The in-place rows still walk (the index was not removed), so they show the cost of recording on
top of it, not the saving.

## Edits in place, and a shared walk that did not help (container, 2026-12-05)

The adapter's variant from step 2b again (not committed): `triage` and `bulk-update` change the
tickets in place. Same method as below, at `96e6549c`.

| Scenario, 1,000 tickets | in place | immutable |
| --- | ---: | ---: |
| triage | 1.39–1.44 ms | 0.59–0.67 ms |
| bulk-update | 1.81–2.00 ms | 0.67–0.69 ms |

Under the profiler, in-place `triage` is half `notifyAliases`, nearly all of it the first walk of
each root after `reset` gives a new state (five walks, four component roots and the module's):
reflection over the tickets (`reachableFrom`, a fifth of the time), memberships (`hold`), and
garbage from property descriptors. Sharing one walk among roots holding the same value changed
nothing (1.42–1.52 and 1.99–2.05 ms): every component root is its own `props` object. Reverted.

## Step 4b and list teardown (container, 2026-12-05)

Chrome 158 headless, the application benchmark's pages driven directly, both builds in one browser,
alternating, two rounds; mean ms of 40 runs after 10 warm-ups (means show what medians at the
benchmark's 0.1 ms resolution hide), and JavaScript heap allocated per run. `old` is `5e2709e5`.

| Scenario, tickets | old | teardown + 4b | Solid | vanilla |
| --- | ---: | ---: | ---: | ---: |
| navigate, 10 | 0.36–0.52 | 0.41–0.47 | 0.29–0.36 | 0.18 |
| navigate, 1,000 | 1.36–1.75 | 1.20–1.45 | 1.82–1.91 | 0.50 |
| navigate, 3,000 | 4.07–5.69 | 3.45–4.69 | 4.32–4.51 | 1.10–1.46 |
| inspect, 1,000 | 0.93–0.97 ms, 342–347 KB | 0.85–0.86 ms, 243–286 KB | 0.82 | 0.30 |
| inspect, 3,000 | 1.99–2.06 ms, 900–907 KB | 1.64–1.90 ms, 613–624 KB | 2.01 | 0.59 |

Per 1,000 rows, from 10 to 1,000 tickets: navigate 0.95 ms (Solid 1.55, vanilla 0.32), inspect
0.37 (Solid 0.64), bulk-update 0.54 (Solid 1.44), search 0.85 (Solid 1.80). What auwla loses to
Solid is the fixed part, at ten tickets. Bundle, gzip: 24,247 → 24,544 B. Profiles under the DevTools profiler make DOM removal
look several times dearer than it is for every framework (vanilla included), so these timings come
from runs without it.

## The user's VM, commit `75c4e958` (2026-12-05, evening)

Same machine; `bun run bench:vm --only=octane --before-ref=3b92329` (the Octane pair in both
orders) and `bun run bench:application`. The VM's checkout reported uncommitted changes (files the
builds regenerate).

Application benchmark, 1,000 tickets, median ms, against the `c891f603` run below:

| Scenario | `c891f603` | `75c4e958` | Solid |
| --- | ---: | ---: | ---: |
| load | 4.8 | 4.9 | 5.4 |
| inspect | 0.7 | 0.7 | 0.7 |
| triage | 0.5 | 0.6 | 0.7 |
| search | 1.4 | 1.3 | 1.9 |
| organize | 1.4 | 1.4 | 2.6 |
| navigate | 1.4 | 1.6 | 1.1 |
| bulk-update | 0.6 | 0.6 | 2.3 |

Level within the 0.1 ms the benchmark reports: the foreign-code registry, the check after
`await` and the call helpers cost the application nothing measurable. `navigate` is the one
scenario still behind Solid.

Octane, `3b92329` against `75c4e958`, median ms of 8 samples, each order and the mean:

| Scenario | Baseline first: base / this | This first: base / this | Mean: base / this |
| --- | --- | --- | --- |
| run | 4.1 / 4.0 | 4.4 / 5.5 | 4.3 / 4.8 |
| replace | 8.0 / 8.0 | 8.9 / 8.1 | 8.4 / 8.1 |
| swap | 1.1 / 0.8 | 0.9 / 1.3 | 1.0 / 1.0 |
| runlots | 39.0 / 38.3 | 41.5 / 42.0 | 40.3 / 40.1 |
| clear | 44.0 / 45.3 | 47.4 / 51.8 | 45.7 / 48.5 |

Every other js-framework and keyed-reorder scenario is level or this checkout ahead (reorders by
0.1 to 0.3 ms). The gaps in `run` and `clear` come from the second pass alone, where this checkout
ran first; in the first pass, where the baseline ran first, `run` is level and `clear` within
1.3 ms. Whichever target runs first in a pass pays more (the second pass is slower for both), so
order still moves the medians by about as much as these gaps. The minimums do not show a
regression in `run` (3.5 ms in both passes against 3.8 and 4.1) and are mixed in `clear` (35 and
37.5 against 32 and 38.9). Not a measured regression; to settle `run` and `clear`, repeat the pair
with more samples (`bun run bench:octane --targets=auwla --before-ref=3b92329 --samples=20`, in
both orders).

## The user's VM, commit `c891f603` (2026-12-05)

Intel Xeon 2.3 GHz, 2 logical CPUs, 8 GiB, Linux, Bun 1.4.4; `bun run bench:vm --before-ref=3b92329`
and `bun run bench:application`.

Application benchmark, 1,000 tickets, median ms, then heap allocated per operation:

| Scenario | `3b92329` | `c891f603` | Solid | `3b92329` MB | `c891f603` MB |
| --- | ---: | ---: | ---: | ---: | ---: |
| load | 13.2 | 4.8 | 5.3 | 10.89 | 1.34 |
| inspect | 10.2 | 0.7 | 0.6 | 13.03 | 0.36 |
| triage | 10.3 | 0.5 | 0.6 | 12.85 | 0.37 |
| search | 10.9 | 1.4 | 1.7 | 10.55 | 0.19 |
| organize | 11.7 | 1.4 | 2.3 | 11.57 | 0.21 |
| navigate | 7.1 | 1.4 | 1.0 | 4.46 | 0.07 |
| bulk-update | 10.4 | 0.6 | 1.5 | 12.74 | 0.32 |

Bundle, gzip: 21.3 kB → 24.0 kB (the leaf row's second form, step 4a). The DOM suite, ABBA with
`3b92329`: within noise on every cell.

Octane showed auwla behind auwla-before (`run` 5.0 → 5.4, `replace` 9.0 → 11.0, `runlots` 39.5 →
46.1 ms) though the compiled app is the same. Not the code: the VM's two exact bundles, timed here
in one Chrome session, interleaved, beside a second copy of the before bundle as a control, are
level (`run` 5.55 / 5.10 / 5.30, `replace` 8.70 / 9.00 / 8.85, `runlots` 47.1 / 45.5 / 47.2 ms;
before, after, control). The VM's runner measures the targets one after another, auwla last and
right after auwla-before, with 8 samples (`runlots` sd 6.8 ms). Its Octane before/after columns
need alternating order, as the DOM comparison has, before a gap of this size means anything.

## How to reproduce

Application benchmark, in each tree after building `packages/runtime` and
`packages/compiler`:

```sh
cd bench/frameworks
PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome BENCH_APPLICATION_FRAMEWORKS=auwla,vanilla,solid \
  bun run run:application
```

The baseline is a clean worktree at `3b92329`.

## Application benchmark, 1,000 tickets

Median ms, then JavaScript heap allocated by the operation.

| Tree | load | inspect | triage | search | organize | navigate | bulk-update |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `3b92329` | 14.1 | 11.2 | 10.6 | 11.0 | 11.9 | 7.7 | 10.4 |
| Step 1 | 10.2 | 4.8 | 4.6 | 5.8 | 6.1 | 5.2 | 5.1 |
| Step 4a | 5.2 | 1.4 | 1.4 | 2.3 | 2.4 | 2.4 | 1.5 |
| Step 2a | 5.2 | 0.8 | 0.8 | 1.5 | 1.7 | 1.7 | 0.8 |
| Solid 1.9, same runs | 5.7–6.5 | 0.8–1.4 | 0.7–1.2 | 2.1–3.2 | 2.7–3.3 | 1.0–1.4 | 1.8–3.0 |

| Tree | heap, inspect | heap, triage | heap, search | heap, bulk-update | bundle gzip |
| --- | ---: | ---: | ---: | ---: | ---: |
| `3b92329` | 12.7 MB | 12.6 MB | 10.3 MB | 12.4 MB | 21,079 B |
| Step 1 | 4.1 MB | 3.9 MB | 1.7 MB | 3.8 MB | 21,381 B |
| Step 4a | 1.3 MB | 1.3 MB | 1.2 MB | 1.3 MB | 23,343 B |
| Step 2a | 0.35 MB | 0.35 MB | 0.18 MB | 0.31 MB | 23,365 B |

DOM mutation records, load / navigate: 3,003 / 3,010 at `3b92329` and step 1; 4 / 10 at step 4a,
where a row is its element alone, with no `aw:value` comment or text node beside it. Solid in
the same run: 1,003 / 3.

Step 4a in one sentence: `TicketRow` now compiles as a row of a row list (its leaf form), which
it missed only because `String(props.ticket.id)` counted as a possible edit of its props. The
bundle grows by about 2 KB gzip because the row component is compiled a second time as a row.

What remained after step 4a: each update builds a props object per row with two `trackRead`
closures, and the handler's `store.state = …` walked the alias index (step 2's subject).

Step 2a removed that walk for this program: `store` is owned (`optimize/owned-objects.ts`), so
its store looks up no root still to be walked. After it, auwla is at or below Solid on every
scenario of this run but `navigate` (1.7 against 1.1 ms). Under the profiler what is left of
`inspect` is the per-row props and `trackRead` closures (step 4b) and the scheduler's microtasks;
a fifth of the sampled time is the harness's own `querySelectorAll` finding the row to click.

## Step 2b: edits in place

The benchmark edits immutably. To size the alias walk for code that edits in place, a variant
of its adapter (not committed) changes the ticket itself in `triage` and `bulk-update`
(`ticket.status = …`), and produces the same DOM as the immutable one. Timed in Chrome,
1,000 tickets, 25 runs (first 5 dropped), with the base and step 2b runtimes in the same browser
session, alternating, three rounds. Median ms, range across rounds:

| Runtime | triage, in place | bulk-update, in place | triage, immutable | bulk-update, immutable |
| --- | ---: | ---: | ---: | ---: |
| Step 2a | 1.65–1.75 | 2.80–2.85 | 1.05–1.20 | 1.00–1.05 |
| Step 2b | 1.30–1.40 | 2.75–2.90 | 0.80–0.85 | 0.80–1.00 |

Under the profiler, in-place `bulk-update` spends half its time in `notifyAliases`, nearly all
of it walking roots released by the previous update (`prepare` replaces the whole state): each
of App, Metrics and TicketView walks the same 1,000 tickets. That is step 2c in `plan.md`.

## Checks, step 2b

Runtime 247 pass (8 new). Compiler `src` 1,352 pass (1 new); the IPv6 listen test is the one
failure. Cases 926 pass (3 new, the array-literal fix). Generators at `FC_RUNS=200`: 10 pass in
82 s. Before the array-literal fix, `sources.test.ts` at 200 programs ran past 30 minutes and
was killed for memory. That is not step 2b: the same program hangs with the runtime before 2b
and at `3b92329`. A first comparison suggested 2b, because the runs it was compared with drew
other random seeds and never reached the program. The root test script, stage by stage: `tests` 162, adapters 27, data
219, utils 25, router 190, server 389, language-service 11, create 19, bench 1, all passing;
vite 135 pass, 2 fail. The Vite suite had a third failure, a real bug, fixed in this step (a
path through a file, `decisions.md`). Its two remaining failures also fail at `3b92329` and are
this container's: the compile-error test races Vite's watcher (`decisions.md`), and the locale
test needs Chrome to honor `--lang=de-DE`, which headless Chrome on Linux ignores here (the
time zone does apply).

## Emitted code across `bench/` and `examples/`, step 1

`bun bench/emitted/compare.ts <baseline checkout>` compiles every auwla `.tsx` source under
`bench/` and `examples/` with the files it imports by relative path, with both compilers, and
counts snapshots (`observeMutation(`) and `observeCompiled(`: 84 identical, 17 different, 24
that need an alias or package import to compile. The Octane app is identical to `3b92329`, so
its timings cannot have moved.

| Source | snapshots before → after | `observeCompiled` |
| --- | ---: | ---: |
| `bench/frameworks/application/adapters/auwla.tsx` | 10 → 2 | 8 |
| `bench/frameworks/adapters/auwla.tsx` | 9 → 2 | 7 |
| `examples/router-app/views/ServicesView.tsx` | 8 → 0 | 8 |
| `examples/kanban/KanbanColumn.tsx` | 3 → 0 | 1 |
| `examples/music/NowPlaying.tsx`, `TrackItem.tsx` | 2 → 0 each | 2 each |
| `examples/fieldnotes/src/Home.tsx` | 2 → 0 | 0 |
| `examples/fullstack/App.tsx` | 8 → 6 | 0 |
| `examples/server-pages/server/functions/boards.tsx` | 16 → 14 | 0 |
| `examples/chat/ChatApp.tsx` | 77 → 81 | 0 |
| `examples/data-reactivity/DataReactivityApp.tsx` | 60 → 64 | 0 |
| `examples/data-forms-read/DataFormsReadApp.tsx` | 14 → 16 | 0 |

The increases are foreign calls a callee now observes itself, where before its caller (often
the data layer, which is not compiled) observed nothing: a form's `fields` given to a server
function, route `params` given to a loader, `items?.push(…)` in an optimistic update. Each
snapshot there reaches a small object.

## Checks, step 1

| Suite | `3b92329` | Step 1 |
| --- | --- | --- |
| `packages/runtime/tests` | 224 pass | 235 pass (11 new) |
| `packages/compiler` `src` | 1,337 pass, 3 fail | 1,345 pass, 2 fail |
| `packages/compiler` `tests/cases` | 906 pass | 918 pass (12 new) |
| `packages/compiler` `tests/generator`, `FC_RUNS=200` | not run | 10 pass |

After step 4a: runtime 239 pass (4 new), compiler `src` 1,345 pass with the same 2 failures,
cases 919 pass (1 new).

After step 2a: runtime 239 pass, compiler `src` 1,352 pass with the same 2 failures (4 new),
cases 923 pass (4 new). The Octane app still compiles identically to `3b92329`. `ownedTarget`
appears in three sources of `bench/` and `examples/`: the two benchmark adapters and
`examples/refs/RefsApp.tsx`.

Not yet run on either tree: the root `tests/` folder and the corpus replay, which needs an
external `CORPUS` directory of programs.

The failures on both trees are environmental here: a Node server on `[::1]` (no IPv6 in the
container) and `graph assembly > preserves assignment, mutation and unknown call sites`, which
fails the same way at `3b92329`. The baseline's third failure (the browser worker test) needs
`dist/browser.js`, built after that run.

The case harness compares every case with the reference renderer. Locally it needs the native
TypeScript API, which cannot open its pipes under Bun on Linux, so the container uses a local
patch of `node_modules/typescript` (not committed) that transpiles in-process with TypeScript 6.
