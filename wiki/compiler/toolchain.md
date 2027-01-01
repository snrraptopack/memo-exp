# Toolchain

What the compiler and its tests are built on.

| Tool | For |
| --- | --- |
| [yuku](https://yuku.fyi) 0.28.1 | Parsing, scopes and references, imports, building nodes, printing, and source maps |
| `happy-dom` | The page in tests |
| `fast-check` | Random programs, made smaller when one fails |
| TypeScript 7.1.2 | `bun check`, and the reference renderer's own lowering (`tests/reference/typescript.ts`) |
| TypeScript 6 | `packages/language-service` alone, as TypeScript 7 loads no plugins |

Development needs Bun 1.5 and Node 26. Packages are built for Node 24, which a built app's server runs on.

## yuku

`core/syntax.ts` adds what it leaves to its users: `Module`, `analyze`, `findAll`, `unresolvedReferences`, `isNamed`,
`isNamespaceImport` and `pathOf`.

- **One version everywhere,** in the compiler, `jsx-plus` and the root. It stays below 0.29, which removed `strip`: we
  print JavaScript from TypeScript with it.
- Only `core/parse/` parses, only `core/resolve/` analyzes, and only `core/emit/print.ts` prints.
- **It analyzes text, not an AST.** So the source is analyzed once, and its AST is never edited.
- **A node is asked of the file that holds it.** `parentOf`, `ancestors`, `referenceOf` and `inputsOf` know their own
  file's nodes only. About another file's node they answer "none", without an error, and after a walk through the whole
  file. A `Reference` and a `Binding` carry their `file`, and `functionIn` (`core/resolve/functions.ts`) gives it with
  the function.
- `isWrite` and `capturesOf` see assignments, not edits such as `x.push(1)`. `core/resolve/` finds those.
- `is.Identifier(node)` takes no name. Use `isNamed(node, 'x')`.
- A walk visits what you put in place of a node, unless you call `ctx.skip()`.
- `walk` prepares itself anew at each call, which is slow for thousands of small trees. `findAll` has its own.
- `strip` leaves out `enum`, `namespace`, `export =` and parameter properties, so `core/parse/` turns those into
  JavaScript first.
- It makes a source map for a whole file only. `printWithSourceMap` puts our program in the file's place for that one
  print.

## TypeScript 7

It runs as another program, and each question is a round trip. `tests/reference/native-typescript.ts` starts it: under
Bun on Linux and macOS its own start fails, as it takes the pipes from Node's internals.

The compiler does not use types. They may be wrong, and JavaScript has none, so they could only ever make the output
smaller.

## The compiler in a browser

`@auwla/compiler/browser` (`browser.ts`) is one file with yuku's WebAssembly and `.auwla` in it
(`packages/compiler/rolldown.config.ts`). It shares `compile-program.ts` with the build's entry, and has no static pages
and no server builds. `browser.test.ts` runs it in a worker of a real browser.
