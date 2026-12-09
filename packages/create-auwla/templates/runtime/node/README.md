# auwla-app

A full-stack [Auwla](https://github.com/amiheretheophilus/auwla) app whose server runs on Node.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the app into `dist/`. |
| `npm run preview` | Runs the build locally through `auwla start`. |
| `npm run start` | Runs `dist/server.js` on Node with production dependencies. |

To deploy, copy `dist/`, `package.json` and your lockfile (`package-lock.json`) to a machine with
Node 24.11 or later, install the dependencies at the versions you tested (`npm ci --omit=dev`), and
run `npm run start`. It serves the pages, the server functions and the browser's files.

## Files

- `src/App.auwla`: the app. The server renders it, and the browser takes it over.
- `src/main.ts`: the browser's entry.
- `server.ts`: the server. It renders the app and answers its server functions.
- `server/functions/notes.ts`: server functions. The app imports them from `#server-functions/notes`.
- `server/services/notes.ts`: where the notes are kept. They are in memory, so they are gone when the
  server restarts; return your database client from this service instead.
- `server/define.ts`: creates server functions, services and middleware.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.
