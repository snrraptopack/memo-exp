# Middleware

Middleware runs before your handlers. It receives the [request context](./server-functions.md#the-context)
and `next`. Call `next()` to continue, or return a response to answer the request.

## Request state

`serve({ define, state: () => ({}) })` makes a fresh state object for each
request. Set its type in `createDefine` and fill it in middleware. The handler,
later middleware, and server-backed `$routed` functions can use the same data.
For example, [read a session](./server-auth.md#signing-users-in) once and put it
in `context.state.session`.

## Scope

This example uses the `define`, `readSession` and `member` from
[Cookies and sign-in](./server-auth.md#signing-users-in). The global middleware
reads the session, and `/api/account/*` requires one.

```ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { member } from '#server/guards';
import { readSession } from '#server/session';

const app = serve({ define, state: () => ({}) });

app.use(readSession);
app.use('/api/account/*', member);
```

- `app.use(middleware)` runs it for every request.
- `app.use(path, middleware)` runs it for matching paths only.
- Export `middleware` from a server functions file to run it for every function in
  that file:

```ts
export const middleware = [member];
```

Because it covers the whole file, functions that need different checks go in
different files. Signing in can't require a signed-in user, for example, so it
doesn't share a file with functions that do.

- A `_middleware.ts` file applies to every function in its folder and the folders
  below it. Auwla runs ancestor folders first, then the file's exported middleware
  array, then the function's own `middleware` option.
- A custom route can take middleware before its handler, as in
  `app.get('/api/settings', member, handler)`.

## Guards

A guard is a middleware that checks something and hands on what it found. Return an
object to add it to `state`, or a response to answer the request instead. There is no
`next` to call.

```ts
// server/guards.ts
import { error } from '@auwla/server';
import { define } from './define';

export const member = define.guard(({ state }) => {
  if (state.session === undefined) {
    return error({ message: 'Sign in to continue.' }, { status: 401 });
  }
  return { session: state.session };
});
```

`define`'s state says `session?: Session`, because a request may have none. After the
guard it is `session: Session`. Make a function with the guard and its handler,
`live` and `updates` all have that type:

```ts
// server/functions/orders.ts
import { member } from '#server/guards';

export const getOrders = member.function({
  async get({ state, services }) {
    return services.orders.of(state.session.userId);
  },
  live: ({ state }) => ['orders', state.session.userId],
});
```

`member.function` takes what `define.function` takes, and runs the guard first. The
function's own `middleware` runs after it.

A guard can follow another and read what it found:

```ts
export const admin = member.guard(async ({ state, services }) => {
  if (!(await services.users.isAdmin(state.session.userId))) {
    return error({ message: 'Only an admin can do this.' }, { status: 403 });
  }
});
```

This one returns nothing, so it only checks. `admin.function({ … })` runs both.

Use a guard wherever a middleware goes. Before a route's handler it types the
handler's `state` too: `app.get('/api/me', member, ({ state }) => state.session.name)`.
A guard runs once for a request, even if its folder's `_middleware.ts` lists it and
the function is made with it.

It also guards what stays open. A live read runs it again before each later update, so
someone who signs out stops receiving them. A `websocket` function runs it as the socket
opens and before each message the browser sends. Someone who only listens is checked
before a message reaches them, at most once every 5 seconds. A refusal closes the socket.

## After the handler

To change a response after the handler, await `next()` and return the response
with your changes. Use [`after()`](./server-functions.md#work-after-the-response)
for work that can run after the response is sent.
