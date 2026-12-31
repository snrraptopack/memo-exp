# Testing

Phase 7 adds independent effect/ref lifetime checks. The reference reconciles
registration occurrences per render, retains binding identities in generated
readiness guards until slot lowering, and gives each async cleanup its execution
generation. Effect argument expressions with setup effects use its normal memo
rules while registration remains reactive. Production uses entity ownership and
version collectors instead. Explicit case expectations, including the user-chosen
per-run cleanup captures, remain unchanged (`effects.md`, `refs.md`).

**Folders:** `packages/compiler/tests/` (built), `features/*/*.test.ts` and
`optimize/*.test.ts` _(planned)_.

## Files

| File | What it does |
| --- | --- |
| `tests/cases/coverage.test.ts` | Programs that mix concepts, from the lists of what was not covered yet |
| `tests/reference/transform.ts` | Turns modules into reference modules: decides which bindings need a slot; `toReferenceModules` links untouched inputs before cross-file source-use proofs (built on `yuku`: `Project`, `walk`, `b`, `print`) |
| `tests/reference/runtime.ts` | Runs the reference: re-renders everything, keeps slots per component instance |
| `tests/reference/sources.ts` | Independent source state, readiness values, JSON fetches and promise reads |
| `tests/reference/readiness.ts` | Source-aware expressions, imports and module derivations |
| `tests/reference/preparation.ts` | Atomic initial preparation without DOM, shared position matching with distinct duplicate-key occurrences, and active source collection |
| `tests/reference/reads.ts` | Dependency queries using yuku bindings and references |
| `tests/reference/callbacks.ts` | Detects function boundaries so callback creation does not read its captures |
| `tests/reference/closures.ts` | State in helper and factory closures: a dependency cell per invocation, recorded when a created function reads the binding |
| `tests/reference/ast.ts` | Shared yuku AST builders for the test transforms |
| `tests/reference/typescript.ts` | Lowers TypeScript with TypeScript itself (`typescript/sync`), so the reference shares no lowering with the compiler |
| `tests/reference/syntax-rules.ts` | The reference's own rules for methods that only read and literals that update field by field |
| `tests/delivery/adopt.test.ts` | A browser adopting the compiler's server HTML through `mount` |
| `tests/delivery/views.test.ts` | Every case's server build rendered with markers and without: the plain HTML must be the marked HTML without its comments, or both renders throw the same error (`server.md`, "Server build"). Until 2026-12-12 it compared with the browser's build on the string document. Minutes; runs in the `cases` job. `CASES=core,refs` picks case files |
| `tests/harness/case.ts` | The `Case` and `Step` types, optional `check(container, observation)` assertions, and `defer(name)` for async cases |
| `tests/harness/run.ts` | `behaves(name, case)`: runs the case on the reference and on a compiler, compares after each step. An exception in an event handler fails the run (the DOM only reports it as a window `error` event). `disposeRuns()` cleans up after a failed run |
| `tests/harness/server-functions.ts` | Server function client modules, generated from `define.function` files by the framework's own generator |
| `tests/harness/compilers.ts` | The compilers a case can run on; `COMPILER=next` (default) is `packages/compiler`, `COMPILER=old` is `packages/compiler` |
| `tests/harness/compile-worker.ts` | Optional separate-process old compilation for cases that can synchronously loop |
| `tests/harness/serialize.ts` | The visible DOM as a comparable string |
| `tests/harness/requests.ts` | Queued JSON responses/rejections and normalized request history |
| `tests/harness/installed.ts` | Node's lookup of a package over a case's files, used by the reference and the compilers alike. A case installs a package by giving it files under `./node_modules/<name>/` |
| `tests/cases/<page>.test.ts` | One file per wiki page; holds that page's "Cases to test". A page with many cases may split them by topic as `<page>.<topic>.test.ts` (`state-and-derived.memos.test.ts`); every case file starts with its page's name |
| `tests/generator/program.ts` | fast-check arbitraries: a random program as plain data (state, derived values, views, buttons, clicks) |
| `tests/generator/print.ts` | Prints a program as `App.tsx` and its steps; checks it parses with yuku's `parse` |
| `tests/generator/generated.test.ts` | Runs random programs, shrinks a failure, reports it with a seed |
| `tests/generator/corpus.test.ts` | Runs every saved failure in `tests/corpus/` |
| `tests/generator/components.test.ts` | Generated named/member/factory tags, keyed state, symbol/rest props, key order and HTML/SVG destinations; compares both renderers and independently asserts text, namespace and retained DOM |
| `tests/generator/sources.test.ts` | Random programs with sources, checked without a compiler: answered late or inline from the start, they must end on the same page (`sources.md`) |

Run them with `bun test` in `packages/compiler` (no build needed), or one file:
`bun test cases/handlers`. Generated programs: `FC_RUNS=200 bun test generator`
(default 25), `FC_SEED=<seed>` to repeat a run, `SAVE_CORPUS=1` to keep the shrunk
failure. Cases run on the compiler by default; `COMPILER=old` runs them on the
old compiler instead (`plan.md` tracks how many pass). Unit tests of compiler stages live next
to the code (`src/**/*.test.ts`); `bun test src` runs only those.

`REFERENCE_ONLY=1 bun test cases` runs the reference without compiling. Use it to
develop the oracle, then run each new case in the default comparison mode before
calling the slice finished. That writes both `tests/out/<case>/reference/App.tsx`
and the compiler's `tests/out/<case>/next/App.tsx` (plus any additional modules;
`COMPILER=old` writes `old/` instead). A compiler rejection is a recorded failure:
`next/ERROR.txt` holds its message in place of the output. Runtime or assertion
failures still leave both versions available to inspect. Each run replaces its
case's folder, so `tests/out` only shows the last run of each case. The CI `cases`
job uploads the whole folder as the `cases-output` artifact
(`gh run download <id> --repo amiheretheophilus/auwla -n cases-output -D packages/compiler/tests/out`),
so every case's output can be read without running all cases locally. Each case's
optional `check` runs after mount (observation 0) and after each step, on both
renderers in the default mode. The ported regressions use it to assert known text
and DOM identity independently of the comparison, so two wrong renderers cannot
agree unnoticed. On PowerShell, set `$env:REFERENCE_ONLY = '1'` before the command;
remove it with `Remove-Item Env:REFERENCE_ONLY` to restore comparisons.

`COMPILED_ONLY=1` is the opposite: compiled code with each case's own `check`, and no reference. It is for the time in which a
new rule is in the compiler and not yet in the reference. A case counts once both agree.

A case with routes sets `url`, the page's starting location; each observation then records the
location too, and each run gets a fresh route runtime (`routes.md`, "Testing").

Cases may provide extra `modules` for imports. Steps include `respond` (JSON body
and optional HTTP status), `rejectRequest`, and `reject` for a named `defer`.
`{ advance: ms }` lets time pass: a case with this step runs on Bun's fake timers
from before its modules load, so `setTimeout` and `setInterval` callbacks fire
only when a step advances the clock (the timer cases in `cases/state-and-derived.callbacks.test.ts`).
The DOM preload keeps Bun's native timers, so fake timers work with happy-dom.
Each run owns and disposes its module work, sources and transport. Relative and
same-origin absolute request URLs compare by path and query. Use `--timeout 30000`
when this machine is busy; the default five-second per-case timeout can expire.

A case can set `compileTimeoutMs` to isolate old compilation with an OS-enforced
deadline. `COMPILER_TIMEOUT_MS` overrides it for a selected diagnostic run. This
handles synchronous compiler loops, which prevent Bun's test timer from firing.
A deadline is reported as failure; it never skips or passes a fixture. The
recursive JSX-helper case uses 15,000 ms. The child receives the same module text
and compile options as the ordinary adapter, and emits JSON only when compilation
finishes. This deadline is containment for debugging, not a performance benchmark.

## What it does

Checks that compiled output behaves like plain JavaScript, without listing every
JavaScript case by hand.

## The idea

The right answer comes from JavaScript itself: "every expression that we can see it
effect in the console means we need to see it on the ui" (`../rules.md`, rule 10).
So every test compares the compiled component with a **reference renderer** that is
deliberately simple and slow, implementing JavaScript and the user's agreed
reactivity rules.

**The old compiler does not define correctness.** It is a comparison target and a
performance baseline. Its failures expose bugs the rewrite must fix; they are
never expected failures for the compiler. All valid-JavaScript cases, including
the 19 that currently fail on the old compiler, must pass on the new compiler.
The test reference can also contain bugs: when it disagrees with JavaScript or an
agreed rule, fix the reference rather than copying its mistake into the compiler.

Phase 9's linking cases exposed invalid wrapping of live export specifiers and
eager namespace snapshots during cyclic module initialization. The reference
keeps specifiers native and freezes namespace descriptor snapshots after static
imports finish, before mounting or handlers. It shares no linking code with the
compiler. Prototype checks compare with an uncompiled native-module control,
accounting for Bun's host-specific namespace prototype (`linking.md`).

Discarded calls to local components and stable identifier aliases use an isolated
reference setup instance, including calls from handlers. They run once and
dispose their cleanup immediately, without mounting markup. The new native and
comparison assertions in `features/components/root.test.ts` retain canonical
alias identity, authored root-factory overrides and independent setup lifetimes
(`components.md`). The initial handler comparison exposed the oracle's missing
setup context; its expectations were preserved.

The memo slice adds six comparisons in `cases/state-and-derived.memos.test.ts` and direct native
execution checks in `src/features/derived/dom.test.ts`. Shared-builder cases caught
a feedback loop in the reference: co-written outputs must be internal to the
computation, with input snapshots captured after the statement finishes. The
reference transform/runtime were corrected with those expectations unchanged;
details and current compiler boundaries are on `state-and-derived.md`.

Stored JSX exposed another reference setup bug: a settling render repeated a new
initializer after a later body assignment changed its input. `finishSetup` seeds
only newly created memo snapshots at the end of the component body, before refs
and effects. The explicit creation-time-value assertion remains unchanged.
The five affected reference files pass 200 cases. The scoped conditional generator
passes 200 programs with seed 20261021 after stored-value support. The unchanged
full generator still fails on lists; its nonempty-list regression is preserved as
`tests/corpus/generated-20261023.json` for Phase 5.

**The reference shares no code with the compiler.** It used to run the compiler's TypeScript
lowering (`parseModule`) and import two of its rules (`callOnlyReads`, `literalFields`). A bug in
shared code is in both, so comparisons agree and see nothing; a review found such bugs in namespace
functions, merged type-only names and string enum aliases. Now TypeScript itself lowers the
reference's input (`tests/reference/typescript.ts`, through the native compiler's `typescript/sync`
API, TypeScript 7.1), and the reference writes its own rules (`tests/reference/syntax-rules.ts`).
Only `export =` and `import x = require()` get the compiler's meaning first, by syntax, since
`tsc` drops them from ES modules. Optimizations are checked against the general path, which is
emitted separately, and against explicit expectations where both could share a mistake
(`row-reuse.dom.test.ts` lists which callbacks may be cached).

## Layers

`bench/dom/compare.ts` can compare two the compiler revisions with their matching
runtimes (`--before-compiler=next`, or `compiler_ref` in `bench-quick.yml`). This
keeps new runtime helpers paired with the compiler that emits them. Local
`--validate-only` runs every snapshot correctness gate without timing or replacing
timing reports; the same-run ABBA workflow supplies timing evidence.

Runtime ownership GC checks hold recovery callbacks without running them and
assert that completed payloads can be collected. Their bounded collection and
weak-reference probes run in fresh timer tasks: warm JavaScriptCore continuation
frames can conservatively retain retired locals even without a rooted JavaScript
heap path. The release assertions stay unchanged, and a queued strong-reference
control must remain alive through the same collection attempts. Run computation
checks before retention checks as well as in isolation when changing this fixture.

1. **Reference renderer** (`tests/reference/`). Test-only: the framework never
   renders this way. After every step it calls every component again. The component
   body is setup code, so only derivations are computed again:
   - every `let x` / `const x` is a `memo`: computed again when a deep copy of
     its inputs changes, together with the body statements that build it (with no
     inputs it is computed once), until an actual later assignment takes control;
   - a prop captured or reassigned by a callback has a live `prop` slot;
   - destructured aliases follow the same rule, with one native pattern
     evaluation per changed input;
   - every other body statement is setup and runs once, after its inputs are ready.

   A statement that calls something with a value (`x.anything()`, `f(x)`) runs inside
   `$ctx.observe`, which deep-copies the value before and compares it after. The
   reference uses no method list: it sees what really happened. If the statement
   changed the value, it builds it from then on.

   Actual synchronous callback reads and writes are recorded by the reference
   slots. This discovers immediate callback dependencies without a host API name
   list. Module reads remain native live bindings, recorded through `$captureRead`;
   native assignment targets preserve logical assignment and postfix results.
   Readiness is checked when a body callback is invoked, not when it is stored.
   `cases/state-and-derived.callbacks.test.ts` owns the callback regression cases; their rules and
   old-compiler failures live on `state-and-derived.md`.

   DOM nodes are kept between renders, matched by authored JSX site, position, key
   and tag, so refs,
   typed text and focus survive; each render updates their props and order. After
   that, refs are installed and effects run, and the app renders again until nothing
   changes. Component calls are matched to their instance the same way.

   Separate JSX branches own separate nodes even when their tags match. A key on
   a returned root also participates in matching. Unchanged authored children leave
   imperative DOM work intact. Effects compare inputs after refs mount and save
   them after their synchronous writes, so they do not immediately re-trigger
   themselves. Removing an effect also schedules another pass for cleanup writes.
   Creating/discarding a prepared component or tearing down a ref also schedules
   another pass, so setup/cleanup writes reach earlier readers even when the
   visible pending fallback stays identical.
   Ten passes without settling is an error, never a silently accepted result.
   The harness disposes apps and removes DOM even after a failed assertion or a
   failed compiled mount.

   That is `state-and-derived.md`, `refs.md` and `effects.md`, executable.

   Sources, ordinary `Group` policies and the first atomic `suspend` lifecycle
   cases now have an independently asserted baseline (`sources.md`). That page
   lists verified cases and remaining gaps. Routing and SSR are not modeled. JSX and TypeScript
   are lowered by Bun's transpiler, because yuku's `strip` drops `enum` instead of
   converting it.
2. **Comparison tests.** A case is a component and a list of events. After the first
   render and after each event, the compiled DOM must equal the reference DOM.
3. **Generated programs.** `fast-check` builds random components from JavaScript
   building blocks: literals, operators, aliasing, closures, destructuring, method
   calls, mutation, control flow, async, JSX shapes. A failure shrinks to the
   smallest program that still fails. That program is saved to `tests/corpus/` and
   runs in every later run.
4. **Feature tests** next to each feature, for its graph and plan facts.
5. **Optimizations on and off.** Every case and generated program that compares
   the compiler runs with passes enabled and with `optimize: false`; both must
   match the reference and each other. Output stays in separate `next/` and
   `next-general/` folders (`optimize.md`). Old-compiler and reference-only runs,
   including the source/readiness generator for later phases, retain their
   existing selection.
   A third mode, **delivered**, renders the case on the server first, from its own copy of the
   modules (`next-delivered-server/`), with `defer` and requests that never settle there, as in
   another process. The browser then adopts that HTML (`delivery.md`, "Adopting existing nodes"),
   and every step must match the reference. Adoption must report no mismatch (since 2026-12-11):
   one means the server's program and the browser's disagree, though the page ends right. Two
   kinds of page are exceptions, where rebuilding is right: one whose tree HTML cannot hold (a
   `<p>` a component put in a `<p>`, a child in an `<input>`), seen as parsed HTML whose tags differ
   from the server's (`treeOf`); and one with an SVG `foreignObject`, whose HTML happy-dom parses
   as SVG.
   `DELIVERED=0` leaves this mode out.
6. **Strict checks.** A compile error on valid input already fails a case. Explicit
   checks for newly introduced `try`/`catch`/`finally` and output parsing with
   yuku's `parse` are still planned for the compiler adapter. Imported output
   currently has to parse through Bun to run.
7. **Acceptance.** The old suites (root `tests/`, package tests, Vite, the Conduit
   flows) run against the compiler through a switch,
   `bun test --preload ./test-support/compiler.ts <file>`. When they all pass, the old
   compiler is deleted.

   The switch gives `compile` and `compileModules` to the compiler. The old entry points that
   compile a program and that the compiler does not provide yet (`compileModulesDetailed`, which
   `packages/vite` calls, `compileDetailed`, `experimentalCompilePackage`, `compileServerPage`,
   `emitInitialHtml`) throw "… is not on the compiler yet". Until 2026-11-10 they ran the old
   compiler, so a Vite test passing under the preload was evidence about the old compiler (found by
   a review). They move with `packages/vite`, once the compiler has Vite's result contract
   (`applicationRoot`, `maps`, `metadata`, `hydrationCapabilities`). Parsers, diagnostics and the
   server-function transforms are not program compilers and stay the old compiler's.

   First run, 2026-11-06, on the 199 root files that import the public compiler, one file at a
   time: **1,060 pass, 826 fail, 57 files clean.** The switch does not reach the 103 files that
   test `packages/compiler/src/…` or no compiler at all. Sorted by each failing test's failing line:

   | Tests | What the failing line checks | Can it pass? |
   | --- | --- | --- |
   | 329 | the old compiler's generated text, or a snapshot of it | Never, on any rewrite |
   | 94 | an error the old compiler raises for a program the compiler accepts | Only if we choose to refuse that program |
   | 91 | the old internal signature, such as `App('App', null, [{ items }])` or `button.onclick` | Never, as written |
   | 31 | hydration, not built yet | Yes |
   | 277 | anything else, which includes real bugs and counts of old internal work | Each read one by one |
   | 3 | syntax the compiler does not parse, of which TSRX is by decision | No |

   It has already found real bugs: `style={…}`, `class={[…]}` and `innerHTML` were written as plain
   attributes, and the reference shared the mistake, so comparisons could not see it. The decisions it
   raises are in `../open-issues.md`.

   Second run, 2026-11-16, same 199 files: **779 pass, 1,111 fail, 40 files clean.** The totals do not
   compare with the first run: since 2026-11-10 the old program entry points throw, so 350 tests that
   passed through the old compiler now fail by design. 272 call `compileModulesDetailed`, mostly the
   old hydration plans (`initial-*.test.ts`) and Vite's metadata; 78 call `experimentalCompilePackage`,
   the old package artifact (the compiler packages through `packageLibrary`). The other 761 (826 in
   the first run), sorted by failing line:

   | Tests | What the failing line checks |
   | --- | --- |
   | 263 | the old compiler's generated text (236) or a snapshot of it (27) |
   | 99 | an error the old compiler raises |
   | 73 | the old internal signature (`App('App', null, [{ items }])`, `button.onclick`, `form.onsubmit`) |
   | 326 | anything else |

   Of the last group, 62 failing lines in 30 files check what the page shows or what was called. Each
   file was run and read; none shows a compiler bug. They are, by cause:

   - positional props (`function Row(item)`), not kept (`../decisions.md`, 2026-11-16; now a compile
     error, `components.md`, "Rules"): `m9`, `m10`,
     `r21-children`, `r22-components`, `r24-jsx`, `recent-fixes-and-gated-maps`;
   - effects running after their owner commits (`effects.md`), where the old test checked
     synchronously: `effect-cleanup-consumption`, `r26-effect`, `recent-fixes-and-gated-maps`;
   - a navigation outside a handler showing at the scheduled update (`r47-router-runtime`; with a
     synchronous scheduler the compiler shows what the test expects);
   - a binding following its initializer until it is reassigned, per instance and per binding
     (`writable-initializers`; `state-and-derived.md`, approved 2026-10-20);
   - content kept while its source reloads staying as committed (`retained-content`; the reference
     agrees), and an unmounted owner aborting unshared fetches (`sources.md`);
   - globals, or getters on `Object.prototype` and `Array.prototype`, edited outside any compiled call
     (`list-journal-fallback`, `lightweight-inline-rows`, `owned-fallback-batching`,
     `owner-refresh-coalescing`, `opaque-pull-prelude`; `../open-issues.md`);
   - module state isolated per request in a browser build (`ssr-cell-lowering`); the compiler
     isolates server builds (`server.md`, "Request isolation");
   - the old hydration markers and node creation (`hydration-*`, `positional-list-hydration`,
     `list-text-concat-cache`, `m8`), and the old `commitWrites` access paths (`m55`);
   - a test reading the root it already appended, a fragment that is then empty
     (`compiled-preparation`).

   The rest of the group counts the old compiler's internal work through probes of its runtime helpers
   (`createListRegion`, `markDirtySubtree`, entity ids such as `App/when0`), or renders through a probe
   whose own side effect turns off row reuse (`list-row-calculations`). One reference gap came out of
   it: a source read inside a JSX spread (`{...{ value: user.name }}`) was not guarded, so the reference
   threw while loading. It now waits with its element (`$spread`, `tests/reference/runtime.ts`); two
   cases in `tests/cases/sources.test.ts` cover it, and both fail on the old compiler.

   **The Vite suite on the compiler** (`AUWLA_COMPILER=next`, 2026-11-16), each file alone: 142 pass,
   46 fail, 91 skipped; the skipped ones look only for Chrome, and `AUWLA_CHROME_PATH` set to Edge runs
   them. Fixed from it, each with a test: literal boolean attributes (`core.md`, "Dynamic attribute
   values"), route types (`routes.md`, "Route types"), a base on a runtime with no location yet
   (`routes.md`, "Base path"), a Worker's bindings and a server built on its own (`server.md`,
   "Delivery and runtimes"), and a dev server page linking the client's stylesheets. By decision:
   fixtures declaring no server folder find no server functions (2026-11-12), the removed
   `compilePackages` option, TSRX, and the old hydration payload and generated text. Still missing:
   `.auwla/server-config.d.ts` (service and request-state types). The user then put the old
   compiler's deletion first (2026-11-17), since the old plugin's architecture (delivery modules for
   each runtime in `packages/vite`) was shaping the fixes; the Vite suite is read again after it.

   **Read again on the single plugin** (2026-11-17, step 3 of the deletion). Fixed in the compiler,
   each with a test there: a client module importing the server folder by its path
   (`server.md`), `.auwla/server-config.d.ts` (`server.md`, "Server types"), a lazy route's
   stylesheets in development (`project.md`, "Lazy route stylesheets"), and a linked package's
   config error naming it (`project.md`, "Native packages"). In the plugin: source maps naming
   files, and a missing entry reported. Tests changed by decision: fixtures declare their server
   folder (2026-11-12); `if` attributes became conditionals (2026-11-17); TSRX components became
   TSX; old-compiler output checks in `vite-adapter.test.ts` became behavior checks or were dropped
   where `next-plugin.test.ts` covers them; module-state cells are automatic in a server build
   (`server.md`, "Request isolation"); `server-pages-example.test.ts` was removed (it ran an
   example, rule 16). A write to a `const` compiles and throws at run time as JavaScript does, so
   the old compile error for it is gone. The runtime trace test is skipped with devtools (FINALIZE).
   Passing on the single plugin: `vite-adapter`, `next-plugin`, `cli`, `native-host`,
   `native-package*`, `next-hmr-browser`, `hmr-browser`, `dev-recovery`, `fullstack-ssr-isolation`
   and JSX+'s Vite tests. Nothing on this list is open (2026-11-23).

   Fixed since (2026-11-23): `$forms` pending while its action's request waits, and
   `optimistic({ source })` protecting the live requests themselves (`server-pages`,
   `live-streaming`, `live-notes-effects`; values handed on whole, `sources.md`). The two live tests
   now build their own app (`vite/tests/support/notes-app.ts`) instead of running
   `examples/fieldnotes`. `server-pages` stream mode passes since the stream-regions fix. The
   Worker's second `hono` after a component edit (`cloudflare-host`, dev): the browser environment
   resolved the server's `hono` to its own pre-bundled copy under `.vite/deps`, which the Vite host
   took for a project file and compiled into the server program; anything resolved into Vite's
   `cacheDir` is now a package (`vite/src/host.ts`, `host.test.ts`). `dev-recovery-browser`: a
   failed server build was heard only in the terminal. Now the open page gets Vite's overlay
   while its requests keep reaching the last working backend, a new page load gets the error page
   (`serverBuildFailed`, decided once per update in `plugin.ts`, served by `dev.ts`), and the fix
   reloads the page; a deleted file and modules the build no longer reaches are invalidated too,
   so an importer can't still load the deleted file's last transform. Its component syntax case
   timed out once under load and passed on each rerun; watch it.

   Fixed since (2026-11-22): hydrated facade sources (`fullstack-browser`), a test change by the
   documented API: a POST server function returns a promise, tracked as `$read(postVote(id))`
   (`docs/05-data.md`, "`$track(promise)` is unsupported"), and its result is guarded by a flag,
   since `lastVote !== null` reads the payload, which a failed vote does not have (its initial
   error follows the error policy). It now also checks the failed vote's rollback. Lazy route navigation with `Group`, refs and effects
   (`lazy-route-browser`). The server's program compiled the lazy page with readiness and the
   browser's without, so its HTML did not fit and hydration mounted the page again (`sources.md`,
   "The server's program compiles a component as the browser's does"). Its clock step now checks
   that a global changed outside compiled code is not polled, and shows at the next mount
   (`handlers.md`, "State a package keeps").

   **The examples on the compiler** (2026-11-18, step 5). `examples/stress-lab`'s own tests compile
   with the compiler: 164 of 175 pass. They found three bugs, fixed with cases: edits through
   `Object.values(…)`'s result (`handlers.md`), `refresh()` of a `$read` whose promise a `const`
   names (`sources.md`, "Refreshing a promise"), and the resource from `runtime.$fetch` (found by the
   size audit, `sources.md`). One expectation follows the 2026-10-20 rule (an untouched local copy of
   a prop follows a new version). With its locked packages installed (`bun install` in the example,
   2026-11-18), all 175 pass. The SSR cases now assert that hydration reports no mismatch, which
   found two adoption bugs (`delivery.md`, "Adopting existing nodes"), and the array-literal edit
   found one more (`handlers.md`, "Edits through a literal"). Four read a `zustand` store's state,
   which lives in the package's closure; they pass since calls on a package's value notify its
   readers (`handlers.md`, "State a package keeps"; `../decisions.md`, 2026-11-18). A failed
   server request now shows its own message after hydration (`../decisions.md`, 2026-11-18).

   **The old compiler's tests deleted** (2026-11-17, step 4). First, its programs were recorded
   once more from the root suite (`MEMO_DOM_CORPUS`, 2,967 tests passing on it): 1,679 programs,
   of which the 1,634 with markup and no TSRX are kept, inputs only (about 1 MB), in
   `packages/compiler/tests/corpus/old-programs.json` for the replay below. Then went: the 241
   root files importing the old compiler, their snapshots and fixtures, the acceptance switch
   (`test-support/compiler.ts`), `test-support/package-artifacts.ts`, the harness's
   `COMPILER=old` and its isolated compile worker. In `packages/server`, the tests of the old
   compiler's SSR writer tier and initial-delivery contracts went (`writer`, `initial-request`,
   `initial-delivery`); two behaviours of the server itself moved to `relative-fetch.test.ts`; the
   rest (`parity`, `markers`, `render`, `delivery`, `exit-review`, `pages`, and those using the
   parity harness) now compile with the compiler, and found two bugs: HTML attribute names kept
   their case in a server's DOM (`core.md`, "Dynamic attribute values"), and a passive server page's
   progress tracked only the old marker ranges (`server.md`, "Server pages"). Changed by decision
   there: `if` attributes became conditionals, roots are named by component key, adoption markers
   replace `aw:l:`/`aw:w:`, and an effect runs after its refs mount (`effects.md`).
   `server/functions.test.ts` states the contract it used to compare with the old compiler.

   **Replaying the old tests' programs** (`tests/corpus/replay.test.ts`). Reading 277 assertions one
   by one is slow, and many check the old compiler's internal work. Their programs are what matters.
   `MEMO_DOM_CORPUS=<dir>` makes the old compiler record every program it compiles, so one run of the
   root suite on it gave 1,679 programs, now kept in `old-programs.json`
   (`CORPUS=tests/corpus/old-programs.json bun test tests/corpus`). The replay runs each on the compiler and the reference,
   clicking and typing into whatever the source shows listening, twice, and comparing every step.
   Programs that need their original test's props or globals, or use the clock, compare nothing.

   | Run | Same | Differ |
   | --- | --- | --- |
   | First | 746 | 158, nearly all from the replay itself (a module imported twice kept its state) |
   | After fixing the replay and the bugs below | 973 | 2 (of the programs reached before a stall) |
   | Whole corpus, after the second round of fixes | 1,205 | 5 |

   Bugs it found, each now a case: the reference wrote `value` before `type` and kept `data-a` and
   `DATA-A` apart; the compiler let an earlier `data-x={n}` overwrite a later `DATA-X`, did not trim a
   literal `class`, and read `.status` of a resource from `runtime.$fetch` as a field of its data
   (`sources.md`). A getter returning module state lost an edit through `store.list.push`
   (`handlers.md`). The second round: an optional link under a source read (`forms.result?.photos.map`)
   no longer skipped the rest of its chain; a source held in an object or array literal was read
   before it committed; and a row's edit of module state (`todo.done = …` over a module-level
   `todos`) never updated the page (`sources.md`, `handlers.md`).

   The five left: four positional props (`../open-issues.md`), and a `refresh()` after the promise's
   input changed, where the compiler agrees with the old test and the reference does not
   (`sources.md`, "Known limits of the reference"). Also not compared: an effect returning a value
   that is not a function, which the compiler rejects at run time; a `$fetch` POST at render, which
   it rejects at compile time; animation libraries, which edit their targets on animation frames
   (the clock), and which the compiler sees only at the call (`linking.md`); custom elements, whose
   names can be defined once per process; and one program that recurses forever on a click.

The first cases are the **Cases to test** section of each concept page, written in
`tests/cases/<page>.test.ts`. Each one is a case the old compiler rejects or shows
wrong, or behaviour it must keep. The earlier 83-case comparison (`9d98d41`) gave
64 pass and 19 fail on the old compiler, each failure a bug listed on its page. Those 83 cases
run on the reference; its explicit text and node-identity checks pass. The 33 added
cases port the root regressions for written values, derived literals, prop writes,
visible effects, keys and reactive refs (existing cases cover overlapping forms).
The source slice adds 27 cases (`sources.md`), with 18 passing and 9 failing on
the old compiler; an async-helper regression also checks that `return await`
remains valid. These are separate from the earlier 83-case comparison above.
The atomic slice adds 14 cases: 8 pass and 6 fail on the old compiler, with both
generated versions available for every case. Eleven further atomic lifecycle
cases compare branch discovery, keyed drafts, nested/shared error policies,
module ownership, remounting and failed-input recovery: 6 pass and 5 fail on the old compiler.
The keyed-draft assertion first exposed a reference settling bug; it passes after
the fix and then exposes a missing setup write notification in the old output.
Four recovery assertions also caught stale failure retention in the reference;
they pass after the fix and expose corresponding failures in the old compiler.
The mixed class/state/JSX slice adds twenty cases: fourteen on
`state-and-derived.md` (old compiler: thirteen pass, one fails) and six on
`components.md` (three pass, three fail). Every case has explicit assertions;
nineteen have both generated versions and one is rejected by the old compiler.
Reference snapshots inspect data descriptors without invoking unused getters,
and track static and symbol-backed data. The assertions first caught three
reference gaps, then exposed the old compiler's four failures.
Nineteen further spread/rest/tag/recursion cases add exact array/object copy
mutations, shallow aliases, rest declarations/parameters/props, JSX spread children,
native/member/factory tags, and recursive components/helpers. The old compiler
passes five and fails fourteen (including one bounded compilation timeout).
Thirteen have paired output; five reject before emit and one times out. The
reference's two component identity/classification bugs were fixed without changing
the assertions. A review added the `$fetch(null)` case, four source
destructuring cases and five cases of sources inside ordinary JavaScript
(`sources.md`). All 185 reference cases pass; package `bun check` passes for 25 files. This is
still reference development, not permission to start the compiler.
The old compiler has about 305 distinct `auwla:` messages. Most are internal
invariants or contracts of the framework's own APIs (`route-to`, `$routed`, `Group`,
`page()`, `mount()`, server functions); those stay. Only messages that reject
ordinary JavaScript become cases.

The 2026-10-20 callback decision is verified by 22 explicit callback cases, all
passing on the reference and failing on the old compiler, with paired output for
each. Exact differences and remaining coverage live on `state-and-derived.md`.
All 219 current reference cases pass, with a clean package type check (42 files).
The 200 generated source programs also passed during this slice.

## Running

Phase 3 also runs `tests/generator/state.test.ts`: it uses the original program
generator, filtering only views to text/adjacent text. Numbers, arrays, objects,
derivations, builders, actions and clicks remain generated. **200 programs pass
with seed 20261021.** This is separate coverage, not a pass of the full generator.
The unchanged `tests/generator/generated.test.ts` first failed on JSX inside a
conditional (`tests/corpus/generated-20261021.json`), now passing after the
expression-conditional slice. A rerun with seed 20261022 stops on a Phase 5 list
expression, saved as `tests/corpus/generated-20261022.json`. Preserve both programs
and all expectations; the full generator has not passed.
By the user-approved phase ordering, 200 full-generator programs are required
after conditional/list support at the Phase 5 exit.

Phase 4 adds `tests/generator/conditionals.test.ts`, using the unchanged program
generator with only list views filtered out. It retains text, adjacent, ternary
and logical JSX views and all state/actions. **200 programs pass with seed
20261021.** This run found a resolver bug: assignment RHS members were incorrectly
recorded as property writes, merging unrelated replay groups. The minimized
program is `tests/corpus/conditional-state-20261021.json` and passes unchanged
after the fix. This scoped run does not replace the Phase 5 full-generator gate.

- Tests import `src` directly. No build is needed before running them.
- Run `bun check` in `packages/compiler`, rather than at the repository root,
  where unrelated generated example output is included.
- `bun run test:changed` _(planned)_ maps `git diff` to feature folders and runs only
  their tests, plus a small generated batch. A change in `core/` runs everything,
  but on CI. Features never import each other, so the mapping can be trusted.
- The local generated budget is small, for a slow machine. CI runs a large one.

### Where tests run

**The local machine first.** CI is only for a batch that is slow on the
development machine: one that takes seconds to minutes, not milliseconds.

| Run locally, on every change | Time here | 
| --- | --- |
| `bun check` in `packages/compiler` | ~1 s |
| the unit tests of the touched feature (`bun test src/features/<name>`, `src/core/<stage>`) | seconds |
| the case files the change affects (`COMPILER=next bun test tests/cases/<file>`), and with `REFERENCE_ONLY=1` when the reference changed | seconds to ~1 min each |
| runtime tests a runtime change affects (`bun test ./packages/runtime/tests/<file>`) | seconds |

| Run on CI, by hand, when needed | Time here | On CI |
| --- | --- | --- |
| every case on the compiler, through the phase gate | ~10 min | ~30 s |
| every case on the reference | ~5 min | ~20 s |
| the generators at 200 programs | ~5 min | ~45 s |
| all unit and runtime tests at once | ~1 min | ~15 s |
| the root tests (`suite=root`, `bun test --parallel=2 ./tests`) | do not run here | not yet timed |
| gate 1's packed starter on Linux, macOS and Windows (`packed.yml`, `bun run test:packed`) | ~4 min (Windows only) | not yet timed |

`bun run test:packed` (`packages/create-auwla/e2e/packed.test.ts`) packs the packages, creates the
full-stack starter from `auwla-create`'s tarball outside the repository, installs it from the
tarballs with npm and with Bun, and uses the built Node and Bun servers in a browser for over a
minute. It needs the network and minutes, so it is not in `bun run test`; run it locally before
a release, and on `packed.yml` for the other systems.

A plain `bun test ./tests` shares one process, fails five files that pass alone and dies asking
for 34 GB. Packages need `--isolate` for the same reason, which their `test` scripts have. In the
runtime, a file that imports `src/hot` switches hot replacement on for the whole process, and the
files run in another order on Linux than on Windows, so two tests failed on CI alone (2026-12-30).

**Browser tests from an agent's shell** (2026-11-22). Started from the agent's Git Bash tool,
Edge exits at once with code 0 and Puppeteer reports "Failed to launch the browser process: Code:
0", so every browser test fails there before it runs. The same command from PowerShell (or a
normal terminal) launches it: `pages.app.test.ts` and `websocket.app.test.ts`, which failed that
way, pass 11 of 11. Run browser tests from PowerShell, with `AUWLA_CHROME_PATH` and
`PUPPETEER_EXECUTABLE_PATH` set to Edge.

Reach for CI when one of these is due: at a phase exit, after a change to shared
machinery (the reference oracle, the graph, the derived-value planner, the
runtime), or before reporting a step as verified across the suite. Not after
every edit.

The workflow is `.github/workflows/compiler.yml`. It never runs on push;
start it by hand, choosing a suite (`all`, `cases`, `reference`, `generators`,
`unit`):

```sh
gh workflow run compiler.yml --repo snrraptopack/memo-exp --ref main -f suite=cases
gh run list --repo snrraptopack/memo-exp --workflow compiler.yml --limit 1
gh run watch <id> --repo snrraptopack/memo-exp --exit-status
```

The `cases` job keeps its log as an artifact for 3 days
(`gh run download <id> -n cases-log`). The repository is public, so standard
GitHub-hosted runners are not billed; running by hand still keeps CI for the
checks that need it.

`scripts/phase-gate.ts` applies the rule of `plan.md`, "How progress is measured":
a case may fail on the compiler only with a "from Phase N" error. It prints the
pass and fail counts, and how many cases wait for each phase.

CI also catches what the local machine can hide. On 2026-10-24 a compiled case
loaded locally only because a stray React install resolved leftover JSX; on CI it
failed to load. The pipeline now refuses to emit JSX at all.
- **Performance** uses `bench/`, not CI:
  1. A local run checks that the benchmarks pass their correctness gates. Local
     timings are noisy and are not compared.
  2. The user then runs `bench/` on a different machine. Those numbers are the ones
     compared against the baseline below.

Phase 6 adds local test-DOM checks of the unchanged Octane inline-row and DOM
component-row sources (`src/features/components/bench.test.ts`). They verify
1,000-row creation, updates, retained identity, selection/removal and disposal
through the real `mount` API. These are correctness observations, not the pinned
browser benchmark gates. The VM can select the rewrite with
`bun run bench:octane --compiler=packages/compiler/src/index.ts`; the report
records the selected compiler, including in a before/after comparison.

## Performance baseline

The user-supplied `auwla-benchmark-report-874c826.md` (2026-10-25) compares the old
compiler and the compiler at the same commit `874c8261`, with identical runtime
sources for Octane. Both passed the browser correctness/identity gates, but the
old compiler had the lower median in all 24 operations. In that run it ranked
3/10 and the compiler 10/10. The new update-style matrix hit V8 OOM, so its
missing timings are failures to complete, not zeros. The report does not prove
the cause of the OOM. Sequential DOM runs and the non-counterbalanced Octane
order limit precise ratio claims; the rewrite has not met the performance gate.

The follow-up audit adds checks across three boundaries that the earlier passing
suite did not establish: native observations of key order/symbols/namespaces;
failed construction and recovery while existing owners stay mounted; and payload
liveness plus bounded deferred work. Component generation now varies symbol
labels and rest-key order alongside retained state, plus standard/custom tags
consumed independently through component, helper, stored and dynamic forms in
HTML/SVG. Counts describe those tested combinations, not universal JavaScript
coverage. Timing must be remeasured after the fixes; no OOM resolution or speed
improvement follows from passing these checks alone.

The agreed old-compiler floor remains `d6e678b`: 8 CPUs and 8 GiB on an AMD EPYC
VM, Chrome Headless Shell 149. The compiler must beat it on the same benchmarks
(`../decisions.md`, 2026-10-19):

- **Octane** (ten frameworks, canonical and keyed reorder): overall average rank
  3.146, second after ripple (1.667), ahead of Solid (3.854).
- **js-framework**, ms: run 4.9, replace 9.3, update 0.4, select 0.1, swap 0.6,
  runlots 43.7, clear 50.1.
- **The `bun run bench` DOM matrices** (module, component and mixed state; mutable
  and immutable updates).
- **Compiled third-party runtime:**
  - zero idle renders;
  - 128 update renders for 128 writes in the local and fetch cases;
  - the shared case records 16,384 update renders for 128 writes. That is a known
    precision gap, for `optimize/reason-routing.ts`.

