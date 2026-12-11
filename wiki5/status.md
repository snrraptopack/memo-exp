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

## Known, for later slices

- Event-only elements get records; a record only for elements whose HTML a site changes.

## Next

Slice 4.
