# Toolchain

**Folders:** `core/parse/`, `core/resolve/`, `core/emit/` _(planned)_.

## What it does

Every step that is not specific to the framework uses one toolchain,
[yuku](https://yuku.fyi), the single `yuku` package (0.28.1). The old compiler uses only
`yuku-parser` 0.9.3 and `esrap`, and builds the rest by hand.

| From `yuku` | Gives | Replaces in `packages/compiler` |
| --- | --- | --- |
| `parse` | ESTree / TS-ESTree AST, comments, diagnostics, tokens | the same, upgraded from `yuku-parser` 0.9.3 |
| `walk`, `b`, `is` and `unwrap` (`yuku/utils`) | typed walker with alias groups (`Function`, `Expression`, `JSX`…), `b.*` builders, `is.*` guards | `ast/walk.ts`, `ast/builders.ts`, `ast/factory.ts`, `ast/types.ts`, `ast/compiler-types.ts`, `ast/access.ts` (about 2,300 lines) |
| `Project`, `parse(…, { analyze: true })` | scopes; bindings with flags; references with `isWrite`; `capturesOf(fn)` (outer bindings a function uses, and whether it writes them); `definition()` followed across files; `resolveExport`; module resolution | `ast/scope.ts`, the scope helpers in `context/ast.ts`, `linking/resolution.ts`, most of `linking/discovery.ts` and `analysis/module-scan.ts` (about 2,400 lines) |
| `print` | printing, type stripping (`strip`), source maps, attached comments | `esrap`, `ast/printer.ts`, `ast/strip-typescript.ts` |

`core/syntax.ts` adds what the compiler reads that `yuku` leaves to its users: `Module` (yuku's
`SourceFile`), `analyze` for one file, `findAll`, `unresolvedReferences`, `isNamed` (an identifier
with a given name), `isNamespaceImport` and `pathOf`.

**Why 0.28.1, not 0.29.** 0.29.0 (2026-11-24) removed `strip` from `print`, and the compiler
prints JavaScript through it. 0.28.1 has the same API otherwise. Moving to 0.29 needs type erasure
first, either back in `yuku` or written in `core/emit/`, measured so it costs no speed.

The four 0.19 packages (`yuku-parser`, `yuku-ast`, `yuku-analyzer`, `yuku-codegen`) are deprecated
upstream in favour of `yuku`. They were replaced on 2026-11-26. Measured on `core/emit/dom.ts`,
0.28.1 parses and walks in the same time or less, and analyzes in half the time in Bun and
two-thirds in Node.

Other libraries:

| Library | Use |
| --- | --- |
| `happy-dom` | the DOM in tests (already used by `test-support/`) |
| `fast-check` | generates test programs and shrinks failures (`testing.md`), so we don't write our own shrinker |

Development uses Bun's native `bun check`, with the root engine floor
`>=1.4.3-0`. The root now requests `@types/bun` `^1.4.4`, rather than `latest`;
`bun.lock` resolves both `@types/bun` and `bun-types` to 1.4.4. A frozen install
and the compiler/runtime package checks validate this development-only
update; it does not change the browser runtime or emitted programs.

## Rules

- Only `core/parse/` parses authored modules, only `core/resolve/` analyzes them in a `Project`,
  and only `core/emit/print.ts` calls `print`. Any folder may use builders, guards and the walker.
- `yuku` is pinned to one exact version in every package that uses it (compiler, jsx-plus, the root).
- `is.Identifier(node)` takes no name: `isNamed(node, 'x')` tests one. 0.19's
  `is.Identifier(node, 'x')` would now ignore the name and match every identifier.
- A walk visits a replacement node again, its own handlers included, unless `ctx.skip()` is
  called. A replacement must not match the handler that made it, or it is replaced again.
- **A node is asked of the file that holds it.** `parentOf`, `ancestors`, `referenceOf` and
  `inputsOf` answer only for their own file's nodes. Asked about another file's node, `parentOf`
  walks the whole file and answers "no parent", and `referenceOf` "no reference", so the caller
  silently takes its fallback. A `Reference` and a `Binding` carry their `file`; a function
  followed through an import comes with its file from `functionIn` (`core/resolve/functions.ts`).
  Found 2026-12-04, about 5,700 such questions per Triaxis build: `mayFlowIntoValue` (now takes
  the reference), `suspensionInputs`, `isFixedTag`, the nested-component check in `emitDom`.
  A fallback can hide a weak rule: once asked of the right file, `mayFlowIntoValue`'s walk met
  shapes the fallback had always answered "flows" for, and dropped reads code had received
  (`handlers.md`). Fixing the place a question is asked means checking the answer it now gets.
- `walk` builds its dispatch table again on every call, which costs little for one walk of a module
  and a lot for thousands of walks of small trees. `findAll` (`core/syntax.ts`) does its own
  traversal through `CHILD_KEYS`, in the same order, pinned against `walk` by `syntax.test.ts`.

## Limits to design around

- **The analyzer takes source text, not an AST** (`project.set(path, source)`), and its
  model is a snapshot of that text. So the authored source is analyzed once and its
  AST is never edited (`README.md`, rule 1).
- **`print` makes a source map only for a whole file**, against the file's own text. So
  `printWithSourceMap` puts the emitted program in place of the module's own for one synchronous
  print, and restores it.
- **TSRX is not supported** by the compiler (`../decisions.md`, 2026-10-19). Only
  `.js`, `.jsx`, `.ts` and `.tsx` files are compiled.
- **`isWrite` and `capturesOf` see reassignment** (`x = 1`, `x++`, `for (x of …)`),
  **not mutation** (`x.push(1)`, `x.a = 1`). Mutation sites are found by
  `core/resolve/` (see `handlers.md`).
- **`strip` does not convert `enum`, `namespace`, `export =` or parameter
  properties.** It reports them and leaves them out. `enum` and parameter
  properties are valid code we must accept (the old compiler rejects `enum`), so
  `core/parse/` lowers them before printing.
- Output text differs from esrap's. Tests compare behaviour, not text, so that does
  not matter.

## Open questions

- Is the native core fine for every place the compiler runs (Vite, the language
  service, CLI)? `yuku` falls back to its WebAssembly core where no native addon loads.

## Browser compiler

`@auwla/compiler/browser` is a standalone browser ESM entry (`browser.ts`). The
browser build in `packages/compiler/rolldown.config.ts` selects Yuku's inline
WASM and bundles the JSX+ language with the compiler analysis it uses. Module
compilation and artifact collection in `compile-program.ts` are shared with
`pipeline.ts`. Static HTML planning and delivery remain in the build-tool facade.

`compileModules` takes an in-memory map of source files and compiles in client
mode. Results contain JS, generated CSS, source maps by default, and route
metadata where available. Authored failures return a structured diagnostic with
the authored position. Unexpected failures reject the promise. The host resolves
bare imports and loads the emitted modules and CSS.

For a preview using blob URLs, `mapBrowserImports(artifacts, key)` returns
a copy of the JavaScript with local literal imports and re-exports mapped
to host-chosen import-map keys. It uses the compiler resolver, including
generated CSS companions. The host maps those keys to blobs. Source maps
still describe the original output. Computed imports need a host that can
resolve them at runtime.

`browser.test.ts` serves the built entry to a Chromium module worker. It checks
JS, CSS, maps and diagnostics against the build-tool compiler, then mounts the
worker's output and clicks a styled counter that imports TypeScript and TSX.

The entry also re-exports the existing synchronous `inspectModules` and its
`CompilerAnalysis` type from [analysis](analysis.md). Inspection is opt-in
and runs separately from compilation. The worker test compares the cloned
snapshot with the Node entry for the same multi-file input.
