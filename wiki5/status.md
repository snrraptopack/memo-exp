# Status

Branch `ssr-renderer`, from `main` at `b1090740`.

## Done

- The design (`design.md`), accepted 2026-12-11, the plan (`plan.md`) and the audit (`audit.md`).
- Slice 0: `bench:ssr:throughput`, gated by `table-1000/expected.ts`. Baseline here: 65 renders/s
  marked, 107 plain.
- Slice 2: views. A view compiles its template once per namespace into constant strings and
  operations (`server/src/view.ts`); static start tags come from a `StringElement`, so they match
  by construction. Holes are numbered in document order, every template node one hole. Element
  records are `StringElement`s with no children of their own, written by the browser's setters;
  `StringElement.openTag` was split from its body for them. Views print numbers only while the
  session writes them (`writingCreations`). `stringTier()` moved to `view.ts`, whose
  `ServerDocument` clones views. Tests: `server/tests/view.test.ts` (9), and the string-document,
  markers, parity, render and stream-regions suites unchanged (34).

- Slice 3: the compiler's server views. A program compiled with `routedEnvironment: 'server'`
  clones views (`emitViewNodes`, `core/emit/template.ts`). A text site writes its hole
  (`_view.t`, `viewSlot`, `viewFuse`) and makes no node; an element with sites gets a record
  (`_view.e`), a region its anchor (`_view.a`). Each site node is declared as navigation, so one
  nothing reads is dropped, in branches, rows and render values too. Route runs are not folded on
  the server (holes are not siblings). The browser's program makes a numbered fragment for each
  root that is a text or a region; a view template counts them (`fragments`) and `cloneView`
  takes their numbers, found when an early-return component's numbers were one short.
  Streaming walks a view through `streamParts`: its root elements as numbered parts and its holes'
  contents (a bridge until slice 6). The oracle is `compiler/tests/delivery/views.test.ts`:
  1,001 cases that render give the same HTML both ways; four are excluded because their two
  builds differ before any view is written. The delivered cases report no new adoption mismatch.
  The server, root SSR, stress-lab and Vite server-page suites pass. Bench: 113 renders/s
  marked (65 before), 135 plain (107); rows still go through region code over anchors.
- Found and fixed on the way: `vite/tests/server-pages.test.ts` failed on `main` too, as its
  `@auwla/server` alias turned the generated `@auwla/server/ws-bun` import into a path under
  `index.ts`. Two tests rendered a server build outside the server's document (`request-dom`,
  `exit-review`); they now render it through `renderToString`.

- The delivered mode asserts no adoption mismatch (design, gate 1; `compiler/tests/harness/
  compilers.ts`). The mismatches it found predate this branch, and are fixed:
  - A `<table><tr>` parses with a `<tbody>`; adoption removes a wrapper the parser added
    (`withoutImpliedWrapper`, also `<colgroup>`).
  - A template root that is an empty text (`<!--[N.r/-->`) or a region's placeholder (removed by
    its region, never written) had no node to take, so the whole template was built again and its
    other roots reported. Adoption makes those two new (`adoptTemplate`).
  - The string document lowercased SVG names (`<foreignobject>`); a foreign element keeps its case
    (`tagInfo`). happy-dom still parses a `foreignObject`'s HTML as SVG, so such a page is
    exempt, as is a page whose tree HTML cannot hold (a `<p>` in a `<p>`), where rebuilding is
    right.
  - In the full case run here, five cases in `linking.installed` and `routes.lazy` failed under
    load (one stalled 362 s) and pass on their own; not from this branch.
- `test-support/dom.ts`: Bun's `FormData` ignores a form given to it, so a `$forms` submit in the
  DOM tests sent no fields (`adopt.test.ts` failed on `main`). The preload's `FormData` stays Bun's
  and reads a form's fields through happy-dom's.

- Slice 4: every suite renders the server's build. A browser program on a server's document now
  throws, naming `routedEnvironment: 'server'` (`refuseBrowserProgram`, `runtime/src/markup.ts`).
  Only a test comparing the two builds may render one there, inside `withBrowserPrograms`
  (`@auwla/server/internal`); the LinkeDOM tier has no views and stays the browser build's oracle.
  - The build-time page run (`planInitialRender`, `features/delivery`) compiles and runs the
    server's build, only when it runs, with an incremental cache of its own beside the browser
    build's (`IncrementalCache.serverRun`), so a dev rebuild compiles again only what changed.
  - Suites that rendered a browser build on the server now compile both builds: the parity
    harness (`compileFixture`), `render.test`, `markers.test`, `adopt.test`, stress-lab's
    `ssr.test` and jsx-plus's `style-scopes.test`.
  - The runtime's own programs clone views on a server (`rendersViews`, `runtime/src/view.ts`):
    `Transition`, and a dynamic string tag (`hostProgram`, `components.ts`), whose browser side
    now clones a template too, so both sides take one creation. `<head>`'s holder is a fragment.
    No server render builds a string-DOM element any more, except a native form action's
    hidden fields, appended to the form's record (design, item 5).
  - Found by the Vite built tests: `<head>` in a component gave the server no tags, because a
    view has no child nodes. A view lists its top-level elements (`ServerView.elements`), which
    `head.ts` reads (`features/head/head.test.ts`).
  - Checks: server 427, compiler delivery and features 1,782 (with the views gate), root 162,
    runtime 285, stress-lab 175, jsx-plus style scopes 33, Vite built and server-page files run
    one by one, the throughput and HTTP bench gates.
- Failures found by slice 4's checks that predate it, now fixed:
  - The router's base path is a module global, so a built app loaded after
    `vite/tests/base-path-built` in one process rendered "outside router basePath '/app'". A
    runtime given a base keeps it (`noteOwnBasePath`, `router/src/own-routes.ts`). A server's
    renders are given their application's base, and a server page renders at `/`. The route
    table was global the same way: the router keeps each by its base, and a render given a base
    matches with that one (`routeTableAt`), so two applications hosted in one process keep their
    own routes.
  - A live WebSocket below a base path or behind a proxy answered 405: the request derived for
    the base lost the handshake's mark (`carrySocketUpgrade` carries every mark). The built tests
    serve with `websocket`. `live-streaming` watches the live socket's frames instead of HTTP.
  - The CLI's Vercel tests run each built Function on its runtime: `vercel-node` under Node, which
    `crossws`' Node adapter needs, `vercel-bun` under Bun.
  - `bench/ssr/http.ts`: since N1 a resolve-mode answer waits for the render, so cancellation and
    disconnect stream, and a passed deadline answers 500.
  - `features/stale` failed after the views gate in one process: a case's `setInterval` kept firing
    after its render, and each run of that app's code checked the data foreign code can touch, so
    it saw the edit the stale test expects nobody to see. The gate renders on fake timers, cleared
    after each case.

- Slice 5, first step: value slots are region records (`ViewRegion`, `runtime/src/view-region.ts`),
  printed by the view: no anchors, no moved rows. Rows are regions. Shared with the browser on the
  way, each measured under Node 26 here: stored JSX and presentations carry what they hold in a
  private field instead of a `WeakMap`, which cut `rowIdentity` from a fifth of the render to 1%; a
  list's first reconciliation builds no lookup; a reserved number builds its id only when read.
  Found while timing: each server render queued a build-scope microtask, which kept the render's
  runtime alive until the caller's job ended (decisions, 2026-12-12).
  - The table under Node 26 here, with encoding: 1.7 ms marked (11.5 ms at the start of the
    branch, 3.9 ms before this step). Timings here vary by 2× with load; the VM decides.
  - Checks: views gate and features 1,783, server 431, runtime 287, root 162, Vite built and
    server pages 23, stress-lab SSR 5, jsx-plus style scopes 33, the bench gates. One full server
    run failed `live-refresh` "two people never share a check" once; it passed alone and in two
    full runs after.
  - Then: a view carries the numbering it was cloned under (`ServerView.c`), so its sites reserve
    without looking up the active environment again; an unnumbered render reserves nothing; an
    unnumbered region mounts without a closure; empty end texts and region labels are constants.
  - Then: conditionals are records too (`ViewCond`, `runtime/src/view-cond.ts`), `Group` and
    sources with them: the branch's nodes between the two comments, which take their creation
    numbers as the browser's do. A view test compares it with `createCondRegion` through an update
    in place, a swap and a disposal, numbered and not. Checks: views gate and features 1,783,
    server 434, runtime 287, root 162, Vite built and server pages 23, the bench gate.
  - Found on the way: a trace's `startTime` was `performance.timeOrigin + performance.now()`,
    which drifts from `Date.now()` as a process runs; a full server run here failed its bound. It
    is the wall clock at the end less the duration now, tested with a drifted monotonic clock.
  - Then: a fused text holding an object is a record too (`ViewFused`, `runtime/src/view.ts`): a
    region per part, each reserving its number in the order the browser's slots do; the texts
    the browser creates between them come from the text's own document, so they take none.
    The views gate gives each case 180 s: a first module build under load once took 28 s, and the
    case it timed out ran its `finally` into the next, failing that one too. Checks: views gate
    and features 1,783, server 435, runtime 287, root 162, the bench gate.
  - Then: every compiled slot is a record, so no compiled site asks for an anchor (`_view.a`).
    A row list is the browser's `rowList` with no anchor (`ViewRows`, `viewRowList`); a slot written
    on every update (`viewRegion`), a route outlet (`viewRouteSlot`) and a conditional's value
    branch (`viewValueBranch`) are regions. The runtime's own programs (a host element's children,
    a native component, `Transition`, `<head>`) make their server side through `view-bridge.ts`,
    one call each, so browser bundles carry no view code: a browser entry using them is 54 bytes
    smaller minified than before and 15 larger gzipped. A region shows the live contents of the fragment a program
    left its nodes in, found by a suspended section that stayed on its fallback (`pages.test.ts`).
    View tests compare each with the browser's path: row lists through moves, removals, an empty
    list and new rows; route outlets; value branches; a program that changes its fragment.
    Within that, the row list's checks for a server's list cost 25 bytes gzipped (decisions).
    Checks: views gate and features 1,785, server 439 (view tests 19), runtime 287, router 192,
    root 162, Vite built and server pages 24 (3 skipped without Chrome), stress-lab SSR 5,
    jsx-plus style scopes 33, the bench gate.
  - Found by a review of `04f084af`, fixed in `41a21d14`: a base with a trailing slash
    (`basePath: '/app/'`) rendered an empty `<main>`, as the route table was looked up by the raw
    string (from `109acf9d`); and a list's rows written straight in a `<table>` lost what was
    typed in the first before hydration, as the parser's `<tbody>` was taken for the row
    (`withinImpliedWrapper`, `adoption.ts`). The two-application base-path test fails when run from
    the repository root, whose preload gives the process a browser `window` at `/`: the router
    takes that as the browser's location, outside the base. A server has no `window`; the test
    belongs to the server package, where it passes.
  - Then: a component that renders nothing returns an empty view on a server (`emptyView`), which
    takes the number the browser's empty fragment takes. Found by a probe of every string node a
    server render still makes, over the views gate, the server suite, root and stress-lab; what
    remains is prepared regions (`Group`, `suspend`) and the data package's presentations.
  - Found on the way: since `283a1f2d` the build's run of a page that mounts its own root
    (`mount('root', App)` in `App.tsx`) found no root, as the server's build dropped the call,
    so that page shipped its browser program instead of its HTML. The server's build names it,
    `entryRoot(App)`, without evaluating the target. `src/core` was outside the views gate's
    command; it runs with it now (`bun test tests/delivery src`), which also found
    `project/incremental.ts` missing from its wiki page. Checks: compiler `src` and delivery
    2,444 (1 skipped), server 439, runtime 287, root 162.
  - Then: a prepared region (`Group`, `suspend`) is a record on a server (`ViewPrepared`,
    `server/src/view.ts`). Its decisions stay one function (`createPreparedRegion`); only its
    range differs, today's two comments in a browser (`domRange`), the record on a server, made
    through the bridge (`viewPrepared`), numbered as the browser's holder, comments and each
    draft's fragment are. The data package's presentations and an opaque component share one
    content holder (`createContentHolder`), a view on a server. A view test compares the record
    with the browser's range through its fallback, a failed draft kept off the page, that draft
    published, and disposal; another, a published draft whose request fails before its
    activation, taken back off the page and published again. A browser entry using components,
    lists, prepared regions and the data package's suspend values: 120 bytes smaller minified, 48
    larger gzipped, 30 larger with brotli (decisions). Checks: server 441 (view tests 21), data
    229, runtime 287, root 162.
  - Found on the way, by the Cloudflare Worker test: since `c66a7307` gave each render its
    application's base, a page request outside the base (`/` for an app at `/demo/`) reached a
    router that refused it, a 500. It is Not Found, by the router's own rule (`withinBasePath`).
    Checks: server 442, router 192, Vite Cloudflare host 4, base path built, server pages, native
    host, live SSR built, root 162.
  - A server page's HTML is a leaf record (`ViewHtml`, `server/src/view.ts`), numbered as the
    slot's creation that shows it. `htmlWriter` is one method; `StringHtmlChunk`, the unused text
    and class writers and the session's initial-binding switch are gone. The stream-region tests
    render pages on the server's document (`stringTier()`). Checks: server 442, root 162,
    stress-lab 5, Vite server pages, progressive server pages, live SSR built.
  - The server program's document is not numbered (`rendersNodes`, `session.ts`), and a route's
    location signal is made when first read (`router/src/runtime.ts`). Table, fastest of five on
    this machine: 1.77 → 1.61 ms marked, 1.33 → 1.29 ms plain. Checks: server 442, router 193,
    compiler views gate and src 2,443, root 162, stress-lab 5.
  - A text hole holding a string prints in the view's loop, without the checks for what else a
    hole holds. Disposal builds an abort error only for what still waits: a route preparation or
    history retry (`router/src/runtime.ts`), a render publication (`render-readiness.ts`). Table:
    1.61 → 1.58 ms marked, 1.31 → 1.24 ms plain. Browser bytes: +20 raw, +19 gzip, −15 brotli.
    Checks: server 442, runtime 289, router 193, compiler delivery 1,029, root 162.
  - Found on the way, by the linear-growth test failing in every full compiler run: two
    classification queries grew with the square of the module (`139f5bc8`).
  - Slice 7, first step: an element record is the server's own (`ViewElement`,
    `element-record.ts`), not a string document element. The browser's setters still write it
    through the Element API it answers; it holds only what replaces its template's children and what
    a program appends after them. A native form's hidden fields are records too, made by the server
    program's document (`ServerDocument.createElement`) and appended to the form's. Escaping, tag
    names and the listener count moved with it; the string document imports them. A view test
    renders a form given a server function both ways, and a second action taking the first one's
    fields back. Checks: server 443 (view tests 22), compiler delivery 1,029, root 162,
    stress-lab 5, Vite server pages, progressive pages, live SSR built, native host, Cloudflare
    host, base path built.
  - What the server still creates as string document nodes, found by making the server's document
    record every node creation across the server, delivery, root, stress-lab and Vite built suites:
    in server programs, only those hidden fields (records now). Every other one came from a test's
    browser program, the oracle. No compiler case's server program asks a view for an anchor
    (`a(k)`, 0 of 4,160 programs).
  - Slice 7, second step: the oracle goes. The views gate renders each case's server build with
    markers and without, and the plain HTML must be the marked HTML without its comments; a case
    that cannot render synchronously must throw the same error both ways (four do: a text-only
    root, three routes read before their preparation). 1,016 pass. The server's view tests expect
    literal HTML, what the oracle printed, with their branches as views where the browser's
    programs made nodes through the document. `withBrowserPrograms` and `rendersBrowserPrograms`
    are gone: a server's document refuses every browser program, and is never numbered.
  - Slice 7, third step: anchors go. A dev server build noted its sites for the devtools, and each
    note asked a text for its anchor (`_view.a(k)`), so a dev server rendered texts through
    anchors and production through holes; a server build notes none now (`template.test.ts`). A
    view declares a text or region's node as `NO_NODE` (`core/emit/locals.ts`), dropped unread or
    the compile fails. `a(k)`, `HoleContainer` and the region's fragment holder (`holderOf`) are
    gone. Checks: views gate 1,016, compiler src 1,421 (two timeouts under load, which pass
    alone), server 440, runtime 289.
  - Found on the way: a progressive page mounted in the browser never filled in. A compiled
    page's regions are numbered (`[2v:1r0v:0`), and the runtime's `updatePageRegions` looked for
    marker ranges only, as the stream bootstrap did before 2026-11-22; it finds the marker now
    (`tests/progressive-page-content.test.ts` failed before). `pages.test.ts` checks that each
    region's HTML starts with its marker. Browser bytes: −294 raw, −115 gzip, −75 brotli.
  - Slice 7, fourth step: the string document is deleted. The server's document (`ServerDocument`,
    `server/src/view.ts`) clones views, makes records for the elements a program makes itself and
    writes a page's HTML; asked for a text, a comment or a fragment it throws, naming the server
    build. The creation-number writer moved to `creation-numbers.ts`, and a render's nodes are
    `ServerNode`s (`element-record.ts`). Streaming has one path, numbered elements: the marker
    ranges it looked for in a page without numbers were the old compiler's, and a server
    program's comments are text in its views, so none was found. The stream bootstrap, sent with
    every streamed page, lost its marker-range search: 3,520 → 2,310 bytes, 1,191 → 972 gzip,
    1,007 → 803 brotli. The string document's serialization tests are view tests now (raw text in
    any case, a title, SVG names, an optgroup's options); its tree tests went with its tree.
  - Slice 7's exit checks, run here: compiler cases 1,016 (delivered mode, no adoption mismatch),
    compiler delivery 1,033 (views gate and adoption), compiler src 2,471 (two 5 s timeouts under
    load, which pass alone), server 436, runtime 289, root 163, stress-lab 175 (from the root,
    whose preload gives it a DOM), Vite server pages, progressive pages (dev and production, in
    Edge: `AUWLA_CHROME_PATH`), live SSR built, native host, Cloudflare host, base path built. The
    bench gate (`bench:ssr:throughput --quick`) prints `expected.ts`'s HTML.
  - Where the table's time goes after `429f79b6` (Node 26, 1.58 ms marked): building the list 31%
    (each row's mount 16.5%: its two text slots 5.7%, its clone 4.2%, its `<tr>` record 3.3%;
    reconciling the keys 5.5%), printing 22%, encoding the string 18%, disposal 6%, the session
    4%. No single cost is left above 6%. A hand-written writer for the row, patched in, prints the
    same bytes about 0.3 ms faster, the ceiling for compiled writers (design item 2). Lighter
    element records save at most the record's 3.3%: the browser's setters must still write them
    through the Element API (decisions, 2026-12-11), so item 5 is needed for slice 7, not for speed.
    What remains is the per-row machinery the server shares with the browser (a program instance,
    a creation scope, a keyed entry per row). Design item 3's "a row with no state is just its
    values array" is the step that removes it.
  - Before, at slice 5's start (Node 26 profile): building 37% (each row's mount 20%: its
    view, its `<tr>` record as a `StringElement`, two sites; the list 8%), printing 24% (the view's
    segment interpreter, the record's start tag), encoding the string 17% (the ideal writer pays it
    too), disposal 7%. Against the hand-written writer timed beside it the table is about 6× slower
    (0.47 ms and 2.8 ms under today's load). Reaching the target needs design items 2 and 5:
    compiled writers for views, and element records that are not `StringElement`s.
  - A review of `fb3e5f2d` (in Edge), two fixes. Rows a list puts straight in a `<table>`,
    followed by a static row: the `<tbody>` the parser opens holds both, adoption pooled it as the
    first row's node, and the static row was made again, losing what was typed in it. Collection
    now removes the parser's wrapper; a `<tbody>` the program made is marked `<!--[N^-->`. A
    region streamed inside an `<svg>`: its `<template>` parsed `<g>` as HTML, in the bootstrap and
    in a mounted page's updater. The server now sends an svg region inside an `<svg>`. Tests:
    `compiler/tests/delivery/adopt.test.ts`, `server/tests/stream-regions.test.ts`,
    `server/tests/serve.test.ts`, `tests/progressive-page-content.test.ts`.
  - The user's harness on `fb3e5f2d` (Node 22, 1,000 rows, HTML byte-identical to 0.1.3's):
    695 renders/s marked (p50 1.22 ms), 861 plain (0.98 ms), against 91 and 94 for 0.1.3; Vue
    2,793, Svelte 2,584, Solid 2,464 (p50 about 0.32 ms). Its profile: the row list's region set
    up and disposed per render (`show`, `dispose`, `reconcile`), 12% in the collector.
  - Stateless rows as values (design item 3, decisions 2026-12-13): a stored value whose sites a
    primitive can fill is kept as its values and printed through one shared view per template.
    With the interpreter's plain-tag paths, the table on this machine went from 1.27 to 0.87 ms
    marked and from 1.03 to 0.71 plain (p50). The views gate renders every case printed and
    mounted and requires the same bytes. What is left (print path profile): encoding 21%,
    printing 35% (the fill and its records 9%, the interpreter 8–9%), building 22% (reconciling
    the keys 8%, a region per row). The interpreter prints a row in about 176 ns, a hand writer
    in 80–100 ns. Commit `8040b9aa` holds the review fixes above; its message repeats the one
    before it by mistake.
  - The user's harness on `2a05c3dc` (Node 22, old and new side by side, two passes): 972–976
    renders/s marked (p50 0.92 ms) against 820–875 for `fb3e5f2d`, 1,154–1,192 plain (0.79 ms)
    against 1,029–1,061; about 13–15%, HTML byte-identical. Vue 2,620–3,148, Svelte 2,521–2,962,
    Solid 2,855–2,872. In `render`: `show` gone, `reconcile` 13.4% with what it calls (from
    `writeList`), printing a region's rows 15.2%, the view writer 13.7%, building `rows[]` and
    `values[]` 7.7%, the escape 4.9%, one captured record per row 4.9%; GC 10%.
  - A review of `2a05c3dc` (in Edge), two streaming fixes: a made `<tbody>` was streamed as `[N`
    while its marker says `[N^`, so it stayed loading; a first row straight in a `<table>` follows
    its marker inside the parser's `<tbody>`, and the patch replaced that wrapper, rows after it
    included. Tests: `server/tests/serve.test.ts`, `server/tests/stream-regions.test.ts`,
    `tests/streamed-table-regions-browser.test.ts` (Edge, both readers).

## Known, for later slices

- Event-only elements get records; a record only for elements whose HTML a site changes.
- Printed rows exclude events, refs and conditionals, and a list compiled as a row list
  (`viewRowList`, `.map` over state) still mounts each row.

## Next

The user times the table on the VM (`bun run bench:ssr:throughput`, after building the
packages). Done since `2a05c3dc` (decisions, 2026-12-13): a list's first write keeps printable
rows as their values; printed rows are written by compiled writers (design item 2); constant HTML
is one flat string per segment.

How to measure on this machine, which drifts with heat: `bench/ssr/dist/ab3.ts` (gitignored)
interleaves two server builds render by render (`packages/server/dist` and a copy in `dist-b`),
each with its own instance of the app, since a template caches the view a server compiles from
it. A side-by-side run of 700 ms rounds was too noisy to rank changes of 10%.

Where the table's time goes now (profile, 2026-12-13): encoding the string about a third, the
writer's texts (escape) and records, the row values the app's `Array.from` builds, the list's
first write. Left: compiled row lists (`viewRowList`, `.map` over state) still mount each row.

- **2026-12-15 (Slice 2):** `PrintPlan` reuses `ViewElement` records per hole (`element-record.ts`, `reset()`), class-only elements without static attributes or form handling use `classTag(k, value, nextStatic)` directly and omit leading empty `statics[0]` (`sites.ts`, `render-value.ts`, `server/src/view.ts`), server builds omit `watchShown`, `ViewRegion.writeFirstRows` caches program metadata and defers `operations()` lazily, `writtenText`/`writtenInitialText` and `printedRowsHtml` reduce call frames and string pieces, and `RenderSession` creates its `AbortController` lazily.
  - Local `table-1000` (400-render stage probe on this machine): `1,448.1 → 1,013.3 µs` marked (`serialize 435.9 → 304.2`, `encode 583.8 → 372.8`, `session+dispose 182.9 → 126.3`), `1,158.2 → 788.0 µs` plain (`serialize 412.9 → 226.1`, `encode 357.5 → 266.8`, `session+dispose 150.8 → 113.6`); `bench:ssr:throughput --quick`: `724 → 761` renders/s marked, `930 → 1,253` plain, matching `expected.ts`.
  - Checks: `runtime` 84/84, `server` 64/64, `compiler` structure/template/render-value 15/15, `views.test.ts` 1,018/1,018, and all 3 `bun check` builds passed.
- **2026-12-15 (Slice 4):** `RenderSession` instantiates `routeRuntime`, `dataRuntime`, and `creationIds` lazily via `runWithLazyRouteRuntime` (`packages/router`) and `runWithLazyDataRuntime` (`packages/data`), shares a singleton `stringTier(true)` with a no-op scheduler for synchronous `renderToString`, `emitPrintedWriter` emits single-expression `TemplateLiteral` concatenations, `printedRowsHtml` pre-flattens marker `head`/`tail` once per list, `classTag` fast-paths cached empty/falsy classes before hole lookup, and `ViewRegion.writeFirstRows` pre-sizes arrays when `length <= 4096`.
  - Local `table-1000` (400-render stage probe on this machine): `create+dispose` `126.3 → 29.8 µs` marked / `113.6 → 37.9 µs` plain; `serialize` `304.2 → 195.6 µs` marked / `226.1 → 206.4 µs` plain; `encode` `372.8 → 340.6 µs` marked / `266.8 → 219.0 µs` plain; `bench:ssr:throughput --quick`: `761 → 1,126` renders/s marked (`p50 0.726 ms`), `1,253 → 1,364` plain (`p50 0.564 ms`), matching `expected.ts`.
  - Checks: `runtime`, `router`, `data`, `compiler`, and `server` builds + type-checks passed; `server` 66/66, `runtime` 85/85, `router` 70/70, `data` 39/39, `compiler` structure/template 13/13, and `views.test.ts` 1,018/1,018 passed.
- **2026-12-15 (Slice 5):** Server `.map` / `Array.from` text sites with arrow expression bodies returning printable JSX now emit `createPrintedList`, writing captures directly into one flat buffer (`FlatRenderList`) instead of allocating per-row `RenderValue` / `CapturedRender` / row-array triples; `PrintedProgram.write` accepts a 7th `offset` parameter (`_o = 0`); `ViewRegion.writeFlatList` records `flatRows` in O(1) without a second pass (materializing lazily on update or bailout); and `flatRowsHtml` prints directly from the flat buffer in a single stride loop.
  - Local `table-1000` (400-render stage probe on this machine): total `439.2 µs` marked (`session+dispose 39.9`, `mount 368.6 → 82.1`, `serialize 195.6 → 148.4`, `encode 340.6 → 168.8`), total `408.3 µs` plain (`session+dispose 38.8`, `mount 390.1 → 74.9`, `serialize 206.4 → 177.1`, `encode 219.0 → 117.6`); `bench:ssr:throughput --quick`: `1,126 → 2,654` renders/s marked (`p50 0.279 ms`), `1,364 → 3,589` plain (`p50 0.217 ms`), matching `expected.ts`.
  - Checks: `runtime`, `compiler`, and `server` type-checks + builds passed; `runtime` 85/85, `server` 69/69, `compiler` structure/template 14/14, and `views.test.ts` 1,018/1,018 passed.
