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

## Known, for later slices

- `stream-regions.ts` finds `aw:g`/`aw:c`/`aw:l` ranges by walking light children; ranges inside a
  view's hole containers are not reached yet (slice 4 or 6).
- `routeSlots` reaches sibling placeholders through `nextSibling`; in a view each hole has its own
  container, so the server program must pass each anchor (slice 3).

## Next

Slice 3: the compiler's server views.
