# Bun

Bun is Auwla's default server runtime. It runs SSR, server functions, live SSE
reads, and native WebSockets from one built file (`dist/server.js`). See
[Deploying](../deploying.md#bun-and-node) for general deployment and proxy
settings.

## 1. Configure `vite.config.ts`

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

## 2. Database and services (`bun:sqlite` or Postgres)

Server modules inside `server/` run directly on Bun, so you can use `bun:sqlite`
or any driver inside a [service](../server-services.md):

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

Export a `dispose()` function from `server.ts` so `SIGTERM` / `SIGINT` closes
open database handles after in-flight requests and `after()` work finish:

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
```

## 3. Build and run

```bash
bun run build
bun install --production --frozen-lockfile
PORT=8080 bun dist/server.js
```

To raise the 16 KB combined URL and header limit on Bun:

```bash
bun --max-http-header-size=32768 dist/server.js
```

- **One process:** Live reads and WebSocket rooms work out of the box with zero
  extra configuration.
- **Several processes or replicas:** Pass a live bus to `serve()` so updates
  propagate across instances. See
  [Several server instances](../server-instances.md).
