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

Start it with the runtime you built for:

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

Two copies behind a load balancer, PM2's cluster mode, replicas on a container platform:
each process holds its own live readers. A change made on one reaches the others through a
**bus**, a service they all reach. Give `serve` one:

```ts
// server.ts, with Redis (Bun's client; with node-redis, connect the duplicate first)
import { RedisClient } from 'bun';
import { serve, redisBus } from '@auwla/server';

const publisher = new RedisClient(process.env.REDIS_URL);
const subscriber = await publisher.duplicate();

const app = serve({ define, bus: redisBus({ publisher, subscriber }) });
```

```ts
// server.ts, with the Postgres you already have (postgres.js)
import postgres from 'postgres';
import { serve, postgresBus } from '@auwla/server';

const sql = postgres(process.env.DATABASE_URL);

const app = serve({ define, bus: postgresBus(sql) });
```

Set `DATABASE_URL` to a direct Postgres connection. The bus uses `LISTEN` and
`NOTIFY`, which need a persistent session. If you use Neon, turn off **Connection
pooling** when you copy the URL. Run your app's schema or migrations on that
database before starting the first instance. Include the migration command or
SQL file in your app's setup instructions.

Then a mutation's `updates` and every `define.invalidate` reach the live readers on every
process, and a tab that changed something sees its own change, whichever process answered
it. Without a bus, a reader hears only of changes made on its own process.

| Where it runs | What to set |
| --- | --- |
| One Bun or Node process | Nothing |
| Several processes, a cluster or replicas | `bus` in `serve`, as above |
| Vercel Functions | `bus` in `serve` for updates across instances |
| Cloudflare Workers | Nothing: see below |

Each process still reads the data for its own readers, so a change costs one read per
process with readers, not one per process. Messages are small ("this key changed") and
aren't stored: a process that was down when one was sent reads its readers' data again
when they reconnect. Your load balancer doesn't need to keep a browser on one process.
Another bus is any object with `publish(message)` and `subscribe(receive)` for text
messages; `memoryBus()` connects several apps in one process.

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
`waitUntil`, including a mutation's publication to the live bus.

WebSocket server functions use the native Bun or Node upgrade handler and
require Fluid compute. Two connections in one Function instance can share a
room. For updates that must reach users on different instances, keep the shared
state in a database and use a live read with the shared bus. Vercel's Bun
runtime omits custom response headers on the WebSocket upgrade. See
[WebSockets on Vercel](https://vercel.com/docs/functions/websockets).

### Cloudflare Workers

`npm create auwla@latest -- --template fullstack --runtime cloudflare` sets all of this
up, with a KV binding, typed bindings and a `deploy` script. To add Cloudflare to an
existing app, install the Cloudflare Vite plugin and Wrangler:

```bash
npm install -D @cloudflare/vite-plugin wrangler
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

Add a Wrangler config that points at your server entry:

```jsonc
// wrangler.jsonc
{
  "name": "my-app",
  "main": "server.ts",
  "compatibility_date": "2026-09-01"
}
```

Build and deploy:

```bash
npm run build
npx wrangler deploy --config dist/ssr/wrangler.json
```

The build writes `dist/ssr/wrangler.json`, which uploads the browser's files as the
Worker's static assets and turns on what the server needs. `auwla dev` runs
your app in Cloudflare's local runtime, so bindings work the same as in production.

**Live data across Workers.** Cloudflare runs your Worker as many copies at once, so live
data works differently here, with nothing for you to set. Every live read goes to one
Durable Object, `AuwlaLiveHost`, which runs your app, and a change made in any copy
reaches it. The build adds its binding (`AUWLA_LIVE`) and its migration (`auwla-live-v1`)
to `dist/ssr/wrangler.json`; you don't write them in `wrangler.jsonc`. Durable Objects
are on Cloudflare's free plan, and one costs nothing while no one reads live data. Deploy
with the generated `wrangler.json`: deployed with another config that lacks the binding,
the server warns that live readers hear only of changes made in their own copy.

Your Worker's bindings, like KV namespaces and D1 databases, are on
`context.platform.env` in server functions and middleware:

```ts
export const getSettings = define.function({
  async get({ platform }) {
    return await platform.env.SETTINGS.get('site', 'json');
  },
});
```

Declare the type of `platform` with `createDefine<RequestState, Platform>()`. Wrangler
writes the type of your bindings: run `npx wrangler types` (again after each change to
`wrangler.jsonc` or `.dev.vars`), add `worker-configuration.d.ts` to your tsconfig's
`include`, and use its `Env`:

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

Secrets for development go in `.dev.vars` (keep it out of git). In production, set each
one with `npx wrangler secret put NAME`.

## Inside another server

`app.fetch(request)` takes a standard `Request` and returns a `Response`, so an Auwla
app can run inside any server that speaks the Fetch API. See
[Server](./server-integrations.md#your-own-routes) for an example with Hono.
