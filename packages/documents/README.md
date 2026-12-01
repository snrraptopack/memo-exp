# Auwla documents

`@auwla/documents` compiles `.auwla.md` files through Auwla. Use Markdown for
prose and import components where you want interactivity.

```md
import { Counter } from './Counter.auwla';

export const initial = 2;

# Reactive state

Click the button to see the count change.

<Counter start=initial />
```

The document's default export is a component. It also exports `headings`, an
array of `{ depth, id, text }` for a table of contents.

```tsx
import Guide from './Guide.auwla.md';

export function App() {
  return <main><Guide /></main>;
}
```

## Compile a document

The Auwla compiler recognizes `.auwla.md` in a project automatically. The Bun
plugin, Vite adapter, and in-memory compiler use the same source-language entry.
For tooling, `normalizeDocument(source, filename)` exposes the intermediate TSX,
copied source spans, and headings.

For TypeScript 7 projects, add this entry to the `contentMappers` array in
`tsconfig.json` alongside the mapper for `.auwla` files.

```json
{ "package": "@auwla/documents", "extensions": [".auwla.md"] }
```

Run `tsc --runExternalCode`. TypeScript checks document exports and embedded
component props through mapped TSX. Parser and TypeScript diagnostics use the
original document positions.

Inside tag bodies, write Markdown. Use `{expression}` for a value, `\{` for a
literal brace, and fenced code or backticks for literal examples. Imports and
exports go in top-level module blocks separated from prose by a blank line.
Reference links and footnotes share one scope across the document, including
Markdown inside component tags.

## Try the example

From the repository root, build the compiler packages and start the example.

```sh
bun run build
bun run example:documents
```

See [the documents spec](../../wiki3/spec/README.md) for the syntax draft and
[status](../../wiki3/status.md) for current integration coverage.
