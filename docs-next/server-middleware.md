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

This example uses the `define` and `readSession` from
[Cookies and sign-in](./server-auth.md#signing-users-in). The global middleware
reads the session, and `/api/account/*` requires one.

```ts
import { error, serve } from '@auwla/server';
import { define } from '#server/define';
import { readSession } from '#server/session';

const app = serve({ define, state: () => ({}) });

const requireSession = define.middleware((context, next) => {
  if (context.state.session === undefined) {
    return error({ message: 'Sign in to continue.' }, { status: 401 });
  }

  return next();
});

app.use(readSession);
app.use('/api/account/*', requireSession);
```

- `app.use(middleware)` runs it for every request.
- `app.use(path, middleware)` runs it for matching paths only.
- Export `middleware` from a server functions file to run it for every function in
  that file:

```ts
export const middleware = [requireSession];
```

Because it covers the whole file, functions that need different checks go in
different files. Signing in can't require a signed-in user, for example, so it
doesn't share a file with functions that do.

- A `_middleware.ts` file applies to every function in its folder and the folders
  below it. Auwla runs ancestor folders first, then the file's exported middleware
  array, then the function's own `middleware` option.
- A custom route can take middleware before its handler, as in
  `app.get('/api/settings', requireSession, handler)`.

To change a response after the handler, await `next()` and return the response
with your changes. Use [`after()`](./server-functions.md#work-after-the-response)
for work that can run after the response is sent.
