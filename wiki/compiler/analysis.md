# Read-only analysis

**Folder:** `analysis/`.

`@auwla/compiler/analysis` says what the compiler knows about a module, without compiling it. Editors and
`packages/jsx-plus` use it. It runs the compiler's own parse, resolve and graph stages and stops there.

| File | What it has |
| --- | --- |
| `index.ts` | `inspectModules()`, `inspectMarkup()`, the types, and `CompileError` |
| `model.ts` | What a snapshot holds |
| `frontend.ts` | parse → resolve → graph, which a compile uses too |
| `serialize.ts` | Copies the graph's facts into plain records |
| `markup.ts` | `inspectMarkup`: the elements of one file, the function each is in, and which functions are components. JSX+ uses it to add the attributes of scoped styles |

## What a snapshot says

- Plain data: no AST and no objects of the analyzer.
- Bindings with their kind, owner, reads, writes and inputs; the expressions of the markup; functions that escape.
- An id is good for one snapshot only.
- An empty list of inputs does not prove that a value reads nothing, and `opaque: false` does not prove that all reads are
  known. A nested callback may run at once. Don't promise more than the record says.
- Places are UTF-16 offsets in `analysisSource`. `input-prefix` means the start of that text is the input itself.
  `lowered` means it was rewritten, and its offsets are not the author's.

Tests: `analysis.test.ts`, `markup.test.ts`.
