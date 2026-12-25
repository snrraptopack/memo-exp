# Auth reference

`@auwla/auth`. Start from the [Accounts guide](../accounts.md).

## `createAuth`

```ts
const auth = createAuth(define, settings);
const auth = createAuth(define, { resolve: (context) => settings });
const auth = createAuth(define, { provider });
```

`define` is your app's own, from `createDefine`. It gives `auth` the types of your
`state`, `platform` and `services`, and makes the guards of `auth.require`.

Use `resolve` when the settings come with the request, as on Cloudflare. It runs once
for each request that needs them. `provider` hands everything to [another library](#better-auth).

### Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `store` | required | Where accounts are kept: see [Stores](#stores) |
| `secret` | required | Signs cookies. Use at least 32 random bytes, and keep them out of your code |
| `baseUrl` | none | Your site's address, `'https://example.com'`. Links in emails and the Google and GitHub callbacks start with it, and pages there may sign in. Without it, asking for an email in production answers 503, except on `localhost` |
| `email` | none | [What sends each email](#email) |
| `oauth` | none | [Google, GitHub and others](#oauth) |
| `requireEmailVerification` | `false` | Signing in answers 403 until the email is confirmed, and signing up doesn't sign in. Needs `email.sendVerification` |
| `requirePasswordToVerify` | `false` | Confirming an email also takes the password, unless it is done in the browser that signed up |
| `limits` | see below | How often a password may be tried and an email asked for. `false` for no limits |
| `minPasswordLength` | `8` | For signing up and for a new password |
| `maxPasswordLength` | `128` | The same |
| `sessionMaxAge` | 30 days | How long someone stays signed in, in seconds |
| `verificationTokenTtl` | 1 hour | How long a link to confirm an email works, in seconds |
| `resetTokenTtl` | 1 hour | The same for a new password |
| `magicLinkTokenTtl` | 15 minutes | The same for a magic link |
| `trustedOrigins` | none | Other sites of yours whose pages may sign in here |
| `cookieName` | `'auwla_session'` | The session cookie. `_device` and `_oauth` are added for the other two |
| `cookieDomain` | none | Share the session with subdomains, like `'example.com'` |
| `basePath` | `'/api/auth'` | Where `app.auth(auth)` answers |
| `onBackgroundError` | logs it | Called with the error and what it was for when sending an email fails |

### `email`

| Field | Called with |
| --- | --- |
| `sendVerification` | `{ user, url, token }` |
| `sendPasswordReset` | `{ user, url, token }` |
| `sendMagicLink` | `{ email, user, url, token }`. `user` is `null` for someone new |
| `verifyPath` | The page the link opens. Default `'/verify-email'` |
| `resetPath` | Default `'/reset-password'` |
| `magicLinkPath` | Default `'/magic-link'` |

Emails are sent after the response, so a slow provider doesn't keep anyone waiting.

### `limits`

```ts
limits: {
  signIn: { max: 10, window: 15 * 60 },
  email: { max: 5, window: 60 * 60 },
}
```

These are the defaults, with `window` in seconds. `signIn` counts wrong passwords for one
account, and `email` counts emails of one kind to one address. Over the limit the answer is
429 with a `Retry-After` header. `false` turns one off.

Counts are in the store, so all your servers share them. A [store of your own](#a-store-of-your-own)
without `countAttempt` and `deleteTokens` leaves each server counting for itself.

### `oauth`

| Field | Meaning |
| --- | --- |
| `github`, `google` | `{ clientId, clientSecret, scopes?, redirectUri? }` |
| `custom` | Other services: `[{ provider, clientId, clientSecret }]` |
| `redirectTo` | Where people go after signing in. Default `'/'`. A link can say another: `?redirectTo=/settings` |
| `errorRedirectTo` | Where they go when it fails. Default `'/sign-in'` |

The addresses are `/api/auth/oauth/github` and `/api/auth/oauth/github/callback`, and the
same for the others. Link to the first with `rel="external"`.

When it fails, `?authError=` says why:

| Reason | What happened |
| --- | --- |
| `oauth_denied` | The person pressed Cancel |
| `invalid_oauth_state` | It took more than ten minutes, or was started in another browser |
| `oauth_token_exchange_failed` | The service refused the code. Check the id, the secret and the callback address |
| `oauth_profile_failed` | The service didn't say who the person is |
| `oauth_email_unverified` | The service has no confirmed email for someone new |

A `custom` provider is an object with `id`, `defaultScopes`, `authorizeEndpoint`,
`tokenEndpoint` and `fetchProfile(fetch, accessToken)`, which gives
`{ providerUserId, email, emailVerified, name, image }`. Set `emailVerified` only when the
service checked it: that email opens the account that has it.

## `auth`

| Method | Answers |
| --- | --- |
| `auth.session(context)` | The session, or `null`. Looked up once for each request. `{ request }` is enough in a page's `$routed`, with `platform` when you use `resolve` |
| [`auth.require(allow?, messages?)`](#authrequire) | A guard |
| `auth.signUp(context, { email, password, name? })` | 201 with the user. 409 if the email has an account, 400 if the email or password won't do |
| `auth.signIn(context, { email, password })` | 200 with the user. 401 if either is wrong, 403 if the email isn't confirmed, 429 over the limit |
| `auth.signOut(context)` | 200 |
| `auth.sendVerification(context, email?)` | 200, also for an email without an account. Without `email`, it is for the person signed in |
| `auth.verifyEmail(context, token, password?)` | 200 with the user, signed in. 401 with `code: 'password_required'` when it needs the password |
| `auth.requestPasswordReset(context, email)` | 200, also for an email without an account |
| `auth.resetPassword(context, { token, password })` | 200. Signs the person out everywhere, and ends older links |
| `auth.sendMagicLink(context, email)` | 200 |
| `auth.verifyMagicLink(context, token)` | 200 with the user, signed in |
| `auth.forward(context, path, body?)` | Calls [Better Auth](#better-auth) |

Every link works once: a used or old one answers 400. The three that send an email answer 429
over the limit and 503 when that email isn't set up. A page of another website gets 403 from
all of them.

A refusal is an [`error`](./server.md#responses) with a `message`, so `form.errors` can show it.

### `auth.require`

```ts
const member = auth.require();
const admin = auth.require((session, context) => session.user.role === 'admin', {
  unauthenticated: 'Sign in first.',
  forbidden: 'Only an admin can do this.',
});
```

A [guard](./server.md#defineguard) that puts the session on `state.session`. Someone
signed out gets a 401. If `allow` returns `false`, or a promise of it, they get a 403.

### The session

```ts
session.id; session.userId; session.expiresAt;
session.user; // { id, email, name, emailVerified, image?, createdAt } and your userColumns
```

## Stores

| Store | For |
| --- | --- |
| `sqliteStore(db, options?)` | `bun:sqlite`, `node:sqlite`, `better-sqlite3` |
| `postgresStore(client, options?)` | `pg`, Neon, PGlite, `postgres` (postgres.js), `Bun.sql` |
| `d1Store(db, options?)` | Cloudflare D1 |
| `memoryStore()` | Tests |

| Option | Meaning |
| --- | --- |
| `prefix` | What table names start with. Default `'auwla_auth_'` |
| `userColumns` | Your own columns on the users table: `{ role: "TEXT NOT NULL DEFAULT 'member'" }`. Lowercase names. On a table that has users, SQLite needs a default for a `NOT NULL` column |

`store.migrate()` creates the tables, columns and indexes that are missing.
`authSchema('sqlite' | 'postgres' | 'mysql', options?)` gives the SQL for a new database as
text. It doesn't add columns to tables that exist, as `migrate()` does.

### A store of your own

For another database, make an object with these methods. `authSchema` shows the tables.

| Method | Must |
| --- | --- |
| `getUserById(id)`, `getUserByEmail(email)` | Give `{ user, passwordHash, sessionVersion }`, or `null`. Emails are kept in lowercase |
| `createUser(input)` | Fail if the email is taken, which needs a `UNIQUE` column |
| `updateUser(id, patch)` | Add 1 to `session_version` in the same statement when `patch.passwordHash` is given. With `patch.onlyIfUnverified`, change nothing and give `null` if the email is confirmed |
| `createSession(session)` | With `session.sessionVersion`, insert only if the user still has that version, and give `false` if not. Both in one statement |
| `getSession(id)`, `deleteSession(id)` | |
| `deleteUserSessions(userId, { beforeVersion? })` | With `beforeVersion`, delete the sessions with a lower version. Without it, add 1 to the user's `session_version` and delete them all |
| `createToken(token)` | |
| `consumeToken(purpose, tokenHash)` | Delete the token and give it, in one statement or transaction, so that only one of two requests gets it. `null` if it has expired |
| `getOAuthAccount(provider, providerUserId)`, `linkOAuthAccount(account)` | Linking one again replaces it |
| `deleteTokens(purpose, email)` | Optional. Without it, a new password leaves older links working until they expire |
| `countAttempt(key, expiresAt)` | Optional. Add one to the count for `key` and give `{ count, expiresAt }`, in one statement, so that two requests never get the same number. The first starts at 1 and lasts until its `expiresAt`. `deleteTokens('attempt', key)` starts it over. [`limits`](#limits) count with it, in the tokens table's `attempts` column |
| `deleteExpired()` | Optional. Delete old tokens and sessions. Called now and then |

The ones that say "in one statement" keep someone out whose password was changed while they
were signing in. Cloudflare KV can't do them, so it can't be a store.

In Postgres, give a value you select its type: `SELECT $1, id, CAST($2 AS BIGINT), …`.
Otherwise it is text, and the insert fails.

## Better Auth

[Better Auth](https://www.better-auth.com) has passkeys, two-factor codes, organizations
and SAML. `@auwla/auth/better-auth` puts it behind the same `auth`, so your server
functions, guards and pages stay as they are.

```bash
bun add better-auth
```

```ts
// server/auth.ts
import { betterAuth } from 'better-auth';
import { createAuth } from '@auwla/auth';
import { betterAuthProvider, trustedOrigins } from '@auwla/auth/better-auth';
import { db } from '#server/db';
import { define } from '#server/define';

const instance = betterAuth({
  database: db,
  secret: process.env.AUTH_SECRET,
  trustedOrigins: trustedOrigins(process.env.APP_URL),
  emailAndPassword: { enabled: true },
});

export const auth = createAuth(define, { provider: betterAuthProvider(instance) });
```

Its tables, settings and limits are its own: the store, `limits` and the other settings on
this page don't apply. Accounts you already have don't move over by themselves.

On Cloudflare, make the instance for each request:
`betterAuthProvider((context) => betterAuth({ … }))`, with the database from
`context.platform`.

Type extra user fields with `betterAuthProvider<AppUser>(instance)`. Call one of its plugins
with `auth.forward`, which also passes on its cookies:

```ts
export const createOrganization = member.function({
  async post(context, name: string, slug: string) {
    return auth.forward(context, 'organization/create', { name, slug });
  },
});
```

## How it keeps accounts safe

- **Passwords** are hashed with PBKDF2-SHA256, 100,000 rounds and a salt each. That is the
  most Cloudflare Workers allow.
- **Sessions and links** are random, and only their SHA-256 hash is stored. Someone who reads
  your database can't sign in with what is there.
- **Cookies** can't be read by scripts, aren't sent with other websites' forms, and are only
  sent over HTTPS when the site uses it.
- **An email that someone else signed up with** isn't theirs. When its owner comes in through
  a magic link, Google or GitHub before the email was confirmed, the password on the account
  and its sessions are dropped. `requirePasswordToVerify` does the same job for the link that
  confirms an email.
- **Whether an email has an account** isn't told by signing in or by asking for a link, nor by
  how long either takes. Signing up does tell, with a 409.
- **After Google or GitHub**, people only go to a page of your own site, whatever
  `?redirectTo=` says.

## Also exported

`hashPassword`, `verifyPassword`, `randomToken`, `sha256Hex`, `sha256Base64Url`, `signValue`,
`verifySignedValue`, `constantTimeEqual`, `trustedOrigins`, `isTrustedOrigin`,
`copyCookies`, `authError`, `safeRedirectPath`, `authSchemaStatements`,
`githubOAuthProvider` and `googleOAuthProvider`.
