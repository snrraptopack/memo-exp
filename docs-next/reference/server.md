# Server reference

`@auwla/server`. Start from the [server setup](../server.md) or the guide for
[server functions](../server-functions.md).

## `createDefine`

```ts
const define = createDefine<State, Platform>();
```

`State` is the type of the per-request `state` object. `Platform` is the type of
`context.platform`. Both are optional.

| Method | Meaning |
| --- | --- |
| `define.function(definition)` | A server function |
| `define.middleware(fn)` | A typed middleware function |
| [`define.guard(check)`](#defineguard) | A middleware that adds what it found to `state` and types it |
| `define.service(name, create)` | A shared service, available as `context.services[name]` |
| `define.invalidate(key, options?)` | Sends fresh values to every live reader of `key` (optionally scoped to `{ partition }`) |

## `define.guard`

```ts
const member = define.guard((context) => found);
```

`check` gets the request context and returns, or resolves to, one of these:

| Returned | Effect |
| --- | --- |
| An object | Added to `context.state`, whose type changes with it |
| A `Response`, like `error(…)` | Answers the request. Nothing after the guard runs |
| Nothing | The request continues |

| Member | Meaning |
| --- | --- |
| `member` itself | A middleware, for `app.use`, a route, a `middleware` array or `_middleware.ts` |
| `member.function(definition)` | [`define.function`](#definefunction) with the guard before its own middleware |
| `member.guard(check)` | A guard that runs after this one and reads what it found |

It runs once for a request, again before each later update of a live read, and again
for what a WebSocket sends and hears. See
[Guards](../server-middleware.md#guards).

## `define.function`

Exactly one handler key:

| Key | Browser call returns |
| --- | --- |
| `get(context, ...args)` | The value, like `$fetch` |
| `async *get` or a generator write | Each yielded value in turn |
| `post`, `put`, `patch`, `delete` | A promise |
| `websocket(context, ...args)` | A connection |

Other keys:

| Key | Meaning |
| --- | --- |
| `live(context, ...args)` | With `get` or `websocket`: the key that live readers follow, like `['notes']` |
| [`refresh`](#refresh) | With a live `get`, controls when the server checks for changes while someone is subscribed |
| `updates(context, ...args)` | With `post`, `put`, `patch` or `delete`: the keys to refresh when it succeeds |
| `input` | A Standard Schema. The browser passes one value, which is checked before the handler runs |
| `middleware` | Middleware for this function, after the matching folder and file middleware |

Argument rules:

- Positional `get` arguments must be `string`, `number`, `boolean`, or arrays of them.
- Other arguments must be JSON values.

A file in `server/functions` can export only server functions and `middleware`.

### `refresh`

Set `refresh` after `get` and `live`. It accepts a duration in seconds or minutes,
such as `'30s'` or `'5m'`, with a minimum of `'1s'`. A callback receives the latest
result from `get` and returns the next duration or `false` to pause scheduled
checks. The subscription stays open for `updates` and `define.invalidate`, and
the callback runs again when either produces a fresh result.

Readers of the same function share scheduled checks within one server process
when their live key, query inputs, request headers, state and platform match.
Headers and state only count when the function reads them. The read after a change
is shared the same way, with or without `refresh`: a hundred people reading the
same list cost one read when it changes. Each subscription runs its own middleware
and reads its own initial result.
Checks stop when the last reader leaves. Reads with request data the server
cannot compare, such as class instances in state, keep their own schedule.

See [Schedule checks with `refresh`](../server-live.md#schedule-checks-with-refresh)
for a complete server function and a callback that adjusts the interval.

### `websocket` handler

Returns an object:

| Key | Meaning |
| --- | --- |
| `initial()` | Sent to each person who joins, and again after a reconnect |
| `message(value)` | Runs for each message. What it returns goes to everyone in the room |
| `close()` | Optional. Runs when someone leaves. What it returns goes to the others |

Return `replyToSocket(value)` from `message` to resolve the sender's `send()`
promise with `value`. An ordinary return value also broadcasts to the room.
See [the chat example](../server-streaming.md#websockets) for both paths.

## `ServerContext`

The first argument of every handler and middleware.

| Property | Meaning |
| --- | --- |
| `request` | The `Request` |
| `url` | The request `URL` |
| `params` | Path parameters, for `app.get('/users/:id', …)` routes |
| `state` | The per-request state |
| `services` | The services |
| `platform` | Runtime extras, like a Worker's `env` and `executionCtx` |
| `requestId` | The request's id, for logs and traces: the `x-request-id` header a proxy sent, or a new random one. A page's calls to its own server functions share it |

`url` and `requestId` are made when they are read, so a copy (`{ ...context }`) has
neither. Pass the context itself on, or [name what you need](../server-functions.md#the-context).

## `serve`

```ts
const app = serve(options);
export default app;
```

| Option | Meaning |
| --- | --- |
| `define` | The object from `createDefine`. Required |
| `state(request)` | Creates the state for each request |
| `platform(request)` | Creates `context.platform` |
| `render` | Default `RenderPolicy` for every `app.ssr` |
| `bus` | Shares invalidations across [server instances](../server-instances.md): `postgresBus`, `pgBus`, `redisBus` or your own |
| `live` | Optional scaling settings: `{ shards }` for Cloudflare `AuwlaLiveHost` sharding (default `1`), `{ partition(request) }` to isolate live traffic per tenant/workspace across Cloudflare DOs and partitioned buses (including local hubs), and `{ socketHost }` (`'single' \| 'per-room' \| (request) => string`) for distributing `AuwlaWebSocketHost` Durable Objects on Cloudflare |
| `onError(error, context)` | Builds the response for an error thrown by a handler |
| `onRender(report, context)` | Called after each page render, with how it went |
| `onTrace(event)` | Called for every request, server function call, page render and live read, with `kind`, `name`, `requestId`, `startTime`, `durationMs`, `outcome`, and `status` or `error`. Nothing is timed without it |
| `liveHeartbeatInterval` | Milliseconds between keep-alive messages on idle live connections. Default `15000` |
| `maxBodySize` | The largest request body, like `'500kb'`, `'25mb'` or `'1gb'`. A larger one answers 413. Default `'10mb'` |
| `maxLiveSessions` | Live connections one server process keeps open; each tab with live data holds one. A tab over the limit waits and keeps trying. Default `5000` |
| `requestTimeout` | Milliseconds a request may take to start its answer before the server answers 504; `0` for none. The 504 comes at the limit or up to a sixteenth of it later, never earlier. A live read, a streamed page or a download starts at once and streams as long as it needs. Default `60000` |
| `trustProxy` | Behind a proxy that handles HTTPS: read the address the browser used from `X-Forwarded-Proto` and `X-Forwarded-Host`. Default `false` |
| `trustedOrigins` | Other origins whose pages may call server functions, like `['https://admin.example.com']`. Default none |

### `ServerApplication`

| Method | Meaning |
| --- | --- |
| `app.use(...middleware)` | Middleware for every request |
| `app.use(path, ...middleware)` | Middleware for matching paths, like `'/api/admin/*'` |
| `app.get(path, schemas?, ...middleware, handler)` | A route. Also `post`, `put`, `patch`, `delete`, `head`, `options`. `schemas` is an object with any of [`body`, `query` and `params`](../server-integrations.md#checking-what-a-route-is-sent) |
| `app.ssr(Component, policy?)` | Renders pages with `Component` |
| `app.ssr(path, Component, policy?)` | Renders pages below `path` with `Component` |
| `app.fetch(request, options?)` | Handles a `Request`. `options.platform` sets `context.platform` |

A route handler returns a `Response`, or any other value to send as JSON.

### `RenderPolicy`

| Option | Meaning |
| --- | --- |
| `mode` | `'resolve'` (default): wait for data. `'stream'`: send at once, then each part as its data arrives. `'shell'`: send loading states |
| `delivery` | `'stream'` (default) sends the document progressively when the mode supports it. `'buffer'` holds the document until rendering finishes, and settles `'stream'` mode like `'resolve'` |
| `timeout` | Milliseconds to wait for data |
| `deadline` | Milliseconds for the whole render. In `'resolve'` mode, a render still running then answers 500 with the page's document, and the browser renders the page |
| `nonce(request)` | This request's Content Security Policy nonce, for the inline scripts of `'stream'` mode and a server-rendered page's styles. See [Security](../security.md#content-security-policy) |
| `markers` | `false` to leave out what the browser needs to take over the page |

See the [server rendering guide](../server-rendering.md#render-modes) for choosing a mode.

## Middleware

```ts
type Middleware = (context: ServerContext, next: () => Promise<Response>) => Response | Promise<Response>
```

Call `next()` to continue, or return a `Response` to stop. Middleware can also be:

- exported as `middleware` (an array) from a server functions file, for every
  function in that file;
- exported from a `_middleware.ts` file in a folder under `server/functions`, for
  every function in that folder.

## Responses

| Function | Meaning |
| --- | --- |
| `json(data, init?)` | A JSON response |
| `error(data, { status })` | A JSON error response. `status` must be 400–599. A `message` in `data` becomes the browser's error message |
| `page(<Component />)` | Server-rendered markup, returned from a server function |
| `after(work)` | Runs work after answering the request. Workers use `waitUntil`. Bun and Node wait during graceful shutdown up to `shutdownTimeout`. Outside a request it starts at once |

## Cookies

| Function | Meaning |
| --- | --- |
| `getCookie(request, name)` | The cookie's value, or `undefined` |
| `setCookie(response, name, value, options?)` | Adds a `Set-Cookie` header |
| `deleteCookie(response, name, options?)` | Expires the cookie |

| Option | Meaning |
| --- | --- |
| `path` | Default `/`. Use the same path when deleting |
| `domain` | |
| `maxAge` | Lifetime in seconds |
| `expires` | A `Date` |
| `httpOnly` | Hide from browser scripts. Default `true` |
| `secure` | HTTPS only. Default `true`; the development server leaves it out on plain HTTP |
| `sameSite` | `'strict'`, `'lax'` or `'none'`. Default `'lax'` |

## Push

From `@auwla/server/push`. [News from your server](../native/push.md) shows how to use it.

| Function | Meaning |
| --- | --- |
| `sendPush(subscription, message, options)` | Shows a notification on one phone or browser, also while the app is closed. Gives `'sent'`, or `'gone'` for one to delete. Throws a `PushError`, with the push service's `status` |
| `createPushKeys()` | Makes a pair, `{ publicKey, privateKey }`. `npx auwla push-keys` prints one. Make it once, not at each start |

`subscription` is `subscription.toJSON()` from the page. `message` needs `title` and `navigate`. Its `data` is for your own code: [an Android plugin can read it](../native/push.md#ring-in-place-of-a-notification) and ring in place of a notification.

| Option | Meaning |
| --- | --- |
| `keys` | `{ publicKey, privateKey }`. **Required** |
| `contact` | Where a push service reaches you: `mailto:…` or `https://…`. **Required** |
| `ttl` | For how many seconds to keep trying. Default four weeks |
| `urgency` | `'high'` (default), `'normal'`, `'low'` or `'very-low'` |
| `topic` | Of those still waiting with the same topic, only the last arrives |
| `signal` | An `AbortSignal` |

## Rendering without `serve`

For your own server setup:

| Function | Meaning |
| --- | --- |
| `renderToString(Component, options?)` | The page as an HTML string |
| `renderToReadableStream(Component, options?)` | The page as a stream |
| `render(Component, options?)` | The page plus the data the browser needs |

## Generated types

Each server function module gets its own generated declaration file under
`.auwla/functions/<path>.d.ts`, which types `#server-functions/<path>` (so
different files can export functions with the same name and edits only touch
that module's types). Map it in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "paths": {
      "#server-functions/*": ["./.auwla/functions/*.d.ts", "./.auwla/functions/*/index.d.ts"],
      "#server/*": ["./server/*"]
    }
  }
}
```
