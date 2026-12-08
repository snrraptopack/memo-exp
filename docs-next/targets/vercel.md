# Vercel

Auwla builds directly to Vercel's Build Output API (`.vercel/output`), placing
browser assets on Vercel's CDN and routing SSR, server functions, live reads,
and WebSockets to a Function running on Bun (`vercel-bun`) or Node.js 24
(`vercel-node`).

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
      runtime: 'vercel-bun', // or 'vercel-node'
    }),
  ],
});
```

## 2. Live reads and `after()` across instances

Vercel runs your Function across multiple instances:

- **Live bus required:** Pass a bus (such as Postgres `LISTEN`/`NOTIFY`) to
  `serve()` so mutations on one instance update live readers on other instances.
  With Postgres, use a **direct** connection (not a transaction-pooled URL) for
  the bus. See [Vercel](../server-instances.md#vercel) in Several server
  instances.
- **Stream rotation:** The generated Function uses a 300-second duration. Auwla
  closes each live stream shortly before the deadline so browsers reconnect
  cleanly and stay in sync.
- **Background work:** Work scheduled with `after()` runs through Vercel's
  `waitUntil` so responses return immediately while background tasks complete.
- **WebSockets:** WebSocket server functions use the native Bun or Node upgrade
  handler and require Fluid compute. Note that Vercel's Bun runtime omits custom
  response headers on the WebSocket upgrade.

## 3. Build, preview, and deploy

```bash
auwla build
auwla start                # preview the built Function + assets locally
bunx vercel deploy --prebuilt
```
