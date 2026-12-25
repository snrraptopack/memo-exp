# `@auwla/auth`

Unified authentication for `@auwla/server` applications.

- **Built-in Web Crypto mode (zero external auth dependencies):** email/password (`PBKDF2-SHA256`), email verification, password reset, magic links, GitHub & Google OAuth 2.0 + PKCE, and `HttpOnly` session cookies. Runs identically on **Bun**, **Node 24+**, **Vercel**, and **Cloudflare Workers**.
- **Pluggable Better Auth adapter (`@auwla/auth/better-auth`):** swap to `better-auth` in one file when you need Passkeys/WebAuthn, TOTP 2FA, Organizations, SAML/SSO, or 30+ OAuth providers — without changing your routes, middleware, server functions, or Auwla components.

---

## Design principles

- **No magic state types:** You define your own `RequestState` in `server/define.ts`. `@auwla/auth` never requires a special `AuthState` import. `auth.require()` adds `state.session`, typed, only for the handlers behind it.
- **Per-request session caching:** `auth.session(ctx)` caches its resolved `Promise<Session | null>` per `ctx.request` in a `WeakMap`. Calling `auth.session(ctx)` across middleware and multiple handlers only hits your store once per request (and automatically invalidates the cache if `signIn`, `signUp`, `signOut`, `verifyEmail`, `verifyMagicLink`, or `resetPassword` mutates the session in that same request).
- **Standard Auwla primitives everywhere:**
  - `auth.require(...)` returns a standard `define.guard(...)`: middleware that also makes typed functions.
  - Auth endpoints stay ordinary `define.function(...)` exports in `server/functions/` imported on the client via `#server-functions/<path>`.
  - Email callbacks run in `@auwla/server`'s `after()` (using `executionCtx.waitUntil` on Cloudflare Workers / Vercel, and graceful drain on Bun / Node) so auth responses never block on Resend, Postmark, or SMTP.
  - Errors return `@auwla/server`'s `error({ message }, { status })` so `$forms` renders `err.message` automatically.
  - Frontend stays 100% plain Auwla (`$forms`, `reloadData()`, `navigate()`).

---

## Installation

```bash
bun add @auwla/auth
# or: npm install @auwla/auth
```

Optional, only if using the Better Auth adapter:

```bash
bun add better-auth
```

---

## Quick start (Bun, Node, or Vercel)

### 1. Define your server (`server/define.ts`)

```ts
import { createDefine } from '@auwla/server';

export interface RequestState {
  // Put whatever request-local state your app needs here.
  // @auwla/auth does not require any special fields.
}

export const define = createDefine<RequestState>();
```

### 2. Configure auth (`server/auth.ts`)

```ts
import { Database } from 'bun:sqlite';
import { createAuth, sqliteStore } from '@auwla/auth';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

const store = sqliteStore(new Database('app.db'));
await store.migrate(); // makes the tables that are missing

export const auth = createAuth(define, {
  store,
  secret: process.env.AUTH_SECRET!, // at least 32 random bytes, and never one written in the code
  baseUrl: process.env.APP_URL, // 'https://example.com': where emailed links go, required in production
  requireEmailVerification: true, // no signing in until the email is verified
  requirePasswordToVerify: true, // and verifying takes the password, except in the browser that signed up
  email: {
    sendVerification: ({ user, url }) =>
      sendEmail(user.email, 'Verify your email', `Click to verify: ${url}`),
    sendPasswordReset: ({ user, url }) =>
      sendEmail(user.email, 'Reset your password', `Reset link: ${url}`),
    sendMagicLink: ({ email, url }) =>
      sendEmail(email, 'Your sign-in link', `Sign in here: ${url}`),
  },
  oauth: {
    github: {
      clientId: process.env.GITHUB_ID ?? '',
      clientSecret: process.env.GITHUB_SECRET ?? '',
    },
    google: {
      clientId: process.env.GOOGLE_ID ?? '',
      clientSecret: process.env.GOOGLE_SECRET ?? '',
    },
    redirectTo: '/dashboard',
    errorRedirectTo: '/sign-in',
  },
});
```

With another database, only the store changes:

```ts
sqliteStore(new DatabaseSync('app.db'));              // node:sqlite, or better-sqlite3
postgresStore(new Pool({ connectionString }));        // pg, Neon, PGlite
postgresStore(postgres(url));                         // postgres.js, or Bun.sql
d1Store(ctx.platform.env.DB);                         // Cloudflare D1, see below
memoryStore();                                        // tests
```

### 3. Attach auth to your server (`server.ts`)

```ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { auth } from '#server/auth';
import { App } from './src/App.auwla';

const app = serve({ define });

app.auth(auth); // mounts /api/auth and /api/auth/* (OAuth start/callback or provider routes)
app.ssr(App);

export default app;
```

### 4. Create auth server functions (`server/functions/auth.ts`)

Write the ones your pages use:

```ts
import { define } from '#server/define';
import { auth } from '#server/auth';

export const currentUser = define.function({
  async get(ctx) {
    return (await auth.session(ctx))?.user ?? null;
  },
});

export const signIn = define.function({
  async post(ctx, email: string, password: string) {
    return auth.signIn(ctx, { email, password });
  },
});

export const signUp = define.function({
  async post(ctx, name: string, email: string, password: string) {
    return auth.signUp(ctx, { name, email, password });
  },
});

export const signOut = define.function({
  async post(ctx) {
    return auth.signOut(ctx);
  },
});

export const resendVerification = define.function({
  async post(ctx, email?: string) {
    return auth.sendVerification(ctx, email);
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

### 5. Protect folders, routes, or server functions

`auth.require()` lets signed-in people in. Name the ones you use next to `auth`:

```ts
// server/auth.ts
export const member = auth.require();
export const admin = auth.require((session) => session.user.role === 'admin', {
  forbidden: 'Admin access required.', // 403; anyone signed out gets a 401
});
```

Make functions with them. `state.session` is the session, typed and never null:

```ts
// server/functions/orders.ts
import { admin, member } from '#server/auth';

export const myOrders = member.function({
  async get({ state, services }) {
    return services.orders.of(state.session.user.id);
  },
  live: ({ state }) => ['orders', state.session.user.id],
});

export const removeOrder = admin.function({
  async delete({ services }, id: string) {
    await services.orders.remove(id);
  },
});
```

Or put one in front of a route or a whole folder:

```ts
app.get('/api/me', member, ({ state }) => Response.json(state.session.user));

// server/functions/admin/_middleware.ts
export const middleware = [admin];
```

A live read asks again before each later value, so signing out ends the reads that were open.

`role` is a column of your own, see [your own user columns](#your-own-user-columns). `allow` can also be `async` and receives `(session, ctx)` (e.g. to check database membership or a tenant parameter):

```ts
export const middleware = [
  auth.require(async (session, ctx) => {
    return ctx.services.orgs.isMember(ctx.params.orgId, session.user.id);
  }),
];
```

Where being signed out is fine, ask with `auth.session(ctx)`, which gives the session or `null`. It is looked up once per request.

### 6. Build the UI in plain Auwla

**Sign in (`src/SignIn.auwla`):**

```auwla
import { reloadData } from '@auwla/data';
import { navigate } from '@auwla/router';
import { signIn } from '#server-functions/auth';

export function SignIn() {
  let email = '';
  let password = '';

  const form = $forms(async () => {
    const user = await signIn(email, password);
    reloadData();
    navigate('/dashboard');
    return user;
  });

  return (
    <form onSubmit=(form.submit)>
      <input
        type="email"
        required
        value={email}
        onInput=(e => email = e.currentTarget.value)
      />
      <input
        type="password"
        required
        value={password}
        onInput=(e => password = e.currentTarget.value)
      />
      <button type="submit" disabled=(form.pending)>"Sign in"</button>

      for (const err of form.errors) {
        <p class="error" role="alert">err.message</p>
      }

      <a href="/api/auth/oauth/github?redirectTo=/dashboard">"Continue with GitHub"</a>
      <a href="/api/auth/oauth/google?redirectTo=/dashboard">"Continue with Google"</a>
    </form>
  );
}
```

**Verify email / magic link / reset password pages:**

- `verifyPath` (default `'/verify-email'`) receives `?token=...` — read `route.query.token` and call `verifyEmail(token)` (returns the verified user and sets the session cookie), then `reloadData()` + `navigate('/dashboard')`. With `requirePasswordToVerify`, a link opened in another browser fails with `data.code === 'password_required'`: show a password field and call `verifyEmail(token, password)`. The link still works.
- `magicLinkPath` (default `'/magic-link'`) receives `?token=...` — read `route.query.token` and call `verifyMagicLink(token)`, then `reloadData()` + `navigate('/dashboard')`.
- `resetPath` (default `'/reset-password'`) receives `?token=...` — collect the new password in a `$forms` handler and call `resetPassword(token, newPassword)`, then `navigate('/sign-in')`.

---

## Cloudflare Workers (`platform.env` + D1) — full end-to-end setup

On Cloudflare Workers, D1 databases and secrets live on each request's `ctx.platform.env` rather than module-level `process.env`. Use `d1Store(env.DB)` (transactional SQLite — **not** Cloudflare KV, which is eventually consistent and cannot guarantee atomic single-use tokens or full session revocation) and pass `{ resolve: (ctx) => ({ ... }) }` to `createAuth`.

### 1. Declare the D1 binding (`cloudflare.config.ts`) and create tables

```ts
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'my-app',
    entrypoint: './server.ts',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      DB: { type: 'd1', id: 'your-d1-database-id' },
    },
  },
});
```

Write the tables to a migration, and apply it with Cloudflare's own tool (or call `await d1Store(env.DB).migrate()` once during setup):

```bash
mkdir -p migrations
bun -e "import { authSchema } from '@auwla/auth'; console.log(authSchema('sqlite'))" > migrations/0001_auth.sql
```

Set secrets via Cloudflare (`AUTH_SECRET`, `GITHUB_ID`, `GITHUB_SECRET`, `RESEND_API_KEY`, etc.) or `.dev.vars` locally.

### 2. Type `Platform` in `server/define.ts`

Include `.cloudflare/types/**/*.d.ts` in `tsconfig.json` (generated automatically by `@auwla/vite/cloudflare`), then type `Platform`:

```ts
import { createDefine } from '@auwla/server';

export interface RequestState {}

export interface Platform {
  readonly env: Env & {
    readonly AUTH_SECRET: string;
    readonly GITHUB_ID?: string;
    readonly GITHUB_SECRET?: string;
  };
  readonly executionCtx: ExecutionContext;
}

export const define = createDefine<RequestState, Platform>();
```

### 3. Configure `server/auth.ts` with `resolve` + `d1Store`

```ts
import { createAuth, d1Store } from '@auwla/auth';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

export const auth = createAuth(define, {
  resolve: (ctx) => {
    const { env } = ctx.platform!;
    return {
      store: d1Store(env.DB),
      secret: env.AUTH_SECRET,
      baseUrl: 'https://example.com',
      requireEmailVerification: true,
      requirePasswordToVerify: true,
      email: {
        // Runs inside @auwla/server's after() -> executionCtx.waitUntil(...)
        sendVerification: ({ user, url }) => sendEmail(env, user.email, 'Verify email', url),
        sendPasswordReset: ({ user, url }) => sendEmail(env, user.email, 'Reset password', url),
        sendMagicLink: ({ email, url }) => sendEmail(env, email, 'Magic sign-in link', url),
      },
      oauth: env.GITHUB_ID && env.GITHUB_SECRET
        ? {
            github: {
              clientId: env.GITHUB_ID,
              clientSecret: env.GITHUB_SECRET,
            },
            redirectTo: '/dashboard',
          }
        : undefined,
    };
  },
});
```

Everything else is as in the quick start.

---

## Swapping to Better Auth (`@auwla/auth/better-auth`)

When you need Passkeys/WebAuthn, TOTP 2FA, Organizations, SAML/SSO, or 30+ OAuth providers, swap only `server/auth.ts`. Everything else (`server.ts`, `auth.require()`, `auth.session()`, `server/functions/auth.ts`, and your `.auwla` UI) stays identical.

### Static instance (Bun / Node / Vercel)

```ts
// server/auth.ts
import { betterAuth } from 'better-auth';
import { createAuth } from '@auwla/auth';
import { betterAuthProvider, trustedOrigins } from '@auwla/auth/better-auth';
import { define } from '#server/define';
import { db } from '#server/db';

const instance = betterAuth({
  database: db,
  trustedOrigins: trustedOrigins(process.env.APP_URL, process.env.TRUSTED_ORIGINS),
  emailAndPassword: { enabled: true },
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_ID ?? '',
      clientSecret: process.env.GITHUB_SECRET ?? '',
    },
  },
});

export const auth = createAuth(define, {
  provider: betterAuthProvider(instance),
});
```

### Per-request factory (Cloudflare Workers D1)

```ts
// server/auth.ts
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import { createAuth } from '@auwla/auth';
import { betterAuthProvider, trustedOrigins } from '@auwla/auth/better-auth';
import { define } from '#server/define';
import * as schema from '#server/db/schema';

export const auth = createAuth(define, {
  provider: betterAuthProvider((ctx) =>
    betterAuth({
      database: drizzleAdapter(drizzle(ctx.platform!.env.DB, { schema }), {
        provider: 'sqlite',
      }),
      secret: ctx.platform!.env.AUTH_SECRET,
      trustedOrigins: trustedOrigins(ctx.url.origin, ctx.platform!.env.TRUSTED_ORIGINS),
      emailAndPassword: { enabled: true },
    }),
  ),
});
```

### Custom user types & plugin endpoints

Type your custom user fields once on `betterAuthProvider<AppUser>(...)`:

```ts
interface AppUser extends AuthUser {
  readonly role: 'admin' | 'member';
}

export const auth = createAuth(define, {
  provider: betterAuthProvider<AppUser>((ctx) => /* ... */),
});

// session.user.role is now strongly typed inside auth.require(...) and auth.session(ctx)
```

Call any Better Auth plugin endpoint (e.g. Organizations, 2FA, Passkeys) via `auth.forward(ctx, path, body)`:

```ts
export const createOrganization = define.function({
  middleware: [auth.require()],
  async post(ctx, name: string, slug: string) {
    // Forwards to POST /api/auth/organization/create, copies Set-Cookie headers,
    // strips any raw session token from the JSON body, and normalizes errors.
    return auth.forward(ctx, 'organization/create', { name, slug });
  },
});
```

What `betterAuthProvider` handles automatically:
- Delegates all `/api/auth/*` HTTP routes (OAuth callbacks, passkeys, OpenID, etc.) via `app.auth(auth)`.
- Copies all `Set-Cookie` headers (`headers.getSetCookie()`) on both success and error responses.
- Strips raw `token` fields from returned JSON payloads and session metadata.
- Preserves `Retry-After` headers on `429` rate-limit responses.
- Maps `403` `EMAIL_NOT_VERIFIED`, `403` `INVALID_ORIGIN`, and `5xx` errors into clean `{ message }` responses for `$forms`.
- Accepts optional `{ basePath?, endpoints? }` if your Better Auth version or plugins customize endpoint paths.

---

## Storage

- `sqliteStore(db, options?)`: `bun:sqlite`, `node:sqlite` or `better-sqlite3`.
- `postgresStore(client, options?)`: a `pg` pool or client, Neon, PGlite, postgres.js or `Bun.sql`.
- `d1Store(db, options?)`: Cloudflare D1.
- `memoryStore()`: tests. Everyone is signed out when the process restarts.

The first three have `migrate()`, which makes the tables, columns and indexes that are missing, and is safe to run on every start. To run migrations yourself, `authSchema('sqlite' | 'postgres' | 'mysql', options?)` gives the same SQL. `options.prefix` names the tables (default `'auwla_auth_'`).

### Your own user columns

```ts
import { sqliteStore, type AuthUser } from '@auwla/auth';

interface Member extends AuthUser {
  readonly role: 'admin' | 'member';
}

const store = sqliteStore<Member>(db, {
  userColumns: { role: "TEXT NOT NULL DEFAULT 'member'" },
});
```

`session.user.role` is then there, and typed, everywhere. A new account gets the column's default; change it with your own SQL. `session.user` is often sent to the browser, so keep secrets in a table of your own.

> **Why not Cloudflare KV?** KV is eventually consistent and lacks atomic delete-and-return or multi-key transactions. Under concurrency, two requests can consume the same one-time token and concurrent logins can drop sessions from a manual index. Always back auth with a transactional database (Cloudflare D1, Durable Object SQLite, Postgres, MySQL, or SQLite).

### Another database

With Drizzle or Prisma on SQLite or Postgres, give the stores above the client underneath. For MySQL or anything else, implement `AuthStore` over these 4 tables (`authSchema('mysql')` makes them):

| Table | Columns | Required keys & constraints |
| --- | --- | --- |
| `users` | `id`, `email`, `name` (nullable), `email_verified` (bool/int), `image` (nullable), `created_at`, `password_hash` (nullable), `session_version` (int, default `0`) | `PRIMARY KEY (id)`, **`UNIQUE (email)`** (stored lowercase); increment `session_version` on password change or account-wide revocation |
| `sessions` | `id` (SHA-256 hash of cookie token), `user_id`, `expires_at` (Unix ms), `session_version` (int, default `0`) | `PRIMARY KEY (id)`, **`INDEX (user_id)`**; conditional insert checks `users.session_version` matches when supplied |
| `tokens` | `purpose` (`'verify' \| 'reset' \| 'magic-link' \| 'attempt'`), `token_hash` (SHA-256 hex), `email`, `user_id` (nullable), `expires_at` (Unix ms) | **`PRIMARY KEY (purpose, token_hash)`**, `INDEX (purpose, email)`; `consumeToken` must atomically delete-and-return (`DELETE ... RETURNING` in SQLite/Postgres, or a `FOR UPDATE` transaction in MySQL) |
| `oauth_accounts` | `provider`, `provider_user_id`, `user_id`, `email` (nullable) | **`PRIMARY KEY (provider, provider_user_id)`** |

Implement the `AuthStore<TUser>` interface against your database/ORM:

```ts
import type { AuthStore, AuthUser } from '@auwla/auth';

export interface AppUser extends AuthUser {
  readonly role: 'admin' | 'member';
}

/** Your SQL client, or a small wrapper around it that reports how many rows a statement changed. */
interface SqlClient {
  query(sql: string, params: readonly unknown[]): Promise<{ readonly rowCount: number }>;
}

export function customSqlAuthStore(db: SqlClient): AuthStore<AppUser> {
  return {
    async getUserById(id) {
      /* SELECT ..., session_version FROM users WHERE id = $1 -> { user, passwordHash, sessionVersion } | null */
    },
    async getUserByEmail(email) {
      /* lookup lowercase email -> { user, passwordHash, sessionVersion } | null */
    },
    async createUser(input) {
      /* INSERT INTO users (..., session_version) VALUES (..., 0) RETURNING ... */
    },
    async updateUser(id, patch) {
      /*
       * - When `patch.passwordHash !== undefined`, atomically increment `session_version = session_version + 1`.
       * - When `patch.onlyIfUnverified` is true, add `AND email_verified = FALSE` (or `0`) to the WHERE clause
       *   and return `null` if 0 rows matched.
       */
    },

    // Security-critical: do not insert unconditionally. When `sessionVersion` is given, the
    // insert and the version check are one statement, so a sign-up or sign-in paused while the
    // account's credentials were reset or claimed gets no session. Return `true` only when a row
    // was inserted; `false` (or anything but `true`) issues no cookie.
    async createSession(session) {
      const result = session.sessionVersion === undefined
        ? await db.query(
          `INSERT INTO sessions (id, user_id, expires_at, session_version)
           SELECT $1, id, CAST($3 AS BIGINT), session_version FROM users WHERE id = $2`,
          [session.id, session.userId, session.expiresAt],
        )
        : await db.query(
          `INSERT INTO sessions (id, user_id, expires_at, session_version)
           SELECT $1, id, CAST($3 AS BIGINT), session_version FROM users WHERE id = $2 AND session_version = $4`,
          [session.id, session.userId, session.expiresAt, session.sessionVersion],
        );
      return result.rowCount > 0;
    },
    async getSession(id) {
      /* SELECT id, user_id, expires_at, session_version FROM sessions WHERE id = $1 (return null if expired) */
    },
    async deleteSession(id) {
      /* DELETE FROM sessions WHERE id = $1 */
    },
    async deleteUserSessions(userId, options) {
      /*
       * - If `options?.beforeVersion !== undefined`:
       *     DELETE FROM sessions WHERE user_id = $1 AND session_version < $2
       *     (do NOT increment users.session_version again)
       * - Otherwise (e.g. password reset):
       *     UPDATE users SET session_version = session_version + 1 WHERE id = $1
       *     DELETE FROM sessions WHERE user_id = $1
       */
    },

    async createToken(token) {
      /* INSERT INTO tokens (purpose, token_hash, email, user_id, expires_at) VALUES (...) */
    },
    async consumeToken(purpose, tokenHash) {
      /* DELETE FROM tokens WHERE purpose = $1 AND token_hash = $2 RETURNING ... (return null if missing or expired) */
    },
    // These three are optional. Without `deleteTokens`, a password reset leaves older reset and sign-in
    // links working until they expire. Without it or `countTokens`, each process counts `limits` for itself.
    async deleteTokens(purpose, email) {
      /* DELETE FROM tokens WHERE purpose = $1 AND email = $2 */
    },
    async countTokens(purpose, email) {
      /* SELECT COUNT(*), MIN(expires_at) FROM tokens WHERE purpose = $1 AND email = $2 AND expires_at > now
         -> { count, nextExpiresAt } (0 and 0 for none) */
    },
    async deleteExpired() {
      /* DELETE FROM tokens and FROM sessions WHERE expires_at <= now */
    },

    async getOAuthAccount(provider, providerUserId) {
      /* SELECT ... FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2 */
    },
    async linkOAuthAccount(account) {
      /* INSERT ... ON CONFLICT (provider, provider_user_id) DO UPDATE SET ... */
    },
  };
}
```

Passing a typed `AuthStore<AppUser>` to `createAuth(define, { store: customSqlAuthStore(db), secret })` automatically infers `session.user` as `AppUser` in `auth.session(ctx)` and `auth.require((session) => ...)`.

---

## Configuration & API reference

### `BuiltInAuthConfig` options

| Option | Default | Description |
| --- | --- | --- |
| `store` | *(required)* | Where accounts and sessions are kept: see [Storage](#storage). |
| `secret` | *(required)* | Secret used to HMAC-sign the OAuth state and device cookies (use at least 32 random bytes in production). |
| `baseUrl` | `undefined` | Your site's address, like `'https://example.com'`: the origin of emailed links and of the OAuth callback, and trusted for mutations. Without it, sending an email in production answers `503`, except on `localhost`. |
| `basePath` | `'/api/auth'` | Base route prefix mounted by `app.auth(auth)`. |
| `cookieName` | `'auwla_session'` | Session cookie name (the OAuth state cookie is `${cookieName}_oauth`, the device cookie `${cookieName}_device`). |
| `cookieDomain` | `undefined` | Optional cookie `Domain` attribute (for subdomain sharing). |
| `sessionMaxAge` | `2592000` (30 days) | Session lifetime in seconds. |
| `minPasswordLength` | `8` | Minimum password length for `signUp` and `resetPassword`. |
| `maxPasswordLength` | `128` | Maximum password length for `signUp` and `resetPassword`. |
| `requireEmailVerification` | `false` | When `true`, `signUp` does not create a session cookie and `signIn` returns `403` until `verifyEmail` completes. |
| `requirePasswordToVerify` | `false` | When `true`, `verifyEmail` needs the sign-up password, unless the link is opened in the browser that signed up. Keeps out someone who signed up with another person's email. |
| `limits` | `{ signIn: { max: 10, window: 900 }, email: { max: 5, window: 3600 } }` | Wrong passwords for one account, and emails of one kind to one address, in `window` seconds. Over it, the answer is `429` with `Retry-After`. `false` turns one, or all, off. |
| `verificationTokenTtl` | `3600` (1 hour) | Email verification token TTL in seconds. |
| `resetTokenTtl` | `3600` (1 hour) | Password reset token TTL in seconds. |
| `magicLinkTokenTtl` | `900` (15 minutes) | Magic link token TTL in seconds. |
| `trustedOrigins` | `undefined` | Additional trusted browser origins for cross-origin mutation checks. |
| `email` | `undefined` | `{ sendVerification, sendPasswordReset, sendMagicLink, verifyPath, resetPath, magicLinkPath }`. |
| `oauth` | `undefined` | `{ github, google, redirectTo, errorRedirectTo, fetch }`. |
| `onBackgroundError` | `console.error` | Hook called if a background `after()` email callback throws. |

### `AuwlaAuth` methods

| Method | Status codes | Behavior |
| --- | --- | --- |
| `auth.session(ctx)` | — | Returns `Promise<TSession \| null>`, cached per `ctx.request` in a `WeakMap`. |
| `auth.require(allow?, options?)` | `401`, `403` | Returns a `define.guard(...)`: middleware, with `.function({...})` whose `state.session` is typed. Calls `allow(session, ctx)` if provided. |
| `auth.signUp(ctx, { name?, email, password })` | `201`, `400`, `403`, `409` | Validates email/password, hashes password, creates user, triggers `sendVerification` via `after()` if configured, sets session cookie unless `requireEmailVerification: true`. |
| `auth.signIn(ctx, { email, password })` | `200`, `400`, `401`, `403`, `429` | Verifies credentials without leaking email existence (`401`), enforces `requireEmailVerification` (`403`), sets session cookie. |
| `auth.signOut(ctx)` | `200`, `403` | Deletes session from store and expires session cookie (`Max-Age=0`). |
| `auth.sendVerification(ctx, email?)` | `200`, `400`, `401`, `403`, `429`, `503` | Sends verification link via `after()` for the signed-in user or provided email (non-enumerating). |
| `auth.verifyEmail(ctx, token, password?)` | `200`, `400`, `401`, `403`, `429` | Consumes single-use token, sets `emailVerified: true`, signs user in with a session cookie. |
| `auth.requestPasswordReset(ctx, email)` | `200`, `400`, `403`, `429`, `503` | Sends reset link via `after()` if user exists; answers the same whether or not it does, to avoid email enumeration. |
| `auth.resetPassword(ctx, { token, password })` | `200`, `400`, `403` | Consumes single-use token, updates password hash, sets `emailVerified: true`, revokes **all** active sessions and older reset and magic links for the user, clears cookie. |
| `auth.sendMagicLink(ctx, email)` | `200`, `400`, `403`, `429`, `503` | Generates single-use magic link token and calls `email.sendMagicLink` via `after()`. |
| `auth.verifyMagicLink(ctx, token)` | `200`, `400`, `403` | Consumes single-use token, finds or creates passwordless verified user, sets session cookie. |
| `auth.forward(ctx, path, body?)` | provider status | Forwards JSON `POST` to a pluggable provider path (`501` in built-in mode). |
| `auth.handle(ctx)` | — | Handles HTTP routes under `basePath` (used automatically by `app.auth(auth)`). |
| `auth.mount(app)` | — | Convenience alias for `app.auth(auth)`. |

### Built-in & custom OAuth routes (mounted by `app.auth(auth)`)

- `GET /api/auth/oauth/github` (optional `?redirectTo=/path`)
- `GET /api/auth/oauth/github/callback`
- `GET /api/auth/oauth/google` (optional `?redirectTo=/path`)
- `GET /api/auth/oauth/google/callback`
- `GET /api/auth/oauth/<custom-id>` and `/callback` — add any OAuth 2.0 + PKCE provider via `oauth.custom` implementing `OAuthProviderDefinition` (`id`, `defaultScopes`, `authorizeEndpoint`, `tokenEndpoint`, `fetchProfile`).

On OAuth failure, users are redirected to `errorRedirectTo` (default `'/sign-in'`) with `?authError=<code>`:
- `oauth_denied` — user cancelled at provider
- `invalid_oauth_state` — missing, expired, mismatched, or tampered state cookie
- `oauth_token_exchange_failed` — provider token exchange failed
- `oauth_profile_failed` — provider profile fetch failed
- `oauth_email_unverified` — provider did not return a verified email for a new/unlinked account

### Exported utilities

From `@auwla/auth`:
- `hashPassword`, `verifyPassword`, `randomToken`, `sha256Hex`, `sha256Base64Url`, `signValue`, `verifySignedValue`, `constantTimeEqual`
- `trustedOrigins`, `isTrustedOrigin`, `copyCookies`, `authError`, `safeRedirectPath`

From `@auwla/auth/better-auth`:
- `betterAuthProvider`, `trustedOrigins`

---

## Security model

1. **Password hashing:** Web Crypto `PBKDF2-SHA256`, 100,000 iterations, random 16-byte salt per password, verified with constant-time comparison (`constantTimeEqual`). `passwordHash` is stored outside `user` and defensively stripped before returning JSON.
2. **Hashed session IDs:** Cookies hold a 32-byte URL-safe random token; only its `SHA-256` hash is stored as the session ID in `AuthStore`. A leaked KV/DB dump cannot be used to forge session cookies.
3. **Single-use hashed tokens:** Verification, password-reset, and magic-link tokens are 32-byte random values; only their `SHA-256` hashes are stored with TTLs and consumed atomically on first use (`DELETE ... RETURNING` in `d1Store`).
4. **Pre-hijacking protection:** Proving mailbox ownership through a passwordless flow (`verifyMagicLink` or OAuth) on an *unverified* pre-existing account clears its unverified `passwordHash` and revokes any pre-existing sessions, so an attacker who pre-registered a victim's email cannot later log in with their planted password.
   A verification link has the same problem: whoever opens one they never asked for confirms an account whose password another person chose. Set `requirePasswordToVerify: true`, as the quick start does, and it also takes that password, which only the person who signed up knows. Without it, `verifyEmail` keeps the password; a password reset takes the account back.
5. **Revocation on password reset:** `resetPassword` calls `store.deleteUserSessions(userId)` to immediately invalidate all existing sessions, and `store.deleteTokens` for the reset and magic links sent before.
6. **OAuth PKCE & verified-email linking:** Uses Authorization Code + PKCE (`S256`) with an `HttpOnly` HMAC-signed state cookie cleared on callback. Never auto-links an unverified provider email onto an existing account. Rejects `redirectTo` targets a browser would read as another site (`//evil.com`, full URLs, backslashes, tabs and other control characters) to prevent open redirects.
7. **Cookies:** Always `HttpOnly`, `SameSite=Lax`, `Path=/`, with `Secure` enabled on HTTPS requests and omitted automatically on local `http://` dev.
8. **CSRF / origin enforcement:** Mutations reject untrusted cross-origin `Origin` headers with `403`, while pairing `localhost` and `127.0.0.1` automatically in local dev and honoring `baseUrl` and `trustedOrigins`.
9. **Links in emails:** They go to `baseUrl`, never to the address a request names. Whoever sends a request chooses its `Host`, so a link built from it could hand the token to another site.
10. **Who has an account:** `signIn` does the same password work for an unknown email as for a known one, and reset and verification requests store their token after answering, so neither the answer nor its timing tells. `signUp` does tell: it answers `409` for an email that is taken.
11. **Guessing and email floods:** Ten wrong passwords for an account in 15 minutes, or five emails of a kind to an address in an hour, and the answer is `429` (`limits`). The count is in the store, so every instance shares it. A browser that signed in to an account before has a cookie that says so and is counted apart: someone using up an account's attempts doesn't lock its owner out. These limits are per account and address. One visitor trying one password on many accounts, or signing up many times, is for a limit by IP address at your proxy or CDN.
