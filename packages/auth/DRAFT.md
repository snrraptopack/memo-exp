# `@auwla/auth` — Unified Auth Package for Auwla (Draft Spec)

Build `@auwla/auth` as a standalone package for Auwla (`@auwla/server`) that provides:
1. **Default built-in mode (zero external auth libraries):** email/password, email verification, password reset, magic links, Google/GitHub OAuth (PKCE), and session cookies — all using Web Crypto so it runs identically on Bun, Node 24+, Vercel, and Cloudflare Workers.
2. **Pluggable provider mode (`@auwla/auth/better-auth`):** wraps `better-auth` behind the same Auwla API so apps can swap to Better Auth in one file if they later need Passkeys/WebAuthn, TOTP 2FA, Organizations, SAML/SSO, or 30+ OAuth providers.

## Design Principles
- **No magic state types:** Users define their own `RequestState` in `server/define.ts`. `@auwla/auth` never requires a special `AuthState` import and never assumes a hardcoded `context.state.user` field.
- **Per-request caching:** `auth.session(ctx)` caches the resolved session per `Request` in a `WeakMap<Request, Promise<Session | null>>`, so calling it across multiple middleware/handlers only hits storage once.
- **Standard Auwla primitives everywhere:**
  - `auth.require()` returns a standard `define.guard(...)`, so `state.session` is typed behind it.
  - Endpoints stay ordinary `define.function(...)` exports in `server/functions/` imported via `#server-functions/<path>`.
  - Email delivery runs via `@auwla/server`'s `after()` so responses don't block on Resend/Postmark/SMTP.
  - Errors return `@auwla/server`'s `error({ message }, { status })` so `$forms` displays them automatically.
  - Frontend stays 100% plain Auwla (`$forms`, `reloadData()`, `navigate()`) — no custom frontend auth wrappers.
- **Cloudflare Workers first-class:** Zero native Node addons (Web Crypto only) and support lazy per-request factory configuration so Cloudflare `env.DB` / `env.KV` / secrets work without module-top-level `process.env`.

---

## Target Developer Experience (DX)

### 1. Configure auth (`server/auth.ts`)

**Default built-in mode:**
```ts
import { createAuth, d1Store } from '@auwla/auth';
import { define } from '#server/define';
import { sendEmail } from '#server/email';

export const auth = createAuth(define, {
  store: d1Store(env.DB), // also ship memoryStore() and AuthStore interface for Drizzle/Postgres/SQLite
  secret: env.AUTH_SECRET,
  requireEmailVerification: true,
  email: {
    sendVerification: ({ user, url, token }) => sendEmail(user.email, verifyEmail(url)),
    sendPasswordReset: ({ user, url, token }) => sendEmail(user.email, resetEmail(url)),
    sendMagicLink: ({ email, url, token }) => sendEmail(email, magicLinkEmail(url)),
  },
  oauth: {
    github: { clientId: env.GITHUB_ID, clientSecret: env.GITHUB_SECRET },
    google: { clientId: env.GOOGLE_ID, clientSecret: env.GOOGLE_SECRET },
  },
});
```

**Cloudflare Workers per-request bindings (`resolve` + D1):**
```ts
import { createAuth, d1Store } from '@auwla/auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  resolve: (ctx) => ({
    store: d1Store(ctx.platform!.env.DB),
    secret: ctx.platform!.env.AUTH_SECRET,
  }),
});
```
*(The rest of the app — `app.auth(auth)`, `auth.require(...)`, `server/functions/auth.ts`, and `.auwla` components — stays identical.)*

**Swapping to Better Auth (1-file change, everything else stays identical):**
```ts
import { betterAuth } from 'better-auth';
import { createAuth } from '@auwla/auth';
import { betterAuthProvider } from '@auwla/auth/better-auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  provider: betterAuthProvider(() =>
    betterAuth({
      database: db,
      emailAndPassword: { enabled: true },
      socialProviders: { github: { clientId: '...', clientSecret: '...' } },
    }),
  ),
});
```

### 2. Attach to server (`server.ts`)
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

### 3. Protect routes/folders (`server/functions/admin/_middleware.ts`)
```ts
import { auth } from '#server/auth';

export const middleware = [
  auth.require((session) => session.user.role === 'admin'),
];
```

### 4. Auth server functions (`server/functions/auth.ts`)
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
```

### 5. Frontend (`src/SignIn.auwla` — plain Auwla)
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
      <input type="email" value={email} onInput=(e => email = e.currentTarget.value) />
      <input type="password" value={password} onInput=(e => password = e.currentTarget.value) />
      <button type="submit" disabled=(form.pending)>"Sign in"</button>
      for (const err of form.errors) {
        <p class="error" role="alert">err.message</p>
      }
      <a href="/api/auth/oauth/github">"Continue with GitHub"</a>
      <a href="/api/auth/oauth/google">"Continue with Google"</a>
    </form>
  );
}
```

---

## Core API & Subpath Exports

- `@auwla/auth`
  - `createAuth(define, options)` → returns `AuwlaAuth`:
    - `session(ctx)` → `Promise<TSession | null>` (cached per `ctx.request` via `WeakMap`)
    - `require(allow?, options?)` → `define.middleware(...)` returning `401` / `403` via `error({ message }, { status })`
    - `signIn(ctx, { email, password })`
    - `signUp(ctx, { name?, email, password })`
    - `signOut(ctx)`
    - `sendVerification(ctx)` / `verifyEmail(ctx, token)`
    - `requestPasswordReset(ctx, email)` / `resetPassword(ctx, { token, password })`
    - `sendMagicLink(ctx, email)` / `verifyMagicLink(ctx, token)`
    - `forward(ctx, path, body?)`
    - `handle(ctx)` → handles `/api/auth/oauth/:provider`, `/api/auth/oauth/:provider/callback`, and provider HTTP routes
  - Built-in stores: `memoryStore()`, `d1Store(db)`, and `AuthStore` interface.
- `@auwla/auth/better-auth`
  - `betterAuthProvider(instanceOrFactory, options?)`

## Security & Quality Requirements
1. **Password hashing (default mode):** Web Crypto `PBKDF2` (SHA-256, 100,000 iterations, random 16-byte salt, constant-time verification).
2. **One-time tokens:** 32-byte URL-safe random tokens; only `SHA-256` hash stored in `AuthStore` with strict TTL and single-use consumption; email callbacks run in `@auwla/server`'s `after()`.
3. **OAuth (GitHub / Google):** Authorization Code + PKCE (`S256`) with `HttpOnly` HMAC-signed `state` + `code_verifier` cookie cleared on callback.
4. **Cookies:** `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS (omitted on local `http://` dev).
5. **CSRF / Origin checks:** Enforce same-origin (with `localhost`/`127.0.0.1` local trust + `trustedOrigins`) on mutations.
6. **Error normalization:** Never reveal whether an email exists on `signIn` (`401`) or `requestPasswordReset` (`200`), preserve `Retry-After` on `429`, return `503` if unconfigured, and always return `{ message: string }` bodies so `$forms` renders `err.message`.
