# auwla-app

A full-stack [Auwla](https://github.com/amiheretheophilus/auwla) app that runs as a Cloudflare
Worker.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app in workerd, Cloudflare's runtime, with local bindings; edits update the page in place. |
| `npm run check` | Checks types, `.auwla` files included. |
| `npm run build` | Builds the Worker and its static files into `dist/`. |
| `npm run preview` | Runs the built Worker locally through `auwla start`. |
| `npm run deploy` | Builds and deploys to your Cloudflare account. |
| `npm run cf-typegen` | Writes the types of the bindings in `wrangler.jsonc` and `.dev.vars`. Run it after changing either. |

## Bindings

The bindings in `wrangler.jsonc` are on `context.platform.env` in server functions and
middleware, typed from `worker-configuration.d.ts` (written by `npm run cf-typegen`).

- `NOTES`, a KV namespace, holds the notes (`server/services/notes.ts`). In development it is a local copy
  in `.wrangler/`. The first `npm run deploy` creates it in your account.
- Secrets: copy `.dev.vars.example` to `.dev.vars` for development (git ignores it), and set
  each one in production with `npx wrangler secret put NAME`.

## Deploying

`npm run deploy` signs you in to Cloudflare the first time (`npx wrangler login`), builds, and
deploys `dist/ssr/wrangler.json`, which the build writes: the Worker, with the browser's files as
its static assets.

## Files

- `src/App.auwla`: the app. The Worker renders it, and the browser takes it over.
- `src/main.ts`: the browser's entry.
- `server.ts`: the Worker. It renders the app and answers its server functions.
- `server/functions/notes.ts`: server functions. The app imports them from `#server-functions`.
- `server/services/notes.ts`: reads and writes the notes in KV.
- `server/define.ts`: creates server functions and middleware, with the type of `platform`.

## Editor

VS Code suggests two extensions when you open this folder: Auwla, and TypeScript 7
(`TypeScriptTeam.native-preview`), which Auwla's extension runs on. Then run **TypeScript: Select
TypeScript Version… → Use Workspace Version**.
