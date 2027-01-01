# Type checking and editors

TypeScript can't read `.auwla`. Since version 7.1 it can ask a program for a TypeScript view of a file it doesn't know: a
**content mapper**. Ours is part of `@auwla/jsx-plus`. With it, `tsc` and the editor's TypeScript check, complete,
rename and import in `.auwla` files.

```text
App.auwla ──> mapper ──> TSX + map ──> TypeScript ──> errors and edits, at the author's places
```

TypeScript starts it as the package's manifest says, `node dist/mapper.js`. So after a change here, build the package
before you check types. A project allows it with `--runExternalCode`.

## Files

In `packages/jsx-plus/src`:

| File | What it does |
| --- | --- |
| `mapper/server.ts` | Talks with TypeScript |
| `mapper/project.ts` | Keeps the last result for each open project |
| `checking/project.ts` | Makes the view of a file |
| `checking/spans.ts` | The map, as TypeScript wants it |
| `checking/flow/` | The second view, for values that change |
| `checking/recovery/`, `checking/host-recovery.ts` | Going on in a file with errors |
| `checking/facts.ts` | What the compiler knows about a file |
| `editor/` | Colors, closing tags, events, `types.d.ts` |
| `styles/tooling.ts`, `styles/sources/` | CSS in `<style>` |

## The view

It is the same TSX that is compiled. Copied pieces have a place in the author's file; generated ones have none, so no
rename or completion can edit them.

After each copied piece that generated text follows stands an empty **end anchor**. Without it, the end of
`onClick=focus` would belong to the generated `}`, and TypeScript would silently drop an automatic import there.

## Values that change

```tsx
let value: string | number = 'ready';
return <button onClick={() => value = 1}>value.toUpperCase()</button>;
```

TypeScript believes that `value` is still a text when the page is made. But the markup runs again after the click. So parts
that run again are checked in a second view, in which `value` has its declared type. The first view leaves those parts to
the second, so nothing is reported twice, and only the first is used for completion and renaming.

`checking/flow/plan.ts` chooses the parts from what the compiler knows: state with a written type that is changed
later, props read after an `await`, and what depends on them. `tests/fixtures/checking-flow.json` has 34 cases, run against
the real TypeScript. Not covered: state without a first value, destructured state, and values from other modules.

## A file with errors

While you type, most files are broken. A build refuses them; the editor goes on:

- **Broken JavaScript** is left to TypeScript. A missing name after a dot gets a stand-in for the reader only, so
  completion works in `if (name.)`.
- **Broken markup**: the error brings suggestions, such as a closing tag to add. The reader tries them, at most three
  changes and 24 readings, and lines that can't be saved are left out. What was added has no place in the author's file.
- The error itself always stays visible.
- When nothing works, the file is empty for TypeScript and only the error shows.

## Closing tags

`editor/tags.ts` says which closing tag belongs after a `>` that was just typed. The editor adds it. It isn't fooled by
`a > b`, by types such as `Array<string>`, or by a tag that is closed already.

## Editors

Everything that isn't about one editor is in `packages/jsx-plus`: the grammar for colors (`editor-assets/`, built from
TypeScript's own), the comments and brackets, and how to register the mapper (`./editor`). `packages/editor-vscode` only
connects them with VS Code:

- it registers the language and the mapper, with the project's own copy of `@auwla/jsx-plus`;
- it adds closing tags, events and CSS;
- it needs TypeScript 7.1 in the editor, and says so when it finds an older one.

It shows no labels about what is state; they made code harder to read. Another editor needs a TypeScript with content
mappers, and uses the same parts ([how](../../packages/jsx-plus/editor-assets/README.md)).

A project turns on the types of elements once, with `"types": ["@auwla/jsx-plus/types"]` and `"jsx": "preserve"`.

There is no formatter for `.auwla`.

## Tests

`tests/*-lsp.test.ts` start the real TypeScript server and apply its edits. `tests/checking*.test.ts` check the views, and
`tests/recovery.test.ts` and `host-recovery.test.ts` broken files. `tests/editor-assets.test.ts` runs the real color
engine. In `packages/editor-vscode`, `bundle.test.ts` runs the built extension in Node.
