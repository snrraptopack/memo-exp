# Vercel

Auwla builds directly to Vercel's Build Output API (`.vercel/output`). Browser
assets are served from Vercel's CDN, while SSR, server functions, live reads and
WebSockets run in a Function on Bun (`vercel-bun`) or Node.js 26
(`vercel-node`).

## Setup

Create a new Vercel project directly with the starter CLI:

```bash
npx auwla-create@latest my-app --template fullstack --runtime vercel
```

Or pass `--runtime vercel-bun` / `--runtime vercel-node` explicitly. To configure
an existing project, set `runtime` to `'vercel-bun'` or `'vercel-node'` in
`vite.config.ts` (or pass `--runtime` to the standalone compiler CLI):

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'vercel-bun', // or 'vercel-node'
    }),
  ],
});
```

## Live data and WebSockets

Vercel runs your Function across multiple instances:

- **Live bus required:** Pass a bus (such as Postgres `LISTEN`/`NOTIFY` or
  Redis) to `serve()` so writes on one instance update live readers on others.
  With Postgres, use a **direct** connection rather than a transaction-pooled
  URL. For large multi-tenant apps, add `live.partition` so each instance only
  subscribes to partitions with active local tabs. See
  [Several server instances](../server-instances.md#partitioning-by-tenant-or-workspace).
- **Stream rotation:** The generated Function has a 300-second duration. Auwla
  closes each live stream shortly before the deadline so browsers reconnect
  cleanly and stay in sync.
- **WebSockets:** Both `websocket` server functions and `/_aw/live` WebSocket
  upgrades use the native Bun or Node upgrade handler and require Fluid compute
  (`/_aw/live` falls back automatically to SSE otherwise). Note that Vercel's
  Bun runtime omits custom response headers on the WebSocket upgrade. See
  [WebSockets on Vercel](https://vercel.com/docs/functions/websockets).

## Background work

Work registered with [`after()`](../server-functions.md#work-after-the-response)
is handed to Vercel's `waitUntil`, so responses return immediately while
background tasks finish.

## Build, preview and deploy

Build into `.vercel/output`, preview the Function and static assets locally,
then deploy the prebuilt output:

```bash
auwla build
auwla start
bunx vercel deploy --prebuilt
```

A `vercel-node` build runs on Node.js 26, which needs Vercel CLI 65.8.0 or
later.
