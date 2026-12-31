# Benchmarks

## List correctness in a browser

Run `bun run --cwd packages/runtime build` and `bun bench/ui-bench/check.ts`
from the root. Set `PUPPETEER_EXECUTABLE_PATH` if Chromium is outside the
listed locations. The check records DOM operations, focus, listener behavior
and tree visits. It takes no timing samples. See [the results](../wiki6/status.md).

## A server under load, and hostile input

See [soak](./soak/README.md): a built app with many live tabs for hours, and what an attacker would send.

## On the benchmark VM: one command

From the repository root, with Git, Node (>= 24.11), Bun and Chrome or
Chromium installed:

```sh
git pull
bun install --frozen-lockfile
bun run bench:vm
```

`bench:vm` (`vm.ts`) builds the packages and runs, compiled by the compiler:

1. the DOM suite: auwla against vanilla JS, with component and inline
   rows, every state placement, and mutable/immutable updates (`dom/`);
2. the navigation suite: an app with component routes, compiled with and without
   the route-regions pass and with no pass at all (`navigation/`);
3. the pinned Octane suite: auwla against nine frameworks (`octane/`).
   Its dependencies and Chromium are installed on first use.

Every report lands in one folder, `bench/results/<time>-<commit>/`,
with a summary in its `README.md`. Send that folder back. The run leaves the
checkout clean, so the next `git pull` works.

| Command | What it does |
|---|---|
| `bun run bench:vm` | everything, timed |
| `bun run bench:vm --quick` | correctness gates only, and one Octane sample: a check that it all runs |
| `bun run bench:vm --only=dom` | only the DOM suite (or `--only=navigation`, `--only=octane`) |
| `bun run bench:vm --before-ref=d6e678b` | also time the baseline commit side by side, with its own compiler (DOM ABBA comparison and Octane before/after columns) |
| `bun run bench:vm --compiler=<entry>` | the same with a snapshot compiler's `src/index.ts`, for reference |
| `bun run bench:vm --no-build` | skip `bun run build` |

The same command runs on a GitHub runner, started by hand
(`.github/workflows/bench.yml`; its inputs mirror the options above):

```sh
gh workflow run bench.yml --repo amiheretheophilus/auwla --ref compiler-rewrite -f mode=full -f only=all
gh run download <id> --repo amiheretheophilus/auwla -n bench-results
```

A shared runner is noisier than the VM: compare columns within one run, not
numbers across runs. The run's summary page shows the results table.

The builds use this checkout's compiler (`packages/compiler`). A snapshot compiler,
selected with `BENCH_COMPILER=<entry>` (`load-compiler.ts`), writes beside it instead of over
it: `dom/compiled-*.custom.ts`, `dom/state-placement-results.custom.md` and
`octane/auwla/dist.custom/`. The old compiler was deleted with Phase 10's exit; a
baseline commit that has it, such as `d6e678b`, brings it along through `--before-ref`.

`bun run bench:size:html` builds stable authored fixtures through the production
Vite HTML pipeline and reports HTML, all emitted JavaScript and separately
compressed sizes in `bench/package-size/dist/html/results.{json,md}`. Static
and larger composed static pages must emit zero JS assets. Interactive fixtures
remain alongside them so static pruning cannot hide the current runtime cost.
The mixed fixtures compare one and sixty static cards around the same counter,
including the ordinary JS-entry DOM-creation build of each authored graph.
The direct binding fixtures repeat this comparison for a host root with local
events and state, including initial counter HTML and growing static content.
Counter fixtures also record the ordinary DOM-creation target. Binding-helper
overhead and the existing interactive runtime are included in the measurements.

Each benchmark is a self-contained suite with its runner, sources, methodology,
latest measurements, limits, and interpretation.

| Suite | Command | Measures |
|---|---|---|
| [`dom`](./dom/) | `bun run bench` | End-to-end list operations in real Chromium |
| [`native`](./native/) | `bun bench/native/run.ts` | A messaging app on a real Android phone: opening pages, going back, scrolling long lists |
| [`emitted`](./emitted/) | `bun bench/emitted/compare.ts <baseline checkout>` | Which bench and example modules a compiler change alters, and how their runtime observations moved; identical output cannot change a timing |
| [`server`](./server/) | `bun run bench:server` | Requests per second of routes and server functions, beside Bun, Elysia, Hono and Node |
| [`meta-frameworks`](./meta-frameworks/) | `bun run bench:meta` | Requests per second and memory of whole apps, beside Next.js, Nuxt, SolidStart, SvelteKit and TanStack Start, on Node and Bun |
| [`effects`](./effects/) | `bun run bench:effects` | Production receiver-bounded versus root invalidation |
| [`invalidation`](./invalidation/) | `bun run bench:invalidation` | Dirty-reason mask update-evaluation prototype |
| [`linker`](./linker/) | `bun run bench:linker` | Cross-module compiler/linker throughput |
| [`lifecycle`](./lifecycle/) | `bun run bench:lifecycle` | Production cleanup ownership and entity teardown |
| [`children`](./children/) | `bun run bench:children` | Production component children mount/update overhead |
| [`components`](./components/) | `bun run bench:components` | Same-file versus linked component runtime/compiler cost |
| [`local-state`](./local-state/) | `bun run bench:local-state` | Module versus instance collection row ownership |
| [`local-derived`](./local-derived/) | `bun run bench:local-derived` | Dependency-selected component-local derivation replay |
| [`jsx`](./jsx/) | `bun run bench:jsx` | Specialized versus ordered-spread authored JSX paths |
| [`router`](./router/) | `bun run bench:router` | Cached, warm-varied, construction, and runtime routing paths |
| [`package-size`](./package-size/) | `bun run bench:size` | Built package and real todo browser bundle size |
| [`frameworks`](./frameworks/) | `bun run bench:frameworks` | Current framework update-completion scenarios |
| [`octane`](./octane/) | `bun run bench:octane` | Pinned upstream js-framework and keyed-reorder suites, including auwla |
| [`application`](./frameworks/application/) | `bun run bench:application` | Structured cross-framework application workflows |

Numbers are machine-local and must be compared using repeated processes on the
same machine. A mechanism-level benchmark is not evidence of end-to-end
application improvement; each suite README states what is excluded.

The DOM suite owns generated files under `dom/dist/`. Its `build.ts` also
refreshes the tracked compiled component and inline-row sources before each run.
