# Node.js

Auwla supports Node.js 24.11+ with SSR, server functions, live SSE reads, and
WebSockets from one built entry (`dist/server.js`). See
[Deploying](../deploying.md#bun-and-node) for general deployment and base-path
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
      runtime: 'node',
    }),
  ],
});
```

## 2. Configure `server.ts` for production

Set `trustProxy: true` when running behind Nginx, Caddy, Fly.io, or a cloud load
balancer. On Node, connections default to a 65-second `keepAliveTimeout` (above
the common 60-second proxy idle timeout). Tune `keepAliveTimeout`,
`headersTimeout`, `maxHeaderSize`, and `shutdownTimeout` on the default export:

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

## 3. Build and run

Copy `dist/`, `package.json`, and `package-lock.json` to your host, install
production dependencies, and run `dist/server.js`:

```bash
npm run build
npm ci --omit=dev
PORT=8080 node dist/server.js
```

- **One process:** Live reads and WebSocket rooms work out of the box.
- **Several processes (containers, PM2 cluster, replicas):** Pass a live bus to
  `serve()` so changes reach every instance. See
  [Several server instances](../server-instances.md).
