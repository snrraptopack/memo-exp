# auwla-app

A browser-only [Auwla](https://github.com/amiheretheophilus/auwla) app.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the app into `dist/`: static files any host can serve. |
| `npm run preview` | Serves the built `dist/` locally. |

## Files

- `src/App.auwla`: the app.
- `src/main.ts`: mounts it into `<div id="root">` in `index.html`.

To add a server, with server functions and pages rendered on the server, start from the
full-stack template with `npx auwla-create@latest --template fullstack`.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.
