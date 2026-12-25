# Cloudflare Workers

Auwla runs full-stack apps on Cloudflare Workers with D1, R2, KV, live server
functions and WebSocket rooms.

## Setup

The quickest way to start is the Cloudflare full-stack starter, which configures
bindings, types and deploy scripts for you:

```bash
npx auwla-create@latest --template fullstack --runtime cloudflare
```

To add Cloudflare to an existing Auwla app, install the same plugin and CLI
versions as the starter:

```bash
npm install -D @cloudflare/vite-plugin@2.0.0-rc.10 cf@1.0.0-rc.7
```

Add `cloudflare()` from `@auwla/vite/cloudflare` and set `runtime: 'cloudflare'`
in `vite.config.ts`:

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

Declare your Worker and its D1, R2 and KV bindings in `cloudflare.config.ts`:

```ts
// cloudflare.config.ts
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'chat-app',
    entrypoint: './server.ts',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
    env: {
      DB: { type: 'd1', id: 'your-d1-database-id' },
      MEDIA: { type: 'r2', bucket: 'chat-media' },
      SESSIONS: { type: 'kv', id: 'your-kv-namespace-id' },
    },
  },
});
```

You do not need to declare Auwla's internal Durable Objects or request-abort
flags yourself. During dev and builds, Auwla automatically adds:

- `enable_request_signal` — aborts `request.signal` in `workerd` when a browser
  tab closes so live SSE/streaming subscriptions unsubscribe promptly instead of
  leaking listeners across closed requests (opt out with
  `no_enable_request_signal` if needed).
- `AUWLA_LIVE` (`AuwlaLiveHost`, SQLite Durable Object) — **always added** so
  the entire live API (`live`, `updates`, `define.invalidate`, and `refresh`)
  works across isolates right away with no dev restart or extra migration. Idle
  Durable Objects cost nothing, and `/_aw/live` WebSockets use Cloudflare's
  Hibernatable WebSockets API. See [Scaling live data](#scaling-live-data) to
  scale past one Durable Object with `live.shards` and `live.partition`.
- `AUWLA_WEBSOCKETS` (`AuwlaWebSocketHost`, SQLite Durable Object) — added
  whenever `server/functions/` defines at least one `websocket` server function.

> If you add your first `websocket` server function while `auwla dev` is already
> running, restart `auwla dev` once so the local Worker picks up the new
> `AUWLA_WEBSOCKETS` binding. Adding your first `live` function needs no
> restart.

## Typing bindings and services

The Cloudflare plugin generates `.cloudflare/types/index.d.ts` during dev and
builds (or run `npx cf workers types` on demand). Include
`.cloudflare/types/**/*.d.ts` in `tsconfig.json`, then type `platform` once in
`server/define.ts`:

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

export interface RequestState {
  user?: { id: string; name: string };
}

export interface Platform {
  env: Env;
  executionCtx: ExecutionContext;
}

export const define = createDefine<RequestState, Platform>();
```

In server functions and middleware, bindings live on `context.platform.env`.

A [service](../server-services.md) runs outside a request, so it imports `env`
from `cloudflare:workers`. During `auwla dev`, editing a service file reloads
that service and its dependents without restarting the dev server:

```ts
// server/services/chatDb.ts
import { env } from 'cloudflare:workers';
import { define } from '../define';

export interface MessageRow {
  id: string;
  roomId: string;
  author: string;
  body: string;
  mediaUrl: string | null;
  createdAt: number;
}

export const chatDb = define.service('chatDb', () => ({
  async listMessages(roomId: string): Promise<MessageRow[]> {
    const { results } = await env.DB.prepare(
      'SELECT id, room_id AS roomId, author, body, media_url AS mediaUrl, created_at AS createdAt '
      + 'FROM messages WHERE room_id = ? ORDER BY created_at ASC LIMIT 100',
    ).bind(roomId).all<MessageRow>();
    return results;
  },

  async addMessage(row: MessageRow): Promise<void> {
    await env.DB.prepare(
      'INSERT INTO messages (id, room_id, author, body, media_url, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(row.id, row.roomId, row.author, row.body, row.mediaUrl, row.createdAt).run();
  },
}));
```

## Live reads, uploads and R2 media

Pair `live` on reads with `updates` on writes so every subscribed browser
updates across isolates. Mutation server functions accept `File` and `Blob`
directly from browser code:

```ts
// server/functions/chat.ts
import { error } from '@auwla/server';
import { define } from '../define';

export const getMessages = define.function({
  async get({ services }, roomId: string) {
    return services.chatDb.listMessages(roomId);
  },
  live: (_context, roomId) => ['messages', roomId],
});

export const sendMessage = define.function({
  async post({ platform, services, state }, roomId: string, body: string, file?: File) {
    if (!state.user) return error({ message: 'Sign in first' }, { status: 401 });

    let mediaUrl: string | null = null;
    if (file !== undefined) {
      const key = `rooms/${roomId}/${crypto.randomUUID()}-${file.name}`;
      await platform.env.MEDIA.put(key, file.stream(), {
        httpMetadata: { contentType: file.type || 'application/octet-stream' },
      });
      mediaUrl = `/api/media/${key}`;
    }

    const row = {
      id: crypto.randomUUID(),
      roomId,
      author: state.user.name,
      body,
      mediaUrl,
      createdAt: Date.now(),
    };
    await services.chatDb.addMessage(row);
    return row;
  },
  updates: (_context, roomId) => ['messages', roomId],
});
```

Server functions return JSON, so add a normal `app.get` route in `server.ts` to
stream R2 objects back with `Content-Type`, `ETag` and `Cache-Control` headers.
Raise `maxBodySize` on `serve()` if users upload files larger than 10 MB:

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';

const app = serve({
  define,
  maxBodySize: '25mb',
  state: () => ({}),
});

app.get('/api/media/*', async ({ platform, params }) => {
  const key = params['*'];
  if (!key) return new Response('Not Found', { status: 404 });

  const object = await platform.env.MEDIA.get(key);
  if (object === null) return new Response('Not Found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return new Response(object.body, { headers });
});

app.ssr(App);

export default app;
```

## WebSocket rooms

Use a `websocket` server function for ephemeral room traffic—typing indicators,
presence, or WebRTC signaling—that does not need to be persisted in D1. Return
`error()` to reject unauthorized upgrades without changing the client socket's
TypeScript type:

```ts
// server/functions/presence.ts
import { error } from '@auwla/server';
import { define } from '../define';

type Signal =
  | { type: 'typing'; user: string }
  | { type: 'offer' | 'answer' | 'ice'; from: string; to: string; payload: unknown };

export const joinPresence = define.function({
  async websocket({ state }, roomId: string) {
    if (!state.user) return error({ message: 'Forbidden' }, { status: 403 });
    const user = state.user.name;

    return {
      initial: () => ({ type: 'joined' as const, roomId, user }),
      message(signal: Signal) {
        return signal;
      },
      close() {
        return { type: 'left' as const, roomId, user };
      },
    };
  },
  live: (_context, roomId) => ['presence', roomId],
});
```

In a component, `joinPresence(room.id)` keeps the existing socket open across
reactive updates when `room.id` stays equal, replays `initial` to `onMessage` if
it arrived before `$effect` ran, and queues `send()` calls briefly while
connecting:

```auwla
import { joinPresence } from '#server-functions';

export function RoomPresence({ room }: { room: { id: string; name: string } }) {
  let typingUser = '';
  const socket = joinPresence(room.id);

  $effect(() => {
    const off = socket.onMessage((event) => {
      if (event.type === 'typing') typingUser = event.user;
    });
    return () => off();
  });

  $cleanup(() => socket.close());

  return (
    <div>
      if (typingUser !== '') {
        <p>"{typingUser} is typing…"</p>
      }
    </div>
  );
}
```

## Scaling live data

By default, every live read in a Worker app goes to one `AuwlaLiveHost` Durable
Object, with no external bus to set up:

- **Hibernatable WebSockets:** `/_aw/live` connections automatically upgrade to
  WebSockets using Cloudflare's Hibernatable WebSockets API with
  `setWebSocketAutoResponse`, so keep-alive pings are answered at the edge with
  zero server-side timers and idle Durable Objects actually hibernate between
  updates (falling back to SSE if WebSockets are blocked).
- **Shared query execution:** Compatible live readers inside the same
  `AuwlaLiveHost` share one query execution per change or `refresh` tick rather
  than running the query once per tab.
- **Why the 5,000-tab default cap matters here:** Each Durable Object has a hard
  **128 MB** memory limit from Cloudflare. Auwla caps each `AuwlaLiveHost` at
  `5,000` concurrent tabs (`maxLiveSessions`, roughly 70 MB of session state at
  ~13.5 KB per tab) so an object stays safely below 128 MB instead of crashing
  with an OOM.

To scale past 5,000 concurrent tabs—or isolate tenants and WebSocket rooms—set
`live` on `serve()`:

```ts
// server.ts
const app = serve({
  define,
  live: {
    shards: 8,
    partition: (request) => new URL(request.url).hostname.split('.')[0],
    socketHost: 'per-room',
  },
});
```

- **`shards: 8`** distributes tabs across 8 `AuwlaLiveHost` Durable Objects per
  partition (`8 × 5,000 = 40,000` concurrent tabs) and fans out invalidations to
  all 8 shards in parallel via Durable Object RPC—no changes to your `live` or
  `updates` functions required.
- **`partition`** gives each tenant or workspace its own `AuwlaLiveHost` and
  `AuwlaWebSocketHost` Durable Objects. When invalidating outside a tenant
  request, pass the partition explicitly:
  `define.invalidate(['messages'], { partition: 'acme' })`. See
  [Partitioning by tenant or workspace](../server-instances.md#partitioning-by-tenant-or-workspace).
- **`socketHost`** controls how explicit `websocket` server functions
  (`AuwlaWebSocketHost`) are distributed across Durable Objects: `'single'`
  (default, one per partition), `'per-room'` (one Durable Object per endpoint
  and argument set so thousands of chat/signaling rooms scale independently), or
  a custom `(request) => string | undefined` key function.

See [Cloudflare's Durable Object capacity guidance](https://developers.cloudflare.com/durable-objects/best-practices/architecture-guidance/).

## Secrets, build and deploy

Put local development secrets in `.dev.vars`. Build, preview in `workerd`, and
deploy with `cf`:

```bash
npx cf auth login
npm run build
auwla start
npx cf deploy --prebuilt
```

`auwla build` writes the Worker and static assets to `.cloudflare/output/v1/`.
To upload production secrets alongside a deploy, pass `--secrets-file` to
`cf deploy --prebuilt`.

## Migrating from Wrangler

Projects using `wrangler.jsonc` can keep using Cloudflare Vite plugin v1. Build
with `auwla build` and deploy with
`npx wrangler deploy --config dist/ssr/wrangler.json`. The build adds the
live-host binding and its `auwla-live-v1` migration automatically.

When migrating an existing Worker to `cf`, keep the Worker name and existing
Durable Object class names. In `worker.exports`, declare each class with the
storage engine it already uses (including `AuwlaLiveHost` and any app classes).
See [Cloudflare's Durable Object migration reference](https://developers.cloudflare.com/cf/wrangler/reference/#convert-durable-object-migrations).

## Troubleshooting

**npm 11 and `workerd`.** `workerd` (used by `auwla dev` and `auwla start`)
downloads its platform binary in a post-install script. If your npm config has
`ignore-scripts` enabled and local Worker startup reports a missing `workerd`
binary, allow its install script or run `npm rebuild workerd`.
