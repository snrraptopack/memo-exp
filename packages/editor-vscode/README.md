# Auwla for VS Code

Support for `.auwla` files, the component language of [Auwla](https://github.com/amiheretheophilus/auwla) apps.

- **Highlighting** for markup, expressions and `<style>` blocks.
- **TypeScript in `.auwla`:** errors, completion, hover, go to definition, rename and auto-imports,
  through TypeScript 7.
- **Closing tags** typed for you when you finish an opening tag or fragment.
- **CSS help in `<style>` blocks:** completion, hover and problems, including `@use` paths and
  style names from other files.

## Setup

1. Install this extension and **TypeScript 7** (`TypeScriptTeam.native-preview`). A project made
   with `npm create auwla` suggests both when you open it.
2. Open your project's folder. It needs `@auwla/jsx-plus` installed, as a project from
   `npm create auwla` has, and Node on your `PATH`: TypeScript runs the project's `.auwla` checker
   with it.
3. Run **TypeScript: Select TypeScript Version… → Use Workspace Version** from the Command Palette
   (Ctrl+Shift+P), so the editor uses the project's TypeScript 7.1 or later.

Highlighting and the CSS help work without TypeScript 7; the extension says so in a message and in
the **Auwla** output channel. If the TypeScript 7 output says it is disabled, run **TypeScript:
Enable TypeScript 7**.

The same checks run from the command line: `npm run check` in a project from `npm create auwla`
(`tsc --runExternalCode`).

## Working on this extension

This package is the VS Code side only. The language, its checker and the CSS service live in
`packages/jsx-plus` ([shared editor assets](../jsx-plus/editor-assets/README.md)); this package
registers them with VS Code. From this folder, after `bun install` at the repository root:

```text
bun run build    # dist/: the extension, its grammar and language configuration
bun check
bun test         # simulated editor API, and the built extension loaded in Node outside the checkout
```

`create-auwla`'s packed test (`bun run test:packed` at the root) also activates the built extension
in a starter installed outside the repository and runs the `.auwla` checker it registers.

To try it in a development host:

```text
code --extensionDevelopmentPath=./packages/editor-vscode ./packages/jsx-plus/examples/task-board
```

To package it, build first, then from this folder:

```text
bunx @vscode/vsce package --no-dependencies --skip-license
code --install-extension auwla-vscode-<version>.vsix
```

Reload the VS Code window after installing. `.vscodeignore` keeps the source, tests and workspace
dependencies out of the file: the extension finds the checker in the open project's
`node_modules`, so in this repository the packages must be built (`bun run build` at the root).
