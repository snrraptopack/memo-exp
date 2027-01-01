# Server

**Folders:** `server/`

Status (2026-11-12): server function analysis, client facades and declarations (matching the old
compiler's exactly), the application (a client and a server build of one project), the registry and
the server entry's integration are built, and the Bun plugin and command line build both programs: a
server built that way renders its page, serves the client's files and answers its server functions
(`project/bun.test.ts`, `project/cli.test.ts`). The user asked (2026-11-12) that the project compile
SSR without Vite, so that Vite and the Bun plugin are thin adapters with the same features.

Running it found two things, both fixed:

- `serve()` was redirected for every `@auwla/server` import, including the app's
  `define.ts` (`createDefine`). The generated module imports every server function and server
  functions import `define`, so that made a cycle, and a function read `define` before it was set.
  Only a module that takes `serve` (by name, as a namespace, or re-exported) gets it now, as the old
  Vite plugin decided.
- `app.ssr(Page)` passes the compiler's component adapter (a component used as a value,
  `componentValue`), and the server's render session called it, getting a render value and
  printing `[object Object]`. The session now renders the component behind it
  (`valueComponent`, `packages/runtime/src/components.ts`; `packages/server/src/session.ts`); for
  an old compiled root it is the root itself.

## Pages written as text

In a server build each component has a second program, which writes its HTML while it runs
(`wiki/compiler/server-html.md` has the design and what it covers). `core/emit/text-component.ts` prints the component's
setup with the ordinary emitters and joins the two in one function; `core/emit/text.ts` prints its markup,
the flat programs of markup that keeps nothing, and the calls a view keeps.
`core/emit/flat-component.ts` decides which components are printed without an instance. When the server's
code shows that no page streams (`src/server/whole-pages.ts`), the build holds this program alone
(`core/emit/whole-pages.ts`, `CompileModulesOptions.wholePages`). The runtime's side is
`runtime/src/text-view.ts`, and the server's `server/src/text-plan.ts`. `tests/delivery/views.test.ts`
renders every case both ways.

## What it does

An application with a server has two programs: the client entry's and the server entry's
(`docs/server-rendering.md`). Server functions live in `server/functions/` (`docs/server-functions.md`);
client code calls them through `#server-functions`, which a client build turns into facades that
call each endpoint over HTTP, while the server build routes each endpoint to its handler.

- `analyzeServerFunctions(moduleId, source, functionsRoot)` (`server/functions.ts`) reads what a
  module exports from its syntax alone: each `define.function({ get|post|put|patch|delete })`,
  its endpoint (`/_fn/<module>/<name>`), its method, and its transported parameters. A GET's go
  in the query, so each needs one scalar type. Any other export is an error, since it would cross
  the client boundary. An inline `live` or `updates` written before the handler, with an argument
  left untyped, is an error asking to move it: TypeScript types an object literal's functions top
  to bottom, so that argument settles as `unknown` before the handler's types exist, and no
  signature in `define.ts` can change that (it already uses `NoInfer`). A typed argument, a
  context-only key, or an `input` schema works in any order. The error fires only when the
  handler has an untyped parameter (its context): a handler with none, like `async get() {}`,
  is typed first wherever it sits (`typedLate`). An inline `refresh` callback with an untyped
  result parameter before such a handler is the same error; an `input` schema doesn't help it,
  since its type is the handler's result. `refresh` is accepted only beside `live` on a GET (an
  error otherwise); the registry passes the function's `refresh` (parsed milliseconds, or the
  author's callback) to its route. The server's live engine (`packages/server/src/live.ts`,
  `createLiveSubscription`) schedules each check after a result, from the fixed interval or
  the callback's answer (`false` pauses until another result), sends a value only when its
  JSON changed, and keeps the last value and pace when a check fails.
  `live-refresh.ts` shares scheduled reads in the same server process. Readers share one check
  when their function, live key, URL, validated inputs and platform are equal, and so are the
  parts of the request the handler read (`live-refresh-identity.ts`, `observedContext`): all
  headers if it read `request`, the middleware state if it read `state`. A handler that read
  neither answers everyone alike, so different people share its check. A live key alone never
  decides it: a key only groups reads for invalidation, and one broad key covers reads whose
  results differ by input and by person. A check that reads more than its readers had (`state`
  for the first time) answers only the reader that ran it; the others run their own at once, and
  each joins again under what it has read by then. A check shared without `request` runs outside
  every request's async scope, so an `AsyncLocalStorage` can't give one person's data to
  another; one that read `request` runs in its reader's scope. The initial read runs for each
  subscription, since its middleware ran for it. The read after a change is shared by the same
  rule, for every live function with or without `refresh` (`LiveRefreshPool.read`): readers with
  one identity asking for the same revision wait on one read, which stops when none still waits.
  A page isn't shared; each reader renders its own (`packages/server/tests/live-shared-reads.test.ts`).
  An invalidation or final disconnect cancels the outstanding shared check. Opaque request state, opaque arguments and a Worker's per-request platform stay
  on their own schedule.
- `serverFunctionClient(module, dataModule, options)` (`server/generate.ts`) is the facade: the
  same names, calling `$fetch` (or a streaming, page, or socket helper) with GET parameters in the
  query and non-GET parameters through `serverFunctionRequest` (plain JSON when no `File`/`Blob`
  is present, switching automatically to `FormData` + `x-aw-multipart: 1` when arguments contain
  files or blobs, reconstructed on the server by `multipartArguments`). `createApplication`
  generates separate `client` and `server` facades (`side: 'server'` uses
  `createServerStreamingSource`, `createServerSocketConnection`, and `createServerPageSource`),
  so browser SSE multiplexing, JSON-patch baselines, reconnect loops, and the WebSocket client
  never enter server or Cloudflare Worker bundles.
- `serverFunctionDeclarations(modules, resolve)` types the flat `#server-functions` barrel through
  type-only imports of the real handlers. Names must be unique across modules.

The old compiler (`packages/compiler/src/server-functions.ts`) was the oracle while it existed: the
server package routes by the same metadata, so `server/functions.test.ts` compared the analysis,
the facades and the declarations with its output. Since its deletion (2026-11-17) the test states
what both agreed on: each function's method, endpoint and parameters, the facade's calls and the
barrel's types, and every error.

## Calls from another website's page

A page of another website can make a signed-in user's browser send a `text/plain` or form body here
with the user's cookies, without asking permission. So the router (`http-router.ts`) answers 403,
before any middleware, to a `post`, `put`, `patch` or `delete` server function, a WebSocket upgrade
and `$routed` work (`/_aw/routed`) that such a page asks for. The live session and the form
posts of a page refuse in the same way. `request-origin.ts` decides: an origin that
`serve({ trustedOrigins })` names is accepted first (a sibling subdomain is only `same-site`), then
the browser's `Sec-Fetch-Site`, then `Origin`. A request with neither is not from a page. A `get` is
left alone, since the other page can't read its answer, and so are the author's own routes
(`app.post`), which webhooks call. Tests: `packages/server/tests/cross-origin.test.ts`.

## What a request costs

`bench/server` measures requests per second through what a build runs, beside bare Bun, Elysia and
Hono. The first run (2026-12-24) found the server doing work per request that no request asked for.
What to keep true when changing this path:

- **An answer's body isn't touched.** The host counts running requests itself and passes the drain
  `pending` ("Stopping", below), so only a live stream is read through a stream of our own.
- **Nothing is made until it is read.** `context.url`, `context.requestId` and the trace are getters.
  The path and a `get` function's arguments are cut from `request.url` as text
  (`request-path.ts`), and the path is checked and normalized only when it isn't a static route's own.
- **What can't differ between requests is worked out once.** A static route's middleware list is kept
  (`pipelineFor`, `http-router.ts`), and so is whether its route is a function.
- **No promise without a reason** (`answer.ts`, 2026-12-25). A handler that returns its value without
  waiting is answered without one, from the router to the host: `Answer` is a response or a promise
  of one. `serve().fetch` still always gives a promise. The generated Bun host asks for the answer itself,
  with the function kept on `fetch` under `Symbol.for('auwla.answer')`: on `fetch`, so that whoever
  puts another in its place replaces both. Middleware gets a promise from `next()` all the same, and one that
  returns it as it came has waited for nothing (`runMiddleware`); a guard whose check is synchronous does
  that. A request that does wait takes one step after its handler (`finishedLater`), the time limit included.
- **One object, not a dozen closures.** What a request may need later (`after()`, the sends its answer
  waits for, reporting a stream's failure, a page's `$fetch`) is in methods of `ActiveRequest` and
  `FunctionCall`, and made when it is used. Over real connections, what a request leaves to collect
  costs about three times what a loop in one process shows, so measure with `bench/server`.
- **Every function call takes the same short way** (`answerCall`, `server-function-routes.ts`):
  `live` and `updates` too. Only what has something to wait for goes on in `answerLater`. An `async`
  handler that waited for nothing has its value already, and Bun can say so (`settled`, `answer.ts`);
  other hosts wait a turn for it. A `post`'s body always comes after its headers, so a write waits once
  for it, and then reading, checking and calling are one step.
- **A live read called once makes only what is used** (`HandlerRun`, `http-router.ts`). It runs again when
  its data changes meanwhile, so each run can be cancelled apart from its request. The second `Request`,
  its `AbortController` and the joined signal are made when the handler reads `request`, and the
  listener for a browser that leaves when there is something to wait for. It still subscribes, since a
  bus or a Durable Object follows what is being read; each read needs a listener function of its own.
- **The time limit is part of the last step** (`createAnswerLimit(…)(request, answer, finish, fail)`), and
  covers it: a bus send the answer waits for and an `onError` that stalls run out like a handler. Waiting
  requests are a linked list, and the timer never keeps a process running, so nothing is switched on
  and off around a request. The timer ticks sixteen times within the limit and ticks are the time, since
  reading the clock for each request cost as much as a promise. Never the saved time of the last tick
  instead: after a second of busy work it would give a new request a second less.
- **What a handler returns later is made into a response in that same step** (`finishedLater`,
  `responseOf`), inside the request's scope, as a value's `toJSON` is the author's code. Middleware is
  given a response, so with any the response is made before it (`answerOf`).
- **A route's schemas add no wait of their own** (`route-input.ts`, 2026-12-25). It waits for the body,
  then checks, handles and answers in one step, and a schema that waits is waited for. As `async`
  functions they made five promises for a short write. The checked context is a class with all its
  fields from the start (`CheckedContext`).
- **The context's `url` and `requestId` are its class's getters** (`RequestContext`, `http-router.ts`,
  2026-12-25). An object with getters of its own took 770 ns to make on Node, more than the rest of a
  request, and 93 on Bun; this takes 63 and 26. So `{ ...context }` has neither of the two
  (`docs/reference/server.md` says so). What they read is under a symbol and not in a private field, which a
  `Proxy` of the context can't read: a WebSocket's room is looked for through one. Test: `context.test.ts`.
- **A request's headers are read only where they can matter**, as reading them makes them on Bun. An
  upgrade or a live read is only asked for at `/_fn/…` or `/_aw/live`, so other addresses are answered
  without a look (`ws-bun.ts`, and `liveFunctionsOnly` in `graceful.ts`; a backend not made with
  `serve()` may stream live anywhere, so its headers are read).
- **Finding a route costs next to nothing, making a request's address doesn't.** Bun makes `request.url`
  when it is read, which costs more than all the router does with it. So the generated Bun host gives
  Bun the paths that stand for themselves (`hostPaths`, `serve.ts`; `routes`, `delivery.ts`), and Bun says
  which one it matched (`ServerDispatchOptions.path`). Nothing else is decided there: middleware, methods and
  the handler are the router's, as for any request. Bun compares a path as it is written, so `//a`,
  `/%61` and `/x/../a` still come to `fetch`. Paths with a parameter do too: their values are in the
  address. There are none below a base or with `trustProxy`, where a request's own address isn't the one
  the routes are for. `compiler/src/server/delivery.test.ts` asks a host with and without them the same
  things. One answer differs: with a `Host` no address can be made of, a handler that never reads the
  address runs, and one that does gets the 400 (`failed`, `http-router.ts`).
- **Every context is frozen**, though it costs a fortieth of a short write: assigning to it is a mistake
  that fails everywhere (`context.test.ts`).
- **Tried, and not worth it:** leaving out the request's scope, reading a promise's state another way,
  parsing less of `Origin`. In one process each looked like a gain, and through a built host none was.

**The Node host** (`@auwla/adapters`, `node-host.ts`, 2026-12-25). Node's `Request` and `Response` were
most of what its built server cost: a parsed URL, a `Headers`, an abort signal that follows another and
a stream for each body. `createNodeHost`, which the generated host calls, uses neither unless asked:

- **`NodeRequest`** reads what `node:http` has: the address (put through `URL` unless it is plainly
  one the standard keeps as it is), headers, and a body read as text or JSON. Its signal is made when
  something reads it. Anything else is asked of a real request, made then.
- **`NodeResponse`** is a text, a status and headers. `json-check.ts` makes one through
  `Symbol.for('auwla:text-response')` while this host runs, and the host writes it at once. Reading its body
  or copying it goes to a real response, made then.
- **Both pass for the real ones.** `instanceof` holds. `new Request(request)` and `fetch(request)` look
  inside a request, where only one Node made has anything, so `node-globals.ts` hands them the real
  one. The host imports it before the application, as a library may keep `fetch` as it loads; it is listed
  under `sideEffects` in `package.json`, or a bundler would drop it.
- **`node-host.test.ts` runs the same handlers on Node both ways**, with real requests and with these,
  and compares every answer: addresses, hosts, headers, every way to read a body, copies, a client that
  leaves, failures. Add a case there when changing any of this.
- Two things differ from a real request, on purpose. `//elsewhere/admin` is that path on this host, and
  not `/admin` of another (`targetURL`, also in `toWebRequest`). An answer that fails on its way sends a 500
  without the headers it had set, its cookies among them.

**A page** (2026-12-26). Rendering one was compared with six other frameworks
(`bench/meta-frameworks/PAGES.md`), and Auwla was sixth. Beside what the compiler does for it
(`sources.md`, "An app with server functions"), a page now costs only what it uses:

- **A page that waits for its data is one text.** In `resolve` mode nothing is sent before the render is
  done, so it isn't read through a stream of the render and another of the document
  (`renderForDocument`). A `<title>` made from loaded data is in the head that is sent.
- **Its reads of its own functions make no request on Node.** `InnerRequest` keeps what the page asked
  with, and makes the headers, the signal or a real `Request` when the function reads them, as
  `NodeRequest` does. A read without a body, and only under the host a build writes.
  `inner-request.test.ts` does the same things with one and with a real request, and compares.
- **Its route runtime answers reads itself** (`createRequestRouteRuntime`, `router/src/request-runtime.ts`)
  and makes the engine, with its history and scrolling, for the first call that needs it, such as
  `navigate`. `request-runtime.test.ts` reads the same addresses with both.
- **A guard keeps no records when it has nothing to wait for** (`SourceEvaluation`, `data`), and
  neither does a scope entered twice (`captureBuildScope(kept)`, `runtime`). Waiting for data that is in
  memory takes no timer (`TURNS_WITHOUT_TIMER`, `data/src/runtime-lifetime.ts`).
- **An answer goes to the browser as the text it came as** (`readAnswer` and `answerText`,
  `data/src/serialization.ts`; `payloadJson`, `render.ts`; 2026-12-27). It isn't made into JSON again, and
  it is what the browser's own request would have got. That matters where a component edits its data in
  place (`rows.push(last)`): the browser runs the same component, so sent as the render left it, `last`
  was there twice. An answer written with spaces, for people, is sent without them. Data that didn't come
  as an answer (`resource.update`, a page of a list) is still checked property by property
  (`isJsonTransferValue`): a component may have put a getter or a symbol into it.
- **A function's value is copied for the page, not made into text and read back** (`answerToPage`,
  `handler-results.ts`; `jsonCopy`, `json-copy.ts`; 2026-12-27). The copy is what JSON would give,
  `toJSON`, dates and left out fields included, and shares nothing with the function's objects. The text is
  made once, for the browser. The response is an ordinary one that also carries both under
  `Symbol.for('auwla:answer')`: a middleware that reads it, or answers with another, is given or gives
  JSON. `json-copy.test.ts` compares the copy with `JSON.parse(JSON.stringify(value))`.
- **A page's id is made when something reads it**, also for its calls to its own functions.
- **Where the rest of the request around a page goes** (Node, 2026-12-27, of 304 µs): matching the page's
  function a second time is under 0.2%, and writing the body as Latin-1 saves under 1 µs; about 8% is the
  system call that sends it.
- **What is left** is the render itself: components make records of their nodes, are updated once their
  data is there, and are then written as text. Writing the text at once needs another output from the
  compiler for the server.

Vite's development server, Vercel and `createNodeHandler` still make real requests (`toWebRequest`), and
`sendNodeResponse` still sends a text in one write from under `Symbol.for('auwla:body-text')`.

A `Host` header no address can be made of (`Host: a b`) answers 400. Tests:
`packages/server/tests/answer.test.ts`, `request-path.test.ts`, `request-timeout.test.ts`,
`packages/adapters/tests/adapters.test.ts`, `graceful.test.ts`.

**A write whose browser left.** A `post`, `put`, `patch` or `delete` function that finished still
tells live readers through `updates` when its caller has gone by then: the change was made. Until
2026-12-24 the abort was checked after the handler and dropped the update, so other people's pages
stayed out of date. Test: `packages/server/tests/live-functions.test.ts`.

## Guards and a route's schemas

Added 2026-12-24, after Elysia's `derive`/`guard` and schemas.

`define.guard(check)` (`define.ts`, `createGuard`) is a middleware whose `check` returns what to put
on `state`, or a response. Its type is a `ServerGuard<TState, TGuarded>`; `GuardedState` replaces the
fields it returned, so `session?: Session` becomes `session: Session`. `member.function` is
`define.function` with the guard first in the function's middleware, so `live`, `updates` and live
access checks need nothing more, and the compiler needs no change: `definedFunction`
(`server/functions.ts`) reads any `<name>.function({ … })` (`functions.test.ts`). It passes once per
context, so listing it for a folder and a function costs one lookup; a live read's later access checks
have contexts of their own and run it again (`guard.test.ts`).

`app.post(path, { body, query, params }, ...middleware, handler)` (`route-input.ts`): checked after
the middleware, so a caller who is refused learns nothing of the input. The 400 has `error:
'invalid_request'`, `in` (the part) and `issues`. A wrong option, a schema that isn't a Standard Schema and a `body` on a
`get` fail as the route is registered. `ServerRouteMethod` (`serve.ts`) types all seven methods.
Tests: `packages/server/tests/route-input.test.ts`, types in `define.types.ts`.

## Behind a proxy

`serve({ trustProxy: true })` gives the application the address the browser asked for: the
application's entry replaces the request with one whose URL takes its scheme and host from the first
value of `X-Forwarded-Proto` and `X-Forwarded-Host` (`forwarded.ts`), ignoring a value that isn't a
scheme or a host, and carries a WebSocket upgrade's capability over. The origin check then compares
a page's whole origin with it. A built Node server listens on every address unless the entry names
a `hostname` (`delivery.ts`), as Bun does. Tests: `packages/server/tests/forwarded.test.ts`,
`compiler/src/server/delivery.test.ts`.

## Request bodies

`serve({ maxBodySize })` (default `'10mb'`) bounds every request's body, the author's routes
included (`request-body.ts`, applied by `application-handler.ts` at the application's entry, so
in-memory dispatches aren't counted twice). A body whose `content-length` is larger answers 413
before any middleware. One that doesn't say is counted as it is read, and the request answers 413
whatever its reader made of the failure. The rest is left unread for the host: Node's adapter reads
the connection only as the body's reader asks, and lets go of the rest once the answer is sent, so
the client can read the 413 and keep the connection (`adapters/src/node.ts`). The application also
gives Bun its `maxRequestBodySize`, and Bun then answers a larger body itself, declared or not,
whatever the application makes of it. So the generated Bun host says what it reads at most
(`ServerDispatchOptions.hostBodyLimit`), and the application measures only what a host doesn't: asking
for `content-length` makes all of a request's headers. A file in a form reaches a function with an `input` schema as a
`File`. Tests: `packages/server/tests/request-body.test.ts`, `packages/adapters/tests/adapters.test.ts`.

## Time and size limits

`wiki/open-work.md` P3. What a built server refuses, by default, on each host:

| Limit | Default | Where |
| --- | --- | --- |
| Body | 10 MB, 413 | `serve({ maxBodySize })`, above |
| Start of the answer | 60 s, 504 | `serve({ requestTimeout })`, `0` for none (`request-timeout.ts`) |
| Request line and headers | 16 KB, 431 | Node's `maxHeaderSize` (the entry may set it); Bun's `--max-http-header-size`; Workers 16 KB of URL, 128 KB of headers |
| Kept-alive connection | Node 65 s, Bun 120 s idle | `keepAliveTimeout`/`headersTimeout` (66 s) and `idleTimeout` on the entry (`delivery.ts`) |
| Whole request received | Node 300 s | Node's own `requestTimeout`, not forwarded: the name is `serve`'s |
| Live sessions | 5,000 per process, 429 | `serve({ maxLiveSessions })`, below |

`requestTimeout` races the application's answer at its entry (`application-handler.ts`), so an
in-memory dispatch isn't timed twice. Every waiting request shares one timer (`createAnswerLimit`),
which ticks while any waits and doesn't keep the process alive, so a request is given the limit and at
most a sixteenth more; a Cloudflare Worker can't share a
timer between requests, so there each has its own. It bounds the status and headers, not the body: live reads,
streamed pages and downloads answer at once. The handler isn't aborted: wrapping each request to
abort its signal costs about 1.4 µs, four times the timer, on every request; its late answer's body
is cancelled. The 504's JSON (`request_timeout`, a message) is what a form shows. The Node host keeps
a connection 65 s, past a load balancer's usual 60 s, since Node's own 5 s closes it while the balancer
sends on it (a 502). Tests: `packages/server/tests/request-timeout.test.ts`,
`compiler/src/server/delivery.test.ts` (431 by default, the entry's `maxHeaderSize` and
`keepAliveTimeout`).

**Typed `error()` bodies** (`wiki/open-work.md` N2, 2026-11-28). `error<TData>(data, init)` returns
`ErrorResponse<TData>`, the body's type held in the type-only marker. For a function a form can submit
to, the barrel adds `ServerFunctionErrors<__awErrorData<…>>` (`@auwla/data`), the union of the
function's `error()` bodies through `Jsonified`; `$forms` infers it as `TError`, so a submit error is
`{ kind: 'submit', message, status?, data?: TError, cause? }`. At runtime a refused call's
`RequestError` gives `status` and `data`, and the native-form path (`native-forms.ts`) puts the same
two in the page's form state. A function with no `error()` gives `data?: never`; a plain action keeps
`unknown`. Tests: `packages/server/tests/form-errors.types.ts` (types), `form-error-data.test.ts`
(`packages/data`), `native-form-errors.test.ts`, and `compiler/src/server/functions.test.ts`.

**What JSON can't carry** (`wiki/open-work.md` D6). Results: the barrel types a result as `Jsonified<T>`
(a `Date` is a `string` in the browser), and in development a result JSON would send without part of
it (a `Map`, a `Set`, a file, a function, a class whose getters hold the data) fails, naming the
function and the place (`jsonLoss`, `packages/data`; `assertNothingLost`, `packages/server`).
Arguments (2026-11-26): a file passed as an ordinary argument arrived as `{}` with no error. In a dev
server's build (`hot`), each facade function with parameters first calls
`checkServerFunctionArguments(path, { …parameters })` (`server/generate.ts`, `checkArguments`), which
fails with the endpoint, the argument's place and what to send: a file goes in a form. A production
build's facades are unchanged, so this costs no bytes there; a type error was not chosen, since it
would change every app's argument types. Tests: `server/functions.test.ts`, `server/application.test.ts`,
`packages/data/tests/server-function-arguments.test.ts`.

## Cookies

`setCookie` (`server/src/cookies.ts`) writes `HttpOnly`, `Secure` and `SameSite=Lax` unless its
options say otherwise. It has no request, so it can't see plain HTTP: the development server
(`packages/vite/src/dev-cookies.ts`) leaves `Secure` out of the cookies of a plain-HTTP page, which
Safari on `localhost` and a phone on the network would otherwise drop. A built server never does,
since behind a proxy that ends HTTPS its requests look like plain HTTP.

## What may be stored

The router adds `cache-control: private, no-store` to what a server function or `$routed` work
answers, after the middleware, and a page gets `private, no-cache` (`htmlResponse`), so a shared
cache keeps neither and Back still restores a page at once. A header the author set, in the
response or in a middleware, stays. Tests: `packages/server/tests/cache-control.test.ts`.

## Server function forms

`server/generate.ts` makes finite POST functions with an input schema or
zero arguments HTML form actions (`serverFormAction`, a pure call, so a build drops the functions
a page never uses). Both builds use the same facade for the
component. A dynamic `action` compiles to `setFormAction`, and a spread onto a literal `<form>`
takes its tag from `formTag()`, so only code with such a form carries the form setter
(`runtime/src/server-form-action.ts`). It emits a native POST to its current document with
hidden fields naming the action and, for `$forms`, its instance. A form post from another origin
answers 403 (above). A document served through `app.ssr()` dispatches them to the generated function route
(`packages/server/src/native-forms.ts`), so the normal middleware, validator
and mutation invalidation still run. An enhanced `$forms` submit calls the
same route with FormData and converts schema issues to field errors.

The native response renders the same document with that form's result or
validation errors. The data runtime transfers only the form fields the
component reads during SSR, and restores the snapshot before hydration.
The browser test in `packages/vite/tests/server-pages.test.ts` exercises
native submission with JavaScript disabled and enhanced submission in place.

## Application

`createApplication({ client, server?: { entry, folder?, functions?, delivery? }, host, ...options })`
(`server/application.ts`) makes two projects over one host, each seeing it through its own view:

```ts
const application = createApplication({
  client: './src/main.ts',
  server: { entry: './server.ts', folder: './server' },
  host: fileSystemHost(root),          // root: the app's folder, which project paths are relative to
});
const { client, server, functions, declarations } = await application.build();
```

**No folder is server-only by its name** (the user's direction, 2026-11-12): the application is told
which one is (`server.folder`). Without one, nothing is server-only, no server functions are looked
for, and a `#server/` import is an error asking for the folder. Server functions are read from
`functions` in that folder, or from `server.functions` when given (`'./api'`).

- **Client build:** `routedEnvironment: 'client'` (server-backed `$routed` bodies dropped),
  `dataDelivery` `universal` with a server and `client` without. `#server/*` is never followed; a
  `#server/` import left in client output is an error, so server-only code cannot ship. Neither can
  the server folder (or a functions folder outside it) reached by a relative path
  (`../server/functions/users`): it is reported at the importing module, naming the import, and
  pointing to `#server-functions` (`serverFolderImport`; found by the Vite tests, 2026-11-17). With a
  server, the entry gets `import '@auwla/runtime/hydrate'` appended, so it adopts the
  server's markup (appended, so the entry's offsets and map stay in place).
- **Server build:** `routedEnvironment: 'server'`, `dataDelivery: 'universal'`. `#server/*`
  resolves into the server folder. The entry's `@auwla/server` import resolves to a
  generated module (`./.auwla/server-application.ts`) that re-exports the package, with
  `serve()` installing the routes and the delivery module through `integrateApplication`.
  Its templates are server views (`core/emit/template.ts`, `emitViewNodes`; `wiki/compiler/server-html.md`):
  `cloneView` where the browser's build has `cloneTemplate`, a text site written into its hole
  (`_view.t(k, text)`, `viewSlot`, `viewFuse`), an element with sites given a record the browser's
  setters write (`_view.e(k)`), and every region a record in its placeholder's hole, never nodes
  between anchors. A text or region has no node: its declaration stands for none (`NO_NODE`,
  `core/emit/locals.ts`) and must be dropped as unread navigation, or the compile fails. A server
  build notes no sites for the devtools, even a dev one: until 2026-12-12 its notes were the one
  reader of a text's anchor (`_view.a(k)`), so a dev server rendered texts another way. A text site that comes to hold an object holds a region (`viewSlot`,
  `runtime/src/view-region.ts`), deciding as the browser's slot does, and so does a slot written on
  every update (`viewRegion`) and a route outlet (`viewRouteSlot`). A conditional, `Group` and
  sources included, holds its branch the same way (`viewCond`, `runtime/src/view-cond.ts`), a
  value branch is a view holding a region (`viewValueBranch`), a fused text holding an object a
  region per part (`viewFuse`, `ViewFused`), and a row list the browser's list with no anchor
  (`viewRowList`, `ViewRows`, emitted by `core/emit/row-list.ts`). Both server list forms
  share the browser's key normalization and matcher. A replacement such as `1` to
  `"1"` disposes the old compiled row without detaching a node. A nested write
  during an array read supersedes the outer pass, including the first write of
  printable rows. See `packages/server/tests/view.test.ts`. `core/emit/sites.ts` emits
  these for a site with a hole. The runtime's own programs make theirs through
  `runtime/src/view-bridge.ts`, and a prepared region (`Group`, `suspend`) is a record the
  server's document makes (`ViewPrepared`, `packages/server/src/view.ts`), sharing the browser's
  decisions (`createPreparedRegion`). A component that renders nothing is an empty view
  (`emptyView`). Setup
  and `_update` are the browser's. A view renders only on the server's document, so the server
  build runs only on the server (`runtime/src/view.ts`, `cloneView`), and the browser's build
  only in a browser: on the server's document it throws, naming the option
  (`refuseBrowserProgram`, `runtime/src/markup.ts`). Every case's server build renders with
  markers and without in `tests/delivery/views.test.ts`: the plain HTML must be the marked HTML
  without its comments. The delivered cases check that a browser adopts it. Until 2026-12-12 that
  test compared with the browser's build rendered on the string document.
- **Both:** `#server-functions` is the generated barrel (`./.auwla/server-functions.ts`) of
  facades (`./.auwla/functions/<module>.ts`). A component rendered on the server calls them as
  the browser does.
- **The barrel** is a pure barrel (`CompileModulesOptions.pureBarrels`, `link/specifiers.ts`):
  `import { getUser, getPost } from '#server-functions'` is printed as one import per facade
  defining those names. A bundler places whole modules in chunks by the modules that import them.
  Through the barrel, every page importing one function counted as importing every facade, so all
  of them, and the live transport a live function's facade imports, went into a chunk every page
  loaded. On Triaxis (2026-12-03) that was 6 kB gzipped on each public route. A facade sets up
  only what its own functions use (the server base path, idempotently), so skipping the others
  changes nothing. A namespace, default or type import keeps the barrel.
- **Generated modules** are virtual files of the host's views, so they are compiled, mapped and
  updated like any module. Resolved imports are printed as relative paths
  (`link/specifiers.ts`), so a tool loads the output without knowing these rules.
- **The registry** (`./.auwla/server-functions.server.ts`, `server/registry.ts`) imports each
  handler by name (not as a namespace, which the compiler would follow as a live input), and
  gives each route its folders' `_middleware.ts`, its module's and its own middleware, plus the
  endpoint that runs a server-backed `$routed` preparation. Services (`define.service('name')`
  anywhere in the server folder) are imported for their registration.
- **Delivery** (`delivery`, default `virtual:auwla/delivery`) is the tool's module with
  `document(request)` and `assets(request)`: the page's HTML shell and its files depend on where
  the app runs (a dev server, built files, Workers); the routes do not. A relative one is relative
  to the project.
- `declarations` is the text of `.auwla/server-functions.d.ts`, which a tool writes for
  TypeScript; null without functions.
- **Server types:** `serverConfigDeclarations` is the text of `.auwla/server-config.d.ts`
  (`server/config-declarations.ts`): the folder's `define` module (`createDefine<State,
  Platform>()`) gives each request's `state` and `platform`, and each `define.service('name')` a
  field of `services`, registered in `@auwla/server/router`'s `ServerTypeRegistry` and
  `@auwla/router`'s `RoutedTypeRegistry`. Null without a `define` module. Ported from the old
  Vite plugin's `server-config.ts`.
- `declarationFiles(build)` lists the declaration files by project path (null removes one; route
  types are left out while the client fails), so every tool writes the same set. A failed discovery
  keeps the last good one's declarations, so the editor's types stay while the folder is fixed.
- `update(paths)` rebuilds both programs and names what changed in each. An edit in the server
  folder regenerates the barrel, the facades and the registry.
- **Source languages** (`languages`, [core](core.md#source-languages)) apply to server code too: a
  language's module in the server folder is a server function module, a service module or a
  `#server/` target like a `.ts` one. It is analyzed as its TSX, with errors at the authored line.
  Its endpoint name and facade drop the language's extension (`functions/people.auwla` →
  `/_fn/people/...`, `.auwla/functions/people.ts`); `#server/people` probes its extensions as a
  relative import does. The declarations import the module by its own path (`people.auwla`).

Found while building it, and fixed: every module-level object got a reader and a version, even with
nothing reactive reading it; a server entry with `serve()` and `app.ssr(App)` emitted 2,757 bytes of
machinery, now 280 (`state-and-derived.md`, "Module state nothing reactive reads").

### Relative `$fetch` targets

A server render never resolves against a process-wide `location`: that belongs to no request (a
DOM shim registered on `globalThis`, Deno's `--location`). The render session creates its data
runtime with `baseURL: null` (`packages/server/src/session.ts`; the option in
`packages/data/src/types.ts`), so `$fetch('/api/user')` reaches the request's fetch as written.
serve() passes a fetch that resolves it against the request URL and dispatches same-origin routes in
memory; `render(App, { fetch })` hands the caller's fetch the relative target. Before 2026-11-14 an
omitted base fell back to `location.href`, and under a global `location` serve()'s routes went to
the network. Checked by `server/tests/initial-request.test.ts`, "server rendering ignores a
process-wide location".

### Request isolation

One server process renders every request with the same module instances. Module state that a
render writes (`export let visits = 0` raised by a helper the page calls, an object store pushed
to) would then be what the next request reads: with real users, one user's data on another
user's page. Seen on 2026-11-13: three requests to a server build showed
`visits 1`, `visits 2`, `visits 3`, and a module-level derived value followed the leaked state.

Decided (2026-11-14, `decisions.md`): server rendering behaves like the browser, and the backend
stays traditional. Built the same day. In a server build (`routedEnvironment: 'server'`):

- **Which state.** `features/state/request-owned.ts` names the top-level bindings that a function
  outside server-only code writes: by assignment, update, member write or `delete`; by a listed
  edit method (`push`, `optimize/method-facts.ts`) or a `Map`/`Set` edit (`set`, `add`,
  `delete`, `clear`); or by passing it to a function declared in the program. Since 2026-12-04
  these count too:
  - calling a method the program declares that uses `this` (a literal's or class's method, a
    class field's arrow), or any method of what a program function made (`makeStore()`);
  - a built-in method whose callback may receive the receiver (`items.forEach((_, _i, all) => …)`).
    A named callback the compiler can resolve is checked the same way as an inline callback.
    An explicit `thisArg` can also be written by the callback.

  Writes through an import, a namespace (`session.cart.push(x)`) or a local alias count. An
  alias's values are followed from its initializer and from every later assignment
  (`selected = store.items`; `selected = pick()`), through the helpers they call, each read
  filtered by `mayFlowIntoValue` (`handlers.md`).

  Not counted:
  - a package's or the host's object (`db.query(…)` on `createClient()`,
    `new Intl.NumberFormat()`);
  - an argument to a global or a package's function;
  - a write only at the module's top level, which runs once at load, so every request starts from
    the same value;
  - writes from server-only code.

  So a client a page only calls stays one per process. Some reached bindings are never owned:
  - a package's import: it is the package's state, outside the program;
  - a function reached only as a callee or a built-in callback, when no write changes its own
    properties. An alias of the function itself can make those properties request-owned.

  A class or function can be owned too: `class Api { static cache = new Map() }` edited by
  `Api.cache.set(…)`, or a function that keeps state on its own properties. Ownership follows
  values taken by static fields as it does for an alias. A default with no binding of its own
  can also be owned, such as `export default { … }` or `export default class { … }`.
  When an importer reaches such a default, `request-owned.ts` marks its module
  (`requestOwnedDefault`). It also follows what the default was made from, as for an alias.
- **The record.** `features/state/request-dom.ts` runs after every pass that adds module code
  (`compile-program.ts`, after `link/captured-dom.ts`, whose captured default is state too). The module
  keeps its own top-level variables, which serve code outside any render: the module's top level,
  and a backend reading it. They are reached through an accessor object, the process record.
  `_initModuleState(record)` repeats the module's state setup against a fresh record. Each
  declaration of owned state (the authored bindings, the module's derived values, and every
  variable the generated machinery declares) becomes an assignment to the record. The generated
  statements of the setup, and authored ones that use the state or a module function that does,
  run again. Statements that use no state run once: imports, templates, component registration,
  a top-level `console.log`. `core/emit/dom.ts` marks what it hoists as process-wide (on its final
  tree, since `await.ts` clones the tree whole), and a later copy is recognised by its origin.
  Module source descriptions are among them: a source is described once per process
  (`describeSourceValue`) and each render follows it (`followModuleSource`) with its own
  record's inputs. Found by the delivered cases: describing it again for every render replaced
  the browser copy's description in the same process, as a hot update does, and the browser's
  source stopped requesting again when its input changed.

  How other declarations become record fields (2026-12-04):
  - **An owned class** becomes `record.Api = class Api { … }`, at its place in the setup. Inside
    the class its name is its own fixed binding, including during static initialization before
    the surrounding binding is initialized.
  - **An owned function** is assigned first, as JavaScript sets functions up before the module's
    first statement. Its name inside it is the module's binding, so it reads the record.
  - **An owned anonymous default** is captured in a server build, even an anonymous class or
    function declaration (`link/captured-plan.ts`). The record holds the captured value.
    Importers read it through the capture's reader. A captured anonymous function stays hoisted:
    it is exported live (`export { _defaultValue as default }`) and named `default` first.
- **Finding it.** Shared functions keep one identity per process. One that uses the state starts with
  `const _state = _moduleState()` and reads `_state.visits`; closures it creates keep that record,
  since they belong to the render that created them. A use outside any function that runs later
  (a class field initializer, a default parameter) asks `_moduleState()` right there. Which uses
  mean the module's variable, past a parameter or local of the same name, is decided by
  `request-scope.ts`, since the analyzer never saw the generated code.
- **Namespaces.** A namespace object holds the module's native exports, the process copy. In a
  server build a member that names owned state (`store.cart`) reads through that binding's
  reader instead (`shared-dom.ts`), whether written with a dot or a literal key. An owned captured
  default (`store.default`) reads through the capture's reader. A direct call or tag preserves
  the namespace receiver with `namespaceReceiver` (`runtime/src/module-state.ts`).
- **The runtime.** `requestModuleState(process, initialize)` (`runtime/src/module-state.ts`)
  answers with the process record outside a server render (the environment mode is not
  `server-*`). Inside one, it returns that render's record, building it the first time with no
  build frame and no running computation, as a module's top level runs (`outsideBuild`,
  `build-scope.ts`). The record lives on the render's application runtime, which follows `await`
  on a server, and goes with it. A setup that throws leaves no record, so the next use tries again.
  Until the module's top level finishes, `_moduleState()` answers with the process record: the
  module is still evaluating.

The old compiler did this with per-request cells for literal initializers only (`docs/server-rendering.md`,
`moduleStateCells`); here any initializer re-runs per render.

- **A setup that waits** (`let n = await load()`). A component cannot stop to wait, so such a
  module's setup is emitted `async` and registered when the module loads
  (`registerWaitingModuleState`, by module path, so a dev server's re-evaluation replaces it). A
  server render builds those records before it mounts: `RenderSession.prepare()` awaits
  `prepareRequestModuleStates()` with the render's runtimes active, in evaluation order. Each
  render therefore runs the module's top-level `await` again, as a browser loading the page
  would. A render that did not prepare (`renderToString`, which cannot wait) and touches such a
  module gets an error, never the process's copy. Built 2026-11-14, at the user's request.

Remaining limits:
- State inside a third-party library stays process-wide; the decision says the docs must say so.
- A record belongs to one render's application runtime. A request that renders more than once
  (a page and then a server-backed `$routed` preparation) gives each render its own record.

Checked by `server/request-state.test.ts` (three requests to a built server each show exactly
their own visit, and their own copy of state whose setup waits; it was an expected failure until
this change) and `features/state/request-dom.test.ts`, which runs compiled modules in two server
renders and outside any render. It covers imports, namespaces, aliases, a captured default,
anonymous defaults (an object, a class, a function, through a namespace), classes and functions
holding state, derived values, shadowing, arrows, methods, class fields, default parameters,
destructuring and a setup that waits (built per render, an error when not prepared), plus what
stays shared:
unwritten bindings, top-level-only writes, server-only modules and the browser's build.

### Backend code

Server-only code is compiled as plain code (DX-30, `wiki/language/README.md`: backend code is not
reactive). The application declares it to the server project through the `serverOnly` option
(`options.ts`): the server folder, the server entry, and the generated routes registry and
`serve()` wrapper. Not the facades: components call them, in both builds. That code runs once per
request or once at start, never inside a render; the browser reaches it only over HTTP or through
a server-backed `$routed`. So, in `graph.resolved.serverOnly(module)`'s modules:

- module bindings get no reader or version (`features/state/reactive-reads.ts`), so a store an
  endpoint edits stays a plain array;
- edits are not observed (`planImportedMutations` is skipped in `core/plan/index.ts`), and with
  no planned edit its functions get no callback boundary (`features/handlers/callbacks.ts`);
- no source readiness is planned (`features/sources/flow-plan.ts`) unless the module calls
  `$fetch`/`$read`/`$track` or holds markup (a page function, a component declared there);
- a `try` or `await` adds no build recovery or write flush when the module renders nothing
  (`core/emit/dom.ts`). Both passes follow `guardsWrites`, as the runtime import does. Before
  2026-11-19 they ran regardless, so a server-only module that awaited and also read state another
  module exports (which keeps it on the full emit path, for its readers, with no runtime import)
  got `_MD.flushWritesBeforeAwait(...)` and no `_MD`: the Triaxis server threw "_MD is not
  defined" on its first member page. `server/application.test.ts` ("keep server-only code that
  reads shared state plain") covers it. Naming a component isn't rendering: until 2026-12-25 the
  entry's `app.ssr(App)` counted as it, so each `await` in the entry's own route handlers flushed
  the browser's writes in every request, about 3% of a short validated write on Bun and on Node.
  The entry still imports the runtime, for `componentValue(App)` ("keep the entry's route handlers
  plain").

Pages the server renders keep everything: they are not server-only code. Before (the `.auwla`
directory example): `server/people.auwla`, a 20-line in-memory store, compiled to 3,338
characters; its server function module to 4,129; the entry to 1,089; the registry to 9,377. After:
486, 296, 273 and 2,073, the store and functions exactly their authored JavaScript.
`server/application.test.ts` checks the output has no runtime machinery and fails when nothing is
declared server-only; the JSX+ server and Vite tests run the result.

Found by the `.auwla` directory example (`packages/jsx-plus/examples/directory`), and fixed: once a
page reads a server function, the server graph has sources and imports a package, so `serve(...)`
may return one (`features/sources/reach.ts`) and the entry's top-level `app.ssr(App)` becomes a
builder step. With no module state, nothing declared that step's readiness storage, and the built
server threw `_sourceStep is not defined` on start. `core/emit/shared.ts` now declares it at the
top of such a module (`sourceReadinessStorage(plan, null, …)`). The Bun plugin's server test passed
only because its page read no server function. The entry is now plain backend code (above), but
any module whose top level waits with no module state still needs it (`shared-dom.test.ts`).

## Delivery and runtimes

A built server gets its page and the built client's files from a delivery module (`server.delivery`,
read by the integration). `server/delivery.ts` generates it for the runtime the server runs on, so a
deployment target is the compiler's, not a bundler plugin's (`../decisions.md`, 2026-11-14):

- `bun`: the client sits beside the server in `./client/`, read from disk
  (`@auwla/adapters/bun`).
- `vercel-bun` and `vercel-node`: `hostEntryModule` generates a Function handler around the same
  `app.fetch`. The project writes Vercel's Build Output API layout with `writeVercelOutput` and
  sets the function's runtime to `bun1.4.x` or `nodejs26.x`.
  The static files are matched first and the Function receives the original request for SSR and
  server functions. The client shell stays inside the server bundle.
  `@auwla/adapters/vercel` passes Vercel's `waitUntil` to the request context, including upgrades.
  The Function has a 300-second duration and closes direct and multiplexed live streams five seconds
  before the runtime deadline. The browser reads again immediately after the `: aw-reconnect`
  comment. A backend with sockets uses `Bun.serve` or an exported Node HTTP server with the existing
  upgrade handlers. Rooms are per instance, and live invalidations cross instances via `serve`'s
  shared bus. The CLI tests exercise the generated output and both native upgrades locally.
- `cloudflare`: a Worker has no disk. The client is uploaded as the Worker's static assets and read
  through its assets binding, `env.ASSETS` from `cloudflare:workers`
  (`@auwla/adapters/cloudflare`). `workerConfig` writes the `wrangler.json` that says so: the
  Worker runs first for every request, `nodejs_compat` for request context (`AsyncLocalStorage`),
  and `COMPATIBILITY_DATE`, a date the framework is tested with rather than the day of the build,
  which a local workerd may not support yet (found by the test: workerd refused to start).

- **A Worker's bindings** (2026-11-16, found by the Vite acceptance run): workerd calls the exported
  application as `fetch(request, env, ctx)`, while the application reads bindings as
  `platform.env` and `platform.executionCtx` on every runtime. With `server.runtime: 'cloudflare'`
  the generated server wrapper (`serverApplication`, `server/application.ts`) turns that call into
  `{ platform: { env, executionCtx } }`; a two-argument call from a Hono backend passes through. The
  CLI and the Vite plugin pass the runtime.
- **A server built on its own** (`vite build --ssr server.ts`, no client build beside it):
  `standaloneDeliveryModule()` gives no page and no files, so the application renders into the
  template it is given (`installDocumentTemplate`).

`cli.ts build … --server server.ts --runtime cloudflare` bundles the server for workerd as
`worker.js` (`conditions: workerd`, `cloudflare:*` and `node:*` left as imports) beside `client/`
and `wrangler.json`; `wrangler deploy --config dist/wrangler.json` deploys it. `project/cli.test.ts`
runs the built Worker in workerd through Miniflare: a page render, per-render module state, a client
file through the assets binding, a server function, and one reading a binding through `platform.env`. The Vite plugin's `cloudflare()` wraps
`@cloudflare/vite-plugin` for Vite's dev server; the Vite path is one way, not the only one.

The Vite plugin writes its production delivery with the same `deliveryModule` (2026-11-17), which
also takes `node`, the client's `base`, its assets folder, route styles (`routes.md`, "A lazy
route's styles") and a client folder the bundler places (`clientRoot`). `hostEntryModule('bun' |
'node', entry)` is the module a built server starts from: on Bun the entry's own host options and
`fetch`, and the backend's `closeSockets` (lost when the entry became its own host object; the
browser reconnect test in `websocket.app.test.ts` caught it, 2026-12-04), on Node a listener when run directly, whose failed request answers 500 through the
promise's rejection handler (no `try`, `../rules.md`, rule 5).

**Stopping** (FINALIZE P1, 2026-11-27). Both hosts wrap the backend's `fetch` in
`createServerDrain({ pending }).track` (`@auwla/adapters`, `graceful.ts`), which keeps each live
stream (`text/event-stream` with `x-aw-multiplex` or `x-aw-stream: live`) endable, one that opens while
the server is stopping included. `pending` is the host's own count of requests it is still answering
(Bun `server.pendingRequests`, Node's open responses), read every 10 ms while stopping. Without it, as
for the Vercel listeners, the drain counts each request itself until its body ends, which means reading
every body; that was every host until 2026-12-24 and took half of the requests per second. Run directly, `SIGTERM` or `SIGINT` stops listening (Bun
`server.stop(false)`, the server taken from `fetch`'s second argument; Node `close` and
`closeIdleConnections`), ends the live streams with a clean end (the browser reconnects at once),
answers requests on kept-alive connections 503 with `connection: close`, waits for the running ones
up to `shutdownTimeout` (8 s, inside Docker's 10), closes what is left, calls the entry's exported
`dispose` and exits. The Bun host also carries the sequence as `Symbol.for('auwla.shutdown')`,
which `delivery.test.ts` drives. `stopWithProcess` owns the signal handlers and starts the drain
once. Under `auwla start`, a closed IPC connection also requests a drain, including on Windows.
The local Vercel listeners use the same shutdown sequence.

**Work after the response** (FINALIZE P4, 2026-11-27). `after(work)` from `@auwla/server`
(`application-handler.ts`, `after.ts`) queues work on the request's active context, which
`requestScope` creates; the middleware hooks the queue to its answer only when work was
asked for, so a request without any pays nothing. Once answered (or failed), the pieces start side by
side after one timer turn, inside the request's context, each failure logged. With a platform that has
`executionCtx.waitUntil` (a Worker, `{ platform: { env, executionCtx } }`) the run is handed to it;
otherwise it goes in the set under `Symbol.for('auwla.after-work')`, which the hosts' drain waits for
after the running requests, in what is left of `shutdownTimeout`, work started by work included.
Work asked for after the answer, or outside a request, starts at once. An in-memory dispatch has its
own context, so its work starts when its own answer does. Tests: `packages/server/tests/after.test.ts`,
`packages/adapters/tests/graceful.test.ts`.

**Tracing** (FINALIZE P5, 2026-11-27). `serve({ onTrace })` (`trace.ts`). The router makes a tracer
per dispatch only when there is a hook, and puts it on the context under `TRACE` (non-enumerable);
each place that reports asks `traceOf(context)`. Events: `request` (the router's dispatch, to its
answer's start, not for an in-memory dispatch, which belongs to its page request), `function` (a
server function's terminal, not for `x-aw-stream: live`), `render` (`application-handler.ts`'s
`report`, the same moment as `onRender`, outcomes folded to `ok`/`redirect`/`timeout`/`aborted`/
`error`), `live` (each read of a live subscription, its first and every reread, in
`server-function-routes.ts`). A hook that throws is logged. `context.requestId` is a getter made on
first read: a sane `x-request-id` (`[\w.:-]{1,128}`) or `crypto.randomUUID()`; an in-memory dispatch
receives its page's through `ServerDispatchOptions.requestId`. Contexts with another request are
built by `contextWithRequest`, not a spread, which would make an id for every snapshot read;
`observedContext` counts reading it as reading the request, since it is one person's. A streamed
page's `request` event comes before its `render`. Tests: `packages/server/tests/trace.test.ts`.

## When a live read fails

A live read's function that throws, or answers with `error()` and a 5xx, 429 or 408, may work if
asked again (`canHeal`, `packages/data/src/errors.ts`). The browser keeps its last value, sets its
`error`, and asks again after 1 s, doubling to 30 s, until a value clears the error: on the shared
stream it subscribes the read again under a new id (`live-multiplex.ts`, `retry`), and the channel
stays while a read waits; on its own stream it reconnects (`streaming.ts`). A reconnect answered with
such a status (a proxy's 502 during a deploy, a full server's 429) retries the same way instead of
failing every read. Any other status is the function's answer and ends the read. Tests:
`packages/data/tests/live-multiplex.test.ts`.

A failure that isn't an `error()` keeps its message on the server. Its error frame carries
`reference`, an id that the server's log line also has (`errorReference`, `handler-results.ts`,
shared by the failure's object), and with `NODE_ENV=development` its message as `cause`, which the
browser's console prints with the function's address (`liveFrameError`); the browser's error has
`reference`. Tests: `packages/server/tests/live-error-reference.test.ts`, and the console in
`packages/data/tests/live-multiplex.test.ts`.

A process keeps `serve({ maxLiveSessions })` sessions open, 5,000 by default; the next tab gets 429
and keeps trying. On 2026-11-26, 2,000 sessions with one read of 20 rows each held about 10.4 KB
apiece, and one change reached all of them in 55 ms (in memory, no sockets). Test:
`packages/server/tests/live-multiplex.test.ts`.

How a connection comes back (`packages/data/src/live-reconnect.ts`, both transports): the wait
doubles from 1 s to 30 s and is a random time between half of it and all of it, so the tabs a deploy
dropped together don't return together; it is never shorter than an SSE `retry:` field asks; it
ends at once when the browser is back `online` or the tab is shown again. A server says how long a
live stream can stay quiet in `x-aw-heartbeat`, its heartbeat interval; a browser that hears
nothing for three of them closes the connection and reconnects, and checks as soon as the tab is
shown again, which is when a laptop that slept finds its connection gone. About 760 bytes gzip.
Tests: `packages/data/tests/live-reconnect.test.ts`.

## A page older than the server (FINALIZE I6, 2026-12-03)

A tab opened before a deploy keeps the code it loaded, and may call a server function the new server
no longer has (renamed, moved, removed). `/_fn/` is reserved for server functions, so the router
answers a call there that matches no route with 404, a JSON `message` and `x-aw-function: missing`,
before the page fallback, which used to render the app's page for it
(`packages/server/src/missing-function.ts`, `http-router.ts`). An author's pattern never matches
there: beside `app.get('/*', …)`, a call to `/_fn/old` got the catch-all's 200 and the page never
reloaded (review 2026-12-03). A wrong method on a function that exists is still 405. The live session refuses a subscription to a `/_fn/` path that isn't a live
function with 400 and the same header (`live-session.ts`); a cross-origin or non-function URL gets
400 without it.

The browser reloads once on that header (`packages/data/src/deploy-skew.ts`): `decodeResponse` asks
first, which every call and every stream's failed answer reaches, and the shared live connection
asks when its opening or a later control is refused. The call stays pending while the page goes, so
nothing shows its failure first. The reload's time is kept in `sessionStorage`; within 30 s of it
the call fails as any 404 does, since the server never had that function and reloading would loop.
No `sessionStorage`, or a browser whose `sessionStorage` getter throws because it blocks
storage, no reload: the call fails with the server's 404 (review 2026-12-03). A server render never reloads (one build). A WebSocket server
function can't read its refused upgrade's headers and a native form post navigates to the answer,
so neither reloads. About 200 bytes gzip. Tests: `packages/data/tests/deploy-skew.test.ts` (calls
to the real router), `packages/server/tests/http-router.test.ts`, `live-multiplex.test.ts`.

## Access checked again (FINALIZE G1.22, 2026-11-27)

Middleware ran once, when a live read or a WebSocket opened, so a stream kept sending data after
the person's session ended. Now `http-router.ts` gives a live server function's or a WebSocket's
context a check (`LIVE_ACCESS`, `live-access.ts`): the same middleware chain, as a new request
with the original headers and a fresh `createState`, ending in a terminal that only notes it was
reached. Through, and `ok`: allowed. Anything else is the refusal. Routes carry `checksAccess`
(`__awLive` or `__awSocket`), so no other request pays for it.

`createLiveSubscription` calls it before every value after the first: a read after a change, a
value a shared check read for the group (D13; each reader is checked, though the read was shared),
and a scheduled `refresh` check, which so notices a session that ended with no change. A refusal
throws `liveQueryRejection(answer)`, which ends the read with the middleware's status and body, as
a function's own `error()` does. The socket room (`websocket/room.ts`) checks before each incoming
message: a refusal answers that message with an error frame and closes with 1008, which the
browser leaves closed.

A socket that only listens is checked too, since 2026-12-24: until then it heard its room until it
next sent something. Before anything goes to a room (a handler's result, a `close` handler's, a frame
from another instance), `checkListeners` asks for every connection whose last check is `ACCESS_STANDS`
(5 s) old, side by side, and a refused one is out of the room before the message is sent. Checking
every listener for every message, as a live read does, would look up each session many times a second
in a busy room. `checkDue` holds when the first is due, so any other message only compares a number,
and a quiet room checks nobody. A check that fails instead of refusing (a 5xx, 429 or 408, a throw, or
nothing for 5 s) also sends the listener nothing, but closes with 1013, so the browser connects again
and reads the room afresh. Tests: `packages/server/tests/live-access.test.ts`, and over real
sockets `guard.test.ts`.

## Live data on several instances (FINALIZE L5–L8, 2026-11-30)

A live reader is a stream held by one instance, and a change is a signal in that instance's
memory (`LiveHub`). With several instances (processes behind a load balancer, a cluster,
replicas, Worker isolates), a change on one never reached a reader on another, and the shared
session's control requests answered 409 on the wrong one. Three parts fix it, on every runtime:

- **The bus** (`packages/server/src/live-bus.ts`): `serve({ define, bus })`. An instance that
  changes data (a server function's `updates`, `define.invalidate`) tells its own readers, then
  publishes the keys; every other instance receives them and tells its readers. Each instance
  still reads for its own readers, so nothing is read twice. A bus is any `{ publish, subscribe }`
  of text messages; `redisBus({ publisher, subscriber })` (Bun's `RedisClient`, node-redis) and
  `postgresBus(sql)` (postgres.js `LISTEN`/`NOTIFY`) take the app's own client, so there is no new
  dependency; `memoryBus()` serves tests and several apps in one process.
  `pgBus({ pool, listener, channel? })` is for node-postgres and its look-alikes (Neon's serverless
  `Pool`/`Client`): `pg_notify` on the pool, `LISTEN` on a client `listener()` makes. It's a
  factory because a closed `pg` client can't reconnect: on `error`/`end` pgBus makes a new one
  (1 s, doubling to 30 s). It owns those clients, so `close()` stops it; ending one by hand reads as
  a drop. Its channel must match `[a-z_][a-z0-9_]{0,62}`, since `LISTEN` takes an identifier, not
  a parameter, and a lowercase name means the same channel unquoted and in `pg_notify`. Checked
  against Neon through `@neondatabase/serverless` (two instances, 5/5 changes, ~230 ms; 2026-12-02);
  `pg` itself is untested but is the API Neon's driver copies. A subscribe that fails (the bus down
  at start) is retried by `LiveBusConnection` (1 s, doubling to 30 s); before, only a WebSocket
  room opening subscribed again, so plain live reads never heard the other instances. Messages stay
  under 7,500 bytes (Postgres refuses 8,000) and are split as needed. Fire and forget: a reader that
  missed one reads again when it reconnects. A request's sends finish before it answers (`beforeAnswer` in
  `application-handler.ts`, at most `BEFORE_ANSWER_LIMIT`, 2 s): Vercel freezes an instance once it
  has answered, so a send left for after the answer depends on `waitUntil`, which `@vercel/functions`
  finds through Vercel's per-request context. An app with WebSockets answers through its own
  listener (`adapters/src/vercel.ts`), probably outside that context, where `waitUntil` does
  nothing. Checked on Vercel (2026-12-02): the sync board, deployed with `beforeAnswer`, 30 live
  readers spread over 13 instances (told apart by their stamps' epochs), 5 saves each answered by a
  different instance under burst load: every reader received every save, about 230–500 ms after
  sending. Two local instances of its built Function against its Postgres pass too, but prove
  nothing about freezing, since nothing freezes a local process. The connection's id is made on its first publish, since
  `serve()` runs at a Worker's global scope, where random values aren't allowed.
- **Your own change** (L5): a mutation's answer carries its instance's stamp, which a stream on
  another instance can't compare with its own (another epoch). The bus carries the stamp; the
  receiving hub records, per read, the newest revision of each other instance it has taken in
  (`LiveHub.covers`, at most 16 instances), and its stamps say so. The page holds its optimistic
  value until a value covers its change (`data/live-protocol.ts`), at most `OTHER_INSTANCE_WAIT`
  (3 s) in case a message was lost. A server without a bus sends no `covers`, and its values are
  accepted as before.
- **The session on another instance** (L8): a control for a session this instance doesn't hold
  answers 409 with `x-aw-session: unknown`, apart from "out of order". A browser whose session
  stream is still open moves its reads to streams of their own, once, and later reads there go
  direct too (`data/live-multiplex.ts`); any instance serves those, and the bus keeps them right.
  Without that, each control could reopen the session on another instance (up to 4 s per page).

**Cloudflare** (L6). A Worker can't hold a bus subscription: what a request opens belongs to it,
and a change heard on one request's subscription can't be written to another request's stream. A
Durable Object can, as WebSocket rooms already show. So the generated Worker sends every live
request (`/_aw/live`, or `x-aw-stream: live`) to one Durable Object, `AuwlaLiveHost`
(`@auwla/server/live-cloudflare`), which runs the same app, and gives `serve()` a bus by default
(`cloudflareBus`): publishing is Durable Object RPC (`publish`), which no HTTP request can call,
and the live host hands each message to the app's hub as any bus delivers one, stamps included.
The live host calls the app with two arguments, so what it answers is never sent on again. Every
Worker build declares the live host (`AUWLA_LIVE`). The Wrangler output records `auwla-live-v1`
before the WebSocket host, so an app adding sockets later only appends a migration. With `cf`,
the project adds the binding to `worker.env` and the `AuwlaLiveHost` SQLite entry to `worker.exports`,
preserving the app's existing declarations. Without the binding, a warning says live readers hear only their
own isolate's changes. See [Cloudflare build output](project.md#cloudflare-build-output).

Tests: `server/tests/live-bus.test.ts` (two instances with separate definitions and hubs: a
mutation and `define.invalidate` reach the other's reader, nothing without a bus, one read for an
echoed change, stamps in `covers`, message splitting, the adapters);
`data/tests/live-instances.test.ts` (the real client against two instances behind a balancer that
alternates: one switch to direct streams, every change reaches every read);
`data/tests/live-protection.test.ts` (confirming against `covers`, once, without a bus, after the
wait); `server/live-cloudflare.app.test.ts` (the built Worker as two workers in workerd, so the
isolate making a change isn't the live host's: the live host serves the reads, a mutation and a
webhook's `define.invalidate` on the front reach it, its stamps cover the mutation's).

### Cloudflare live delivery and capacity

`AUWLA_LIVE` is one coordination object per application. A normal POST saves data
wherever the app stores it. The Worker publishes a key and a stamp to the live host,
which wakes the affected reads and delivers their results over SSE. Ember stores history
in a separate SQLite Durable Object per room. Those room objects spread storage work
across rooms, while their live streams still share the app's live host.

The subscription descriptor is small. Each open session also holds stream state, and
each read can retain its previous result for patch encoding. For a busy key, count query
work, encoding work and bytes sent to its readers separately. Compatible readers can
share a query result where the host and request scopes allow it. Each reader still needs
a delivery. Auwla can send a smaller patch after the first snapshot and sends the full
result when the patch is unavailable or larger. The query still returns the current
result even when the next wire frame is small.

Ember's latest-100 query illustrates why the shape of a change matters. In a synthetic
encoder check with 120-character messages, appending the 100th row sent a 372-byte
patch. Appending the 101st row shifted the full window and sent a 20,419-byte snapshot.
These counts are SSE frame bytes before compression. The local workerd test checked
that another browser received 16 concurrent sends and that a retried send appeared once.
Production capacity remains unmeasured.

The same workload questions apply to feeds, dashboards and collaborative views. To
size a deployment, vary the number of open sessions, change rate and result size.
Compare write-to-visible latency for a busy key and a quiet key sharing the host, along
with query counts, memory, frame bytes, reconnects and overload errors. If independent
groups interfere, partitioning the live host is a candidate. It needs to preserve
hierarchical invalidation across partitions, per-reader access checks, session controls
and reconnects, and optimistic confirmation stamps.

Cloudflare's Hibernation API keeps WebSockets connected while a Durable Object sleeps.
The current live host uses SSE, and the separate Auwla WebSocket adapter uses standard
sockets to preserve the handlers' closures. Hibernation would require adapter work.
See [Cloudflare's capacity guidance](https://developers.cloudflare.com/durable-objects/best-practices/architecture-guidance/)
and [WebSocket APIs](https://developers.cloudflare.com/durable-objects/best-practices/websockets/).

## WebSocket server functions

`define.function({ live, websocket })` uses the server-function registry and
request pipeline. `server/functions.ts` recognizes a WebSocket handler and
rejects HTTP verbs, `updates`, generators, and JSX in the same definition.
`server/generate.ts` builds a typed `#server-functions` facade backed by
`packages/data/src/socket.ts`. The browser sends named JSON arguments or the
existing schema `input` once during the upgrade.

The adapters in `packages/server/src/websocket/` dispatch the handshake through
the normal `fetch` and middleware chain. A capability on the request associates
the validated session with the native connection. `room.ts` scopes membership
to the endpoint and its `live` key. Each room orders lazy initial reads and
message handlers. Ordinary returns are sent to the room and `replyToSocket`
correlates a private return to the sender. The room event and its acknowledgement
reuse the same serialized result. A connection leaves the room when its native
socket closes. A result from its optional `close` hook reaches the remaining peers.

Bun keeps one set of live sockets for application shutdown. Room membership
lives in Bun's native topics. A room publishes its encoded frame once per
listener, so a process can serve the same room through multiple listeners.
The native socket keeps the session after opening and releases the upgrade
record. Node and Vercel Node use Crossws and the shared runtime's peer delivery.
Crossws copies the upgrade fields into the peer context. Room sessions and live
attachments stay in one nested object so opening the peer clears the same pending
reservation that the listener checks after the upgrade. Previously the listener
discarded a session whose socket was already open, calling its `close()` early.

Bun bounds each socket's write buffer. If a native publish reports a dropped
frame, the adapter checks that topic's peers on the affected listener and
disconnects those over the limit. This gives the client a reconnect and fresh
initial snapshot. The successful publish path walks only the room's listeners.

Cloudflare generates a Durable Object class and forwards upgrades to one object
per application. That object shares the room runtime across Worker isolates and
uses awake sockets to preserve the handler's closures. A failed native handshake
releases the prepared session even when the socket never opens. The CLI emits its binding
and migration when the application declares a WebSocket server function. Both
Durable Objects come from one generated module, `.auwla/durable-objects.ts`, which
the server entry re-exports; the live host is always first (below, "Live data on
several instances").

`server/websocket.app.test.ts` exercises built Bun, Node and workerd servers,
including middleware, argument transport, room isolation, private results, and
late joins. On those hosts and both Vercel outputs a room reports zero closes
after its first snapshot and one on departure. `packages/server/tests/socket-upgrade.test.ts`
covers interrupted handshakes. Bun coverage includes multi-listener delivery and a stopped reader.
A browser uses the generated facade to recover from a first HTTP 503 and a later
server restart. Before the first `ready`, the client retries up to five times.
Browsers can report both a refused upgrade and a network interruption as 1006,
so persistent failures must still reject `ready`. After a snapshot the client
keeps reconnecting. Normal closure (1000), policy refusal (1008) and explicit
`close()` stop retries. Delays start at 250 ms and double to 30 s. A separate
deadline for receiving `ready` grows from 10 s to 60 s. Late events from a
timed-out socket cannot affect its replacement.

`packages/data/tests/socket.test.ts` also covers calls during backoff. Each
build frame restarts its count per endpoint on a new `pass`, so repeated calls
retain independent connections and a changed argument cancels the old retry.
The [authoring guide](../../docs/server-functions.md#websocket-rooms) shows the API.

## Server pages

Status (2026-11-15): built, on (a) below (`../decisions.md`, 2026-11-15). `server/pages.app.test.ts`
builds an application with the command line and checks the built server and, where a Chromium is
installed (`AUWLA_CHROME_PATH`; this machine has Edge, not Chrome), the browser: the page in the
document, an endpoint's versioned HTML carrying only the fields the browser reads, a passive page
with no binding and no code in the client, the interactive page bound, a later page of the same call
site updating it in place with its local state and nodes, and another page replacing it.

A server function can return markup: `return page(<ExpeditionBoard notes={notes} />)`
(`docs/server-components.md`). The server renders it; the browser gets HTML, plus a program
only if the markup can change by itself (a click handler, a ref, an effect). Authoring is the old
compiler's. The runtime pieces it uses were already there (`createPageSource` in `packages/data`, the
page transports, `registerPageBinder`), and the facade already called `createPageSource`
(`server/generate.ts`). The compiler's side, which the old compiler split between
`packages/compiler/src/server-pages.ts`, `page-compiler.ts`, `page-projection.ts` and
`packages/vite/src/server-pages.ts` (the browser's table, in the plugin), belongs to the application
here (`../decisions.md`, 2026-11-14), so Vite, the Bun plugin and the command line all get it:

1. **Extract** (`server/pages.ts`). In a server function module, each `page(<JSX/>)` call becomes
   `createComponentPage(id, Page<n>, [captures], contract)` in the server build's copy of the
   handler (appended imports, so the authored offsets stay). `page` is recognized by where it comes
   from, never its name: `@auwla/server`, or a project module re-exporting it, which
   `page-build.ts` follows through the host (`export { page } from …`, or import then export). Its
   JSX moves into `./.auwla/pages/<module>.tsx` as `Page<n>(inputs)`, whose inputs are the values
   the JSX captures (`identifierUses`, `core/resolve`); component tags must be imports, which the
   page module imports from its own folder. The handler stays plain backend code; the page module
   is UI, compiled like any component in both builds. The old compiler's errors stay: one JSX
   argument, no nested `page()`, no escaping `page`, no local component tag. A handler holding JSX
   without `page()` is an error.
   - **In a source language's module** (`.auwla`, the user's direction 2026-11-15: server pages
     work there as in `.tsx`), extraction reads the language's TSX, and the page module is built
     from it. The server's copy of the handler is the authored module with each call replaced, at
     the place the language's origin gives for the call's first and last characters, which are
     copied verbatim; the replacement and the appended imports are plain TypeScript, so the
     language reads the module as usual and the rest keeps its authored positions. Checked by
     `packages/jsx-plus/tests/server-pages.test.ts` (`fixtures/apps/server-pages`, all `.auwla`):
     the server's answers, the client's file, and binding in happy-dom.
2. **Decide what the browser gets**, per page (`page-build.ts`), from what that page alone reaches
   (the page module with only its component, then every project module through imports, native
   packages included): a page with no `on*` handler, `ref`, spread attribute, `$effect` or
   `$cleanup` among them, and no package that may change it, is `browser: 'none'`. It ships no
   code and no inputs; the browser's copy of the page module leaves it out. This is a scan of the
   syntax, as the old compiler's was, not the plan's facts, which the application does not have
   before it builds.
   - **A package** (`packageMayChangePage`, 2026-11-26). Until then any package made the page ship,
     so a passive page that rendered Markdown or highlighted code sent the whole library to the
     browser. A function of a package that is only called while rendering leaves its result in the
     HTML, and a use in a handler, ref or effect makes the page interactive by itself. A package
     still counts when one of its components is rendered (`<Chart />`, `<UI.Button />`), when one
     of its values is handed on in markup (`as={Icon}`), and when it is imported for its effects
     (which may define custom elements) or re-exported. A generated module (`#server-functions`)
     still counts: its data settles in the browser.
   - **A warning** when an interactive page's component in the server folder imports a package: the
     package goes to the browser with it, which a module kept in the server folder may not mean.
     Not an error, since it can be UI the page needs. The application adds it to the server build's
     `warnings`, which Vite, the Bun plugin and `check` print.
3. **Choose the inputs** (`page-inputs.ts`): every path the page's components read from each
   capture, followed through bindings, destructuring, props, defaults, member reads, array
   callbacks (rows as `*`), `Array.from(rows, mapper)` (what an `.auwla` loop in markup becomes),
   what `filter` and `find` return (still the input's rows), local helpers and imported
   components. The old projection lost rows read after a `filter` (`visible = tasks.filter(…)`,
   then a loop over `visible`), so their fields were not sent; found by the example
   (`packages/jsx-plus/examples/server-pages`). Reading `user.name` and
   `user.hint` sends those, not `user.password`. Of a text, `user.password.length` sends
   `{ length }`, and `user.name[0]` the letter (until 2026-12-25 the page failed with a 500). A value reaching code it cannot follow (an unknown
   call, a spread into an unknown component, a recursive component, `a ? user : other`) is sent
   whole, and the server's `projectPageInputs` refuses what cannot be sent, such as a function. This
   is the old `page-projection.ts` ported to the compiler's parser, a second walk of the syntax
   rather than the graph's read paths the design first named: the graph knows reads per module, not
   values followed into another component's props.
4. **Styles travel with the page** (`page-build.ts`). The contract's `styles` hold the CSS of the
   `<style>` blocks of every language module the page reaches, `@use` across files resolved as the
   project resolves it (`project/style-sources.ts`), and of the handler module itself, whose JSX
   moved into the page. The server sends them with the page's HTML (`<style data-aw-page-style>`,
   in the document too), so a page that ships no code still arrives styled: its component's
   stylesheet never reaches the client build. A plain `.css` file a page imports is not carried yet.
5. **The browser's table** (`./.auwla/page-bindings.ts`): `virtual:auwla/page-bindings`,
   which the facades import, resolves to it in both builds. It holds each page's id and contract
   key, and for a page with bindings a lazy import of `./.auwla/pages/<module>.bindings.ts`,
   which calls `registerPageComponent(key, Page<n>)`. The server's copy loads nothing. With a page
   that has bindings, the browser's entry also imports `page-hydration.ts`, whose top-level
   `await preparePageHydration()` loads the bindings of the pages in the document's source
   snapshots before the entry mounts.
6. **The runtime.** `createComponentPage` (`packages/server/src/page-definition.ts`) calls the page
   component with a props cell (the compiler's components take one, not the old props array), and
   a page with bindings is rendered inside one `<slot>` element, which every browser shows as
   `display: contents` (`server/src/page.ts`, `pageWrapper`; until 2026-11-27 an inline-styled
   `<div>`, which a Content Security Policy refuses). Its `<style>` elements carry the request's
   nonce (`RenderPolicy.nonce`): on the server from the render environment, in the browser from
   `<meta property="csp-nonce">` (`content-region.ts`, `styleNonce`;
   `packages/vite/tests/csp-built.test.ts`). The compiler's value
   slot shows page content through `mountPage` (`runtime/src/content-region.ts`, shared with the old
   compiler's `createContentRegion`). In the browser, `registerPageComponent`
   (`runtime/src/page-bindings.ts`) runs the component in its own runtime over the page's
   numbered range. `collectCreations` pools the page element whole for the containing
   app, then `adoptRoot` uses the page's numbers within that element. The first bind
   keeps matching nodes along with the user's edits, focus and text selection.
   Later inputs reach the same instance through its props cell.

The Vite suite's `packages/vite/tests/server-pages.test.ts` authored its board in `.tsrx`; since
2026-11-17 it is `.tsx` and runs on the compiler (open items: `testing.md`). Not yet: progressive
delivery of an interactive page (its server renders it in one go, as the old one does for a page
with bindings).

**A passive page's progress.** A page with no bindings streams as its sources settle
(`serverPageUpdates`, `packages/server/src/page.ts`): each frame carries the regions that changed.
It tracked only the old compiler's marker ranges, so a page from this compiler sent no regions and the
browser never filled in what settled. It now chooses as the document stream does (`stream.ts`):
numbered elements for the compiler output (2026-11-17). Checked by `packages/server/tests/pages.test.ts`,
which compiles its pages with the compiler's `extractPages` since the old compiler's deletion.

**A page streamed in the document** (2026-11-22, `progressive-server-pages`). An app whose
`{overview}` shows such a page in a streamed document showed nothing of it until the document
ended, five seconds later, and the page then failed its own settle budget. Four fixes:

- The document's region tracker (`stream-regions.ts`) followed only the numbered elements inside a
  component's root, never the root itself (`<main>`, creation 0). The page a value slot put
  straight into it changed no region. A numbered root is now a region, and a later generation of
  a page inside it is left to the page's source delta, as with marker ranges, so what the user
  typed in the page is not replaced.
- The browser's bootstrap applied a page's progress regions by marker ranges only; a compiled
  page's regions are numbered (`[2v:1r0v:0`), found as `swap` finds them.
- The page's HTML is now one creation of the slot that shows it (`content-region.ts`): the server
  numbers it (its leaf record, `ViewHtml` in `server/src/view.ts`, writes its number), and a browser adopting the document takes that
  element when the page's HTML has it as its one root, so its input keeps what was typed and its
  focus. `collectCreations` pools that element whole: the numbers inside are the page's own
  render's. Its styles follow it, parsed again.
- `@auwla/runtime`'s `sideEffects` named only `dist/hydrate.js`, so a build aliasing the
  runtime to its `src` (the Vite tests) dropped `import '@auwla/runtime/hydrate'` and
  mounted afresh; `src/hydrate.ts` and `src/server.ts` are listed too.

The test waited for `onclick` to become a function to know the app had mounted, which only the old
compiler's listeners did; it waits for the root to own the stream (`runtime/src/payload.ts`).
Cases: `packages/server/tests/stream-regions.test.ts`, `tests/progressive-page-content.test.ts`
("adopts the server's page element").

**Page components in the server folder** (2026-11-26). The docs and `examples/server-pages` keep
page components in `server/components`. The browser's copy of the page module imports an interactive
page's components from there, and the client build's server-folder check (`application.ts`,
`checkServerOnly`) refused that import ("client code calls server functions through
'#server-functions'"), so the example did not build. Every test kept its components in `src/`. Now
`page-build.ts` lists, per module, the modules holding markup that its interactive pages reach
(`browserComponents`), and the check lets the browser load those, with their companion outputs, from
the server folder. It never lets it load anything from the functions folder. Anything else of the
server folder that they import (a database, a service, a helper without markup) is refused at the
component's import, naming both, with the fix: read it in the server function and pass the page what
it needs as props. A passive page's components and what they import stay on the server, as before.
`server/application.test.ts` ("load an interactive server page component from the server folder")
checks both, with a library only a passive page uses and that is in no browser file. The test after
it ("keep what the handler uses on the server") checks the pattern the error advises: the handler
renders the Markdown, and the interactive page gets the result and none of the library.

The fuller answer, an interactive page shipping only its live parts with its other expressions left
to the server, is option (b) below, which needs delivery's step 3 (`delivery.md`). It waits with
that step, which measured small on Triaxis (`wiki/open-work.md`, D34).

**What an interactive page ships** (decided: (a)). The compiler's adoption is a client render that reuses
the server's nodes (`delivery.md`, "Adopting existing nodes"), so a page's browser program is its
whole compiled component, and its inputs are every path that component reads, text included:

- **(a) Adopt now.** Build server pages on adoption as it is. Passive pages ship nothing; an
  interactive page ships its component and the data it renders. When delivery's step 3 (update code
  with no creation code, for content the server already sent) is built, pages get it with every
  other page, since they share the path.
- **(b) Bindings first.** Build delivery's step 3 first, then server pages on it, so an interactive
  page ships only the code and inputs of its live parts. This is the old compiler's answer
  (`browser: 'bindings'` refused anything it would have to create), and it is a general delivery
  change, more work before the merge.

## A render that fails

`wiki/open-work.md` N1 (2026-11-28). With the default `delivery: 'stream'` the head used to go out after
route preparation, before the render, so a component that threw left an empty page with status
200, which a crawler indexes. In `resolve` mode (the default) the page waits for all its data
anyway, so `renderPage` (`application-handler.ts`) now waits for `ready` before answering: a
failure answers **500 with the document**, its outlet empty (or Vite's overlay, through
`developmentRenderFailure`), so the browser still renders the page, as a component that needs the
browser expects. Waiting costs only the early CSS and JS fetch. The request's signal goes to the
render while it waits, since there is no body yet for a leaving browser to cancel. `stream` and
`shell` modes commit early as before; there a failure after the first byte keeps 200 and closes the
document with an empty outlet. HEAD answers after preparation, without rendering. `buffer` still
throws to the router (`onError` or a plain 500). Tests: `packages/server/tests/delivery.test.ts`;
`packages/vite/tests/dev-recovery-browser.test.ts` (a page reading `window` answers 500 in
development and still renders with the overlay, in Edge).

## Browser globals while rendering

Folder: `features/browser-globals/`. The user asked (2026-11-26) for a compile-time warning when a
component reads a browser global while it renders, ignoring guarded reads, with no duplicated
machinery. Development already shows the failure once it happens: the server leaves the outlet
empty, the browser renders the page, and Vite's overlay says why (`packages/vite/src/dev-recovery.ts`,
FINALIZE D24). The warning finds the reads the compiler can see before anything runs.

- Only the server's build warns (`routedEnvironment: 'server'`, which `createApplication` sets): a
  browser-only app reads `window` freely.
- A warning is a `CompileWarning` (`core/diagnostics.ts`), placed in the authored text as an error
  is. `compileModulesDetailed` returns them as `warnings`, the project build passes them on, and
  each tool prints them with `formatWarning`: Vite's logger (only those new since the last build),
  the Bun plugin once per build, `check` in the command line. Editors don't show them (the user
  finds inline hints noisy).
- The read must be in the component's own render code. Its nearest function is the component:
  a handler, an `$effect`, a `.map` callback or a helper is skipped, since the compiler doesn't follow
  calls. The overlay catches what runs through them.
- Guarded reads are skipped: in a branch of `if`, `?:` or `switch`, on the right of `&&`, `||` or
  `??`, inside `try`, and `typeof name` itself. A read in the condition (`if (window.innerWidth > 600)`)
  or under `typeof` through a property (`typeof window.innerWidth`) still throws, so it warns.
- The names are those Bun, Node and Workers lack (`BROWSER_ONLY`); `navigator`, `self`, `alert`,
  `localStorage` and `sessionStorage` exist on a server runtime and are left out. One warning per
  name in each component, at its first read.

Cases (`browser-globals.test.ts`): a read in the body, in markup, in an attribute, in an arrow
component, in a condition, under `typeof` through a property, on the left of `&&`; one warning per
name; quiet in a handler, an `$effect`, a declared function, a callback, a function outside any
component, under `typeof`, in a `?:` branch, on the right of `&&`, in an `if` body, in a `switch`
case, for a binding of the same name, for `navigator`, and in a build that isn't the server's. The
command line (`project/cli.test.ts`) and Vite (`packages/vite/tests/native-host.test.ts`) print them.

## Files

| File | What it owns |
| --- | --- |
| `features/browser-globals/index.ts` | Browser globals a component reads while it renders, as warnings for the server's build |
| `server/functions.ts` | Analysis of a server function module: endpoints, methods, parameters, errors |
| `server/generate.ts` | The client facade of a module, and the barrel's declarations |
| `server/functions.test.ts` | Analysis, facades, declarations and errors, compared with the old compiler |
| `server/registry.ts` | The server function routes module, the `#server-functions` barrel, and services |
| `server/config-declarations.ts` | `.auwla/server-config.d.ts`: request state, platform and service types from `define.ts` and the services |
| `server/application.ts` | `createApplication`: the client and server builds, their views of the host, the server entry's integration |
| `server/delivery.ts` | A built server's delivery module for Bun or a Cloudflare Worker, or for a server built on its own, and the Worker's `wrangler.json` |
| `server/pages.ts` | Server pages: `page(<JSX/>)` extracted into a page module, the handler's replacement, its errors |
| `server/page-inputs.ts` | Which paths of a page's inputs its components read, so only those cross to the browser |
| `server/page-build.ts` | A module's pages in the application: what `page` names, what each page reaches, its contract, the browser's table |
| `server/pages.test.ts` | Extraction (the old compiler's cases) and input projection |
| `server/pages.app.test.ts` | A built application with pages: the server's answers, the client's files, and the browser |
| `server/index.ts` | The public API, re-exported from the package root |
| `server/application.test.ts` | Facades and no server code in the client, routes and handlers on the server, client-only apps, server-only imports (by `#server/` and by path), interactive page components in the server folder, server types, `$routed`, errors, updates |
