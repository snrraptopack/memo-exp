# Plan

Each slice ends with its tests, a commit and a push. Tick a slice with its commit.

- [x] **0. Gate.** The external benchmark as an Auwla scenario: `bench:ssr:throughput`
  (`bench/ssr/throughput.ts`, `table-1000/`), its HTML checked against `expected.ts`, written by
  hand from the data, before timing. Baseline here: 65 renders/s marked, 107 plain.
- [ ] **1. Audit** (`audit.md`). Every node the server creates or reads today: compiled output,
  runtime (value slots, lists, conditionals, content regions, head, transitions, leave), router,
  data, server (session, streaming, submit guard). For each, what replaces it.
- [ ] **2. Server runtime core.** View records, text and attribute escaping, element semantics
  moved from `StringElement` (its tests transfer), the writer with creation markers, numbering
  ids in fields.
- [ ] **3. Compiler: server views for templates and primitive sites**, at a component root, in a
  server build. With it, the oracle harness: a compiled program rendered through today's string
  DOM and through its server view, HTML compared with and without markers. Gate: the simple
  cases byte-identical.
- [ ] **4. Child slots.** Render values, component values, arrays, keyed and row lists,
  conditionals, sources and `Group`.
- [ ] **5. Session.** `render`, `renderToString` and streaming on views; settlement updates;
  streamed regions from records.
- [ ] **6. Router, pages, head, content regions, forms, ids, transitions.**
- [ ] **7. Delete the string DOM.** All suites; the bench; times for the VM.
