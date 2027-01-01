# Auwla for VS Code

Support for `.auwla` files, the component language of [Auwla](https://auwla.dev).

- **Colors** for markup, code and `<style>` blocks.
- **TypeScript in `.auwla`:** errors, completion, hover, go to definition, rename and automatic imports.
- **Closing tags** written for you.
- **CSS in `<style>` blocks:** completion, hover and problems, with the style names of other files.

## Set up

1. Install **Auwla** (`amiheretheophilus.auwla-vscode`) and **TypeScript 7** (`TypeScriptTeam.native-preview`). A
   project made with `npx auwla-create` suggests both.
2. Open the project's folder. It needs `typescript@7.1.2` and `@auwla/jsx-plus`, as the starter has, and Node on your
   `PATH`. In a monorepo, open its root.
3. Run **TypeScript: Select TypeScript Version… → Use Workspace Version** from the Command Palette.

Colors and CSS work without TypeScript 7. If its output says it is disabled, run **TypeScript: Enable TypeScript 7**.

The same checks run on the command line with `npm run check` in a project from `auwla-create`.

[Writing `.auwla` files](https://auwla.dev/docs/auwla-files) explains the language.
