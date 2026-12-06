# Status

Branch `devtools`, from `main` at `86b43223` (the merge of `architecture/write-barriers`).

## Done

- The approved design (`design.md`) and the plan (`plan.md`).
- Slice 1: on, hover, select, inspect (`plan.md`). Devtools tests 6, runtime 274, refs cases 22,
  `bun check` clean outside the examples.
- Slice 2: development browser startup, shared by the CLI and the Bun plugin. In Edge, the demo
  opens one inspector with `Alt A` and identifies `./src/App.auwla#App` on selection. The fullstack
  example opens it without an explicit import. The demo's production build omits the inspector,
  as does the Bun plugin's browser build with `hot` off. Devtools tests 7, application tests 22.
- The panel follows the page: it reads the selection again after each page update and drops a
  part the page removed. Devtools tests 8, runtime 274. Two type errors in the refs cases (index
  access under `noUncheckedIndexedAccess`) fixed.

## Next

- Slice 3 in `plan.md`: source lines and opening a selected component in the editor.
