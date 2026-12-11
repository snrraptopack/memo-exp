# Plan

Each slice ends with its tests, a commit and a push. Tick a slice with its commit.

- [ ] **0. Gates.** The external benchmark as an Auwla scenario in `bench/ssr` (the table, its
  data, an HTML equality check against a known output, renders per second). An oracle harness
  that renders a compiled program through today's string DOM and through the new writer and
  compares the HTML, with and without markers.
- [ ] **1. Audit** (`audit.md`). Every node the server creates or reads today: compiled output,
  runtime (value slots, lists, conditionals, content regions, head, transitions, leave), router,
  data, server (session, streaming, submit guard). For each, what replaces it.
- [ ] **2. Server runtime core.** View records, text and attribute escaping, element semantics
  moved from `StringElement` (its tests transfer), the writer with creation markers, numbering
  ids in fields.
- [ ] **3. Compiler: server views for templates and primitive sites**, at a component root, in a
  server build. Gate: the simple cases byte-identical.
- [ ] **4. Child slots.** Render values, component values, arrays, keyed and row lists,
  conditionals, sources and `Group`.
- [ ] **5. Session.** `render`, `renderToString` and streaming on views; settlement updates;
  streamed regions from records.
- [ ] **6. Router, pages, head, content regions, forms, ids, transitions.**
- [ ] **7. Delete the string DOM.** All suites; the bench; times for the VM.
