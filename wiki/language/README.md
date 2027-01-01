# The `.auwla` language

`.auwla` is TypeScript with a different way to write markup: text in quotes, and expressions, `if` and `for` without
braces. The package is `packages/jsx-plus`. How to use the language is in [docs/auwla-files.md](../../docs/auwla-files.md).

| Page | What it covers |
| --- | --- |
| [spec/](spec/README.md) | The exact rules |
| [syntax.md](syntax.md) | How the reader works |
| [tooling.md](tooling.md) | Type checking and editors |
| [styling.md](styling.md) | How `<style>` works |

## One way to compile

```text
.auwla text ──(packages/jsx-plus)──> TSX + where each piece came from
                                          │
.ts .tsx .js .jsx ────────────────────────┤
                                          v
                                    the compiler
```

The package turns a module's text into ordinary TSX and remembers where each piece stood. Everything after that is the
compiler's, as for any `.tsx` file: imports, routes, reactivity, output, source maps, Vite, Bun and the command line. So a
feature of the compiler works in `.auwla` without anything being done for it.

For builds the package gives one value, `auwlaSource` (`src/language.ts`), a
[source language](../compiler/core.md#source-languages) of the compiler. The compiler loads it at the first `.auwla` file
and needs no setting.

Type checking uses the same reader, and gives TypeScript the TSX with a map. There is no second parser.

## What stays true

- New syntax becomes something that JSX can already say. It adds no state, scheduler or ownership of its own.
- The TSX is put together from pieces of the author's text and generated pieces. Names and expressions are copied, never
  rewritten, so an editor can rename them.
- JavaScript is read by the compiler's own parser, never by searching the text.
- Files with other extensions keep their grammar.
- `src/` uses no API of Bun or Node, as it also runs in a browser.
- The server's code in `.auwla` is ordinary code, as in `.ts` ([backend code](../compiler/server.md#backend-code)).

## Files

In `packages/jsx-plus/src`:

| Folder or file | What it does |
| --- | --- |
| `normalize.ts` | Finds the markup of a module and puts the TSX together |
| `markup/` | Elements, children, text |
| `attributes/` | Values: `(…)`, a bare name, text with `{…}` |
| `events/`, `bind/` | `@event` and `bind` |
| `styles/` | `<style>` |
| `source.ts`, `model.ts` | Copied and generated pieces, and the map between them |
| `host.ts`, `masks.ts` | Calls the JavaScript parser. Masks blank out markup without moving anything |
| `diagnostics.ts`, `messages.ts`, `repairs.ts` | Errors, their texts, and how the editor may go on after one |
| `language.ts`, `compile.ts`, `index.ts` | What builds use |
| `checking/`, `mapper/` | What TypeScript uses |
| `editor/` | What any editor can use: colors, completion of tags and events |

`packages/editor-vscode` is the extension for VS Code. It depends on this package, never the other way around.

Tests are in `packages/jsx-plus/tests`, with the spec's cases in `tests/spec/`. They have their own apps in
`tests/fixtures/`. The apps in `examples/` are for trying things out, and no test reads them.
