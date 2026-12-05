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
| Solid 1.9, same runs | 5.7–6.5 | 0.8–1.4 | 0.7–1.2 | 2.1–3.2 | 2.7–3.3 | 1.0–1.4 | 1.8–3.0 |

| Tree | heap, inspect | heap, triage | heap, search | heap, bulk-update | bundle gzip |
| --- | ---: | ---: | ---: | ---: | ---: |
| `3b92329` | 12.7 MB | 12.6 MB | 10.3 MB | 12.4 MB | 21,079 B |
| Step 1 | 4.1 MB | 3.9 MB | 1.7 MB | 3.8 MB | 21,381 B |

DOM mutation records are unchanged (3,003 on load, 3,010 on navigate): step 4's subject.

What remains in an interaction after step 1 is the per-row work (`findings.md`, cause 2): new
props objects for 1,000 rows, every row's bindings re-evaluated, 1,000 listeners rebound.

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

Not yet run on either tree: the root `tests/` folder and the corpus replay, which needs an
external `CORPUS` directory of programs.

The failures on both trees are environmental here: a Node server on `[::1]` (no IPv6 in the
container) and `graph assembly > preserves assignment, mutation and unknown call sites`, which
fails the same way at `3b92329`. The baseline's third failure (the browser worker test) needs
`dist/browser.js`, built after that run.

The case harness compares every case with the reference renderer. Locally it needs the native
TypeScript API, which cannot open its pipes under Bun on Linux, so the container uses a local
patch of `node_modules/typescript` (not committed) that transpiles in-process with TypeScript 6.
