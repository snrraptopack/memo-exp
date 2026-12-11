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
- Failures that predate this slice, not from rendering, left for their owners:
  - `vite/tests/base-path-built` sets the router's base path, a module global
    (`setApplicationBasePath`), and every built app loaded after it in the same process renders
    "outside router basePath '/app'"; run alone, each passes.
  - `base-path-built` and `reload-data-built` serve with `Bun.serve` without `websocket`, so
    `/_aw/live` answers 405 or 500. `live-streaming` (it needs `AUWLA_CHROME_PATH` here) expects
    live reads multiplexed over HTTP, which now go over the WebSocket. Its notes app lacked the
    `@auwla/server/ws-bun` alias; added.
  - The CLI's `vercel-node` test loads a Node bundle under Bun, which `crossws`' Node adapter
    refuses; `vercel-bun` times out here.
  - `bench/ssr/http.ts` "feed cancellation": the render completes after the reader cancels
    (`aborted` expected), on this branch's base too.
  - `features/stale` waits a fixed 1.5 s for its check, which a loaded run can exceed.

## Known, for later slices

- Event-only elements get records; a record only for elements whose HTML a site changes.
- Records are `StringElement`s, and a form's hidden fields are appended to its record as
  elements: element semantics move to runtime helpers before the string DOM goes (design, item 5).

## Next

Slice 5.
