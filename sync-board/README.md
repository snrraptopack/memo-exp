# Sync board

Sync board shows live notes over SSE and room messages over WebSockets. Both
features store their entries in Postgres. The Postgres bus carries updates
between server instances.

From the repository root, run these commands on a fresh checkout.

```powershell
bun install --frozen-lockfile
bun run build
cd sync-board
```

## Set up the database before starting the app

1. In Neon, choose the branch and database you want to use. In **Connect**, turn
   off **Connection pooling** and copy the direct connection URL. You can also
   use a local Postgres database.
2. Save the URL as `DATABASE_URL` in `sync-board/.env.local`. Keep the SSL options
   Neon includes. The bus needs a direct connection for `LISTEN` and `NOTIFY`.
3. From `sync-board`, run the command below to apply
   [schema.sql](server/services/schema.sql). It creates `auwla_sync_entries` and
   its index. Run it once for each database the app uses.

```powershell
bun --env-file=.env.local -e "import postgres from 'postgres'; const sql = postgres(new URL(process.env.DATABASE_URL).href); await sql.file('server/services/schema.sql').finally(() => sql.end());"
```

You can also run the SQL file's contents in the Neon SQL Editor for the same
branch and database.

## Start the app

From `sync-board`, run the development server.

```powershell
bun run dev
```

Open `http://127.0.0.1:3082`. If the dev server is already running and you change
`DATABASE_URL`, restart it with `bun run dev`.

## Use the board

Open **Lobby** in two tabs. Save a note to see SSE update the second tab. Send a
room message to see both tabs update over WebSocket. Open **Studio** to see a
separate room. The HTTP and socket instance labels show which server answered
each connection when the app is running on multiple instances.

## Deploy to Vercel

Set up the Vercel project before deploying. Run this from `sync-board`.

```powershell
bunx vercel --cwd .. link
```

Select or create the `sync-board` project. If asked for **Code directory**, enter
`sync-board`. In the project's Vercel settings, verify that **Root Directory**
is `sync-board` and **Include source files outside of the Root Directory** is
enabled. See the [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq#can-i-share-source-files-between-projects-are-shared-packages-supported).

`.env.local` stays on your machine. In the `sync-board` project's **Settings →
Environment Variables**, add `DATABASE_URL` with the direct Postgres URL in
**Production**. Add it to **Preview** for preview deployments. Apply the schema
to each database you configure. Vercel applies environment changes to new
deployments. See [Vercel environment variables](https://vercel.com/docs/environment-variables).

From `sync-board`, deploy the workspace source to the board's project.

```powershell
bunx vercel --cwd .. deploy --project sync-board
```

Vercel runs the build from `sync-board`. The build uses the workspace packages
and the app's `vercel-bun` target in `vite.config.ts`.

If messages appear after reloading a tab but fail to arrive live, check the
`DATABASE_URL` in Vercel for that deployment. A pooled Neon endpoint can read and
save messages while missing notifications. Use the direct URL, redeploy, and
reload both tabs so their sockets open against the updated deployment.
