# @auwla/language-service

This project does not support legacy APIs. All packages and consumers must use the current APIs. Do not add compatibility shims, deprecated aliases, or fallback paths for superseded APIs.

TypeScript editor diagnostics and code fixes for auwla. Compiler errors
come from `@auwla/compiler`'s structured graph diagnostic API, so the
editor, Vite overlay, and direct compiler report the same restrictions.
Compiler diagnostics preserve the authored ESTree start/end range, so route
attributes, invalid writes, and other failures are underlined at their actual
source node instead of a generic one-character position.

Add the plugin to the application `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "preserve",
    "jsxImportSource": "@auwla/compiler",
    "plugins": [
      {
        "name": "@auwla/language-service"
      }
    ]
  }
}
```

This plugin uses the TypeScript 6 tsserver API. Its workspace build uses a
package-local TypeScript 6 dependency; the repository's TypeScript 7 compiler
remains available for the other packages. To use the plugin in an editor,
select a TypeScript 6 tsserver; the TypeScript 7 language server does not load
tsserver plugins.

**Which projects get it.** A project with only `.tsx` files, on TypeScript 5.7
to 6, gets these underlines as you type. A project with `.auwla` files needs
TypeScript 7.1 beta, which loads no plugins yet: its `.tsx` files are still type
checked, and Auwla's errors in them show at build time and in Vite's overlay,
not in the editor. The plugin moves to TypeScript 7 when 7 supports plugins.

Server functions use the typed `define.function` API. TypeScript therefore
checks their context, transported parameters, middleware, validation schema,
and result without a language-service-only annotation overlay.

The first diagnostic suggests `const` for initialized `let` bindings that are
never reassigned. Its message explains that auwla reactivity follows
reads and writes rather than declaration keywords; `const` arrays and objects
can still mutate their contents. The editor fix changes only the declaration
keyword.

Set `"preferConst": false` on the plugin entry to disable this diagnostic.
Set `"compilerDiagnostics": false` only when compiler errors should be hidden
from tsserver.
