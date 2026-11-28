# Triaxis

The member web app and staff panel live in this Auwla workspace. Vite builds the browser assets and the Bun server from one configuration. The first page is the public market overview. See [the product brief](brief.md) for the signal desk and later workflows.

## Local development

Use the Bun and Node versions declared in the repository root. On a fresh checkout, install dependencies and build the local Auwla packages from the repository root.

```sh
bun install
bun run build
bun run --cwd triaxis dev
```

Open `http://127.0.0.1:3070`. The overview runs without a database connection. To connect Neon, copy `.env.example` to `.env` in this directory and set `DATABASE_URL` to the connection string for a development branch. Leave the connection string in the server environment.

## Local analyst desk

Set `BETTER_AUTH_SECRET`, `RESEND_API_KEY` and `TRIAXIS_EMAIL_FROM` in `triaxis/.env`. The default local origin is `http://127.0.0.1:3070`. Set `BETTER_AUTH_URL` to the app's origin when using another port or host. Set the same variables and SQLite database path as the running app when setting up a hosted admin.

```sh
bun run --cwd triaxis auth:setup owner@example.com
bun run --cwd triaxis dev
```

The setup command applies Better Auth's SQLite migrations. Passing an email explicitly provisions that address as an admin. If the address belongs to an existing member, setup replaces its old password, revokes previous sessions and resets, and requires the inbox owner to claim the account. Open **Forgot password?** on `/desk/sign-in` and request a link to set a password and verify the address. Sign in and use **Invitations** on the desk to invite analysts by email.

Sign-in and sign-out use typed server functions in `server/functions/auth/session.ts`. Better Auth manages password hashing and session cookies. Staff have the `admin` or `analyst` role, declared in `server/auth/auth.ts`.

### Analyses

Each trade idea is an analysis with one author. `/desk` lists published analyses with filters for analyst, market, availability, asset and publication date. `/desk/drafts` lists the signed-in analyst's unpublished setups. Give a draft an optional title or delete it in the editor. Both lists update live when a draft is published. `/desk/analyses/:id` opens an analysis. Its author or an admin can edit, post or delete an unpublished draft.

The editor runs the checks in the browser as the analyst types, using the same rules as the server (`src/desk/draft/model/signal-checks.ts`). The server runs them again on every save and inside the posting transaction, so the browser's result is only a preview. The checks look at price order and compare the distance from entry to the target with the distance from entry to the stop. They use TP2 when present and TP1 for a single target. Only TP1 is required: empty target rows after the last price are ignored, while a blank row between prices still needs a price. Risk is optional draft data and the percentage has no upper limit.

Post stays disabled until the saved version passes every check and there are no unsaved changes. Posting stores the card in `published_signals` with a `TRX-0001` style ID. Its unique key makes a repeated Post return the first signal. The author or an admin can set a posted signal's availability to Active, Unavailable or Expired. The desk can filter by availability. The member feed defaults to active signals, and All signals shows inactive entries in gray with their status.

Auth and analyses use Bun SQLite at `.local/analyst.sqlite`. Set `TRIAXIS_DESK_DB` to use a different server-side path outside `public/`. The Neon connection backs `/readyz`.

Desk components are grouped under `src/desk/auth`, `src/desk/layout`, `src/desk/board`, `src/desk/draft` and `src/desk/payments`. Desk server functions are under `server/functions/desk`, with analysis logic under `server/desk`.

## Members

Visitors see the plans before making an account, on `/pricing` and in the landing page's Plans section. Choosing one carries it as `?plan=` through sign-up (or sign-in) straight to checkout, with that plan already picked.

Visitors create an account at `/sign-up` and verify their email before signing in at `/sign-in`. Account recovery is available from the member and staff sign-in pages. Better Auth trusts `BETTER_AUTH_URL`, both `127.0.0.1` and `localhost` on the configured port locally, and any origins in `BETTER_AUTH_TRUSTED_ORIGINS`. New member accounts start with the `user` role. Staff who sign in on the member page go to the desk. Admins hold every axis and `/subscribe` sends them to `/signals`.

`/subscribe` sells the plans in `src/members/plans.ts`. Members can buy one axis for 1 month ($35) or all three axes for 3 months ($100). NOWPayments hosts the crypto checkout and displays the available coins and networks. Returning from checkout shows its status. Access starts after Triaxis verifies the signed webhook and confirms the invoice and payment amount through the provider API. The status updates live, and admins see confirmed payments at `/desk/payments`.

Set `TRIAXIS_CHECKOUT_ORIGIN` to a public HTTPS origin serving Triaxis and set `NOWPAYMENTS_API_KEY` and `NOWPAYMENTS_IPN_SECRET` on the server. The callback goes to `/webhooks/nowpayments` at that origin. To test without funds, use `NOWPAYMENTS_SANDBOX=true` with sandbox credentials and a separate SQLite database. Set `NOWPAYMENTS_SANDBOX=false` with production credentials when ready to accept payments. Configure the payout wallet in the provider dashboard. [NOWPayments API documentation](https://documenter.getpostman.com/view/7907941/S1a32n38)

A confirmed payment adds the plan's months to each covered axis. Renewals start where the member's current access ends. Verified staff can see published signals on all axes through their role. Members see published signals for their subscribed axes.

`/signals` shows the axes the member holds and the signals they can access. `server/members/access.ts` decides which signals to send. The member feed uses server functions in `server/functions/members`. Billing, the desk ledger and crypto checkout use `server/functions/payments`, `server/payments` and Auwla services in `server/services`. Session guards fill the request state through exported middleware.

Not built yet: expiry reminders, revoking access, upgrade pricing, Google and phone sign-in, and referral codes.

### Demo exchange connections

Set `TRIAXIS_EXCHANGE_KEY` to a Base64-encoded 32-byte key in the server environment. Keep the same key across restarts and deployments so saved credentials stay usable. Generate one with:

```sh
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Open **Exchanges** from the member navigation. Use a demo key created in OKX Demo Trading or Binance USD-M Futures Demo. OKX also requires an API passphrase. Binance uses a system-generated HMAC key. Triaxis validates the credentials against the provider's demo API, encrypts them before saving, and lets the member disconnect either exchange. Linking prepares the demo account for the trading integration.

## Add a feature

- Put page components and browser behavior in `src/`.
- Put browser-callable functions in feature folders under `server/functions/`, using the shared `define` from `server/define.ts`. Import those functions from `#server-functions` in components. Export middleware from the function file or its folder's `_middleware.ts`.
- Put Drizzle queries and private logic in the matching feature under `server/`. Use `server/database/sqlite.ts` to access SQLite.
- The server entry registers health endpoints, the exported page response policy, and SSR for `App`.

Run `bun run --cwd triaxis check` after editing. It regenerates the server function types and checks TypeScript and `.auwla` source.

## Production build

Run these commands from the repository root after building the workspace packages.

```sh
bun run --cwd triaxis build
bun run --cwd triaxis start
```

Keep `dist/server.js` and the rest of `dist/` together. Set `DATABASE_URL` and `PORT` in the hosting environment. The start command sets `NODE_ENV=production`. The server connects to Neon on demand.

Set `TRIAXIS_TRUST_PROXY=true` if requests reach Triaxis only through a trusted reverse proxy that supplies the public scheme and host. Set `BETTER_AUTH_URL` to the same public origin. Verification and reset emails use Auwla's `after()` for delivery after the request completes.

| Route | Check |
| --- | --- |
| `GET /healthz` | Returns `200` when the server can handle requests |
| `GET /readyz` | Returns `200` when Neon answers `SELECT 1`, or `503` when the connection is unavailable |
