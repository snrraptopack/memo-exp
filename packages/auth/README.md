# `@auwla/auth`

Unified authentication for `@auwla/server` applications:

1. **Built-in Web Crypto mode (zero external auth dependencies):** email/password (PBKDF2-SHA256), email verification, password reset, magic links, GitHub & Google OAuth (Authorization Code + PKCE), and `HttpOnly` session cookies — running identically on Bun, Node 24+, Vercel, and Cloudflare Workers.
2. **Pluggable Better Auth adapter (`@auwla/auth/better-auth`):** swap to `better-auth` in one file when you need Passkeys/WebAuthn, TOTP 2FA, Organizations, SAML/SSO, or 30+ OAuth providers, while keeping your routes, middleware, and Auwla components unchanged.

## Quick start (built-in mode)

```ts
// server/auth.ts
import { createAuth, memoryStore } from '@auwla/auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  store: memoryStore(), // or kvStore(env.SESSIONS), or a custom AuthStore for Drizzle/D1/Postgres
  secret: process.env.AUTH_SECRET ?? 'dev-secret-change-in-production',
  oauth: {
    github: {
      clientId: process.env.GITHUB_ID ?? '',
      clientSecret: process.env.GITHUB_SECRET ?? '',
    },
  },
});
```

Attach the HTTP routes (for OAuth or a pluggable provider) on your server:

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { auth } from '#server/auth';
import { App } from './src/App.auwla';

const app = serve({ define });
app.auth(auth);
app.ssr(App);

export default app;
```

Protect folders or endpoints with `auth.require(...)` (returns a standard `define.middleware(...)`):

```ts
// server/functions/admin/_middleware.ts
import { auth } from '#server/auth';

export const middleware = [
  auth.require((session) => session.user.role === 'admin'),
];
```

Use ordinary `define.function(...)` handlers for auth actions:

```ts
// server/functions/auth.ts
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

## Cloudflare Workers (`platform.env`)

Pass `{ resolve: (ctx) => ({ ... }) }` so bindings like `ctx.platform.env.SESSIONS` and secrets are resolved per request:

```ts
import { createAuth, kvStore } from '@auwla/auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  resolve: (ctx) => ({
    store: kvStore(ctx.platform!.env.SESSIONS),
    secret: ctx.platform!.env.AUTH_SECRET,
  }),
});
```

## Switching to Better Auth

```ts
// server/auth.ts
import { betterAuth } from 'better-auth';
import { createAuth } from '@auwla/auth';
import { betterAuthProvider, trustedOrigins } from '@auwla/auth/better-auth';
import { define } from '#server/define';

export const auth = createAuth(define, {
  provider: betterAuthProvider((ctx) =>
    betterAuth({
      database: ctx.platform!.env.DB,
      trustedOrigins: trustedOrigins(ctx.url.origin),
      emailAndPassword: { enabled: true },
    }),
  ),
});
```

See [DRAFT.md](./DRAFT.md) for the full design specification.
