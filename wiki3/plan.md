# Plan

Ordered, not frozen: reorder or split a slice when evidence says so, and note why here.

| Slice | Outcome | Needs |
| --- | --- | --- |
| 0 | **Done** (2026-11-16). The compiler folds constant string children into templates, so `.auwla` quoted text ships in templates ([architecture](architecture.md#the-compiler-change-this-needs-and-auwla-needs-now), [core](../wiki/compiler/core.md#plan--coreplan)) | nothing |
| 1 | Confirm the provisional grammar and dependency choices for release | [Open decisions](decisions.md#open) |
| 2 | Built: CommonMark and GFM prose, literal code, static output and copied-span mappings | Slice 1 for release |
| 3 | Built: ESM, block and inline elements with Markdown children, `{expr}`, comments and authored diagnostics | More nested-container cases |
| 4 | Built: compiler registration, Vite and Bun builds with normal project options, browser compiler, project updates and hot prose edits | Broader hot replacement for markup edits |
| 5 | `headings` is built. Code-fence syntax highlighting is a separate slice | Review Shiki integration |
| 6 | The TypeScript mapper is built and tested. Editor recovery and highlighting remain | slice 3 |
| 7 | State and derived values uses a compiled document example | Evaluate the pilot before migrating more guides |

## Acceptance for slices 2–4

- A document imports a component and a component imports a document.
- Two places showing one document stay independent; module state in an ESM block is shared.
- A reactive value and an event through an embedded component update in both compiler modes.
- A document with no component compiles to templates with no update code, and ships as HTML
  where the compiler delivers static pages.
- Errors land at authored positions; copied characters map exactly.
- A Vite build, the dev server and hot replacement work with no option.
- Tests use their own fixture apps, never the examples (rule 16).
