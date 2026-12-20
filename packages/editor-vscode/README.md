# Auwla for VS Code

Support for `.auwla` files, the component language of [Auwla](https://github.com/snrraptopack/memo-exp) apps.

- **Highlighting** for markup, expressions and `<style>` blocks.
- **TypeScript in `.auwla`:** errors, completion, hover, go to definition, rename and auto-imports,
  through TypeScript 7.
- **Closing tags** typed for you when you finish an opening tag or fragment.
- **CSS help in `<style>` blocks:** completion, hover and problems, including `@use` paths and
  style names from other files.

## Setup

1. Install **Auwla** (`amiheretheophilus.auwla-vscode`) and **TypeScript 7**
   (`TypeScriptTeam.native-preview`). A project made with `npx auwla-create` suggests both.
2. Open your project's folder. Use `typescript@7.1.2` and `@auwla/jsx-plus`
   in your project, as the starter does. Keep Node on your `PATH` so TypeScript
   can run the project's `.auwla` checker.
3. Run **TypeScript: Select TypeScript Version… → Use Workspace Version** from
   the Command Palette so VS Code uses the project's TypeScript SDK.

In a monorepo, open its root so TypeScript can load the mapper from the
workspace's dependencies.

Highlighting and the CSS help work without TypeScript 7; the extension says so in a message and in
the **Auwla** output channel. If the TypeScript 7 output says it is disabled, run **TypeScript:
Enable TypeScript 7**.

The same checks run from the command line: `npm run check` in a project from `auwla-create`
(`tsc --runExternalCode`).

For standard JSX in `.tsx` files, use your editor's regular TypeScript support.
Projects written entirely in `.tsx` can use TypeScript 5.7 through 6.

## Working on this extension

This package is the VS Code side only. The language, its checker and the CSS service live in
`packages/jsx-plus` ([shared editor assets](../jsx-plus/editor-assets/README.md)); this package
registers them with VS Code. From this folder, after `bun install` at the repository root:

```text
bun run build    # dist/: the extension, its grammar and language configuration
bun check
bun test         # simulated editor API, and the built extension loaded in Node outside the checkout
```

`auwla-create`'s packed test (`bun run test:packed` at the root) also activates the built extension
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
