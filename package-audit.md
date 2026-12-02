# Package audit: keep, refactor or rewrite (2026-11-23)

A read-only pass over every package except the compiler (being rewritten) and jsx-plus (the
syntax prototype). The question for each: is its **model** wrong, so it needs a rewrite as the
compiler did, or is the model sound and only the code needs work? Not committed; a working note.

**Rule used:** rewrite only when the model is wrong. When the code is messy, duplicated or hard to
read, refactor it behind its existing tests, with syka-test as the real-app check.

## Verdicts

| Package | Size | Tests | Verdict | In one line |
| --- | --- | --- | --- | --- |
| runtime | 57 files, 9,980 lines | 196 pass | **Keep** | Readable, the base of every other package, depends on nothing |
| data | 40 files, 6,507 lines | 173 pass | **Refactor** (live transport) + **prune** | Sound model; live code duplicated with the server and densely written; a wide internal surface |
| router | 33 files, 6,088 lines | 156 pass | **Refactor** (split one file) | One 1,200-line closure with ~30 mutable variables and six revision counters |
| server | 35 files, 6,534 lines | 219 pass | **Refactor** (live transport, split the router) | Sound model; one file mixes four concerns; live code densely written |
| vite | 12 files, 1,401 lines | 18 files, known failures | **Keep**, fix the failing tests | Wiring, as the compiler-first rule asks |
| devtools | 7 files, 556 lines | 18 pass | **Rewrite for readability** (small) | The densest code in the repo; cheap to redo |
| adapters | 5 files, 292 lines | 6 pass | **Keep** | Small and clear |
| utils | 3 files, 236 lines | 24 pass | **Keep** | Small and clear |
| language-service | 4 files, 544 lines | 2 files | **Keep** | Small and clear |
| editor-vscode | 6 files, 525 lines | 2 files | **Keep** | Small and clear |

No package shows the compiler's problem, a model that can't be patched into correctness. Every
bug fixed this session sat at a seam between parts that were each right.

## Evidence across packages

**The layering is clean.** runtime depends on nothing; data and router depend on runtime; server
depends on runtime, data and router; vite depends on the compiler. No cycles, and no package
imports another package's internal files by path. A rewrite isn't needed to fix the structure.

**Density is concentrated, not everywhere.** Share of lines over 120 characters, and lines holding
three or more statements:

| File | Long lines | Multi-statement lines |
| --- | --- | --- |
| devtools/src/client.ts | 28% | 23 |
| devtools/src/store.ts | 17% | 11 |
| data/src/live-multiplex.ts | 16% | 23 |
| devtools/src/protocol.ts | 15% | 4 |
| server/src/page-inputs.ts | 14% | 0 |
| server/src/page-definition.ts | 11% | 3 |
| server/src/live-session.ts | 9% | 19 |

The runtime, router and most of data and server are written in ordinary expanded style. The
dense code is the live transport, devtools and the server-page files: AGENTS.md's "readable
helpers, expanded blocks" isn't met there.

**Every package's tests pass** except vite's known list (wiki/compiler/testing.md): server-pages,
live-streaming, cloudflare-host dev, dev-recovery-browser.

## runtime: keep

- 57 files, all in expanded style; largest are `mutation.ts` (912), `kernel.ts` (786),
  `row-list.ts` (594), `adoption.ts` (568).
- Depends on no other package; every other package builds on it.
- This session's bugs here (progressive pages: numbered page regions, adoption of the server's
  page element) were fixed with tests and didn't point at a wrong model.
- **Not checked:** the exported surface (165 names, 31 not referenced by any other package's
  source, mostly types plus `markDirty`, `markDirtySubtree`, `invalidateEntity`, `setTextData`,
  `undirty`). Possibly old-compiler protocol; see "Pruning" below.
- I read the structure, not every algorithm. A deeper review of `mutation.ts` and `kernel.ts`
  would be the place to look if runtime bugs appear.

## data: refactor the live transport, then prune

- **The model is sound:** values that are requests (`$fetch`, server functions), `$track` for
  status, live stamps and revisions, optimistic holds (`live-protocol.ts`), forms. Each held up
  under syka-test; the bugs were in transport and error mapping.
- **The live client is two implementations of one thing.** `streaming.ts` (a direct stream) and
  `live-multiplex.ts` (the shared stream) each track a patch baseline, a sequence, baseline
  recovery and frame parsing. The swallowed `error()` bug had to be fixed in both.
  `live-multiplex.ts` is also the second-densest file in the repo.
- **A wide internal surface.** `internal.ts` exports 95 names; 40 aren't referenced by any other
  package's source, compiler-next's emitters included (`rebindModuleSource`,
  `readResolvedValueForRender`, `connectResolvedValues`, `resolvedValuesPendingIndex` …). Some
  are still used by the root `tests/` suite (`connectResolvedValues` appears in ~150 root test
  files), so they aren't simply dead. Each needs a check: does compiler-next ever emit it, and
  do the root tests that use it test a protocol nothing produces anymore?
- `resource.ts` (985 lines) and `transparent.ts` (833) are large but readable; `transparent.ts`
  and `source-readiness.ts` are the browser half of the compiler's readiness proofs, so they
  change with the compiler, not on their own.

**Do:** one live client: a single subscription with one baseline/sequence/recovery
implementation, used by both the direct and the shared stream, written out readably. Then the
pruning check.

## router: refactor (split `runtime.ts`)

- `createRouteRuntime` in `runtime.ts` (1,475 lines) is one closure of ~1,200 lines holding ~30
  mutable variables, six of them revision counters (`revision`, `locationRevision`,
  `navigationEventRevision`, `navigationId`, `committingNavigation`, `resolverRevision`). It
  handles four navigation sources: popstate, hashchange, link clicks and the Navigation API.
- Browser navigation is genuinely hard, and 156 tests pass, so the behaviour is right. But
  correctness held by counters inside one closure is hard to change safely.
- Scroll is already split out (`scroll.ts`), which shows the way.

**Do:** split by concern behind the existing tests: the two history drivers (Navigation API,
History API), navigation preparation and supersession, and snapshot emission to subscribers.
Name the states the counters encode. No behaviour change.

## server: refactor (live transport, split the router)

- **The model is sound:** server functions as typed routes, middleware into typed state,
  services, `error()`, live keys, server pages, WebSocket rooms.
- **The live server is two implementations of one thing.** `live.ts` `liveResponse` (direct) and
  `live-session.ts` (shared) each run heartbeats, a delivery queue and error frames over the same
  subscription engine. `live-session.ts` is densely written. This session's two live bugs
  (middleware headers, swallowed `error()`) were both in this seam.
- **`http-router.ts` (1,013 lines) mixes four concerns:** the context and registry types,
  argument decoding (query, body, schema input), server-function routes (one handler covering
  schema input, live, snapshot retries, generators and mutations), and the HTTP router core
  (methods, HEAD/OPTIONS, middleware).
- The server-page files (`page-inputs.ts`, `page-definition.ts`, `stream-regions.ts`) are newer
  and somewhat dense; tidy them when next touched.

**Do:** split `http-router.ts` into types, arguments, server-function routes (one function per
path: snapshot, live, generator, mutation) and the router core. Bring the live server down to one
subscription engine with two thin transports, matching the data side.

## vite: keep, fix the failing tests

- The plugin is wiring: it runs the compiler's application, maps results onto Vite, writes
  generated files, and handles bundle chunks and per-chunk CSS. That follows the compiler-first
  rule (wiki/rules.md, rule 17).
- Its remaining failures are the known list. Those are the real priority here, not structure.

## devtools: rewrite for readability (small)

- The densest code in the repo: `client.ts` 28% long lines with 23 multi-statement lines,
  `store.ts` 17%, `protocol.ts` 15%.
- Only 556 lines with 18 passing tests, so redoing it in expanded style is a few hours, not a
  project. It's the one place a rewrite is cheaper than a refactor, and only for readability:
  its behaviour is fine.

## adapters, utils, language-service, editor-vscode: keep

Small, readable, tested. Nothing found.

## Pruning old-compiler surface

Across data, runtime and router, about 117 exported names aren't referenced by any other
package's source (40 in `data/internal.ts`, 31 in `runtime/index.ts`, 46 in `router/internal.ts`).
Many are types, which cost little. The functions among them may be the old compiler's runtime
protocol, kept alive only by root tests. Before removing any: confirm compiler-next never emits
it, and decide whether the root tests using it still test something real. Removing dead protocol
shrinks what every later refactor has to keep working.

## How this fits the branch

compiler-rewrite closes when the whole framework is sound, not when the compiler alone is.
None of this waits for the compiler to be "done": the work is incremental, the compiler and the
other packages move together, and real apps (syka-test) are run in between to expose what's
wrong anywhere. So this is a queue to interleave, not a phase after the compiler.

**When to take an item:** when a bug lands in that area, or when other work already has you
inside it. Refactor that subsystem then, behind its tests, instead of patching around it.

**Queue, most pressing first:**

1. **Live transport, both sides:** one subscription engine on the server, one live client in
   data, each with thin direct and shared transports and one error path. Two of this session's
   bugs lived in this seam, and it holds most of the dense code; item 11 of the gaps plan
   (recovery after a failure) would land on it, so doing this first makes that one change.
2. **Split `server/http-router.ts`.** Mechanical, behind 219 tests.
3. **Split `router/runtime.ts`.** Behind 156 tests; name the states the counters encode.
4. **Pruning check** for the unreferenced exports. Natural to pair with compiler work, since it
   asks what compiler-next emits.
5. **devtools readability rewrite**, whenever convenient.

The failing vite tests stay on the open list alongside these.

Each step keeps behaviour, runs the package's tests and the affected root and vite tests, and
gets a syka-test smoke run before it's called done.
