# Deploying

`auwla build` builds your app into `dist/`. What you deploy depends on
whether your app has a server.

## Without a server

An app with only a `clientEntry` builds to static files:

```
dist/
├── index.html
└── assets/
```

Upload `dist/` to any static host. If your app uses routes, set the host to serve
`index.html` for every path it doesn't have a file for, so a link like
`/products/42` loads the app.

## With a server

Set `runtime` in `vite.config.ts` to where the server will run:

```ts
auwla({
  clientEntry: 'src/main.ts',
  serverEntry: 'server.ts',
  server: 'server',
  runtime: 'bun',
})
```

The default is `'bun'`. `runtime` also sets what `auwla dev` runs on, so
you develop on the same runtime you deploy to.

### Run the build locally

```bash
auwla build
auwla start
```

Use the same commands for Bun, Node, Vercel and Cloudflare. `auwla start` uses
the server entry recorded by the build for the configured runtime. It runs
the Vercel Function locally with the built browser assets, and previews the
built Cloudflare Worker in workerd. Set the port with `auwla start --port 3080`.
Run the build again after changing the target or updating the app.
Full-stack starters also provide `npm run preview` for this local workflow.

### Bun and Node

```bash
npm run build
```

```
dist/
├── server.js     your server
├── assets/       server chunks
└── client/       the browser's files, served by server.js
```

When you deploy to a Bun or Node host, run the built entry with production
dependencies. In a starter, `npm start` runs the corresponding command:

```bash
bun dist/server.js
node dist/server.js
```

`server.js` serves the pages, the server functions and the files in `client/`. The
packages your server uses, Auwla's included, stay imports rather than being copied into
it, so they are installed where it runs, and only one copy of each loads. Copy `dist/`,
`package.json` and your lockfile (`package-lock.json` or `bun.lock`) to your server, install
the dependencies at the versions you tested, without the development ones, and start it:

```bash
npm ci --omit=dev         # or: bun install --production --frozen-lockfile
node dist/server.js       # or: bun dist/server.js
```

The port comes from the `PORT` environment variable, and is `3000` if it isn't set:

```bash
PORT=8080 node dist/server.js
```

The server listens on every address of the machine, so a container or a proxy can
reach it. To listen on one address only, set it on your server's default export:

```ts
// server.ts
export default Object.assign(app, {
  hostname: '127.0.0.1',
  port: 8080,
});
```

**Behind a proxy.** A load balancer or a proxy that handles HTTPS sends your server
plain HTTP, so `context.url` starts with `http://` and has the proxy's address. Tell
the server to read the address the browser used from the proxy's `X-Forwarded-Proto`
and `X-Forwarded-Host` headers:

```ts
const app = serve({ define, trustProxy: true });
```

Turn it on only behind a proxy. A server that browsers reach directly would believe
whatever those headers say.

**Below a path.** To serve the app at `https://example.com/app/` rather than at the
root, set Vite's `base`:

```ts
// vite.config.ts
export default defineConfig({
  base: '/app/',
  plugins: [auwla({ clientEntry: 'src/main.ts' })],
});
```

Pages, links and files move below `/app/`, and so do the browser's calls to your
server functions and live reads (`/app/_fn/…`, `/app/_aw/live`). A proxy that sends
only `/app/` to your server reaches all of it. Write your routes from `/` as before:
`<About route="/about" />` is at `/app/about`. Your own server routes are matched as
written, so put the base in them: `app.get('/app/api/health', …)`.

**Stopping.** When the server gets `SIGTERM`, as platforms send before a deploy or a
scale-down, or `SIGINT` (Ctrl+C), it stops taking new requests, ends its live reads so
browsers reconnect to the next server, and lets running requests and their
[work after the response](./server-functions.md#work-after-the-response) finish, for up to 8
seconds. Then it calls your entry's exported `dispose()`, if it has one, and exits. To
wait longer, raise your platform's grace period and set `shutdownTimeout`:

```ts
// server.ts
export default Object.assign(app, { shutdownTimeout: 25_000 });

export async function dispose() {
  await database.close();
}
```

**Health check.** A load balancer or a container platform asks an address whether
your server is up. Give it a route of its own, so the answer doesn't render a page:

```ts
// server.ts
app.get('/health', () => {
  return { ok: true };
});
```

To report a database that's down too, check it there and answer
`new Response(null, { status: 503 })` when it fails.

**Limits.** A built server refuses what would tie it up:

| Limit | Default | Answer | Change it |
| --- | --- | --- | --- |
| Request body | 10 MB | 413 | `serve({ define, maxBodySize: '25mb' })` |
| Time to answer | 60 seconds | 504 | `serve({ define, requestTimeout: 120_000 })`, `0` for none |
| URL and headers together | 16 KB | 431 | Node: `maxHeaderSize` on the default export. Bun: `bun --max-http-header-size=32768 dist/server.js` |
| Live connections per process | 5,000 | 429, and the tab retries | `serve({ define, maxLiveSessions: 10_000 })` |

The time limit is on the start of the answer, not its end: a live read, a streamed page
or a download starts at once and then runs as long as it needs. A handler past the limit
isn't stopped, but its answer is thrown away. A large upload over a slow connection takes
a while to arrive, so raise `requestTimeout` with `maxBodySize`.

On Node, a connection is kept open 65 seconds between requests, longer than the 60 a load
balancer usually keeps one: otherwise the server would close it while the balancer sends
the next request, and the browser would get a 502. Set `keepAliveTimeout` (and
`headersTimeout`, a second longer) on the default export if your balancer keeps them
longer. Bun closes a connection after 120 quiet seconds, more than the gap between two
messages of a live read; set `idleTimeout` (in seconds) the same way.

### Several server processes

One process needs nothing more. With several, such as two copies behind a load balancer,
PM2's cluster mode or replicas on a container platform, each process holds its own live
readers, so give `serve` a bus, such as your Postgres database, to carry changes between
them. See [Several server instances](./server-instances.md).

### Tabs opened before a deploy

A tab keeps the code it loaded. When a deploy renames or removes a server function that
tab calls, the server answers that it has no such function, and the tab reloads once to
load the new code. Nothing shows an error while it reloads. If the function is still
missing straight after that reload, the call fails like any other 404 instead of
reloading again.

### Vercel

Set the server runtime to `'vercel-bun'` for Bun 1.4 or `'vercel-node'` for
Node.js 24. In a Vite project, set `runtime` in your existing `auwla()` options.
The standalone compiler CLI takes the same values through `--runtime`.

`auwla build` writes `.vercel/output`. Vercel serves the browser assets from its
CDN and sends page requests and server-function calls to the bundled Function.
From the app directory, deploy that build with the Vercel CLI.

```bash
auwla build
bunx vercel deploy --prebuilt
```

The generated Function uses a 300-second duration. Auwla closes each live
stream shortly before the invocation deadline, so the browser reconnects and
reads the current value. Work registered with `after()` uses Vercel's
`waitUntil`.

Vercel runs your Function as several instances, so live reads and WebSocket rooms
need a bus: see [Vercel](./server-instances.md#vercel) in Several server instances.
With Postgres, use a direct connection, not a pooled one.

WebSocket server functions use the native Bun or Node upgrade handler and
require Fluid compute. Vercel's Bun runtime omits custom response headers on the
WebSocket upgrade. See [WebSockets on Vercel](https://vercel.com/docs/functions/websockets).

### Cloudflare Workers

`npx auwla-create@0.1.0 --template fullstack --runtime cloudflare` sets all of this
up, with a KV binding, typed bindings and a `deploy` script. To add the `cf` workflow
to an existing Auwla app, install the same versions as the starter:

```bash
npm install -D @cloudflare/vite-plugin@2.0.0-rc.10 cf@1.0.0-rc.7
```

Add Auwla's `cloudflare()` plugin and set the runtime:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import { cloudflare } from '@auwla/vite/cloudflare';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'cloudflare',
    }),
    cloudflare(),
  ],
});
```

Add a `cloudflare.config.ts` that points at your server entry:

```ts
// cloudflare.config.ts
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'my-app',
    entrypoint: './server.ts',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat'],
  },
});
```

Build and deploy:

```bash
npx cf auth login
npm run build
npx cf deploy --prebuilt
```

With a `build` script that runs `auwla build`, the Cloudflare plugin writes the Worker
and its assets to `.cloudflare/output/v1/`. `cf deploy --prebuilt` uploads that build.
`auwla dev` runs the Worker locally with your bindings, and `auwla start` previews
the last successful build.

**Live data and WebSockets across Workers.** Auwla adds the `AUWLA_LIVE` Durable Object
binding and its SQLite class declaration when it builds the Worker, and automatically adds
`AUWLA_WEBSOCKETS` (`MemoizedWebSocketHost`) whenever the app defines any `websocket` server
function. See [Cloudflare Workers](./server-instances.md#cloudflare-workers) in Several server
instances, and [Full-stack Cloudflare Workers](./targets/cloudflare.md) for an end-to-end D1, R2, KV,
and WebSocket recipe.

Your Worker's bindings, like KV namespaces and D1 databases, are on
`context.platform.env` in server functions and middleware:

```ts
export const getSettings = define.function({
  async get({ platform }) {
    return await platform.env.SETTINGS.get('site', 'json');
  },
});
```

Declare the type of `platform` with `createDefine<RequestState, Platform>()`. The Cloudflare
plugin writes `.cloudflare/types/index.d.ts` during development and builds. To generate these
types separately, run `npx cf workers types`. Include `.cloudflare/types/**/*.d.ts` in
`tsconfig.json` and use its `Env`:

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

type Platform = {
  env: Env;
  executionCtx: ExecutionContext;
};

export const define = createDefine<Record<string, never>, Platform>();
```

A [service](./server-services.md) has no request, so it reads bindings from
`cloudflare:workers`, typed by the same `Env`:

```ts
// server/services/settings.ts
import { env } from 'cloudflare:workers';
import { define } from '../define';

export const settings = define.service('settings', () => ({
  async site() {
    return await env.SETTINGS.get('site', 'json');
  },
}));
```

Secrets for development go in `.dev.vars`. To upload a production secrets file with a new
version, pass `--secrets-file` to `cf deploy --prebuilt`.

#### Existing Wrangler projects

Projects with `wrangler.jsonc` can continue to use Cloudflare Vite plugin v1. Build with
`auwla build` and deploy with `npx wrangler deploy --config dist/ssr/wrangler.json`. The build
adds the live-host binding and its `auwla-live-v1` migration to the deployment config.

When migrating a deployed Worker to `cf`, use Cloudflare's migration guide and review
the resulting bindings. Keep the Worker name and the existing Durable Object class names.
In `worker.exports`, declare each live class with the storage engine it already uses. This
includes `AuwlaLiveHost` and app classes such as `ChatRoom`. The migration tool leaves these
declarations for you to review. [Cloudflare’s Durable Object migration reference](https://developers.cloudflare.com/cf/wrangler/reference/#convert-durable-object-migrations)

## Inside another server

`app.fetch(request)` takes a standard `Request` and returns a `Response`, so an Auwla
app can run inside any server that speaks the Fetch API. See
[Server](./server-integrations.md#your-own-routes) for an example with Hono.
