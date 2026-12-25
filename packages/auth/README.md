# `@auwla/auth`

Unified authentication for `@auwla/server` applications.

- **Built-in Web Crypto mode (zero external auth dependencies):** email/password (`PBKDF2-SHA256`), email verification, password reset, magic links, GitHub & Google OAuth 2.0 + PKCE, and `HttpOnly` session cookies. Runs identically on **Bun**, **Node 24+**, **Vercel**, and **Cloudflare Workers**.
- **Pluggable Better Auth adapter (`@auwla/auth/better-auth`):** swap to `better-auth` in one file when you need Passkeys/WebAuthn, TOTP 2FA, Organizations, SAML/SSO, or 30+ OAuth providers — without changing your routes, middleware, server functions, or Auwla components.

---

## Design principles

- **No magic state types:** You define your own `RequestState` in `server/define.ts`. `@auwla/auth` never requires a special `AuthState` import and never forces a hardcoded `context.state.user` field.
- **Per-request session caching:** `auth.session(ctx)` caches its resolved `Promise<Session | null>` per `ctx.request` in a `WeakMap`. Calling `auth.session(ctx)` across middleware and multiple handlers only hits your store once per request (and automatically invalidates the cache if `signIn`, `signUp`, `signOut`, `verifyEmail`, `verifyMagicLink`, or `resetPassword` mutates the session in that same request).
- **Standard Auwla primitives everywhere:**
  - `auth.require(...)` returns a standard `define.middleware(...)`.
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
import { createAuth, memoryStore } from '@auwla/auth';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

export const auth = createAuth(define, {
  // Use memoryStore() for local dev/tests, d1Store(env.DB) on Cloudflare D1,
  // or implement AuthStore for Drizzle / Postgres / SQLite.
  store: memoryStore(),
  secret: process.env.AUTH_SECRET!, // at least 32 random bytes, and never one written in the code
  baseUrl: process.env.APP_URL, // 'https://example.com': where emailed links go, required in production
  requireEmailVerification: false, // set true to block signIn until verified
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
  async post(ctx, token: string) {
    return auth.verifyEmail(ctx, token);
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

```ts
// server/functions/dashboard/_middleware.ts — require any signed-in user (401 if not)
import { auth } from '#server/auth';

export const middleware = [auth.require()];
```

```ts
// server/functions/admin/_middleware.ts — require a custom predicate (401 or 403)
import { auth } from '#server/auth';

export const middleware = [
  auth.require((session) => session.user.role === 'admin', {
    unauthenticated: 'Sign in to access admin tools.',
    forbidden: 'Admin access required.',
  }),
];
```

`allow` can also be `async` and receives `(session, ctx)` (e.g. to check database membership or a tenant parameter):

```ts
export const middleware = [
  auth.require(async (session, ctx) => {
    return ctx.services.orgs.isMember(ctx.params.orgId, session.user.id);
  }),
];
```

When a handler needs the session, make a guard with `define.guard`. What it returns is on `state`, typed, for every function made with it:

```ts
// server/member.ts
import { error } from '@auwla/server';
import { define } from '#server/define';
import { auth } from '#server/auth';

export const member = define.guard(async (ctx) => {
  const session = await auth.session(ctx);
  return session ? { session } : error({ message: 'Sign in to continue.' }, { status: 401 });
});
```

```ts
export const myOrders = member.function({
  async get({ state, services }) {
    return services.orders.of(state.session.user.id); // never null here
  },
  live: ({ state }) => ['orders', state.session.user.id],
});
```

The guard and `auth.require()` are both asked again before each later value of a live read, so signing out ends the reads that were open.

If you want to mirror the current user onto your own `RequestState` field (for example `ctx.state.member`), add a 4-line middleware using `define.middleware`:

```ts
export const loadMember = define.middleware(async (ctx, next) => {
  ctx.state.member = (await auth.session(ctx))?.user ?? null;
  return next();
});
```

Because `auth.session(ctx)` is cached per request, calling it again inside downstream handlers costs zero extra store lookups.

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

- `verifyPath` (default `'/verify-email'`) receives `?token=...` — read `route.query.token` and call `verifyEmail(token)` (returns the verified user and sets the session cookie), then `reloadData()` + `navigate('/dashboard')`.
- `magicLinkPath` (default `'/magic-link'`) receives `?token=...` — read `route.query.token` and call `verifyMagicLink(token)`, then `reloadData()` + `navigate('/dashboard')`.
- `resetPath` (default `'/reset-password'`) receives `?token=...` — collect the new password in a `$forms` handler and call `resetPassword(token, newPassword)`, then `navigate('/sign-in')`.

---

## Cloudflare Workers (`platform.env` + D1) — full end-to-end setup

On Cloudflare Workers, D1 databases and secrets live on each request's `ctx.platform.env` rather than module-level `process.env`. Use `d1Store(env.DB)` (transactional SQLite — **not** Cloudflare KV, which is eventually consistent and cannot guarantee atomic single-use tokens or full session revocation) and pass `{ resolve: (ctx) => ({ ... }) }` to `createAuth`.

**The rest of your app (`server.ts`, `server/functions/*`, middleware, and `.auwla` components) stays 100% identical to Bun/Node/Vercel.**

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

Generate or apply the SQL schema from `d1AuthSchema()` (e.g. in `migrations/0001_auth.sql`, or call `await d1Store(env.DB).migrate()` once during setup):

```sql
CREATE TABLE IF NOT EXISTS auwla_auth_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at TEXT NOT NULL,
  password_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS auwla_auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_auwla_auth_sessions_user_id ON auwla_auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS auwla_auth_tokens (
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (purpose, token_hash)
);

CREATE TABLE IF NOT EXISTS auwla_auth_oauth_accounts (
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT,
  PRIMARY KEY (provider, provider_user_id)
);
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
  basePath: '/api/auth', // optional; default is '/api/auth'
  resolve: (ctx) => {
    const { env } = ctx.platform!;
    return {
      store: d1Store(env.DB),
      secret: env.AUTH_SECRET,
      requireEmailVerification: true,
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

### 4. Use `auth` across the rest of your Worker app (unchanged!)

`server.ts`:

```ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { auth } from '#server/auth';
import { App } from './src/App.auwla';

const app = serve({ define });
app.auth(auth);
app.ssr(App);

export default app;
```

`server/functions/auth.ts`:

```ts
import { define } from '#server/define';
import { auth } from '#server/auth';

export const currentUser = define.function({
  async get(ctx) {
    // Automatically invokes resolve(ctx) -> reads D1 via ctx.platform.env.DB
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
```

`server/functions/dashboard/_middleware.ts`:

```ts
import { auth } from '#server/auth';

export const middleware = [auth.require()];
```

And your `.auwla` components import `{ signIn, signUp, signOut, currentUser }` from `#server-functions/auth` and link to `/api/auth/oauth/github` exactly as shown in the Quick Start above.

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

## Custom storage (`AuthStore`) & SQL schemas

Built-in mode ships with two stores and a multi-dialect SQL schema generator:

- `memoryStore<TUser>()` — in-memory store for local dev, prototyping, and tests.
- `d1Store<TUser>(db, { prefix?: 'auwla_auth_' })` — transactional Cloudflare D1 / SQLite store with atomic `DELETE ... RETURNING` token consumption, indexed `DELETE FROM sessions WHERE user_id = ?`, `UNIQUE` email constraint, and `store.migrate()`.
- `authSchema('sqlite' | 'postgres' | 'mysql', { prefix? })` & `authSchemaStatements(...)` — generates the exact DDL migration script for SQLite/D1/Turso, PostgreSQL, or MySQL (`d1AuthSchema()` is an alias for `authSchema('sqlite')`).

> **Why not Cloudflare KV?** KV is eventually consistent and lacks atomic delete-and-return or multi-key transactions. Under concurrency, two requests can consume the same one-time token and concurrent logins can drop sessions from a manual index. Always back auth with a transactional database (Cloudflare D1, Durable Object SQLite, Postgres, MySQL, or SQLite).

### Required table structure (for Drizzle, Prisma, Postgres, MySQL, or custom SQL stores)

Generate ready-to-run SQL for your database with `authSchema('postgres')`, `authSchema('mysql')`, or `authSchema('sqlite')`, or mirror these 4 tables in your ORM:

| Table | Columns | Required keys & constraints |
| --- | --- | --- |
| `users` | `id`, `email`, `name` (nullable), `email_verified` (bool/int), `image` (nullable), `created_at`, `password_hash` (nullable), `session_version` (int, default `0`) | `PRIMARY KEY (id)`, **`UNIQUE (email)`** (stored lowercase); increment `session_version` on password change or account-wide revocation |
| `sessions` | `id` (SHA-256 hash of cookie token), `user_id`, `expires_at` (Unix ms), `session_version` (int, default `0`) | `PRIMARY KEY (id)`, **`INDEX (user_id)`**; conditional insert checks `users.session_version` matches when supplied |
| `tokens` | `purpose` (`'verify' \| 'reset' \| 'magic-link'`), `token_hash` (SHA-256 hex), `email`, `user_id` (nullable), `expires_at` (Unix ms) | **`PRIMARY KEY (purpose, token_hash)`**; `consumeToken` must atomically delete-and-return (`DELETE ... RETURNING` in SQLite/Postgres, or a `FOR UPDATE` transaction in MySQL) |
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
           SELECT $1, $2, $3, session_version FROM users WHERE id = $2`,
          [session.id, session.userId, session.expiresAt],
        )
        : await db.query(
          `INSERT INTO sessions (id, user_id, expires_at, session_version)
           SELECT $1, $2, $3, session_version FROM users WHERE id = $2 AND session_version = $4`,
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
    // Optional, but without it a password reset leaves older reset and sign-in links working until they expire.
    async deleteTokens(purpose, email) {
      /* DELETE FROM tokens WHERE purpose = $1 AND email = $2 */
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

Passing a typed `AuthStore<AppUser>` to `createAuth(define, { store: drizzleAuthStore(db), secret })` automatically infers `session.user` as `AppUser` in `auth.session(ctx)` and `auth.require((session) => ...)`.

---

## Configuration & API reference

### `BuiltInAuthConfig` options

| Option | Default | Description |
| --- | --- | --- |
| `store` | *(required)* | Transactional `AuthStore<TUser>` (`memoryStore()`, `d1Store(db)`, or custom SQL/Drizzle store). |
| `secret` | *(required)* | Secret used to HMAC-sign OAuth state cookies (use at least 32 random bytes in production). |
| `baseUrl` | `undefined` | Your site's address, like `'https://example.com'`: the origin of emailed links and of the OAuth callback, and trusted for mutations. Without it, sending an email in production answers `503`, except on `localhost`. |
| `basePath` | `'/api/auth'` | Base route prefix mounted by `app.auth(auth)`. |
| `cookieName` | `'auwla_session'` | Session cookie name (OAuth state cookie uses `${cookieName}_oauth`). |
| `cookieDomain` | `undefined` | Optional cookie `Domain` attribute (for subdomain sharing). |
| `sessionMaxAge` | `2592000` (30 days) | Session lifetime in seconds. |
| `minPasswordLength` | `8` | Minimum password length for `signUp` and `resetPassword`. |
| `maxPasswordLength` | `128` | Maximum password length for `signUp` and `resetPassword`. |
| `requireEmailVerification` | `false` | When `true`, `signUp` does not create a session cookie and `signIn` returns `403` until `verifyEmail` completes. |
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
| `auth.require(allow?, options?)` | `401`, `403` | Returns `define.middleware(...)`. Calls `allow(session, ctx)` if provided. |
| `auth.signUp(ctx, { name?, email, password })` | `201`, `400`, `403`, `409` | Validates email/password, hashes password, creates user, triggers `sendVerification` via `after()` if configured, sets session cookie unless `requireEmailVerification: true`. |
| `auth.signIn(ctx, { email, password })` | `200`, `400`, `401`, `403` | Verifies credentials without leaking email existence (`401`), enforces `requireEmailVerification` (`403`), sets session cookie. |
| `auth.signOut(ctx)` | `200`, `403` | Deletes session from store and expires session cookie (`Max-Age=0`). |
| `auth.sendVerification(ctx, email?)` | `200`, `400`, `401`, `403`, `503` | Sends verification link via `after()` for the signed-in user or provided email (non-enumerating). |
| `auth.verifyEmail(ctx, token)` | `200`, `400`, `403` | Consumes single-use token, sets `emailVerified: true`, signs user in with a session cookie. |
| `auth.requestPasswordReset(ctx, email)` | `200`, `400`, `403`, `503` | Sends reset link via `after()` if user exists; always returns `200 { ok: true }` to avoid email enumeration. |
| `auth.resetPassword(ctx, { token, password })` | `200`, `400`, `403` | Consumes single-use token, updates password hash, sets `emailVerified: true`, revokes **all** active sessions and older reset and magic links for the user, clears cookie. |
| `auth.sendMagicLink(ctx, email)` | `200`, `400`, `403`, `503` | Generates single-use magic link token and calls `email.sendMagicLink` via `after()`. |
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
   `verifyEmail` keeps the password, since the person who signed up is usually the one who opens the link. Someone who opens a verification email they never asked for therefore confirms an account whose password another person chose; a password reset takes it back.
5. **Revocation on password reset:** `resetPassword` calls `store.deleteUserSessions(userId)` to immediately invalidate all existing sessions, and `store.deleteTokens` for the reset and magic links sent before.
6. **OAuth PKCE & verified-email linking:** Uses Authorization Code + PKCE (`S256`) with an `HttpOnly` HMAC-signed state cookie cleared on callback. Never auto-links an unverified provider email onto an existing account. Rejects `redirectTo` targets a browser would read as another site (`//evil.com`, full URLs, backslashes, tabs and other control characters) to prevent open redirects.
7. **Cookies:** Always `HttpOnly`, `SameSite=Lax`, `Path=/`, with `Secure` enabled on HTTPS requests and omitted automatically on local `http://` dev.
8. **CSRF / origin enforcement:** Mutations reject untrusted cross-origin `Origin` headers with `403`, while pairing `localhost` and `127.0.0.1` automatically in local dev and honoring `baseUrl` and `trustedOrigins`.
9. **Links in emails:** They go to `baseUrl`, never to the address a request names. Whoever sends a request chooses its `Host`, so a link built from it could hand the token to another site.
10. **Who has an account:** `signIn` does the same password work for an unknown email as for a known one, and reset and verification requests store their token after answering, so neither the answer nor its timing tells. `signUp` does tell: it answers `409` for an email that is taken.
11. **Rate limits are yours to add:** Nothing here limits password guesses or how many emails one address is sent. Limit `signIn`, `signUp`, `sendVerification`, `requestPasswordReset` and `sendMagicLink` by address and by account, in middleware or at your proxy.
