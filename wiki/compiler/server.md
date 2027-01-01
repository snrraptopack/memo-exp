# Server

**Folders:** `server/`, `features/browser-globals/`

An app with a server is two programs compiled from one project: the browser's and the server's. This page covers what the
compiler makes for the server, and how `@auwla/server` and `@auwla/adapters` run it. How the HTML is written is in
[server HTML](server-html.md). How to use all this is in [docs/server.md](../../docs/server.md),
[server functions](../../docs/server-functions.md) and [server components](../../docs/server-components.md).

## Files

| File | What it does |
| --- | --- |
| `server/application.ts` | `createApplication`: both programs over one host |
| `server/functions.ts` | Reads the server functions of a module |
| `server/generate.ts` | What client code gets for them, and their types |
| `server/registry.ts` | The server's table of functions, middleware and services |
| `server/config-declarations.ts` | The types of a request's `state`, `platform` and `services` |
| `server/delivery.ts` | How a built server finds its page and files, on each host |
| `server/pages.ts`, `page-build.ts`, `page-inputs.ts` | Server pages |
| `server/whole-pages.ts` | Whether every page is sent whole |
| `server/index.ts` | The public API |
| `features/browser-globals/index.ts` | Warnings about `window` and the like |
| `features/state/request-owned.ts`, `request-dom.ts`, `request-scope.ts` | State that belongs to one request |

## Application

```ts
const application = createApplication({
  client: './src/main.ts',
  server: { entry: './server.ts', folder: './server' },
  host: fileSystemHost(root),
});
const { client, server, functions, declarations } = await application.build();
```

- **The server folder is given, never guessed from its name.** Without one, nothing is server-only.
- **The browser's build** must not hold server code. `#server/…` in it is an error, and so is a relative path into the
  server folder. Both are reported where they are written. With a server, the entry takes over the server's markup
  (`@auwla/runtime/hydrate`).
- **The server's build** resolves `#server/…`. Its `serve()` comes from a generated module that adds the functions and the
  delivery. Only a module that takes `serve` gets that one, as the functions themselves import `@auwla/server` too.
- **Generated modules** are virtual files in `.auwla/`, compiled and updated like any other.
- A `.auwla` file works wherever a `.ts` file does, without its extension in addresses and names.
- `update(paths)` builds both again and says what changed in each.

### The barrel

`#server-functions` holds all functions, but `import { getUser } from '#server-functions'` is printed as an import of the one
module that defines `getUser` (`link/specifiers.ts`). Through the barrel, every page would load every function's code.

### Server types

`.auwla/server-functions.d.ts` types the barrel from the real handlers. `.auwla/server-config.d.ts` gives `state`,
`platform` and `services` their types, from the folder's `define` module and each `define.service('name')`.
`declarationFiles(build)` lists the files, so every tool writes the same.

## Server functions

`analyzeServerFunctions` reads from the syntax alone what a module exports: each `define.function({ get | post | … })`, its
address `/_fn/<module>/<name>` and its parameters. Those of a `get` go into the address, so each is one simple value. Any
other export is an error.

The browser's build gets a function of the same name that calls `$fetch`, or the helper for a stream, a page or a
socket. The server's build gets one that calls the handler in memory.

`live` and `updates` with an untyped argument must come after the handler. TypeScript reads an object from top to
bottom, and the types would be `unknown` otherwise; the compiler says to move them.

### Registry

`.auwla/server-functions.server.ts` is the server's table. It imports each handler by its name and gives each route its
folder's `_middleware.ts`, its module's middleware and its own. It also holds the route that runs a server's `$routed`, and
imports the modules that register services.

### Forms

A `post` with an `input` schema, or without arguments, can be a form's `action`. The form then works without JavaScript:
it posts to its own page, `packages/server/src/native-forms.ts` runs the function through the usual middleware and checks,
and the page is sent again with the result or the errors. `$forms` calls the same function without leaving the page.

### What JSON can't carry

A result is typed as what JSON makes of it: a `Date` is a `string`. In development, a result that would lose something (a
`Map`, a file, a function) fails and names the function and the place. So does a file given as an ordinary argument, as
it belongs in a form. A production build has no such checks.

## Request isolation

One process renders for everybody with the same modules. So module state that a render writes would reach the next
person. In a server build such state belongs to the render, and everything else is ordinary JavaScript.

**Which state** (`request-owned.ts`). A name at the top of a module that a function outside server-only code writes: by
assignment, by editing it, or through a program function or method that does. Aliases and imports are followed. A package's
objects are not counted (`db.query()`), nor what only the module's top level writes.

**How** (`request-dom.ts`). The module keeps its variables for code outside a render. Its setup is also printed as
`_initModuleState(record)`, which fills a new record. Each function that uses the state starts with
`const _state = _moduleState()`, and the runtime gives the record of the current render
(`packages/runtime/src/module-state.ts`). Statements that touch no such state still run once. Classes and functions that
hold state are in the record too.

**A setup that waits** (`let n = await load()`) is run before the page is mounted. `renderToString` can't wait and gives an
error for it.

State inside a library stays shared by everyone, and a request that renders twice has a record for each render.

## Backend code

Code that runs only on the server is compiled as plain code: no readers, no watching of edits, no waiting for values. That
is the server folder, the entry and the generated table, but not the functions as components call them. A module there
that holds markup is compiled as usual.

## Browser globals while rendering

`window` in a component's own render code fails on the server. The server's build warns about it: one warning per name and
component. It skips handlers, effects, callbacks, `typeof window`, and reads behind a condition or in a `try`. The names
are those that Bun, Node and Workers all lack.

## Server pages

`return page(<Board notes={notes} />)` in a server function sends markup. The browser gets HTML, and a program only when the
markup can change by itself.

1. **Extract** (`pages.ts`). The JSX moves into a module of its own, `.auwla/pages/<module>.tsx`, as a component whose props
   are the values it uses. The handler stays plain code. `page` is known by where it is imported from. Its tags must be
   imports.
2. **What the browser gets** (`page-build.ts`). No handler, `ref`, spread, effect or cleanup in anything the page reaches:
   nothing but HTML. A package only counts when one of its components is shown or one of its values is handed on, so
   Markdown turned into HTML ships no library. Otherwise the browser gets the page's component. It may come from the
   server folder, but anything else of that folder it imports is an error.
3. **Its data** (`page-inputs.ts`). Only the paths that the components read: `user.name`, not `user.password`. A value that
   goes where it can't be followed is sent whole.
4. **Its styles** go with the HTML.
5. **In the browser** `.auwla/page-bindings.ts` knows each page and loads its component when one is there. It takes over the
   page's nodes (`packages/runtime/src/page-bindings.ts`), and a newer answer reaches the same instance.

A page without a program may be sent in parts as its data comes.

## Delivery

`server/delivery.ts` writes the module through which a built server finds its HTML file and the client's files, and the module
that a host starts.

| Runtime | How |
| --- | --- |
| `bun`, `node` | The files are beside the server. Run directly, it listens |
| `cloudflare` | The files are the Worker's assets. `wrangler.json` says so, and declares the Durable Objects |
| `vercel-bun`, `vercel-node` | A function around the same `app.fetch`; Vercel serves the files |

A Worker is called with `(request, env, ctx)`. The app reads both as `platform.env` and `platform.executionCtx`.

**Stopping** (`packages/adapters/src/graceful.ts`). On `SIGTERM` or `SIGINT`: stop listening, end the live streams cleanly so
browsers connect again, finish the running requests and the work given to `after()`, for at most `shutdownTimeout` (8 s),
call the entry's `dispose`, and exit.

### Whole pages

When every `serve()` and `app.ssr()` has its policy written in place and none streams, the build holds only the text
programs ([server HTML](server-html.md#one-program)).

## A request

`packages/server/src`:

| Topic | Where | Rule |
| --- | --- | --- |
| Another website's page | `request-origin.ts` | Changes, sockets and `$routed` from another origin get 403 before any middleware. `trustedOrigins` names exceptions. A `get` is let through, and so are the author's own routes |
| Behind a proxy | `forwarded.ts` | `trustProxy` takes scheme and host from `X-Forwarded-*` |
| Body size | `request-body.ts` | 10 MB, then 413, counted while reading |
| Time | `request-timeout.ts` | 60 s until an answer starts, then 504. All waiting requests share one timer |
| Guards | `define.ts` | `define.guard(check)` is middleware that also types `state` |
| Schemas on a route | `route-input.ts` | Checked after the middleware, so a refused caller learns nothing |
| Cookies | `cookies.ts` | `HttpOnly`, `Secure`, `SameSite=Lax` unless told otherwise |
| Caching | `http-router.ts`, `document.ts` | Functions answer `private, no-store`, pages `private, no-cache`, unless the author set a header |
| Errors with data | `error.ts` | `error(data, init)` is typed through to a form's `error.data` |
| After the answer | `after.ts` | `after(work)` runs once the answer is sent. A Worker keeps running for it |
| Tracing | `trace.ts` | `serve({ onTrace })`: requests, functions, renders and live reads |
| An old page after a deploy | `missing-function.ts` | An unknown `/_fn/…` gets 404 with `x-aw-function: missing`, and the browser reloads once |
| `$fetch('/api/…')` in a render | `session.ts` | Goes to this request's own app, never to a global `location` |

**A render that fails** answers 500 with the page's HTML and an empty place for the app, so the browser can still try. A page
that streams has sent its status by then.

## What a request costs

`bench/server` measures it. What to keep true when changing this path:

- **Make nothing before it is read.** The URL, the request's id and the trace are getters of a class. An object with
  getters of its own is ten times slower to make on Node.
- **No promise without a reason** (`answer.ts`). A handler that returns at once is answered without one.
- **Work out once what can't differ between requests**: a route's middleware, whether it is a function.
- **Leave the answer's body alone.** Only live streams are read through a stream of our own.
- **Read headers only where they can matter**: making them costs on Bun.
- **Bun is given the plain paths** (`hostPaths`, `serve.ts`) and says which one matched, as making `request.url` costs more
  than the router. The router still decides everything else.
- **On Node, `Request` and `Response` are ours** (`packages/adapters/src/node-request.ts`, `node-response.ts`) and make the
  real ones when something needs them. They pass `instanceof`, and `node-globals.ts` must be imported before the app.
  `node-host.test.ts` compares them with real ones; add a case for every change.
- **A page's calls to its own functions** make no request (`inner-request.ts`). Its data goes to the browser as the text it
  came as, and is copied for the page, so an edit during rendering isn't sent twice (`json-copy.ts`).

Tried without gain: leaving out the request's scope, another way to read a promise's state, parsing less of `Origin`.

## Live data

A live read is a `get` with `live`, which names its keys. A change names the keys it `updates`, and the readers of those
keys are read again.

- **One connection per tab** carries all reads (`/_aw/live`, `live-session.ts`; in the browser
  `packages/data/src/live-multiplex.ts`). Each value is sent as a patch of the last one when that is smaller.
- **Readers share a check** when function, keys, inputs and everything the handler read of the request are equal
  (`live-refresh.ts`, `live-refresh-identity.ts`). A key alone never decides that, as results differ by person.
- **Access is checked again** before each later value, with the same middleware (`live-access.ts`). A socket that only
  listens is checked when something is sent and its last check is 5 s old.
- **A read that fails** with a 5xx, 408 or 429 keeps its value, sets `error`, and asks again after 1 s, doubling to 30 s.
  Another status is the function's answer and ends it. The browser gets a reference to the server's log, not the message.
- **Coming back** (`live-reconnect.ts`): the wait is partly random, so tabs don't all return at once after a deploy. It
  ends when the browser is online or shown again. Three missed heartbeats count as a lost connection.
- A change is announced even when the browser that made it has left.
- A process keeps 5,000 live sessions (`maxLiveSessions`); the next gets 429 and tries again.

### Several instances

A change is known only in its own process. `serve({ bus })` tells the others, and each reads for its own readers
(`live-bus.ts`). There is a bus for Redis, for two Postgres clients, and one in memory for tests.

- A request's messages are sent before it answers, for at most 2 s, as Vercel freezes a function after its answer.
- Each change has a stamp, and each value says which changes it covers. So a page keeps its own edit on screen until a
  value includes it, for at most 3 s.
- A control for a session that another instance holds gets 409, and the browser then gives each read its own stream.

### Cloudflare live delivery and capacity

A Worker can't write to another request's stream, so all live reads go to one Durable Object, `AuwlaLiveHost`
(`live-cloudflare.ts`), which runs the same app. Every Worker tells it of changes. Without its binding (`AUWLA_LIVE`),
readers hear only changes from their own isolate, and a warning says so.

It is one object per app, and its limit has not been measured. To size a deployment, vary the open sessions, the changes a
second and the size of a result, and watch a busy and a quiet key together. A list that keeps its last 100 rows sends
everything for each new row, as all rows move; one that only grows sends a small patch.

## WebSockets

`define.function({ live, websocket })`, with the browser's side in `packages/data/src/socket.ts`.

- The upgrade goes through the same middleware as any request (`websocket/upgrade.ts`).
- A room is the function and its `live` key (`websocket/room.ts`). What a handler returns goes to the room, and
  `replyToSocket` answers only the sender.
- Bun uses its own topics, Node uses Crossws, and Cloudflare a Durable Object (`AuwlaWebSocketHost`).
- A reader that is too slow is disconnected, and comes back to a fresh first value.
- The browser connects again after 250 ms, doubling to 30 s. It stops after a normal close (1000), a refusal (1008), or five
  tries without a first `ready`.

## Tests

`server/*.test.ts` has the analysis, the output and the errors. `server/*.app.test.ts` builds apps and runs them on Bun,
Node and workerd. `packages/server/tests` and `packages/adapters/tests` test the server, `packages/data/tests` the browser's
side, and `packages/vite/tests` built apps in a browser.
