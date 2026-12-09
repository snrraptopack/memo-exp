# auwla-app

A full-stack [Auwla](https://github.com/amiheretheophilus/auwla) app that runs as a Cloudflare
Worker.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app in workerd, Cloudflare's runtime, with local bindings; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the Worker and its static assets into `.cloudflare/output/v1/`. |
| `npm run preview` | Runs the built Worker locally through `auwla start`. |
| `npm run deploy` | Builds and deploys to your Cloudflare account. |
| `npm run cf-typegen` | Generates types for your Cloudflare config in `.cloudflare/types/`. |

## Bindings

The bindings in `cloudflare.config.ts` are on `context.platform.env` in server functions and
middleware. The Cloudflare Vite plugin generates their types during development and builds.

- `NOTES`, a KV namespace, holds the notes (`server/services/notes.ts`). Development uses local
  storage. The first `npm run deploy` provisions the namespace in your account.
- `.dev.vars` holds local secrets. Copy `.dev.vars.example` to create it. For a deployment,
  pass the production secrets file to `cf deploy --prebuilt --secrets-file <path>`.

## Deploying

Sign in with `npx cf auth login`. Then `npm run deploy` builds with Auwla and uploads the
result with `cf deploy --prebuilt`. The deployment includes the Worker, the browser's static
assets and Auwla's live-read Durable Object.

## Files

- `src/App.auwla`: the app. The Worker renders it, and the browser takes it over.
- `src/main.ts`: the browser's entry.
- `server.ts`: the Worker. It renders the app and answers its server functions.
- `server/functions/notes.ts`: server functions. The app imports them from `#server-functions/notes`.
- `server/services/notes.ts`: reads and writes the notes in KV.
- `server/define.ts`: creates server functions and middleware, with the type of `platform`.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.
