# auwla-app

A full-stack [Auwla](https://github.com/amiheretheophilus/auwla) app deployed to
Vercel Functions on Node.js 24 (`vercel-node`).

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server on Node; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds browser assets and the Vercel Function into `.vercel/output/`. |
| `npm run preview` | Runs the built Function and static assets locally through `auwla start`. |
| `npm run deploy` | Builds and deploys the prebuilt output with the Vercel CLI. |

## Deploying

Install or run the Vercel CLI (`npx vercel link` once), then run
`npm run deploy`.

Vercel scales your Function across multiple instances, so when you move past the
in-memory starter service, pass a bus (`postgresBus`, `pgBus`, or `redisBus`) to
`serve()` in `server.ts` so live reads update across instances. With Postgres,
use a direct (unpooled) connection for the bus.

## Files

- `src/App.auwla`: the app. The Function renders it, and the browser takes it over.
- `src/main.ts`: the browser's entry.
- `server.ts`: the server. It renders the app and answers its server functions.
- `server/functions/notes.ts`: server functions. The app imports them from `#server-functions/notes`.
- `server/services/notes.ts`: where the notes are kept. Replace this in-memory service with your database.
- `server/define.ts`: creates server functions, services and middleware.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.
