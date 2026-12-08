# Node.js

Auwla supports Node.js 24.11+ with SSR, server functions, live reads and
WebSockets from one built entry (`dist/server.js`). See
[Deploying](../deploying.md#bun-and-node) for shared settings like `base`,
health checks, proxies and request limits.

## Setup

Set `runtime: 'node'` in `vite.config.ts`:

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
      runtime: 'node',
    }),
  ],
});
```

## Storage and services

Keep shared resources like a Postgres pool or SQLite connection in a
[service](../server-services.md) under `server/services/`:

```ts
// server/services/db.ts
import pg from 'pg';
import { define } from '../define';

export const db = define.service('db', () => {
  return new pg.Pool({ connectionString: process.env.DATABASE_URL });
});
```

Every server function reads `services.db` with full types. During `auwla dev`,
editing a service file reloads that service and any services depending on it
without restarting the dev server.

## Live data and WebSockets

- **Single process:** Live reads (`live` / `updates`) and `websocket` rooms work
  out of the box. Each tab multiplexes its live reads over one WebSocket
  (`/_aw/live`), falling back automatically to SSE if WebSockets are blocked.
- **Raising concurrent tabs on one server:** Auwla caps live sessions at `5,000`
  per process by default (~70 MB of session state at ~13.5 KB per tab) to
  protect memory. On a Node host with more RAM, raise `maxLiveSessions` on
  `serve()`:

```ts
const app = serve({
  define,
  maxLiveSessions: 20_000,
});
```

- **Multiple processes (containers, PM2 cluster, replicas):** Pass a live bus
  (such as Postgres or Redis) to `serve()` so updates reach browsers on every
  instance, and optionally set `live.partition` to isolate pub/sub traffic per
  tenant. See [Several server instances](../server-instances.md).

## Production settings

Set `trustProxy: true` when running behind Nginx, Caddy, Fly.io or a cloud load
balancer.

By default, Auwla sets Node's `keepAliveTimeout` to 65 seconds—longer than the
60-second idle timeout used by most load balancers—so the server does not close
a socket while the balancer is sending the next request (which would cause a
502). If your balancer uses a longer timeout, raise `keepAliveTimeout` and keep
`headersTimeout` one second higher:

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';

const app = serve({
  define,
  trustProxy: true,
  maxBodySize: '25mb',
  requestTimeout: 60_000,
});

app.get('/health', () => ({ ok: true }));
app.ssr(App);

export default Object.assign(app, {
  keepAliveTimeout: 65_000,
  headersTimeout: 66_000,
  maxHeaderSize: 16_384,
  shutdownTimeout: 20_000,
});

export async function dispose() {
  // Close database pools or external connections on SIGTERM/SIGINT.
}
```

## Build and deploy

Build and preview locally:

```bash
npm run build
auwla start
```

Copy `dist/`, `package.json` and `package-lock.json` to your host, install
production dependencies, and start the server:

```bash
npm ci --omit=dev
PORT=8080 node dist/server.js
```
