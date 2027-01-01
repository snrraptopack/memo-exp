# Bun

Bun is Auwla's default server runtime. It runs SSR, server functions, live reads
and native WebSockets from one built entry (`dist/server.js`). See
[Deploying](../deploying.md#bun-and-node) for shared settings like `base`,
health checks, proxies and request limits.

## Setup

Set `runtime: 'bun'` in `vite.config.ts` (or omit it, since `'bun'` is the
default):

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
      runtime: 'bun',
    }),
  ],
});
```

## Storage and services

Server code inside `server/` runs directly on Bun, so you can use `bun:sqlite`,
Postgres, or local file storage inside a [service](../server-services.md):

```ts
// server/services/db.ts
import { Database } from 'bun:sqlite';
import { define } from '../define';

export const db = define.service('db', () => {
  const sqlite = new Database(process.env.DATABASE_PATH ?? 'app.db', { create: true });
  sqlite.run('PRAGMA journal_mode = WAL');
  return sqlite;
});
```

Every handler receives `services.db` with full types. During `auwla dev`,
editing a service file reloads that service and any services depending on it
without restarting the dev server.

## Live data and WebSockets

- **Single process:** Live reads (`live` / `updates`) and `websocket` rooms work
  out of the box with no extra infrastructure. Each tab multiplexes its live
  reads over one WebSocket (`/_aw/live`), falling back automatically to SSE if
  WebSockets are blocked.
- **Raising concurrent tabs on one server:** Auwla caps live sessions at `5,000`
  per process by default (~70 MB of session state at ~13.5 KB per tab) to
  protect memory. On a Bun host with more RAM, raise `maxLiveSessions` on
  `serve()`:

```ts
const app = serve({
  define,
  maxLiveSessions: 20_000,
});
```

- **Multiple processes or replicas:** Pass a live bus (such as Postgres or
  Redis) to `serve()` so changes on one instance reach browsers connected to
  another, and optionally set `live.partition` to isolate pub/sub traffic per
  tenant. See [Several server instances](../server-instances.md).

## Production settings

Bun closes idle HTTP connections after 120 seconds by default, which stays above
the keep-alive interval of a live read. Tune `idleTimeout` (in seconds),
`shutdownTimeout`, `hostname` and `port` on the default export of `server.ts`,
and export `dispose()` to close database handles cleanly on `SIGTERM` /
`SIGINT`:

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';

const app = serve({
  define,
  trustProxy: process.env.TRUST_PROXY === '1',
  maxBodySize: '25mb',
});

app.get('/health', () => ({ ok: true }));
app.ssr(App);

export default Object.assign(app, {
  idleTimeout: 120,
  shutdownTimeout: 15_000,
});

export async function dispose() {
  // Close database handles or background connections on shutdown.
}
```

To raise Bun's 16 KB combined URL and header limit, pass the CLI flag when
starting the server:

```bash
bun --max-http-header-size=32768 dist/server.js
```

## Build and deploy

Build and preview locally:

```bash
bun run build
auwla start
```

On your server or container, copy `dist/`, `package.json` and `bun.lock`,
install production dependencies, and run the built entry:

```bash
bun install --production --frozen-lockfile
PORT=8080 bun dist/server.js
```
