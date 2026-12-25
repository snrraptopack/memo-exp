# `@auwla/auth`

Accounts for apps on `@auwla/server`: email and password, confirming an email, resetting a
password, magic links, and Google and GitHub. Accounts live in your own database. It runs
on Bun, Node 24+, Vercel and Cloudflare Workers, and has no dependencies.

- **[Accounts](../../docs-next/accounts.md)** builds it step by step, with the pages, and
  explains the database tables.
- **[Auth reference](../../docs-next/reference/auth.md)** has every setting, method and
  answer, stores for other databases, and Better Auth.

In an installed app, both are in `node_modules/@auwla/vite/docs/`, as `accounts.md` and
`reference/auth.md`.

## In short

```bash
bun add @auwla/auth
```

```ts
// server/auth.ts
import { Database } from 'bun:sqlite';
import { createAuth, sqliteStore } from '@auwla/auth';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

// Where accounts are kept. `migrate` creates the tables that are missing.
const store = sqliteStore(new Database('app.db'));
await store.migrate();

export const auth = createAuth(define, {
  store,
  secret: process.env.AUTH_SECRET!, // signs cookies: `openssl rand -base64 32`
  baseUrl: process.env.APP_URL, // your site, 'https://example.com', for the links in emails
  requireEmailVerification: true,
  requirePasswordToVerify: true,
  email: {
    sendVerification: ({ user, url }) => sendEmail(user.email, 'Confirm your email', url),
    sendPasswordReset: ({ user, url }) => sendEmail(user.email, 'Choose a new password', url),
  },
});

/** Lets signed-in people in. The name is yours. */
export const member = auth.require();
```

```ts
// server.ts
const app = serve({ define });
app.auth(auth);
app.ssr(App);
```

Your server functions call `auth`:

```ts
// server/functions/auth.ts
export const signIn = define.function({
  async post(ctx, email: string, password: string) {
    return auth.signIn(ctx, { email, password });
  },
});
```

Functions made with `member` have the session on `state`, typed and never null. Anyone
signed out gets a 401:

```ts
// server/functions/orders.ts
export const myOrders = member.function({
  async get({ state, services }) {
    return services.orders.of(state.session.user.id);
  },
});
```

A page asks for the session before it shows:

```ts
const user = $routed(async ({ request }) => {
  const session = await auth.session({ request });
  return session === null ? redirectRoute('/sign-in') : { email: session.user.email };
});
```

## Working on it

```bash
bun run test
AUTH_TEST_POSTGRES=postgres://… bun test tests/stores.test.ts   # the same store tests on Postgres
```

`src/create-auth.ts` holds the sign-in flows, `src/stores/sql.ts` the SQL that the SQLite,
D1 and Postgres stores share, and `src/core/limits.ts` the limits.
