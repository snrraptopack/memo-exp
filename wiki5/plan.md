# Plan

Each slice ends with its tests, a commit and a push. Tick a slice with its commit.

- [x] **0. Gate.** The external benchmark as an Auwla scenario: `bench:ssr:throughput`
  (`bench/ssr/throughput.ts`, `table-1000/`), its HTML checked against `expected.ts`, written by
  hand from the data, before timing. Baseline here: 65 renders/s marked, 107 plain.
- [x] **1. Audit** (`audit.md`).
- [x] **2. Views in the server package.** `runtime/src/view.ts` (`cloneView`, `viewSlot`,
  `viewFuse`), `server/src/view.ts` (`ViewNode`, `HoleContainer`, the tier's document),
  `server/tests/view.test.ts` (9 cases against the string document). A view: a template's server record, holes in an array,
  a compiled writer, its creation number in a field, written with the markers and empty-text
  addresses today's text nodes get. Element records for elements with dynamic sites, run by the
  browser's setters. Hole anchors for region code. Unit tests against the string DOM's output.
- [x] **3. Compiler: server views.** In a program compiled with `routedEnvironment: 'server'`,
  templates become views and sites write holes or records (`template.ts`, `sites.ts`,
  `writeValue`). The oracle harness (`compiler/tests/delivery/views.test.ts`): each compiler case
  rendered on the server through the browser program on the string DOM (today) and through the
  server program, HTML compared with and without markers.
- [x] **4. Every suite on views.** Delivered-mode cases with no adoption mismatch, root SSR
  tests, `packages/server`, stress-lab, Vite built tests. Rendering a browser program on the
  server is an error naming the option (moved from slice 3: `adopt.test.ts` and the delivered
  harness still render browser programs there). The string DOM's elements go, except records and
  a form's hidden fields, which go with element semantics (slice 7).
- [x] **5. Regions as records.** Value slots, lists, row lists, conditionals, prepared regions,
  pages: server records with no anchors, sharing the browser's decisions (what a value shows,
  row identity, reconciliation, numbering). The bench target is not reached: 1.58 ms marked here
  against 0.5 ms; the steps left are design items 2 and 3 (`status.md`, "Known, for later slices").
- [x] **6. Streaming from records**, and the session without the string document. A view gives
  streaming its root elements and its records' contents (`streamParts`); the marker-range path
  went with slice 7.
- [x] **7. Delete the string DOM.** All suites; the bench; times for the VM.
