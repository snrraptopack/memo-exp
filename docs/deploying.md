# Deploying

`auwla build` builds your app into `dist/`. What you deploy depends on whether
your app has a server. Run [`auwla check`](./checking.md) first: it opens the
finished pages and tells you what is broken or slow.

## Without a server

An app with only a `clientEntry` builds to static files:

```
dist/
├── index.html
└── assets/
```

Upload `dist/` to any static host. If your app uses routes, configure the host to
serve `index.html` for every path without a matching file, so a direct visit to
`/products/42` loads the app.

## With a server

Set `runtime` in `vite.config.ts` to the platform where your server will run:

```ts
auwla({
  clientEntry: 'src/main.ts',
  serverEntry: 'server.ts',
  server: 'server',
  runtime: 'bun',
})
```

The default is `'bun'`. `runtime` also sets what `auwla dev` runs on, so you
develop on the same runtime you deploy to.

| Target | `runtime` | Build output | Guide |
| --- | --- | --- | --- |
| Bun | `'bun'` | `dist/server.js` + `dist/client/` | [Bun](./targets/bun.md) |
| Node.js 24.11+ | `'node'` | `dist/server.js` + `dist/client/` | [Node.js](./targets/node.md) |
| Cloudflare Workers | `'cloudflare'` | `.cloudflare/output/v1/` | [Cloudflare Workers](./targets/cloudflare.md) |
| Vercel | `'vercel-bun'` or `'vercel-node'` | `.vercel/output/` | [Vercel](./targets/vercel.md) |

### Run the build locally

```bash
auwla build
auwla start
```

Use the same commands for Bun, Node, Vercel and Cloudflare. `auwla start` runs
the built server for your configured runtime: a local server for Bun or Node,
the built Function with browser assets for Vercel, or the built Worker in
`workerd` for Cloudflare. Pass `--port 3080` to change the port. Run
`auwla build` again after changing the target or updating the app. Full-stack
starters also include `npm run preview` for this workflow.

### Bun and Node

See [Bun](./targets/bun.md) or [Node.js](./targets/node.md) for runtime-specific
setup, database services, and server tuning. Both build to the same layout:

```
dist/
├── server.js     your server
├── assets/       server chunks
└── client/       the browser's files, served by server.js
```

`server.js` serves your pages, server functions and `client/` assets. The
packages your server imports, Auwla's included, stay external imports so only
one copy of each loads at runtime. Copy `dist/`, `package.json` and your
lockfile (`package-lock.json` or `bun.lock`) to the server, install production
dependencies, and start it:

```bash
npm ci --omit=dev         # or: bun install --production --frozen-lockfile
node dist/server.js       # or: bun dist/server.js
```

The port comes from `PORT`, defaulting to `3000`:

```bash
PORT=8080 node dist/server.js
```

The server listens on every network interface so containers and proxies can
reach it. To bind to one address, set it on your server's default export:

```ts
// server.ts
export default Object.assign(app, {
  hostname: '127.0.0.1',
  port: 8080,
});
```

**Behind a proxy.** A load balancer or reverse proxy that terminates HTTPS sends
your server plain HTTP, so `context.url` starts with `http://` and carries the
proxy's host. Tell Auwla to trust `X-Forwarded-Proto` and `X-Forwarded-Host`:

```ts
const app = serve({ define, trustProxy: true });
```

Enable `trustProxy` only behind a proxy you control. A server reached directly
by browsers would otherwise trust forged headers.

**Below a path.** To serve the app at `https://example.com/app/` instead of the
root, set Vite's `base`:

```ts
// vite.config.ts
export default defineConfig({
  base: '/app/',
  plugins: [auwla({ clientEntry: 'src/main.ts' })],
});
```

Pages, links, static assets, server functions (`/app/_fn/…`) and live reads
(`/app/_aw/live`) all move under `/app/`. Keep your page routes written from
`/`: `<About route="/about" />` resolves to `/app/about`. Custom routes in
`server.ts` match as written, so include the base path there
(`app.get('/app/api/health', …)`).

**Stopping.** On `SIGTERM` or `SIGINT`, the server stops accepting new requests,
closes live streams so browsers reconnect to another instance, and waits up to
8 seconds for in-flight requests and
[`after()`](./server-functions.md#work-after-the-response) work to finish. It
then calls your exported `dispose()`, if present, and exits. To allow more time,
raise your platform's grace period and set `shutdownTimeout`:

```ts
// server.ts
export default Object.assign(app, { shutdownTimeout: 25_000 });

export async function dispose() {
  await database.close();
}
```

**Health check.** Give your load balancer or container platform a dedicated
route so health checks do not render a page:

```ts
// server.ts
app.get('/health', () => {
  return { ok: true };
});
```

To check your database too, query it there and return
`new Response(null, { status: 503 })` if it fails.

**Limits.** A built server protects itself with sensible defaults:

| Limit | Default | Status | Change it |
| --- | --- | --- | --- |
| Request body | 10 MB | 413 | `serve({ define, maxBodySize: '25mb' })` |
| Time to first byte | 60 seconds | 504 | `serve({ define, requestTimeout: 120_000 })`, `0` to disable |
| URL and headers combined | 16 KB | 431 | Node: `maxHeaderSize` on the default export. Bun: `bun --max-http-header-size=32768 dist/server.js` |
| Live connections per process | 5,000 | 429 (tab retries) | `serve({ define, maxLiveSessions: 10_000 })` |

`requestTimeout` limits how long a handler can take before starting a response.
Live reads, streamed pages and downloads start right away and stay open as long
as needed. Raise `requestTimeout` alongside `maxBodySize` if users upload large
files over slow connections.

### Several server processes

One server process needs no extra setup. When you run multiple processes—behind
a load balancer, in container replicas or with PM2 cluster mode—each process
holds its own live connections, so pass a bus (such as Postgres or Redis) to
`serve()` to broadcast updates between them. See
[Several server instances](./server-instances.md).

### Tabs opened before a deploy

An open tab keeps the JavaScript it loaded before a deploy. If a deploy renames
or removes a server function that the tab calls, the server signals that the
function no longer exists and the tab reloads once quietly to pick up the new
build. If the function is still missing after that reload, the call fails as a
normal 404 instead of looping.

### Vercel

Set `runtime` to `'vercel-bun'` (Bun 1.4) or `'vercel-node'` (Node.js 26) in
`vite.config.ts`, or pass `--runtime` to the compiler CLI. `auwla build` writes
`.vercel/output`, placing browser assets on Vercel's CDN and bundling SSR,
server functions, live reads and WebSockets into the Function:

```bash
auwla build
bunx vercel deploy --prebuilt
```

Because Vercel scales across instances, live reads and WebSocket rooms need a
bus (with a direct Postgres connection rather than a pooled URL). See
[Vercel](./targets/vercel.md) for the full guide and
[Several server instances](./server-instances.md#vercel) for bus setup.

### Cloudflare Workers

Scaffold a ready-to-deploy Worker app with:

```bash
npx auwla-create@latest --template fullstack --runtime cloudflare
```

Set `runtime: 'cloudflare'` and add `cloudflare()` from `@auwla/vite/cloudflare`
in `vite.config.ts`. `auwla build` writes the Worker and browser assets to
`.cloudflare/output/v1/`, and automatically configures `AUWLA_LIVE` for live
reads plus `AUWLA_WEBSOCKETS` whenever your app defines a `websocket` server
function.

```bash
npx cf auth login
npm run build
npx cf deploy --prebuilt
```

See [Cloudflare Workers](./targets/cloudflare.md) for the full guide covering
`cloudflare.config.ts`, typed D1/R2/KV bindings, services, media streaming,
WebSocket rooms, secrets and Wrangler migrations.

## Inside another server

`app.fetch(request)` accepts a standard `Request` and returns a `Response`, so
you can mount an Auwla app inside any Fetch-compatible server. See
[External backends and APIs](./server-integrations.md#your-own-routes) for an
example with Hono.
