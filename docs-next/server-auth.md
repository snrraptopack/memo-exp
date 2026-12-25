# Cookies and sign-in

For accounts that are ready to use, with passwords, emailed links, Google and GitHub,
see [Accounts](./accounts.md). This page is for cookies, and for writing sign-in yourself
or connecting a service that does it.

## Cookies

This example stores a display preference. The next section uses a session for
sign-in.

```ts
import { json, setCookie, deleteCookie } from '@auwla/server';
import { define } from '../define';

export const saveName = define.function({
  async post(_context, name: string) {
    const response = json({ name });
    setCookie(response, 'name', name, { maxAge: 60 * 60 * 24 });
    return response;
  },
});

export const clearName = define.function({
  async post() {
    const response = json({ cleared: true });
    deleteCookie(response, 'name');
    return response;
  },
});
```

`getCookie(request, name)` reads one. To set a cookie, build the response with
`json(...)` and add the cookie to it. The browser still receives `{ name }` as the
function's result.

Auwla defaults to `httpOnly: true`, `secure: true`, and `sameSite: 'lax'`.
The development server leaves out `secure` on plain HTTP, so signing in works
there too. A cookie a script must read, like a theme, uses `{ httpOnly: false }`.

`setCookie` also takes `path` (`/` unless you say otherwise), `domain`, `maxAge` in
seconds and `expires`. Delete a cookie with the same `path` and `domain` you set it
with.

## Signing users in

Read the session in one place, at the start of each request, and keep it in
`state`. Pages, `$routed` functions and server functions then read
`state.session`, and nothing reads the cookie a second time.

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

export type Session = {
  id: string;
  userId: string;
  name: string;
};

type RequestState = {
  session?: Session;
};

export const define = createDefine<RequestState>();
```

```ts
// server/session.ts
import { getCookie } from '@auwla/server';
import { define } from './define';

export const readSession = define.middleware(async (context, next) => {
  const id = getCookie(context.request, 'session');
  if (id !== undefined) {
    context.state.session = await context.services.sessions.find(id);
  }
  return next();
});
```

```ts
// server.ts
const app = serve({ define, state: () => ({}) });
app.use(readSession);
app.ssr(App);
```

`app.use` runs for every request, so pages, `$routed` functions and server
functions all see `state.session`. See [Middleware](./server-middleware.md) for
the scope of each kind of check.

**Pages.** Check the session in the `$routed` of the layout that holds the
signed-in pages. Every page under it is covered:

```tsx
import { redirectRoute } from '@auwla/router';

export function Workspace() {
  const account = $routed(({ state }) => {
    if (state.session === undefined) {
      return redirectRoute('/login');
    }
    return { name: state.session.name };
  });

  return <main>"Signed in as {account.name}"</main>;
}
```

Return only what the page shows. The result is sent to the browser.

**Server functions.** Write the check once, as a [guard](./server-middleware.md#guards),
and make the functions that need a session with it:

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

```ts
// server/functions/account/profile.ts
import { member } from '#server/guards';

export const getProfile = member.function({
  async get({ state, services }) {
    return services.users.profile(state.session.userId);
  },
});
```

The guard answers everyone else with a 401, and `state.session` is always there in
the handler. To be sure no function in a folder is left open, list the guard in the
folder's `_middleware.ts` as well. It still runs once:

```ts
// server/functions/account/_middleware.ts
import { member } from '#server/guards';

export const middleware = [member];
```

Signing in and signing up go in another folder, such as `server/functions/auth`.

**Signing in and out.** The sign-in function sets the cookie, and the form loads
the next page:

```ts
// server/functions/auth/session.ts
import { deleteCookie, error, getCookie, json, setCookie } from '@auwla/server';
import { define } from '../../define';

export const signIn = define.function({
  async post({ services }, email: string, password: string) {
    const session = await services.sessions.signIn(email, password);
    if (session === null) {
      return error({ message: 'Email or password is incorrect.' }, { status: 401 });
    }

    const response = json({ name: session.name });
    setCookie(response, 'session', session.id, { maxAge: 60 * 60 * 24 * 7 });
    return response;
  },
});

export const signOut = define.function({
  async post({ request, services }) {
    const id = getCookie(request, 'session');
    if (id !== undefined) {
      await services.sessions.remove(id);
    }

    const response = json({ signedOut: true });
    deleteCookie(response, 'session');
    return response;
  },
});
```

```tsx
import { reloadData } from '@auwla/data';
import { navigate } from '@auwla/router';
import { signIn } from '#server-functions';

export function LoginPage() {
  const form = $forms(async (fields: FormData) => {
    await signIn(String(fields.get('email') ?? ''), String(fields.get('password') ?? ''));
    reloadData();
    navigate('/dashboard', { replace: true });
  });

  return (
    <form onSubmit={form.submit}>
      <input name="email" type="email" />
      <input name="password" type="password" />
      <button type="submit" disabled={form.pending}>"Sign in"</button>
      for (const failure of form.errors) {
        <p class="error">failure.message</p>
      }
    </form>
  );
}
```

A wrong password shows "Email or password is incorrect." from `form.errors`.

After signing in or out, call `reloadData()`. Data already on the page belongs to
the person who was signed in before: it reloads every read on screen, live ones
included, forgets cached data, and prepares the page's `$routed` data again (see
[`reloadData`](./reference/data.md#reloaddata)). Call it before `navigate`, so the
next page loads as the new person too.

**Live data per user.** Put the user in the key, so one person's change doesn't
reload everyone's data:

```ts
export const getNotifications = member.function({
  async get({ state, services }) {
    return services.notifications.of(state.session.userId);
  },
  live: ({ state }) => ['notifications', state.session.userId],
});
```

A key only decides who reloads. The function still has to load only what the user
may see.

**Other websites.** A browser sends the user's cookies even when another website's
page makes the request. So a `post`, `put`, `patch` or `delete` server function
answers 403 to a page that isn't yours, before any middleware runs. Forms, live data
and WebSockets do the same, and you don't write anything for it.

If one of your own pages is served from another address, name it:

```ts
const app = serve({ define, trustedOrigins: ['https://admin.example.com'] });
```

That page also needs your own CORS middleware to read the answers. A `get` isn't
checked, so a `get` must not change anything. Your own routes aren't checked either.
Webhooks need them open, so check who is calling there yourself.

**Caches.** Pages and server function answers are marked private, so a proxy or a CDN
never keeps one person's page for another. To let one be shared, set the header
yourself: `json(posts, { headers: { 'cache-control': 'public, max-age=60' } })`.
