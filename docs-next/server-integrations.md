# External backends and APIs

An Auwla app can call an API you already run, wrap it in typed server functions,
or run inside an existing HTTP server. Choose where the request starts and who
needs the credentials.

## Calling an existing API

Use [`$fetch`](./data.md#loading-data) in a component when the browser can call
the API. For a different origin, the API must allow that origin to read its
responses through CORS. A browser-only Auwla app can [deploy as static files](./deploying.md#without-a-server)
and use that backend directly.

When an API needs a server credential or an SDK, put the call in a
[service](./server-services.md). Expose the data your component needs through
a [server function](./server-functions.md). The client calls Auwla's endpoint
and receives the result while the credential and SDK stay in `server/`.

This Bun or Node service takes its token from the environment and checks the
provider's response shape before passing the result to the rest of the app.

```ts
// server/services/catalog.ts
import { z } from 'zod';
import { define } from '../define';

const items = z.array(z.object({ id: z.string(), name: z.string() }));

export const catalog = define.service('catalog', () => {
  const token = process.env.CATALOG_TOKEN;
  if (!token) {
    throw new Error('CATALOG_TOKEN is required');
  }

  return {
    async list() {
      const response = await fetch('https://catalog.example.com/items', {
        headers: { authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        throw new Error(`Catalog returned ${response.status}`);
      }

      return items.parse(await response.json());
    },
  };
});
```

On Cloudflare, read the token from a [Worker secret binding](./deploying.md#cloudflare-workers).
The server function uses the same service interface on each runtime.

```ts
// server/functions/catalog.ts
import { define } from '../define';

export const getCatalog = define.function({
  async get({ services }) {
    return services.catalog.list();
  },
});
```

Here `services.catalog` wraps the third-party API. `getCatalog()` can be called
during server rendering and from the browser through `#server-functions`.

## Your own routes

Your components reach your server through server functions. Use your own routes for
what isn't a call from your app: webhooks, sign-in callbacks from other services,
and health checks. A server function can receive files directly from
[a form upload](./server-functions.md#file-uploads).

A request body larger than 10 MB answers 413 everywhere, your own routes included.
`serve({ define, maxBodySize: '25mb' })` changes it.

`app.get`, `app.post`, `app.put`, `app.patch` and `app.delete` add ordinary
endpoints. Return an object to send it as JSON, or return a `Response`:

```ts
app.get('/api/health', () => {
  return { ok: true };
});

app.get('/api/users/:id', (context) => {
  return { id: context.params.id };
});
```

Add [route middleware](./server-middleware.md#scope) or a
[guard](./server-middleware.md#guards) before a handler when it needs a check of its
own.

### Checking what a route is sent

Give a route schemas for its `body`, `query` or `params`, right after its path. The
handler gets the checked values, typed. Any Standard Schema works, such as Zod,
Valibot or ArkType:

```ts
import { z } from 'zod';

const Order = z.object({ item: z.string().trim().min(1), amount: z.number().int() });
const Search = z.object({ q: z.string(), page: z.coerce.number().default(1) });

app.post('/api/orders', { body: Order }, ({ body, services }) => {
  return services.orders.add(body.item, body.amount);
});

app.get('/api/orders', { query: Search }, ({ query, services }) => {
  return services.orders.search(query.q, query.page);
});

app.get('/api/orders/:id', { params: z.object({ id: z.coerce.number() }) }, ({ params, services }) => {
  return services.orders.find(params.id);
});
```

A request that doesn't match answers 400, and the handler doesn't run:

```json
{
  "error": "invalid_request",
  "message": "The request's body is not valid",
  "in": "body",
  "issues": [{ "message": "Invalid input: expected number, received string", "path": ["amount"] }]
}
```

- `body` is JSON, or the fields of a form. A route without a `body` schema reads
  `request` itself, which a webhook needs to check a signature over the raw body.
- `query` and `params` arrive as text, so use a coercing schema for a number. A name
  or a form field sent more than once is an array.
- Middleware and guards go between the schemas and the handler, and run before the
  check, so a caller who isn't signed in gets the 401 and hears nothing about the body:

```ts
app.post('/api/orders', { body: Order }, member, ({ body, state, services }) => {
  return services.orders.add(state.session.userId, body.item, body.amount);
});
```

## Running inside another HTTP server

The built Auwla app accepts a standard `Request` and returns a `Response` through
`app.fetch`. Here [Hono](https://hono.dev/docs/api/hono) handles `/api/backend`
and delegates the remaining requests to Auwla.

```ts
// host.js, beside dist/ after auwla build
import { Hono } from 'hono';
import app from './dist/server.js';

const backend = new Hono();
backend.get('/api/backend', (context) => context.json({ backend: 'hono' }));
backend.all('*', (context) => app.fetch(context.req.raw));

export default backend;
```

The fallback also serves Auwla's assets and generated function endpoints. This
example delegates HTTP requests. WebSocket upgrades use the runtime's transport
integration.

## Data another service changes

Sometimes the change doesn't come from your app at all: a payment provider confirms
a payment, or an identity check finishes. Don't make the browser ask again every few
seconds. Make the read live, and let the other service tell your server:

```ts
// server/functions/verification.ts
export const getVerificationStatus = define.function({
  async get({ state, services }) {
    return services.verification.status(state.session!.userId);
  },

  live: ({ state }) => ['verification', state.session!.userId],
});
```

```ts
// server.ts: the address you give the provider for its webhooks
app.post('/webhooks/identity', async (context) => {
  const event = await context.services.verification.readWebhook(context.request);
  define.invalidate(['verification', event.userId]);
  return { received: true };
});
```

```tsx
export function VerificationPage() {
  const status = getVerificationStatus();

  return <p>"Status: {status.state}"</p>;
}
```

The service verifies the webhook using the provider's rules before returning the
event. When the webhook arrives, the page shows the new status, in every tab the user has
open. The component has no timer and no refresh call.

If the service can push changes to your server instead, such as a database's change
notifications or a provider's event stream, subscribe to it once when the server
starts, and call `define.invalidate` from there:

```ts
// server.ts
orders.onChange(() => define.invalidate(['orders']));
```

### When the other service can't tell you

Some services have no webhooks and no events. The only way to know is to ask them
again. The [shipment example in Live data](./server-live.md#schedule-checks-with-refresh)
sets `refresh: '30s'` so your server asks the carrier while someone is following a
shipment. Pick an interval that fits the provider's rate limits and how quickly
your users need to see a change.

### Many people watching the same thing

A hundred people following the same shipment in one server process can share a
single check. The live guide's `getShipment` reads only `services` and its tracking
number, so its answer is the same for everyone following that shipment.

A read that looks at the person is different, and the server notices. If `get` uses
`state` or `request`, people whose `state` or headers differ never receive each other's
result. Each gets their own checks, and one person's open tabs still share theirs:

```ts
export const getMyOrders = define.function({
  async get({ services, state }) {
    return services.orders.of(state.user.id);
  },

  live: ({ state }) => ['orders', state.user.id],
  refresh: '30s',
});
```

You don't configure this, and the `live` key doesn't change it. Two things follow:

- Put permission checks in middleware. It runs for each person before they join, so a
  function can stay shared and still be private.
- Take request data from the function's first argument, not from your own
  `AsyncLocalStorage`. A check made for many people runs outside all their requests, so
  there's nothing in it.

### Checking faster or slower depending on the answer

A payment that's still pending is worth checking often. One that succeeded will never
change, so checking it is wasted work. Give `refresh` a function instead. It receives
the last result `get` returned, and chooses when to check next:

```ts
export const getPaymentStatus = define.function({
  async get({ services }, reference: string) {
    return services.payments.status(reference);
  },

  live: (_context, reference) => ['payment', reference],

  refresh: (payment) => {
    if (payment.state === 'pending') return '5s';
    // A failed or cancelled payment can still go through late.
    if (payment.state === 'failed' || payment.state === 'cancelled') return '1m';
    return false;
  },
});
```

`payment` is typed from what `get` returns. Returning `false` stops the checks. The read
stays live, so a webhook or an `updates` key can still change it, and the function then
runs again on that new result: a payment that goes back to pending starts being checked
again.

- It runs after every result: the first one, each check, and each change your app
  announces. A check that fails doesn't call it; the last pace stays.
- Keep it to a decision about the data. Equivalent reads in the same server
  process share their scheduled check and use its result to choose the next pace.
- Write it after `get`, like `live`. Its parameter takes its type from what `get` returns.

Prefer a webhook or an event stream when the service has one. The page then updates
as soon as the change happens, not up to 30 seconds later.

### When a check finds a change other pages show

A check can find something that other live data depends on. A transfer that settles
also adds an item to the user's inbox. The code that saves the new status knows, so
it says so with `define.invalidate`:

```ts
export const getTransfer = define.function({
  async get({ services }, id: string) {
    const transfer = await services.bank.transfer(id);

    // True only when the status is new, after saving it and adding the inbox item.
    const changed = await services.transfers.saveStatus(transfer);
    if (changed) {
      define.invalidate(['inbox', transfer.userId]);
    }

    return transfer;
  },

  live: (_context, id) => ['transfer', id],
  refresh: '15s',
});
```

The people watching the same transfer share one check, so the inbox updates once.
Only call `define.invalidate` for a change you saved. Called on every check, it would
reload the inbox every 15 seconds.

## Jobs on a schedule

`define.invalidate` reaches the live readers of the server process that calls it, and,
with a [bus](./server-instances.md), those of your app's other server
processes. A process that isn't one of them can't reach the readers, so where a job runs
decides how it tells them.

**In the web server's process.** Start it in `server.ts`. It can call
`define.invalidate` itself:

```ts
// server.ts
import { define } from './server/define';
import { expireUnpaidOrders } from './server/orders';

const app = serve({ define });

setInterval(async () => {
  const expired = await expireUnpaidOrders();
  if (expired > 0) {
    define.invalidate(['orders']);
  }
}, 60_000);
```

A job runs outside any request, so it has no `context` and no `services`. Give it the
database another way, such as a module both the job and your service import.

This works on Bun and Node, where the server keeps running. A host that starts your
code per request, like Cloudflare Workers, doesn't keep timers between requests.

**In another process**, such as a cron job, a queue worker or a second container, even
on the same machine: it can't reach the readers. Let it do its work, then call a route
in your app that says what changed:

```ts
// server.ts
app.post('/jobs/orders-changed', async ({ request }) => {
  if (request.headers.get('authorization') !== `Bearer ${process.env.JOBS_SECRET}`) {
    return new Response(null, { status: 401 });
  }
  define.invalidate(['orders']);
  return { ok: true };
});
```

```ts
// jobs/expire-orders.ts, run by cron
await expireUnpaidOrders();
await fetch('https://example.com/jobs/orders-changed', {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.JOBS_SECRET}` },
});
```

Check a secret on that route. Your own routes are open to anyone who knows the address.

With several web server processes, each has its own readers and the route reaches one of
them; give `serve` a [bus](./server-instances.md) and that one tells
the rest. On Cloudflare Workers it does with nothing to set.
