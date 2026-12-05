# Measurements

All numbers here come from the same cloud container (2 vCPUs, Chrome for Testing 158
headless), with nothing else running. Compare rows within one table, not with another
machine. The user's own machine is the reference for speed claims (`../wiki/rules.md`, 13).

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
