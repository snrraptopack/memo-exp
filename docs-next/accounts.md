# Accounts

`@auwla/auth` gives your app accounts: signing up, signing in, confirming an email,
resetting a password, and signing in with Google or GitHub. It keeps the accounts in
your own database and sends nothing to another company.

This guide builds the whole thing with email and password first. Google, GitHub and
links by email come after, and you can leave them out. To write sign-in yourself, or
use a service that already does it, see [Cookies and sign-in](./server-auth.md).

## How the pieces fit

- The **store** is where accounts are kept: a database, and the few lines that connect
  it to auth.
- **`createAuth`** makes `auth` from the store and your settings. `auth.signUp`,
  `auth.signIn` and the others do the work.
- Your **server functions** call them, and your pages call your server functions. The
  forms are yours, so they look the way you want.
- A **guard**, `auth.require()`, goes in front of anything that needs a signed-in
  person.

When someone signs in, `auth` checks the password against the store, saves a session
there, and gives the browser a cookie that names it. On every later request it reads
the cookie and finds the session again.

## Set it up

```bash
bun add @auwla/auth
```

These examples use Bun and SQLite, which needs nothing else running. For Postgres,
Node or Cloudflare, only the store changes: see [Other databases](#other-databases).

### The database

```ts
// server/db.ts
import { Database } from 'bun:sqlite';

export const db = new Database('app.db');
```

SQLite keeps a whole database in one file. This line opens `app.db`, and creates it the
first time. Add `app.db*` to `.gitignore`: it holds your users. For the types of
`bun:sqlite`, run `bun add -d @types/bun` and add `"bun"` to `types` in `tsconfig.json`.

### Sending email

Auth writes the link, and you send it. Until you have an email provider, print it, and
click it in the terminal:

```ts
// server/email.ts

/** Prints the email. Replace the body with a call to your email provider. */
export async function sendEmail(to: string, subject: string, text: string) {
  console.log(`\nTo: ${to}\n${subject}\n${text}\n`);
}
```

### `auth`

```ts
// server/auth.ts
import { createAuth, sqliteStore } from '@auwla/auth';
import { db } from '#server/db';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

const store = sqliteStore(db);
await store.migrate();

export const auth = createAuth(define, {
  store,
  secret: process.env.AUTH_SECRET!,
  baseUrl: process.env.APP_URL,
  requireEmailVerification: true,
  requirePasswordToVerify: true,
  email: {
    sendVerification: ({ user, url }) => sendEmail(user.email, 'Confirm your email', url),
    sendPasswordReset: ({ user, url }) => sendEmail(user.email, 'Choose a new password', url),
  },
});

export const member = auth.require();
```

Line by line:

- **`sqliteStore(db)`** tells auth to keep its data in `db`.
- **`store.migrate()`** creates the tables auth needs. It does nothing when they are
  there, so it can run on every start. [The tables](#the-tables) says what is in them.
- **`define`** is the one from `server/define.ts`. It carries your app's types, so that
  `services` and `state` are typed in the functions you make with `member`.
- **`store`** is where `auth.signUp` saves a user, and where `auth.signIn` looks for one.
- **`secret`** signs cookies, so that nobody can make up their own. Anyone who knows it
  can, so keep it out of your code. Changing it signs nobody out.
- **`baseUrl`** is your site's address. The links in emails start with it. A request
  also says which address it was sent to, but whoever sends it can write anything there,
  so auth won't use that in production.
- **`requireEmailVerification`** keeps people out until they open the link in their
  email. It needs `sendVerification`: without it, nobody could get in.
- **`requirePasswordToVerify`** protects people whose email someone else signs up with.
  The link in the email also asks for the password chosen at sign-up, unless it is
  opened in the browser that signed up.
- **`member`** is a name of your choice for the guard that lets signed-in people in. The
  rest of this guide uses it.

Put the two values in `.env`, which the starter's `.gitignore` already leaves out:

```bash
AUTH_SECRET=   # the output of: openssl rand -base64 32
APP_URL=http://localhost:3000
```

### The server

```ts
// server.ts
import { serve } from '@auwla/server';
import { auth } from '#server/auth';
import { define } from '#server/define';
import { App } from './src/App.auwla';

const app = serve({ define });
app.auth(auth);
app.ssr(App);

export default app;
```

`app.auth(auth)` adds the addresses under `/api/auth` that Google and GitHub send people
back to.

## Functions your pages call

Each one passes what the page sent to `auth` and returns its answer, which also carries
the cookie. Write the ones you use:

```ts
// server/functions/auth.ts
import { auth } from '#server/auth';
import { define } from '#server/define';

export const signUp = define.function({
  async post(ctx, email: string, password: string) {
    return auth.signUp(ctx, { email, password });
  },
});

export const signIn = define.function({
  async post(ctx, email: string, password: string) {
    return auth.signIn(ctx, { email, password });
  },
});

export const signOut = define.function({
  async post(ctx) {
    return auth.signOut(ctx);
  },
});

export const verifyEmail = define.function({
  async post(ctx, token: string, password?: string) {
    return auth.verifyEmail(ctx, token, password);
  },
});

export const requestPasswordReset = define.function({
  async post(ctx, email: string) {
    return auth.requestPasswordReset(ctx, email);
  },
});

export const resetPassword = define.function({
  async post(ctx, token: string, password: string) {
    return auth.resetPassword(ctx, { token, password });
  },
});
```

Don't put these behind `member`: someone who signs in isn't signed in yet.

## The pages

### Signing up

```auwla
// src/pages/SignUp.auwla
import { signUp } from '#server-functions/auth';

export function SignUp() {
  const form = $forms(async (fields: FormData) => {
    await signUp(String(fields.get('email')), String(fields.get('password')));
    return true;
  });

  return (
    <form onSubmit={form.submit}>
      <h1>"Create an account"</h1>
      <label>"Email" <input name="email" type="email" required /></label>
      <label>"Password" <input name="password" type="password" minlength={8} required /></label>
      <button type="submit" disabled={form.pending}>"Sign up"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
      if (form.hasResult) {
        <p role="status">"Check your email for a link."</p>
      }
    </form>
  );
}
```

Whatever `auth` refuses arrives in `form.errors` with a message you can show, such as
"Password must be at least 8 characters."

### Signing in

```auwla
// src/pages/SignIn.auwla
import { reloadData } from '@auwla/data';
import { navigate } from '@auwla/router';
import { signIn } from '#server-functions/auth';

export function SignIn() {
  const form = $forms(async (fields: FormData) => {
    await signIn(String(fields.get('email')), String(fields.get('password')));
    reloadData();
    navigate('/dashboard', { replace: true });
  });

  return (
    <form onSubmit={form.submit}>
      <h1>"Sign in"</h1>
      <label>"Email" <input name="email" type="email" required /></label>
      <label>"Password" <input name="password" type="password" required /></label>
      <button type="submit" disabled={form.pending}>"Sign in"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
      <a route-to="/forgot-password">"Forgot your password?"</a>
    </form>
  );
}
```

Call `reloadData()` after signing in and after signing out. The data on the page was
loaded for whoever was there before.

### Confirming an email

The link in the email opens `/verify-email?token=…`. The page sends the token back. A
401 means the password is needed too, so the page asks for it. The link keeps working.

```auwla
// src/pages/VerifyEmail.auwla
import { reloadData } from '@auwla/data';
import { navigate, route } from '@auwla/router';
import { verifyEmail } from '#server-functions/auth';

export function VerifyEmail() {
  const form = $forms(async (fields: FormData) => {
    const password = String(fields.get('password') ?? '');
    await verifyEmail(route.query.get('token') ?? '', password || undefined);
    reloadData();
    navigate('/dashboard', { replace: true });
  });
  const needsPassword = form.errors.some((failure) =>
    failure.kind === 'submit' && failure.status === 401);

  return (
    <form onSubmit={form.submit}>
      <h1>"Confirm your email"</h1>
      if (needsPassword) {
        <label>"Password" <input name="password" type="password" required /></label>
      }
      <button type="submit" disabled={form.pending}>"Confirm"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
    </form>
  );
}
```

Keep the button. Some email programs open every link to scan it, and a page that
confirmed by itself would use the link up before the person got to it.

### Forgetting a password

```auwla
// src/pages/ForgotPassword.auwla
import { requestPasswordReset } from '#server-functions/auth';

export function ForgotPassword() {
  const form = $forms(async (fields: FormData) => {
    await requestPasswordReset(String(fields.get('email')));
    return true;
  });

  return (
    <form onSubmit={form.submit}>
      <h1>"Forgot your password?"</h1>
      <label>"Email" <input name="email" type="email" required /></label>
      <button type="submit" disabled={form.pending}>"Send me a link"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
      if (form.hasResult) {
        <p role="status">"If that email has an account, a link is on its way."</p>
      }
    </form>
  );
}
```

`auth` answers the same whether or not the email has an account, so that nobody can use
this form to find out who has one. Word your message the same way. The link opens
`/reset-password?token=…`:

```auwla
// src/pages/ResetPassword.auwla
import { navigate, route } from '@auwla/router';
import { resetPassword } from '#server-functions/auth';

export function ResetPassword() {
  const form = $forms(async (fields: FormData) => {
    await resetPassword(route.query.get('token') ?? '', String(fields.get('password')));
    navigate('/sign-in');
  });

  return (
    <form onSubmit={form.submit}>
      <h1>"Choose a new password"</h1>
      <label>"New password" <input name="password" type="password" minlength={8} required /></label>
      <button type="submit" disabled={form.pending}>"Save"</button>
      for (const failure of form.errors) {
        <p role="alert">failure.message</p>
      }
    </form>
  );
}
```

A new password signs the person out everywhere and ends the older links they were sent.

The paths can be others: set `verifyPath` and `resetPath` in `email`.

## Letting only signed-in people in

### A page

```auwla
// src/pages/Dashboard.auwla
import { reloadData } from '@auwla/data';
import { navigate, redirectRoute } from '@auwla/router';
import { auth } from '#server/auth';
import { signOut } from '#server-functions/auth';

export function Dashboard() {
  const user = $routed(async ({ request }) => {
    const session = await auth.session({ request });
    if (session === null) return redirectRoute('/sign-in');
    return { email: session.user.email };
  });

  async function leave() {
    await signOut();
    reloadData();
    navigate('/sign-in');
  }

  return (
    <main>
      <h1>"Signed in as {user.email}"</h1>
      <button onClick=leave>"Sign out"</button>
    </main>
  );
}
```

`auth.session` gives the session, or `null` when nobody is signed in. `$routed` runs
before the page shows. Do this in a layout to cover every page under it.

**This file imports server code. Does the browser get it?** No. A `$routed` that uses
something from `#server` runs on the server, and so does one that reads `request`, `state`,
`services` or `platform`. Either is enough. The compiler takes it, and the import, out of
the browser's file. A `$routed` that does neither runs in the browser.

`request` is there for another reason: it carries the cookie, which is how `auth.session`
knows who is asking. When someone opens the page, the browser asks
the server to run it, and gets back only what it returns: here `{ email }`, or where to go
instead. So return what the page shows, and never the whole session.

It works only inside `$routed`. Use `auth` anywhere else in a component, such as in
`leave`, and the build stops with an error. That is why signing out goes through
`#server-functions/auth`, which gives the browser a request to make instead of the code.

The check keeps people off the page. The data needs a check of its own, because every
server function can be called without your page.

### Server functions

Make them with `member` instead of `define`:

```ts
// server/functions/orders.ts
import { member } from '#server/auth';

export const myOrders = member.function({
  async get({ state, services }) {
    return services.orders.of(state.session.user.id);
  },
});
```

`member.function` is `define.function` with the check in front. Someone who isn't signed
in gets a 401, and `get` never runs. For everyone else `state.session` is there, and
typed, so there is no `null` to check for.

`auth.require()` makes this guard for you. Written out, it is:

```ts
export const member = define.guard(async (ctx) => {
  const session = await auth.session(ctx);
  return session
    ? { session }
    : error({ message: 'Sign in to continue.' }, { status: 401 });
});
```

Write a [guard](./server-middleware.md#guards) yourself for any other check, and use
`auth.require()` for who is signed in.

It is also a middleware, so it goes in front of a route, or of a whole folder:

```ts
app.get('/api/me', member, ({ state }) => Response.json({ email: state.session.user.email }));
```

```ts
// server/functions/account/_middleware.ts
import { member } from '#server/auth';

export const middleware = [member];
```

A [live read](./server-live.md) asks the guard again before each update, so it ends when
the person signs out.

### Only some of them

Give `auth.require` a question about the session. Whoever is signed in but gets `false`
receives a 403:

```ts
// server/auth.ts
export const admin = auth.require((session) => session.user.role === 'admin', {
  forbidden: 'Only an admin can do this.',
});
```

`role` isn't something auth knows about. It is [a field you add](#more-about-a-user).

## The tables

`migrate()` creates four tables. Auth doesn't work out what your app needs: these are
always the same, because accounts always need the same things.

| Table | What is in it |
| --- | --- |
| `auwla_auth_users` | One row per person: email, name, image, password hash, and whether the email is confirmed |
| `auwla_auth_sessions` | Who is signed in, and until when |
| `auwla_auth_tokens` | Links sent by email that haven't been used, and recent wrong passwords |
| `auwla_auth_oauth_accounts` | Which Google or GitHub account belongs to which user |

**Not using Google or GitHub?** The last table is still made, and stays empty. If you add
them later, the database is ready. The other way round works too: someone who only signs
in with Google has no password hash.

`migrate()` only adds what is missing. It never changes or deletes a row, or touches a
table that isn't auth's.

### Your own tables

Orders, posts and everything else are yours to create, in the same database if you like.
Point to a user by id:

```sql
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auwla_auth_users (id),
  total INTEGER NOT NULL
);
```

### More about a user

To keep something else with each user, such as a role, name the column and its SQL type:

```ts
import { createAuth, sqliteStore, type AuthUser } from '@auwla/auth';

interface Member extends AuthUser {
  readonly role: 'admin' | 'member';
}

const store = sqliteStore<Member>(db, {
  userColumns: { role: "TEXT NOT NULL DEFAULT 'member'" },
});
await store.migrate();
```

`migrate()` adds the column, also to a table that already has users, who all get the
default. `session.user.role` is then typed wherever there is a session. Change it with
your own SQL:

```ts
db.run("UPDATE auwla_auth_users SET role = 'admin' WHERE email = ?", ['ada@example.com']);
```

`session.user` often ends up in the browser. Keep anything private in a table of your own.

### Running the SQL yourself

If you have migration files, leave `migrate()` out and put its SQL in one:

```bash
bun -e "import { authSchema } from '@auwla/auth'; console.log(authSchema('sqlite'))"
```

`authSchema` also takes `'postgres'` and `'mysql'`, and the same options as the store, so
pass it your `userColumns`.

This SQL is for a new database. On one that has the tables, `CREATE TABLE IF NOT EXISTS`
leaves them as they are, so a column you add to `userColumns` later, or one that a new
version of auth needs, isn't added. Write an `ALTER TABLE … ADD COLUMN` for it, or run
`migrate()` once, which does that.

### Deleting a user

There is no function for this, as only you know what else belongs to them. Delete your
own rows first, then auth's:

```ts
db.run('DELETE FROM auwla_auth_sessions WHERE user_id = ?', [id]);
db.run('DELETE FROM auwla_auth_oauth_accounts WHERE user_id = ?', [id]);
db.run('DELETE FROM auwla_auth_tokens WHERE user_id = ?', [id]);
db.run('DELETE FROM auwla_auth_users WHERE id = ?', [id]);
```

## Google and GitHub

1. Register your app with [GitHub](https://github.com/settings/developers) or
   [Google](https://console.cloud.google.com/apis/credentials). Each asks where to send
   people back to:
   - `https://example.com/api/auth/oauth/github/callback`
   - `https://example.com/api/auth/oauth/google/callback`

   To try it on your machine, register `http://localhost:3000/api/auth/oauth/…/callback`
   too. The simplest is a second app, just for development.
2. Put the id and secret they give you in `.env`, and pass them on:

   ```ts
   createAuth(define, {
     // …
     oauth: {
       github: { clientId: process.env.GITHUB_ID!, clientSecret: process.env.GITHUB_SECRET! },
       google: { clientId: process.env.GOOGLE_ID!, clientSecret: process.env.GOOGLE_SECRET! },
       redirectTo: '/dashboard',
       errorRedirectTo: '/sign-in',
     },
   });
   ```
3. Link to them. There is no server function to write:

   ```auwla
   <a href="/api/auth/oauth/github" rel="external">"Continue with GitHub"</a>
   <a href="/api/auth/oauth/google" rel="external">"Continue with Google"</a>
   ```

`rel="external"` tells the router that this address belongs to the server. Without it,
the router looks for a page called `/api/auth/oauth/github`.

Someone new gets an account. Someone who already signed up with the same email gets into
that same account. If they had never confirmed the email, the password on it stops
working, because it may not have been theirs.

If it goes wrong, for example because the person pressed Cancel, they come back to
`errorRedirectTo` with a reason in the address: `/sign-in?authError=oauth_denied`. Read
it with `route.query.get('authError')`. These are [the reasons](./reference/auth.md#oauth).

Use only one of them by passing only that one.

## Links instead of passwords

A magic link signs in whoever opens it, and makes the account if there is none. Add
`sendMagicLink` to `email`:

```ts
sendMagicLink: ({ email, url }) => sendEmail(email, 'Your sign-in link', url),
```

Then two server functions:

```ts
export const sendMagicLink = define.function({
  async post(ctx, email: string) {
    return auth.sendMagicLink(ctx, email);
  },
});

export const verifyMagicLink = define.function({
  async post(ctx, token: string) {
    return auth.verifyMagicLink(ctx, token);
  },
});
```

The form that asks for the email looks like [Forgetting a password](#forgetting-a-password).
The link opens `/magic-link?token=…`, a page like
[Confirming an email](#confirming-an-email) without the password.

## Use only what you need

| You want | Leave out |
| --- | --- |
| Passwords, and no emails at all | `email`, `requireEmailVerification` and `requirePasswordToVerify`. Nobody can reset a password, or prove that an email is theirs |
| Only Google or GitHub | `email`, and every server function but `signOut` |
| Only magic links | `signUp`, `signIn` and the password functions |

What you don't write a function or a setting for can't be used by anyone.

## Other databases

Only the store in `server/auth.ts` changes:

```ts
import { DatabaseSync } from 'node:sqlite';
sqliteStore(new DatabaseSync('app.db')); // Node. better-sqlite3 works too
```

```ts
import { Pool } from 'pg';
postgresStore(new Pool({ connectionString: process.env.DATABASE_URL })); // also Neon and PGlite
```

```ts
import postgres from 'postgres';
postgresStore(postgres(process.env.DATABASE_URL!)); // or Bun.sql
```

With Drizzle, give the store the client you made Drizzle with. With Prisma, open a small
`pg` pool for auth beside it, on the same database. Either way, keep using them for your
own tables. For MySQL, or anything else, write
[a store of your own](./reference/auth.md#a-store-of-your-own).

`memoryStore()` keeps everything in memory, for tests. Every account is gone when the
process stops.

### Cloudflare

On Cloudflare the database comes with each request, so the settings are made for each
request too. Pass a function as `resolve`:

```ts
// server/auth.ts
import { createAuth, d1Store } from '@auwla/auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  resolve: ({ platform }) => ({
    store: d1Store(platform!.env.DB),
    secret: platform!.env.AUTH_SECRET,
    baseUrl: 'https://example.com',
  }),
});
```

Three things differ from the rest of this guide:

- Create the tables with a D1 migration, from [the SQL](#running-the-sql-yourself),
  instead of calling `migrate()`.
- In a page's `$routed`, take `platform` as well, and ask with
  `auth.session({ request, platform })`.
- Type `platform` in `server/define.ts`, as in
  [Cloudflare Workers](./targets/cloudflare.md#typing-bindings-and-services).

## Limits on trying

Auth counts, so that nobody can guess a password or fill someone's inbox:

- After 10 wrong passwords for an account in 15 minutes, signing in to it answers 429,
  even with the right password.
- An address gets at most 5 emails of each kind in an hour.

A browser that signed in to the account before is counted on its own. A stranger using up
the tries doesn't lock the owner out.

Change them, or turn one off:

```ts
limits: {
  signIn: { max: 5, window: 60 * 60 }, // 5 in an hour
  email: false,
},
```

These are for each account. One visitor trying one common password on a thousand accounts
is for a limit by IP address, which your proxy or CDN has.

## Before you deploy

- `AUTH_SECRET` is set on the server, and isn't the one from your machine.
- `APP_URL` is your site's address, with `https://`. Without it, asking for an email
  answers 503 in production.
- `sendEmail` sends.
- The database survives a deploy. A file inside a container usually doesn't.
- Google and GitHub know the address of the real site.

## What it doesn't do

Passkeys, two-factor codes, organizations and company sign-in (SAML) aren't here. Auth can
hand over to [Better Auth](https://www.better-auth.com), which has them. Your pages, server
functions and guards stay as they are, and only `server/auth.ts` changes:
[Better Auth](./reference/auth.md#better-auth).

Every setting, method and answer is in the [Auth reference](./reference/auth.md).
