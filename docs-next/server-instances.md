# Several server instances

**If your app runs as one server process, skip this page.** One `bun dist/server.js` or
`node dist/server.js` needs nothing here: live reads, `updates`, `define.invalidate` and
WebSocket rooms all work as the other guides show.

This page is for an app that runs as several copies at once: two processes behind a load
balancer, PM2's cluster mode, replicas on a container platform, Vercel Functions or
Cloudflare Workers.

## What changes with several instances

Each instance keeps its own live readers and its own WebSocket room members, in its own
memory. When a mutation runs on one instance, its `updates` reach only the readers that
instance holds. A browser whose live read is held by another instance doesn't hear of it
until it reloads.

A **bus** fixes this. It's a service every instance reaches, such as your Postgres
database or Redis. When an instance changes data, it tells its own readers, then sends the
changed keys on the bus. Every other instance hears them and tells its readers. With a bus:

- a mutation's `updates` and every `define.invalidate` reach the live readers on every
  instance;
- what a WebSocket room's `message` returns reaches the room's members on every instance;
- a tab that changed something sees its own change, whichever instance answered it.

Your load balancer doesn't need to keep a browser on one instance. Each tab
multiplexes its live reads over a single WebSocket (`/_aw/live`) so
subscribe/unsubscribe controls stay on that same connection without sticky
sessions, and falls back automatically to SSE if WebSockets aren't available.

## What to set, by host

| Where it runs | What to set | Tested |
| --- | --- | --- |
| One Bun or Node process | Nothing | Yes |
| Several Bun or Node processes, a cluster or replicas | A [bus](#choose-a-bus) in `serve` | Yes, two processes sharing one Postgres |
| [Vercel Functions](#vercel) | A [bus](#choose-a-bus) in `serve` | Yes, deployed |
| [Cloudflare Workers](#cloudflare-workers) | Nothing | In Cloudflare's local runtime; not yet deployed |

## Choose a bus

Use a service your app already has. If you have Postgres, you need nothing new.

### Postgres with postgres.js

If your app uses the `postgres` package:

```ts
// server.ts
import postgres from 'postgres';
import { serve, postgresBus } from '@auwla/server';

const sql = postgres(process.env.DATABASE_URL);

const app = serve({ define, bus: postgresBus(sql) });
```

postgres.js keeps one connection listening and reconnects it by itself.

### Postgres with pg or Neon's serverless driver

If your app uses node-postgres (`pg`), or the `Pool` and `Client` from Neon's
`@neondatabase/serverless`, use `pgBus`. Sending is a query on your pool. Hearing needs
one connection that stays open, which a pool doesn't keep, so give `pgBus` a function that
makes a client:

```ts
// server.ts
import pg from 'pg';
import { serve, pgBus } from '@auwla/server';

const connectionString = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString });

const bus = pgBus({
  pool,
  listener: () => new pg.Client({ connectionString }),
});

const app = serve({ define, bus });

export async function dispose() {
  await bus.close();
  await pool.end();
}
```

With Neon's driver, import `Pool` and `Client` from `@neondatabase/serverless` instead;
the rest is the same.

`listener` is a function because a closed client can't connect again. If the connection
drops, `pgBus` makes a new client and listens again, after 1 second, then twice as long
each time, up to 30 seconds. `pgBus` owns that client, so stop it with `bus.close()`
rather than ending the client yourself. The pool stays yours to end.

Neon's `neon()` function sends each query as its own HTTP request, with no connection that
stays open, so it can't be a bus. Keep using it for your queries if you like, and give
`pgBus` a `Pool` and `Client`.

### Use a direct Postgres connection

Both Postgres buses use `LISTEN` and `NOTIFY`, which need a connection the database keeps
for you. A pooler that hands a connection to another client after each query can't listen.
With such a pooler, changes save and reads work, but other instances never hear of the
changes.

- On Neon, turn off **Connection pooling** when you copy the URL. A host name with
  `-pooler` in it is the pooled one.
- With another pooler, use the database's direct address, or a pooler in session mode.

Run your schema or migrations on that database before the first instance starts.

### Redis

```ts
// server.ts, with Bun's Redis client
import { RedisClient } from 'bun';
import { serve, redisBus } from '@auwla/server';

const publisher = new RedisClient(process.env.REDIS_URL);
const subscriber = await publisher.duplicate();

const app = serve({ define, bus: redisBus({ publisher, subscriber }) });
```

A Redis connection that subscribes can do nothing else, so `redisBus` takes two. With
node-redis, `connect()` the duplicate before passing it.

### Your own

A bus is any object with two methods, for text messages:

```ts
const bus = {
  publish(message: string) {
    // send message to every instance
  },
  subscribe(receive: (message: string) => void) {
    // call receive(message) for each message another instance sends
  },
};
```

Both may return promises. Auwla keeps every message under 7,500 bytes, which every
service above accepts. If `subscribe` fails, as when the service is down while the app
starts, Auwla tries again after 1 second, then twice as long each time, up to 30 seconds.

Each bus has a channel: `auwla_live` for Postgres, `auwla:live` for Redis. To run two apps
on one database or one Redis without hearing each other, give each its own `channel`:
`postgresBus(sql, { channel: 'shop_live' })`. A `pgBus` channel uses lowercase letters,
digits and underscores.

## Partitioning by tenant or workspace

By default, every instance hears every invalidation on the bus. In a large
multi-tenant app (for example, one with hundreds of organizations or workspaces),
you can scope live traffic per tenant with `live.partition`:

```ts
// server.ts
const app = serve({
  define,
  bus,
  live: {
    partition: (request) => new URL(request.url).hostname.split('.')[0],
  },
});
```

- **Bun, Node and Vercel (`redisBus`, `postgresBus`, `pgBus`):** Each replica
  subscribes only to partition channels that currently have active tabs on that
  replica, and unsubscribes when the last tab in that partition closes. Writes
  publish only to that tenant's channel instead of broadcasting to every replica.
- **Cloudflare Workers:** Each tenant's tabs and invalidations route to a
  dedicated `AuwlaLiveHost` Durable Object instead of one global object.
- **Custom buses:** Implement an optional
  `subscribePartition(partition, receive)` method returning an unsubscribe
  function, and accept the second `partition` argument in
  `publish(message, partition?)`.

Mutations run inside a request inherit that request's partition automatically.
When invalidating from outside a request (a webhook or background job), pass the
partition explicitly—or omit it to notify every instance on the global channel:

```ts
define.invalidate(['notes'], { partition: 'acme' });
```

## Hosts

### Vercel

Vercel runs your Function as several instances and freezes one once it has answered. Give
`serve` a bus, as above. A change is sent on the bus before the request that made it
answers, so a frozen instance can't cut the send off. If the bus takes longer than two
seconds, the answer goes and the send carries on.

With a bus, WebSocket rooms reach members on every instance too. See
[Vercel](./deploying.md#vercel) for the rest of a Vercel deployment.

### Cloudflare Workers

There's nothing to set. Every live read goes to `AuwlaLiveHost`, a SQLite Durable
Object that runs your app, and changes made in any Worker isolate reach it via
Durable Object RPC. The build always adds the `AUWLA_LIVE` binding and its
SQLite class declaration (`auwla-live-v1` migration for Wrangler), covering
`live`, `updates`, `define.invalidate` and `refresh` with no dev restart needed.
A Worker deployed without the binding warns that live readers hear only of
changes made in their own isolate.

Live `/_aw/live` connections automatically upgrade to WebSockets using
Cloudflare's Hibernatable WebSockets API (so idle Durable Objects can hibernate
between updates) and fall back to SSE if WebSockets are blocked.

One `AuwlaLiveHost` defaults to `5,000` concurrent tabs (`maxLiveSessions`),
keeping memory well within Cloudflare's 128 MB Durable Object limit. To scale
beyond one object, set `live.shards` (and optionally
[`live.partition`](#partitioning-by-tenant-or-workspace)) on `serve()`:

```ts
// server.ts
const app = serve({
  define,
  live: {
    shards: 8,
    partition: (request) => new URL(request.url).hostname.split('.')[0],
  },
});
```

`shards` spreads tabs across `N` Durable Objects per partition and fans out
invalidations to all `N` shards in parallel, multiplying tab capacity with zero
changes to your `live` or `updates` code.

See [Cloudflare Workers](./targets/cloudflare.md) for full deployment setup and
[Cloudflare's capacity guidance](https://developers.cloudflare.com/durable-objects/best-practices/architecture-guidance/)
for sizing a busy deployment.

## What a bus doesn't do

- **It doesn't share your data.** It carries "this key changed", and each instance reads
  the new value itself. Keep data in a database every instance reaches, not in a module's
  memory: a room's history kept in a `Map`, as in
  [WebSockets](./server-streaming.md#websockets), differs on each instance.
- **It doesn't store messages.** An instance that was down when a change was sent reads its
  readers' data again when they reconnect, as after any lost connection.
- **Each instance reads for its own readers.** Readers can share a data query when their
  results can be shared safely. Different inputs or request context can require separate
  reads. Every matching reader receives its own update.

When a browser's live reads land on different instances, each read gets its own
connection. Over HTTP/1, browsers allow six per site, so serve a page with many live reads
over HTTP/2 or HTTP/3. Most load balancers and CDNs do.
