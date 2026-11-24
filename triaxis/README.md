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

The sign-in form uses Auwla's `$forms` helper with the typed `login` function in `server/functions/login.ts`. The same sign-in and sign-out handlers are mounted through Hono under `/api/auth`. Better Auth manages password hashing and session cookies. Staff have the `admin` or `analyst` role, declared in `server/auth/auth.ts`.

### Analyses

Each trade idea is an analysis with one author. `/desk` lists published analyses with filters for analyst, market, availability, asset and publication date. `/desk/drafts` lists the signed-in analyst's unpublished setups. Give a draft an optional title or delete it in the editor. Both lists update live when a draft is published. `/desk/analyses/:id` opens an analysis. Its author or an admin can edit, post or delete an unpublished draft.

The editor runs the checks in the browser as the analyst types, using the same rules as the server (`src/desk/draft/model/signal-checks.ts`). The server runs them again on every save and inside the posting transaction, so the browser's result is only a preview. The checks look at price order and compare the distance from entry to the target with the distance from entry to the stop. They use TP2 when present and TP1 for a single target. Only TP1 is required: empty target rows after the last price are ignored, while a blank row between prices still needs a price. Risk is optional draft data and the percentage has no upper limit.

Post stays disabled until the saved version passes every check and there are no unsaved changes. Posting stores the card in `published_signals` with a `TRX-0001` style ID. Its unique key makes a repeated Post return the first signal. The author or an admin can set a posted signal's availability to Active, Unavailable or Expired. The desk can filter by availability. The member feed defaults to active signals, and All signals shows inactive entries in gray with their status.

Auth and analyses use Bun SQLite at `.local/analyst.sqlite`. Set `TRIAXIS_DESK_DB` to use a different server-side path outside `public/`. The Neon connection backs `/readyz`.

Desk components are grouped under `src/desk/auth`, `src/desk/layout`, `src/desk/board` (the list), `src/desk/draft` (the editor, its fields and the check rules) and `src/desk/payments`. Server code is in `server/desk/analyses.ts` and `server/functions/desk.ts`.

## Members

Visitors see the plans before making an account, on `/pricing` and in the landing page's Plans section. Choosing one carries it as `?plan=` through sign-up (or sign-in) straight to checkout, with that plan already picked.

Visitors create an account at `/sign-up` and verify their email before signing in at `/sign-in`. Account recovery is available from the member and staff sign-in pages. Better Auth trusts `BETTER_AUTH_URL`, both `127.0.0.1` and `localhost` on the configured port locally, and any origins in `BETTER_AUTH_TRUSTED_ORIGINS`. New member accounts start with the `user` role. Staff who sign in on the member page go to the desk. Admins hold every axis and `/subscribe` sends them to `/signals`.

`/subscribe` sells the plans in `src/members/plans.ts`. Members can buy one axis for 1 month ($35) or all three axes for 3 months ($100). Bank and mobile money payments use `TRIAXIS_PAY_BANK` and `TRIAXIS_PAY_MOBILE_MONEY`. The member submits the payment reference and an admin reviews it at `/desk/payments`. A member can have three manual payments waiting at once.

Set `TRIAXIS_TRON_WALLET` to the public TRON mainnet receiving address to enable automatic USDT checkout. Set `TRONGRID_API_KEY` in production for reliable receipt lookups. Members send the displayed amount from a wallet or exchange that supports USDT on TRON (TRC20) and can deliver the exact six-decimal amount after fees. Each checkout has a distinct amount within one cent of the plan price and a two-hour payment window. Members paste their transaction hash to start a background check against finalized TRON receipts. They can reopen recent checkouts from `/subscribe` to submit a hash for a transfer made during the window. `TRIAXIS_PAY_USDT` provides the legacy manual option when automatic checkout is disabled.

A confirmed payment adds the plan's months to each covered axis. Renewals start where the member's current access ends. Verified staff can see published signals on all axes through their role. Members see published signals for their subscribed axes.

`/signals` shows the member's axes, held or locked (a locked one links to checkout with that axis picked), any payment waiting, and the posted signals on the axes they hold, newest first: the newest in full with its levels as copyable text, the earlier ones folded into rows that open in place. Which signals a member may see is decided on the server (`server/members/access.ts`); a locked axis sends none of its signals to the page. Member code is in `src/members` and `server/members`. The server functions are in `server/functions/members.ts` (sign-up and sign-in, which work signed out) and `server/functions/payments.ts` (claiming a payment). Desk and payment functions are guarded by the `middleware` export of their file (`server/auth/guards.ts`), which stores who is signed in on the request `state`; a refusal is an `error()` response, so the page's `$forms` shows its message.

Not built yet: expiry reminders, revoking access, upgrade pricing, Google and phone sign-in, and referral codes.

### Demo exchange connections

Set `TRIAXIS_EXCHANGE_KEY` to a Base64-encoded 32-byte key in the server environment. Keep the same key across restarts and deployments so saved credentials stay usable. Generate one with:

```sh
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Open **Exchanges** from the member navigation. Use a demo key created in OKX Demo Trading or Binance USD-M Futures Demo. OKX also requires an API passphrase. Binance uses a system-generated HMAC key. Triaxis validates the credentials against the provider's demo API, encrypts them before saving, and lets the member disconnect either exchange. Linking prepares the demo account for the trading integration.

## Add a feature

- Put page components and browser behavior in `src/`.
- Put browser-callable functions in `server/functions/` using the shared `define` from `server/define.ts`. Import those functions from `#server-functions` in components. The Vite plugin generates that module and its declarations.
- Put SQL in server-side modules that use `server/database.ts`. Keep database access and other private server logic in `server/`.
- Register HTTP and SSR routes in `server.ts`. The overview uses `app.ssr('/', App)`.

Run `bun run --cwd triaxis check` after editing. It regenerates the server function types and checks TypeScript and `.auwla` source.

## Production build

Run these commands from the repository root after building the workspace packages.

```sh
bun run --cwd triaxis build
bun run --cwd triaxis start
```

Keep `dist/server.js` and the rest of `dist/` together. Set `DATABASE_URL` and `PORT` in the hosting environment. The start command sets `NODE_ENV=production`. The server connects to Neon on demand.

| Route | Check |
| --- | --- |
| `GET /healthz` | Returns `200` when the server can handle requests |
| `GET /readyz` | Returns `200` when Neon answers `SELECT 1`, or `503` when the connection is unavailable |
