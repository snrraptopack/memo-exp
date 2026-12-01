# Status

Updated: 2026-12-01. Branch: `compiler-rewrite`.

## Where it stands

- `@auwla/documents` implements [spec revision 2](spec/README.md). The compiler
  recognizes `.auwla.md` through the same registry its project, Bun plugin, Vite
  adapter, and browser compiler use.
- Documents compile Markdown and GFM through Auwla's native JSX path. Imports,
  exports, inline values, block and inline components, headings, and authored
  positions are covered by the package fixtures. A prose-only document yields
  initial HTML through a compiler project.
- `bun run example:documents` opens the interactive guide in `examples/documents`.
- The TypeScript 7 content mapper checks document imports, exports and embedded
  component props, with diagnostics mapped to the authored Markdown.
- Link definitions and footnotes share one scope across Markdown component bodies.
- Plain-paragraph text edits keep mounted components and their state when the
  rest of the compiled document is equivalent.
- The State and derived values guide has a compiled `.auwla.md` example at
  `website/src/docs/DerivedExample.auwla.md`.
- The brace, metadata, and comment forms remain draft choices for release.

## Evidence so far

Scratch tests in `tests/fixtures/out/perf/` (ignored), 2026-11-16:

- `mdx-shape.test.ts`: MDX 3's `jsx: true` output shape, written by hand, compiled with
  the compiler: Markdown elements became dynamic component values. The same page as plain
  tags compiled to one template. Not checked: the exact output of a real `@mdx-js/mdx` run (it
  is not installed here), and static-page delivery (the harness did not qualify for it with
  plain tags either).
- `text-template.test.ts`: JSX text reached the template; `{"text"}` children and `.auwla`
  quoted text were written at run time. After slice 0 all three give the same template and no
  writes at mount.

## Done

- Slice 0 (2026-11-16): literal children are template text in the compiler
  (`wiki/compiler/core.md`, "Literal children are template text"), tested in
  `core/plan/plan.test.ts`. Documents emit plain JSX text, so they did not need it; every
  `.auwla` page benefits now.

## Next

The [open decisions](decisions.md#open) describe choices for release. Markdown
editor highlighting, recovery for incomplete documents, and code-fence
highlighting are later slices.
